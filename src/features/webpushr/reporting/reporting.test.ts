import { describe, expect, it } from "vitest";
import type { ReportRow } from "@/features/push-notifications/model";
import { calculatePushReport } from "@/lib/calculations/push-notification-report";
import {
  deriveStableConnectionKey,
  loadCompleteMonthlyReport,
} from "@/services/webpushr/reporting";
import { buildDemoAutomaticReport } from "./reporting-demo";
import type { PushCampaign } from "../campaigns/model";
import type { CampaignDeliveryStatsRecord } from "../campaigns/status-sync-model";
import {
  buildAutomaticReportProjection,
  isCampaignReportEligible,
  resolveReportingTimestamp,
} from "./reporting-engine";

function makeCampaign(
  suffix: number,
  overrides: Partial<PushCampaign> = {},
): PushCampaign {
  const id = `80000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
  return {
    id,
    campaignName: `Campaign ${suffix}`,
    notificationTitle: `Notification Title ${suffix}`,
    notificationMessage: `Body ${suffix}`,
    targetUrl: `https://example.com/item/${suffix}?utm_source=wp`,
    plannedAt: "2026-12-16T04:00:00.000Z", // 16 Dec 2026 11:00 WIB
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "sent",
    providerCampaignId: String(100 + suffix),
    deliveredAt: null,
    firstObservedSentAt: null,
    imageAssetId: null,
    imageRetentionRemovedAt: null,
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-16T05:00:00.000Z",
    revision: `90000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`,
    ...overrides,
  };
}

function makeStats(
  campaignId: string,
  providerCampaignId: string,
  overrides: Partial<CampaignDeliveryStatsRecord> = {},
): CampaignDeliveryStatsRecord {
  return {
    id: `st-${campaignId}`,
    workspaceId: "default",
    campaignId,
    providerCampaignId,
    connectionFingerprint: "conn-fp-site-a",
    providerStatus: "Sent",
    normalizedProviderStatus: "sent",
    totalAttempts: 1000,
    successfullySent: 990,
    failedToSend: 10,
    delivered: 800,
    clicked: 40,
    closed: 120,
    lastSuccessfulSyncAt: "2026-12-16T16:00:00.000Z",
    lastAttemptedSyncAt: "2026-12-16T16:00:00.000Z",
    lastSyncErrorCode: null,
    lastSyncErrorMessage: null,
    consecutiveFailures: 0,
    createdAt: "2026-12-16T16:00:00.000Z",
    updatedAt: "2026-12-16T16:00:00.000Z",
    ...overrides,
  };
}

function makeManualRow(
  id: string,
  overrides: Partial<ReportRow["cells"]> = {},
): ReportRow {
  return {
    id,
    cells: {
      name: "Manual Campaign",
      sentAt: "2026-12-16 11:00",
      status: "Sent",
      attempts: "1000",
      sent: "990",
      failed: "10",
      delivered: "800",
      clicked: "40",
      closed: "120",
      sourceCtr: "20%",
      ...overrides,
    },
  };
}

