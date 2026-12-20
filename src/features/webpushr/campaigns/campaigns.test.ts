import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildMonthCalendarGrid,
  localDateTimeToUtcIso,
  periodBoundsInTimeZone,
  resolveDefaultPlannedDate,
  shiftPeriod,
  utcIsoToLocalParts,
} from "./calendar-utils";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  buildDuplicateCampaignName,
  campaignDraftFieldsSchema,
  computeCampaignSummary,
  getDraftCompletenessWarnings,
} from "./model";
import { createLocalCampaignsStore } from "@/services/webpushr/local-campaigns";

describe("Webpushr campaign model validation", () => {
  it("allows incomplete drafts while validating required fields, lengths, and URL protocol", () => {
    const incomplete = campaignDraftFieldsSchema.safeParse({
      campaignName: "  December Promo  ",
      notificationTitle: null,
      notificationMessage: null,
      targetUrl: null,
      plannedDate: "2026-12-25",
      plannedTime: "11:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
    });
    expect(incomplete.success).toBe(true);

    // Preserves original copywriting without stripping body spacing
    const copy = campaignDraftFieldsSchema.safeParse({
      campaignName: "Promo",
      notificationTitle: "Flash Sale!",
      notificationMessage: "Save 20% today only.",
      targetUrl: "https://example.co.id/promo",
      plannedDate: "2026-12-25",
      plannedTime: "11:00",
    });
    expect(copy.success).toBe(true);
    if (copy.success) {
      expect(copy.data.notificationMessage).toBe("Save 20% today only.");
    }

    expect(
      campaignDraftFieldsSchema.safeParse({
        campaignName: "   ",
        plannedDate: "2026-12-25",
        plannedTime: "11:00",
      }).success,
    ).toBe(false);

    expect(
      campaignDraftFieldsSchema.safeParse({
        campaignName: "Too long title",
        notificationTitle: "a".repeat(101),
        plannedDate: "2026-12-25",
        plannedTime: "11:00",
      }).success,
    ).toBe(false);

    expect(
      campaignDraftFieldsSchema.safeParse({
        campaignName: "Too long message",
        notificationMessage: "a".repeat(256),
        plannedDate: "2026-12-25",
        plannedTime: "11:00",
      }).success,
    ).toBe(false);

    expect(
      campaignDraftFieldsSchema.safeParse({
        campaignName: "Bad URL",
        targetUrl: "javascript:alert(1)",
        plannedDate: "2026-12-25",
        plannedTime: "11:00",
      }).success,
    ).toBe(false);

    expect(
      campaignDraftFieldsSchema.safeParse({
        campaignName: "Invalid calendar date",
        plannedDate: "2026-02-30",
        plannedTime: "11:00",
      }).success,
    ).toBe(false);
  });

  it("produces non-blocking completeness warnings including past planned date", () => {
    const warnings = getDraftCompletenessWarnings(
      {
        notificationTitle: null,
        notificationMessage: "  ",
        targetUrl: null,
        plannedAt: "2020-01-01T04:00:00.000Z",
      },
      Date.parse("2026-12-20T00:00:00.000Z"),
    );
    expect(warnings.map((w) => w.code)).toEqual([
      "missing_title",
      "missing_message",
      "missing_url",
      "past_date",
    ]);
  });

  it("caps duplicated campaign name at 120 characters", () => {
    expect(buildDuplicateCampaignName("Year End Promo")).toBe("Year End Promo (Copy)");
    const longName = "X".repeat(120);
    const dup = buildDuplicateCampaignName(longName);
    expect(dup.length).toBeLessThanOrEqual(120);
    expect(dup.endsWith(" (Copy)")).toBe(true);
  });
});

