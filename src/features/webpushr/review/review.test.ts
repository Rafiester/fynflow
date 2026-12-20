import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createLocalCampaignsStore } from "@/services/webpushr/local-campaigns";
import {
  applyPatchesToRows,
  buildSingleRowPatch,
  createEmptyHistory,
  MAX_REVIEW_HISTORY,
  pushHistoryEntry,
  redoReviewHistory,
  undoReviewHistory,
} from "./review-history";
import type { ReviewRow } from "./review-model";
import {
  computeBulkSetTime,
  computeBulkShiftDates,
  computeDistributeDaily,
  planSpreadsheetPaste,
  shiftDateString,
} from "./review-operations";
import { computeAllRowValidations } from "./review-validation";

function makeRow(id: string, overrides: Partial<ReviewRow> = {}): ReviewRow {
  const baseValues = {
    plannedDate: "2026-12-17",
    plannedTime: "11:00",
    timezone: "Asia/Jakarta",
    campaignName: `Campaign ${id}`,
    notificationTitle: `Campaign ${id}`,
    notificationMessage: `Message for ${id}`,
    targetUrl: `https://auto.suzuki.co.id/promo/${id}`,
    remarks: "",
    image: { kind: "none" as const },
    excluded: false,
    campaignNameManual: false,
  };
  return {
    rowId: id,
    mode: "import",
    sourceRowNumber: 9,
    hidden: false,
    sourceApprovalStatus: "approved",
    sourceApprovalRaw: "Approved",
    imageReference: null,
    original: { ...baseValues },
    values: { ...baseValues },
    ...overrides,
  };
}

