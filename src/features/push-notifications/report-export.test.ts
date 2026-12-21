import { describe, expect, it } from "vitest";
import { buildDemoAutomaticReport } from "@/features/webpushr/reporting/reporting-demo";
import { calculatePushReport } from "@/lib/calculations/push-notification-report";
import {
  buildDisclosureLines,
  buildHighlightsSummaryText,
  buildMonthlySummaryText,
  buildSpreadsheetSummaryTsv,
  formatShortDateLabel,
  formatSignedCountDelta,
  formatSignedPpDelta,
  getExportBlockReason,
  getExportVisualFilename,
  type ReportExportSnapshot,
} from "./report-export";
import { canvasToPngBlob } from "./export-ranking-visuals";
import { formatCtr } from "./report-grid";

describe("Phase 8.3 Workbook CTR accuracy & export helpers", () => {
  it("formats Workbook CTR to true 2-decimal precision without intermediate 0.1% rounding", () => {
    // Owner's exact dataset: (516 + 9341) / 39842 = 0.2474022388...
    expect(formatCtr(9857 / 39842)).toBe("24.74%");
    expect(formatCtr(0.43846)).toBe("43.85%");
    expect(formatCtr(0)).toBe("0.00%");
    expect(formatCtr(null)).toBe("—");
    expect(formatCtr(Number.NaN)).toBe("—");
    expect(formatCtr(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("reconciles Combined Demo dataset accurately to 7 notifications, 45,242 delivered, 516 clicked, 1.30%, and 24.74%", () => {
    const provisional = buildDemoAutomaticReport("2026-12", "combined");
    const reviewPairs = provisional.rows
      .filter((r) => r.source === "manual" && r.dedupeStatus === "needs_review")
      .map((m) => ({
        manualRowId: m.rowId.replace(/^manual:/, ""),
        campaignId: m.duplicateCandidates[0]!.otherRowId.replace(/^webpushr:/, ""),
        providerCampaignId: "DEMO-X",
        action: "link_records" as const,
      }));

    expect(reviewPairs).toHaveLength(3);
    const reconciled = buildDemoAutomaticReport("2026-12", "combined", reviewPairs);
    expect(reconciled.summary.hasUnresolvedDuplicates).toBe(false);
    expect(reconciled.summary.totalRows).toBe(7);
    expect(reconciled.summary.totals.delivered).toBe(45242);
    expect(reconciled.summary.totals.clicked).toBe(516);
    expect(reconciled.summary.totals.closed).toBe(9341);
    expect(reconciled.summary.deliveryCtr?.toFixed(2)).toBe("1.30");
    expect(formatCtr(reconciled.summary.workbookCtr)).toBe("24.74%");

    const calc = calculatePushReport(reconciled.legacyRows, "2026-12");
    expect(calc.top.map((t) => [t.name, t.clicked])).toEqual([
      ["Winter Maintenance Tips", 142],
      ["Product Showcase Spotlight", 118],
      ["Year-End Promo Launch", 95],
    ]);
    expect(calc.top.reduce((s, r) => s + r.clicked, 0)).toBe(355);
    // Zero-click is valid worst performer; null-click campaign ("Weekend Guide Highlights") is excluded.
    expect(calc.bottom.map((b) => [b.name, b.clicked])).toEqual([
      ["Zero-Click Announcement", 0],
      ["Linked Record Example", 77],
      ["Historical Expired Image Post", 84],
    ]);
    expect(calc.bottom.reduce((s, r) => s + r.clicked, 0)).toBe(161);
  });

  it("handles edge cases: all zero clicks, zero denominator, single campaign, and non-duplicated PNG demo disclosure", () => {
    const zeroCalc = calculatePushReport(
      [
        { id: "z1", cells: { name: "Zero A", delivered: "100", clicked: "0", closed: "0" } },
        { id: "z2", cells: { name: "Zero B", delivered: "0", clicked: "0", closed: "0" } },
      ],
      "2026-12",
    );
    expect(zeroCalc.totals.clicked).toBe(0);
    expect(zeroCalc.top.map((r) => r.id)).toEqual(["z1", "z2"]);
    expect(zeroCalc.bottom.map((r) => r.id)).toEqual(["z1", "z2"]);

    const singleCalc = calculatePushReport(
      [{ id: "s1", cells: { name: "Only Campaign", delivered: "0", clicked: "5", closed: "2" } }],
      "2026-12",
    );
    expect(singleCalc.ctr).toBeNull(); // Zero denominator never produces Infinity/NaN.
    expect(singleCalc.top).toHaveLength(1);
    expect(singleCalc.bottom).toHaveLength(1);

    // Visual PNG footer omits duplicate DEMO text because the header already renders the DEMO DATA pill.
    const pngLines = buildDisclosureLines(
      { isDemo: true, partialNotes: ["Delivery CTR 6/7"], staleCount: 1 },
      { includeDemoText: false },
    );
    expect(pngLines.some((l) => l.includes("DEMO DATA"))).toBe(false);
    expect(pngLines.join(" ")).toContain("Coverage: Delivery CTR 6/7.");
  });

  it("generates Monthly Summary, Performance Highlights, and formula-safe Spreadsheet TSV", () => {
    const snapshot: ReportExportSnapshot = {
      period: "2026-12",
      source: "combined",
      sourceLabel: "Combined",
      websiteContext: "FynFlow Demo",
      notifications: 7,
      deliveredLabel: "45,242",
      clickedLabel: "516",
      deliveryCtrLabel: "1.30%",
      workbookCtrLabel: "24.74%",
      partialNotes: ["Workbook CTR covers 6 of 7 notifications"],
      staleCount: 1,
      isDemo: true,
      complete: true,
      hasUnresolvedDuplicates: false,
      top: [
        { id: "1", name: "Winter Maintenance Tips", clicked: 142 },
        { id: "2", name: "Product Showcase Spotlight", clicked: 118 },
        { id: "3", name: "Year-End Promo Launch", clicked: 95 },
      ],
      bottom: [
        { id: "4", name: "Zero-Click Announcement", clicked: 0 },
        { id: "5", name: "Linked Record Example", clicked: 77 },
        { id: "6", name: "Historical Expired Image Post", clicked: 84 },
      ],
      spreadsheetLines: [
        ["Push Notification Report", "2026-12"],
        ["=SUM(A1:A2)", "516"],
      ],
    };

    const monthly = buildMonthlySummaryText(snapshot);
    expect(monthly).toContain("Push Notification Performance\nDecember 2026");
    expect(monthly).toContain("Total Notifications: 7");
    expect(monthly).toContain("Total Delivered: 45,242");
    expect(monthly).toContain("Total Clicked: 516");
    expect(monthly).toContain("Delivery CTR: 1.30%");
    expect(monthly).toContain("Workbook CTR: 24.74%");
    expect(monthly).toContain("1. Winter Maintenance Tips — 142 clicks");
    expect(monthly).toContain("1. Zero-Click Announcement — 0 clicks");
    expect(monthly).toContain("Coverage: Workbook CTR covers 6 of 7 notifications.");
    expect(monthly).toContain("Showing previously synced data for 1 notification.");
    expect(monthly).toContain("DEMO DATA");

    const highlights = buildHighlightsSummaryText(snapshot);
    expect(highlights).toContain("Push Notification Highlights");
    expect(highlights).not.toContain("Total Delivered:");

    const tsv = buildSpreadsheetSummaryTsv(snapshot);
    expect(tsv).toContain("'=SUM(A1:A2)\t516");
  });

  it("blocks final export when incomplete or unresolved duplicates exist and produces dynamic filenames", () => {
    expect(
      getExportBlockReason({ complete: false, hasUnresolvedDuplicates: false }),
    ).toContain("incomplete");
    expect(
      getExportBlockReason({ complete: true, hasUnresolvedDuplicates: true }),
    ).toContain("duplicates");
    expect(
      getExportBlockReason({ complete: true, hasUnresolvedDuplicates: false }),
    ).toBeNull();

    expect(getExportVisualFilename("2026-12", "overview")).toBe(
      "push-notification-2026-12-overview.png",
    );
    expect(getExportVisualFilename("2026-12", "top-3")).toBe(
      "push-notification-2026-12-top-3.png",
    );
    expect(getExportVisualFilename("2026-12", "bottom-3")).toBe(
      "push-notification-2026-12-bottom-3.png",
    );
    expect(getExportVisualFilename("2026-12", "highlights")).toBe(
      "push-notification-2026-12-highlights.png",
    );
    expect(getExportVisualFilename("2026-12", "full-report")).toBe(
      "push-notification-2026-12-full-report.png",
    );
  });

  it("formats short dates and signed reconciliation deltas safely without inventing missing values", () => {
    expect(formatShortDateLabel("2026-12-16")).toBe("16 Dec 2026");
    expect(formatShortDateLabel(null)).toBe("—");
    expect(formatSignedCountDelta(7650, 7672)).toBe("+22");
    expect(formatSignedCountDelta(120, 115)).toBe("-5");
    expect(formatSignedCountDelta(100, 100)).toBe("0");
    expect(formatSignedCountDelta(null, 100)).toBeNull();
    expect(formatSignedCountDelta(100, null)).toBeNull();

    expect(formatSignedPpDelta(1.18, 1.3)).toBe("+0.12 pp");
    expect(formatSignedPpDelta(25.09, 24.74)).toBe("-0.35 pp");
    expect(formatSignedPpDelta(1.3, 1.3)).toBe("0.00 pp");
    expect(formatSignedPpDelta(null, 1.3)).toBeNull();
  });

  it("handles empty canvas, null blob, timeout, and valid blob safely in canvasToPngBlob", async () => {
    const emptyCanvas = { width: 0, height: 0 } as unknown as HTMLCanvasElement;
    await expect(canvasToPngBlob(emptyCanvas, 50)).rejects.toThrow(/empty canvas/i);

    const origWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
    });
    try {
      const nullBlobCanvas = {
        width: 100,
        height: 100,
        toBlob(cb: (b: Blob | null) => void) {
          cb(null);
        },
      } as unknown as HTMLCanvasElement;
      await expect(canvasToPngBlob(nullBlobCanvas, 50)).rejects.toThrow(/empty output/i);

      const hangCanvas = {
        width: 100,
        height: 100,
        toBlob() {
          // Never calls callback
        },
      } as unknown as HTMLCanvasElement;
      await expect(canvasToPngBlob(hangCanvas, 30)).rejects.toThrow(/timed out/i);

      const goodBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], {
        type: "image/png",
      });
      const okCanvas = {
        width: 100,
        height: 100,
        toBlob(cb: (b: Blob | null) => void) {
          cb(goodBlob);
        },
      } as unknown as HTMLCanvasElement;
      const result = await canvasToPngBlob(okCanvas, 100);
      expect(result.size).toBe(4);
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: origWindow,
        configurable: true,
      });
    }
  });
});