describe("Timezone & month boundary helpers", () => {
  it("converts WIB (Asia/Jakarta, UTC+7) to UTC and back accurately", () => {
    const utc = localDateTimeToUtcIso("2026-12-25", "11:00", "Asia/Jakarta");
    expect(utc).toBe("2026-12-25T04:00:00.000Z");
    expect(utcIsoToLocalParts(utc, "Asia/Jakarta")).toEqual({
      date: "2026-12-25",
      time: "11:00",
    });

    // Month boundary in WIB: 2026-12-01 00:00 WIB = 2026-11-30 17:00 UTC
    const bounds = periodBoundsInTimeZone("2026-12", "Asia/Jakarta");
    expect(bounds.startUtcIso).toBe("2026-11-30T17:00:00.000Z");
    expect(bounds.endUtcIso).toBe("2026-12-31T17:00:00.000Z");
    expect(shiftPeriod("2026-12", 1)).toBe("2027-01");
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
  });

  it("builds a Monday–Sunday calendar grid covering full December 2026", () => {
    const grid = buildMonthCalendarGrid("2026-12");
    expect(grid.length).toBeGreaterThanOrEqual(5);
    expect(grid[0]?.length).toBe(7);
    // Dec 1, 2026 is Tuesday -> index 1; Monday Nov 30 is index 0
    expect(grid[0]?.[0]).toMatchObject({ date: "2026-11-30", inCurrentMonth: false });
    expect(grid[0]?.[1]).toMatchObject({ date: "2026-12-01", inCurrentMonth: true });
    expect(grid[0]?.[5]).toMatchObject({ isWeekend: true });
    expect(grid[0]?.[6]).toMatchObject({ isWeekend: true });
  });

  it("resolves default planned date based on delivery time and viewed month", () => {
    // Before 11:00 WIB on 2026-12-20 (02:00 UTC = 09:00 WIB) -> today
    expect(
      resolveDefaultPlannedDate({
        viewedPeriod: "2026-12",
        defaultDeliveryTime: "11:00",
        timeZone: "Asia/Jakarta",
        now: new Date("2026-12-20T02:00:00.000Z"),
      }),
    ).toBe("2026-12-20");

    // After 11:00 WIB on 2026-12-20 (06:00 UTC = 13:00 WIB) -> tomorrow
    expect(
      resolveDefaultPlannedDate({
        viewedPeriod: "2026-12",
        defaultDeliveryTime: "11:00",
        timeZone: "Asia/Jakarta",
        now: new Date("2026-12-20T06:00:00.000Z"),
      }),
    ).toBe("2026-12-21");

    // Viewing a future month -> first day of that month
    expect(
      resolveDefaultPlannedDate({
        viewedPeriod: "2027-02",
        defaultDeliveryTime: "11:00",
        timeZone: "Asia/Jakarta",
        now: new Date("2026-12-20T06:00:00.000Z"),
      }),
    ).toBe("2027-02-01");
  });

  it("formats empty, invalid, and Unix epoch sentinel timestamps as Never", () => {
    expect(formatTimestampJakarta("")).toBe("Never");
    expect(formatTimestampJakarta(null)).toBe("Never");
    expect(formatTimestampJakarta(undefined)).toBe("Never");
    expect(formatTimestampJakarta("1970-01-01T00:00:00.000Z")).toBe("Never");
    expect(formatTimestampJakarta("invalid-date")).toBe("Never");
    expect(formatTimestampJakarta("2026-12-20T04:00:00.000Z")).toContain("20 Dec 2026");
  });
});

describe("Local campaigns store", () => {
  it("supports draft CRUD, duplication, revision conflicts, and prevents non-draft deletion", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fynflow-campaigns-test-"));
    try {
      const store = createLocalCampaignsStore(dir);
      const created = await store.createDraft({
        campaignName: "Launch Campaign",
        notificationTitle: "Hello",
        notificationMessage: "World",
        targetUrl: "https://example.co.id",
        plannedDate: "2026-12-20",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
      });
      expect(created.status).toBe("draft");
      expect(created.providerCampaignId).toBeNull();

      // Update with stale revision must fail with 409
      const updated = await store.updateDraft(created.id, created.revision, {
        campaignName: "Launch Campaign v2",
        notificationTitle: "Hello v2",
        notificationMessage: "World",
        targetUrl: "https://example.co.id",
        plannedDate: "2026-12-21",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
      });
      await expect(
        store.updateDraft(created.id, created.revision, {
          campaignName: "Stale",
          notificationTitle: null,
          notificationMessage: null,
          targetUrl: null,
          plannedDate: "2026-12-21",
          plannedTime: "11:00",
          timezone: "Asia/Jakarta",
          audience: "all_subscribers",
        }),
      ).rejects.toMatchObject({ status: 409 });

      // Duplicate produces new ID, draft status, no providerCampaignId
      const copy = await store.duplicateDraft(updated.id);
      expect(copy.id).not.toBe(updated.id);
      expect(copy.campaignName).toBe("Launch Campaign v2 (Copy)");
      expect(copy.status).toBe("draft");
      expect(copy.providerCampaignId).toBeNull();

      // Simulate a sent record directly in JSON to verify non-draft deletion protection
      const filePath = path.join(dir, "webpushr-campaigns", "v1", "campaigns.json");
      const raw = JSON.parse(await readFile(filePath, "utf8")) as Array<Record<string, unknown>>;
      raw.push({
        ...copy,
        id: "11111111-1111-4111-8111-111111111111",
        status: "sent",
        providerCampaignId: "wp-999",
      });
      await writeFile(filePath, JSON.stringify(raw), "utf8");

      await expect(
        store.deleteDraft("11111111-1111-4111-8111-111111111111"),
      ).rejects.toMatchObject({ status: 409 });

      const bulk = await store.bulkDeleteDrafts([
        { id: updated.id, revision: updated.revision },
        { id: "11111111-1111-4111-8111-111111111111" },
      ]);
      expect(bulk.deletedIds).toEqual([updated.id]);
      expect(bulk.skipped).toHaveLength(1);

      const history = await store.list({ period: "2026-12", scope: "history", timeZone: "Asia/Jakarta" });
      expect(history).toHaveLength(1);
      expect(computeCampaignSummary(await store.list({ period: "2026-12", scope: "all", timeZone: "Asia/Jakarta" }))).toMatchObject({
        total: 2,
        draft: 1,
        sent: 1,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function join(...parts: string[]) {
  return path.join(...parts);
}