describe("Phase 8.1 Automatic Performance Reporting Engine", () => {
  it("enforces strict Sent eligibility and excludes draft, scheduled, failed, cancelled, SIM-*, and demo", () => {
    expect(isCampaignReportEligible(makeCampaign(1, { status: "sent", providerCampaignId: "117" }))).toBe(true);
    for (const badStatus of ["draft", "scheduled", "scheduling", "schedule_unknown", "failed", "cancelled"] as const) {
      expect(isCampaignReportEligible(makeCampaign(2, { status: badStatus }))).toBe(false);
    }
    expect(isCampaignReportEligible(makeCampaign(3, { providerCampaignId: "SIM-1234" }))).toBe(false);
    expect(isCampaignReportEligible(makeCampaign(4, { id: "demo-campaign-001" }))).toBe(false);
    expect(isCampaignReportEligible(makeCampaign(5, { providerCampaignId: null }))).toBe(false);
  });

  it("handles cross-month, WIB/UTC boundary, and ignores firstObservedSentAt for reporting period", () => {
    // Dec 31 2026 11:00 WIB confirmed Sent on Jan 1 2027 -> MUST stay in 2026-12!
    const dec31 = makeCampaign(10, {
      plannedAt: "2026-12-31T04:00:00.000Z",
      deliveredAt: null,
      firstObservedSentAt: "2027-01-01T16:00:00.000Z",
    });
    const tsDec = resolveReportingTimestamp(dec31, "Asia/Jakarta");
    expect(tsDec.reportingDate).toBe("2026-12-31");
    expect(tsDec.reportingPeriod).toBe("2026-12");
    expect(tsDec.timestampSource).toBe("planned_at");

    // 2027-01-01 00:30 WIB is 2026-12-31T17:30:00Z in UTC -> MUST belong to 2027-01!
    const jan1EarlyWib = makeCampaign(11, {
      plannedAt: "2026-12-31T17:30:00.000Z",
      deliveredAt: "2026-12-31T17:30:00.000Z",
    });
    const tsJan = resolveReportingTimestamp(jan1EarlyWib, "Asia/Jakarta");
    expect(tsJan.reportingDate).toBe("2027-01-01");
    expect(tsJan.reportingPeriod).toBe("2027-01");
    expect(tsJan.timestampSource).toBe("delivered_at");
  });

  it("distinguishes Notification CTR, Delivery CTR, and existing Workbook CTR accurately", () => {
    const c1 = makeCampaign(1, {
      plannedAt: "2026-12-10T04:00:00.000Z",
      imageAssetId: null,
      imageRetentionRemovedAt: "2027-01-20T00:00:00.000Z", // Expired image still reports metrics!
    });
    const c2 = makeCampaign(2, { plannedAt: "2026-12-11T04:00:00.000Z" });
    const c3 = makeCampaign(3, { plannedAt: "2026-12-12T04:00:00.000Z" });
    const stats = new Map<string, CampaignDeliveryStatsRecord>([
      [c1.id, makeStats(c1.id, c1.providerCampaignId!, { delivered: 1000, clicked: 20, closed: 180 })], // Workbook 0.20, Notif 2%
      [c2.id, makeStats(c2.id, c2.providerCampaignId!, { delivered: 500, clicked: 0, closed: 50, lastSyncErrorCode: "timeout" })], // Genuine 0 clicks, stale!
      [c3.id, makeStats(c3.id, c3.providerCampaignId!, { delivered: 300, clicked: null, closed: null })], // Missing clicked/closed
    ]);

    const proj = buildAutomaticReportProjection({
      period: "2026-12",
      source: "webpushr",
      campaigns: [c1, c2, c3],
      statsByCampaignId: stats,
      connectionKeyByFingerprint: new Map([["conn-fp-site-a", "site-1"]]),
    });

    expect(proj.rows).toHaveLength(3);
    expect(proj.summary.staleRows).toBe(1);
    expect(proj.summary.partialRows).toBe(1);
    expect(proj.summary.totals.delivered).toBe(1800);
    expect(proj.summary.totals.clicked).toBe(20);
    expect(proj.summary.totals.closed).toBe(230);
    // Delivery CTR = 20 / (1000 + 500) * 100
    expect(proj.summary.deliveryCtr).toBeCloseTo((20 / 1500) * 100, 6);
    // Workbook CTR = (20+180 + 0+50) / (1000 + 500) = 250 / 1500
    expect(proj.summary.workbookCtr).toBeCloseTo(250 / 1500, 6);
    // c2 keeps genuine 0 clicks, c3 keeps null
    expect(proj.rows.find((r) => r.campaignId === c2.id)?.clicked).toBe(0);
    expect(proj.rows.find((r) => r.campaignId === c3.id)?.clicked).toBeNull();
    // Compatibility with existing calculatePushReport(): c3 (missing clicked) MUST NOT rank in Bottom 3!
    const legacyCalc = calculatePushReport(proj.legacyRows, "2026-12");
    expect(legacyCalc.ctr).toBeCloseTo(250 / 1500, 6);
    expect(legacyCalc.bottom.map((r) => r.id)).toEqual([`webpushr:${c2.id}`, `webpushr:${c1.id}`]);
  });

  it("deduplicates same website+providerId but keeps distinct websites with identical providerId", () => {
    const cSiteA1 = makeCampaign(21, { providerCampaignId: "117" });
    const cSiteA2 = makeCampaign(22, { providerCampaignId: "117" }); // Same website + same ID -> deduped
    const cSiteB = makeCampaign(23, { providerCampaignId: "117" }); // Different website + same ID -> kept!
    const stats = new Map<string, CampaignDeliveryStatsRecord>([
      [cSiteA1.id, makeStats(cSiteA1.id, "117", { connectionFingerprint: "fp-site-a" })],
      [cSiteA2.id, makeStats(cSiteA2.id, "117", { connectionFingerprint: "fp-site-a" })],
      [cSiteB.id, makeStats(cSiteB.id, "117", { connectionFingerprint: "fp-site-b" })],
    ]);

    const proj = buildAutomaticReportProjection({
      period: "2026-12",
      source: "webpushr",
      campaigns: [cSiteA1, cSiteA2, cSiteB],
      statsByCampaignId: stats,
      connectionKeyByFingerprint: new Map([
        ["fp-site-a", "site-1"],
        ["fp-site-b", "site-2"],
      ]),
    });

    expect(proj.rows).toHaveLength(2);
    expect(proj.summary.linkedDuplicates).toBe(1);
    expect(new Set(proj.rows.map((r) => r.providerConnectionKey))).toEqual(
      new Set(["site-1", "site-2"]),
    );
  });

  it("handles combined mode: explicit links, potential duplicates flagged needs_review, and manual preservation", () => {
    const wpLinked = makeCampaign(30, { notificationTitle: "Linked Promo" });
    const wpPotential = makeCampaign(31, {
      notificationTitle: "Holiday Flash Sale",
      plannedAt: "2026-12-20T04:00:00.000Z",
    });
    const manualLinked = makeManualRow("00000000-0000-4000-8000-000000000001", {
      name: "Linked Promo",
      sentAt: "2026-12-16 11:00",
    });
    const manualPotential = makeManualRow("00000000-0000-4000-8000-000000000002", {
      name: "Holiday Flash Sale",
      sentAt: "2026-12-20 11:00",
    });

    const stats = new Map<string, CampaignDeliveryStatsRecord>([
      [wpLinked.id, makeStats(wpLinked.id, wpLinked.providerCampaignId!)],
      [wpPotential.id, makeStats(wpPotential.id, wpPotential.providerCampaignId!)],
    ]);

    const proj = buildAutomaticReportProjection({
      period: "2026-12",
      source: "combined",
      campaigns: [wpLinked, wpPotential],
      statsByCampaignId: stats,
      connectionKeyByFingerprint: new Map([["conn-fp-site-a", "site-1"]]),
      manualRows: [manualLinked, manualPotential],
      links: [
        {
          manualRowId: manualLinked.id,
          campaignId: wpLinked.id,
          providerCampaignId: wpLinked.providerCampaignId!,
          action: "use_webpushr",
        },
      ],
    });

    // Linked pair counted once; potential duplicate kept separate & flagged needs_review!
    expect(proj.rows).toHaveLength(3);
    expect(proj.summary.linkedDuplicates).toBe(1);
    expect(proj.summary.needsReviewDuplicates).toBe(2);
    expect(proj.summary.hasUnresolvedDuplicates).toBe(true);
    expect(proj.warnings[0]).toContain("needs_review");
    expect(proj.rows.find((r) => r.campaignId === wpLinked.id)?.dedupeStatus).toBe("linked");
  });

  it("loads >200 campaigns via bounded pagination with zero silent truncation and reports partial failures", async () => {
    const all250 = Array.from({ length: 250 }, (_, idx) => {
      const day = (idx % 28) + 1;
      return makeCampaign(idx + 1, {
        plannedAt: `2026-12-${String(day).padStart(2, "0")}T04:00:00.000Z`,
      });
    });

    const full = await loadCompleteMonthlyReport(
      { period: "2026-12", timezone: "Asia/Jakarta", source: "webpushr", pageSize: 100 },
      {
        fetchCampaignPage: async (offset, limit) => all250.slice(offset, offset + limit),
        fetchStatsChunk: async (ids) =>
          new Map(ids.map((id) => [id, makeStats(id, "100", { delivered: 100, clicked: 5, closed: 10 })])),
        fetchManualRows: async () => [],
      },
    );
    expect(full.complete).toBe(true);
    expect(full.pagination.pagesLoaded).toBe(3);
    expect(full.rows).toHaveLength(250);
    expect(full.summary.totals.delivered).toBe(25000);

    const partialFail = await loadCompleteMonthlyReport(
      { period: "2026-12", timezone: "Asia/Jakarta", source: "webpushr", pageSize: 100 },
      {
        fetchCampaignPage: async (offset, limit) => {
          if (offset >= 100) throw new Error("DB timeout");
          return all250.slice(offset, offset + limit);
        },
        fetchStatsChunk: async () => new Map(),
        fetchManualRows: async () => [],
      },
    );
    expect(partialFail.complete).toBe(false);
    expect(partialFail.rows).toHaveLength(100);
    expect(partialFail.warnings[0]).toContain("incomplete");
  });

  it("derives deterministic opaque connection keys independent of query ordering or period", () => {
    const k1 = deriveStableConnectionKey("fp-secret-abc", "default");
    const k2 = deriveStableConnectionKey("fp-secret-abc", "default");
    const kOtherSite = deriveStableConnectionKey("fp-secret-xyz", "default");
    const kOtherWs = deriveStableConnectionKey("fp-secret-abc", "ws-2");

    expect(k1).toBe(k2);
    expect(k1).toMatch(/^conn_[0-9a-f]{16}$/);
    expect(k1).not.toContain("fp-secret");
    expect(k1).not.toBe(kOtherSite);
    expect(k1).not.toBe(kOtherWs);
  });

  it("supports all 4 reconciliation actions while keeping provenance and preserving manual records", () => {
    const wpA = makeCampaign(41, { notificationTitle: "Alpha", plannedAt: "2026-12-10T04:00:00.000Z" });
    const wpB = makeCampaign(42, { notificationTitle: "Beta", plannedAt: "2026-12-11T04:00:00.000Z" });
    const wpC = makeCampaign(43, { notificationTitle: "Gamma", plannedAt: "2026-12-12T04:00:00.000Z" });
    const mA = makeManualRow("00000000-0000-4000-8000-000000000041", { name: "Alpha", sentAt: "2026-12-10 11:00" });
    const mB = makeManualRow("00000000-0000-4000-8000-000000000042", { name: "Beta", sentAt: "2026-12-11 11:00" });
    const mC = makeManualRow("00000000-0000-4000-8000-000000000043", { name: "Gamma", sentAt: "2026-12-12 11:00" });

    const proj = buildAutomaticReportProjection({
      period: "2026-12",
      source: "combined",
      campaigns: [wpA, wpB, wpC],
      statsByCampaignId: new Map([
        [wpA.id, makeStats(wpA.id, wpA.providerCampaignId!)],
        [wpB.id, makeStats(wpB.id, wpB.providerCampaignId!)],
        [wpC.id, makeStats(wpC.id, wpC.providerCampaignId!)],
      ]),
      manualRows: [mA, mB, mC],
      links: [
        { manualRowId: mA.id, campaignId: wpA.id, providerCampaignId: wpA.providerCampaignId!, action: "use_manual" },
        { manualRowId: mB.id, campaignId: wpB.id, providerCampaignId: wpB.providerCampaignId!, action: "keep_both" },
        { manualRowId: mC.id, campaignId: wpC.id, providerCampaignId: wpC.providerCampaignId!, action: "link_records" },
      ],
    });

    expect(proj.summary.hasUnresolvedDuplicates).toBe(false);
    // Alpha -> manual only (1), Beta -> both (2), Gamma -> linked webpushr (1) => 4 rows total.
    expect(proj.rows).toHaveLength(4);
    expect(proj.rows.find((r) => r.rowId === `manual:${mA.id}`)?.reconciliationAction).toBe("use_manual");
    expect(proj.rows.find((r) => r.rowId === `webpushr:${wpA.id}`)).toBeUndefined();
    expect(proj.rows.filter((r) => r.notificationTitle === "Beta")).toHaveLength(2);
    expect(proj.rows.find((r) => r.rowId === `webpushr:${wpC.id}`)?.dedupeStatus).toBe("linked");
  });

  it("builds isolated dev-only demo fixture with 3 potential duplicates, 1 linked, stale, zero clicks, missing metrics, and expired image", () => {
    const combined = buildDemoAutomaticReport("2026-12", "combined");
    const manualReviewRows = combined.rows.filter(
      (r) => r.source === "manual" && r.dedupeStatus === "needs_review",
    );
    expect(manualReviewRows).toHaveLength(3);
    expect(combined.rows.some((r) => r.dedupeStatus === "linked")).toBe(true);
    expect(combined.rows.some((r) => r.isStale)).toBe(true);
    expect(combined.rows.some((r) => r.clicked === 0)).toBe(true);
    expect(combined.rows.some((r) => r.clicked === null)).toBe(true);
    expect(combined.rows.some((r) => Boolean(r.imageRetentionRemovedAt))).toBe(true);
    expect(combined.summary.hasUnresolvedDuplicates).toBe(true);

    // Resolving all 3 in-memory links clears provisional state.
    const resolved = buildDemoAutomaticReport(
      "2026-12",
      "combined",
      manualReviewRows.map((m) => {
        const match = m.duplicateCandidates[0]!;
        return {
          manualRowId: m.rowId.replace(/^manual:/, ""),
          campaignId: match.otherRowId.replace(/^webpushr:/, ""),
          providerCampaignId: "DEMO-X",
          action: "link_records" as const,
        };
      }),
    );
    expect(resolved.summary.hasUnresolvedDuplicates).toBe(false);
  });
});