describe("Phase 5.3 — Editable Review Grid, History, Bulk Ops & Validation", () => {
  it("handles single cell edit with auto-follow campaignName and preserves manual name", () => {
    const row = makeRow("r1");
    const p1 = buildSingleRowPatch(row, { notificationTitle: "New Fronx Launch" });
    expect(p1).not.toBeNull();
    const [updated] = applyPatchesToRows([row], [p1!], "after");
    expect(updated?.values.campaignName).toBe("New Fronx Launch");

    // Once manually renamed, title changes must NOT overwrite campaignName.
    const manualPatch = buildSingleRowPatch(updated!, { campaignName: "Custom Internal Name" });
    const [manualRow] = applyPatchesToRows([updated!], [manualPatch!], "after");
    const titleAgain = buildSingleRowPatch(manualRow!, { notificationTitle: "Second Title" });
    const [finalRow] = applyPatchesToRows([manualRow!], [titleAgain!], "after");
    expect(finalRow?.values.campaignName).toBe("Custom Internal Name");
    expect(finalRow?.values.notificationTitle).toBe("Second Title");
  });

  it("supports multi-row quoted TSV paste, ignores overflow, and undoes in one step", () => {
    const rows = [makeRow("a"), makeRow("b")];
    const tsv = [
      '2026-12-20\t14:30\tTitle A\t"Line 1\nLine 2"\thttps://example.com/a',
      "2026-12-21\t15:00\tTitle B\tSingle line B\thttps://example.com/b",
      "2026-12-22\t16:00\tOverflow C\tShould be ignored\thttps://example.com/c",
    ].join("\n");

    const plan = planSpreadsheetPaste(tsv, rows, "a", "plannedDate");
    expect(plan.affectedRows).toBe(2);
    expect(plan.overflowRows).toBe(1);

    const applied = applyPatchesToRows(rows, plan.patches, "after");
    expect(applied[0]?.values.notificationMessage).toBe("Line 1\nLine 2");
    expect(applied[1]?.values.plannedTime).toBe("15:00");
    // Approval provenance untouched
    expect(applied[0]?.sourceApprovalStatus).toBe("approved");

    const hist = pushHistoryEntry(createEmptyHistory(), {
      label: "Paste 2 rows",
      patches: plan.patches,
    });
    const undone = undoReviewHistory(applied, hist);
    expect(undone.rows[0]?.values.plannedDate).toBe("2026-12-17");
    expect(undone.rows[1]?.values.plannedTime).toBe("11:00");

    const redone = redoReviewHistory(undone.rows, undone.history);
    expect(redone.rows[0]?.values.notificationTitle).toBe("Title A");
    expect(redone.rows[1]?.values.notificationTitle).toBe("Title B");
  });

  it("bounds undo history to 50 entries and clears redo on new mutation", () => {
    let rows = [makeRow("x")];
    let history = createEmptyHistory();
    for (let i = 1; i <= 60; i += 1) {
      const p = buildSingleRowPatch(rows[0]!, { notificationTitle: `Step ${i}` });
      rows = applyPatchesToRows(rows, [p!], "after");
      history = pushHistoryEntry(history, { label: `s${i}`, patches: [p!] });
    }
    expect(history.undoStack).toHaveLength(MAX_REVIEW_HISTORY);

    const u = undoReviewHistory(rows, history);
    expect(u.history.redoStack).toHaveLength(1);
    const pNew = buildSingleRowPatch(u.rows[0]!, { notificationTitle: "Branch" });
    const branched = pushHistoryEntry(u.history, { label: "branch", patches: [pNew!] });
    expect(branched.redoStack).toHaveLength(0);
  });

  it("shifts dates across month & year boundaries and distributes 15 campaigns across Dec 17–31", () => {
    expect(shiftDateString("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateString("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftDateString("2024-02-28", 1)).toBe("2024-02-29");
    expect(shiftDateString("2026-02-28", 1)).toBe("2026-03-01");

    const rows = Array.from({ length: 15 }, (_, i) => makeRow(`c${i + 1}`));
    const allIds = new Set(rows.map((r) => r.rowId));

    const shifted = applyPatchesToRows(
      rows,
      computeBulkShiftDates(rows, allIds, 15),
      "after",
    );
    expect(shifted[0]?.values.plannedDate).toBe("2027-01-01");

    const timePatches = computeBulkSetTime(rows, allIds, "09:30");
    const retimed = applyPatchesToRows(rows, timePatches, "after");
    expect(retimed[14]?.values.plannedTime).toBe("09:30");

    const dist = computeDistributeDaily(rows, allIds, {
      startDate: "2026-12-17",
      deliveryTime: "11:00",
      includeWeekends: true,
      excludedDates: new Set(),
    });
    expect(dist.preview[0]?.toDate).toBe("2026-12-17");
    expect(dist.preview[14]?.toDate).toBe("2026-12-31");

    // Skipping weekends & Christmas shifts end date forward past Dec 31
    const distNoWeekend = computeDistributeDaily(rows.slice(0, 5), new Set(rows.slice(0, 5).map((r) => r.rowId)), {
      startDate: "2026-12-18", // Friday
      deliveryTime: "10:00",
      includeWeekends: false,
      excludedDates: new Set(["2026-12-21"]),
    });
    expect(distNoWeekend.preview.map((p) => p.toDate)).toEqual([
      "2026-12-18",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
    ]);
  });

  it("flags Modified After Approval without erasing source approval, flags stale auto-match, and separates editorial vs provider limits", () => {
    const base = makeRow("appr");
    base.original.image = {
      kind: "temp",
      tempImageId: "t1",
      previewUrl: "blob:test",
      fileName: "fronx.webp",
      width: 500,
      height: 250,
      sizeBytes: 12000,
      matchStatus: "matched",
      matchScore: 94,
    };
    base.values.image = { ...base.original.image };
    base.values.notificationTitle = "A".repeat(75); // >70 editorial warning, <=100 provider ok

    const blocked = makeRow("blk");
    blocked.values.notificationTitle = "B".repeat(105); // >100 provider limit

    const pending = makeRow("pend", {
      sourceApprovalStatus: "pending",
      sourceApprovalRaw: "Pending Review",
    });

    const { byRowId, summary } = computeAllRowValidations([base, blocked, pending]);
    const apprVal = byRowId.get("appr")!;
    expect(apprVal.modifiedAfterApproval).toBe(true);
    expect(apprVal.imageMatchPotentiallyStale).toBe(true);
    expect(apprVal.status).toBe("needs_review");
    expect(base.sourceApprovalStatus).toBe("approved"); // Never erased!

    expect(byRowId.get("blk")?.status).toBe("blocked");
    expect(byRowId.get("blk")?.importEligible).toBe(false);

    expect(byRowId.get("pend")?.status).toBe("needs_review");
    expect(summary.total).toBe(3);
    expect(summary.blocked).toBe(1);
    expect(summary.modifiedAfterApproval).toBe(2); // both `appr` and `blk` modified approved title
  });

  it("enforces revision conflict detection and preserves source provenance during bulkUpdateDrafts", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-p53-"));
    try {
      const store = createLocalCampaignsStore(tempDir);
      const d1 = await store.createDraft({
        campaignName: "Draft 1",
        notificationTitle: "Title 1",
        notificationMessage: "Msg 1",
        targetUrl: "https://example.com/1",
        plannedDate: "2026-12-20",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
      });
      const d2 = await store.createDraft({
        campaignName: "Draft 2",
        notificationTitle: "Title 2",
        notificationMessage: "Msg 2",
        targetUrl: "https://example.com/2",
        plannedDate: "2026-12-21",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
      });

      const res = await store.bulkUpdateDrafts([
        {
          id: d1.id,
          revision: d1.revision,
          draft: {
            campaignName: "Draft 1 Updated",
            notificationTitle: "Updated Title 1",
            notificationMessage: "Updated Msg 1",
            targetUrl: "https://example.com/1?utm_source=push",
            plannedDate: "2026-12-22",
            plannedTime: "14:00",
            timezone: "Asia/Jakarta",
            audience: "all_subscribers",
          },
          remarks: "Edited in grid",
        },
        {
          id: d2.id,
          revision: randomUUID(), // Stale revision!
          draft: {
            campaignName: "Should Conflict",
            notificationTitle: "Should Conflict",
            notificationMessage: "Should Conflict",
            targetUrl: "https://example.com/2",
            plannedDate: "2026-12-23",
            plannedTime: "11:00",
            timezone: "Asia/Jakarta",
            audience: "all_subscribers",
          },
        },
      ]);

      expect(res.updatedIds).toEqual([d1.id]);
      expect(res.conflicts).toHaveLength(1);
      expect(res.conflicts[0]?.id).toBe(d2.id);

      const reloaded1 = await store.get(d1.id);
      expect(reloaded1.notificationTitle).toBe("Updated Title 1");
      expect(reloaded1.remarks).toBe("Edited in grid");
      const reloaded2 = await store.get(d2.id);
      expect(reloaded2.notificationTitle).toBe("Title 2"); // No silent overwrite!
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
