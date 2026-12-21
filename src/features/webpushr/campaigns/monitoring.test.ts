import { describe, expect, it } from "vitest";
import { buildDemoMonitoringRows } from "./monitoring-demo";
import {
  canManualSyncRow,
  computeCampaignCtr,
  computeMonitoringSummary,
  formatCtrPct,
  formatMetricCount,
  isDemoCampaignId,
  type MonitoringRow,
} from "./monitoring-model";
import type { PushCampaign } from "./model";
import type { CampaignDeliveryStatsRecord } from "./status-sync-model";

function makeRow(
  id: string,
  status: PushCampaign["status"],
  delivered: number | null,
  clicked: number | null,
  overrides: Partial<MonitoringRow> = {},
): MonitoringRow {
  const stats: CampaignDeliveryStatsRecord | null =
    delivered === null && clicked === null && !overrides.stats
      ? null
      : {
          id: `st-${id}`,
          workspaceId: "default",
          campaignId: id,
          providerCampaignId: "100",
          connectionFingerprint: "fp",
          providerStatus: status === "sent" ? "Sent" : null,
          normalizedProviderStatus: status === "sent" ? "sent" : "unknown",
          totalAttempts: null,
          successfullySent: null,
          failedToSend: null,
          delivered,
          clicked,
          closed: null,
          lastSuccessfulSyncAt: "2026-12-20T05:00:00.000Z",
          lastAttemptedSyncAt: "2026-12-20T05:00:00.000Z",
          lastSyncErrorCode: null,
          lastSyncErrorMessage: null,
          consecutiveFailures: 0,
          createdAt: "2026-12-20T05:00:00.000Z",
          updatedAt: "2026-12-20T05:00:00.000Z",
        };
  return {
    campaign: {
      id,
      campaignName: `Camp ${id}`,
      notificationTitle: `Camp ${id}`,
      notificationMessage: "Body",
      targetUrl: "https://example.com",
      plannedAt: "2026-12-20T04:00:00.000Z",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      status,
      providerCampaignId: "100",
      createdBy: null,
      createdByName: null,
      updatedBy: null,
      updatedByName: null,
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
      revision: "rev-1",
    },
    syncView: null,
    stats,
    syncStatus: stats ? "synced" : "never_synced",
    eligible: true,
    ctr: computeCampaignCtr(delivered, clicked),
    ...overrides,
  };
}

describe("Phase 7.2 Campaign Monitoring helpers & demo isolation", () => {
  it("formats nullable metrics distinctly from genuine zero values", () => {
    expect(formatMetricCount(null)).toBe("—");
    expect(formatMetricCount(undefined)).toBe("—");
    expect(formatMetricCount(0)).toBe("0");
    expect(formatMetricCount(11528)).toBe("11,528");

    expect(formatCtrPct(null)).toBe("—");
    expect(formatCtrPct(0)).toBe("0.00%");
    expect(formatCtrPct(1.238)).toBe("1.24%");
  });

  it("computes Delivery CTR as SUM(clicked)/SUM(delivered)*100 (never averaging individual CTRs)", () => {
    // Row 1: 10/100 = 10%
    // Row 2: 10/1000 = 1%
    // Average of percentages would be 5.50% (WRONG).
    // Weighted aggregate = 20 / 1100 * 100 = 1.8181...% (CORRECT).
    const rows = [
      makeRow("1", "sent", 100, 10),
      makeRow("2", "sent", 1000, 10),
      makeRow("3", "sent", 500, null), // Partial metric: excluded from CTR pair, included in delivered total!
      makeRow("4", "scheduled", null, null), // Missing metrics
    ];
    const summary = computeMonitoringSummary(rows);
    expect(summary.totalCampaigns).toBe(4);
    expect(summary.scheduledCount).toBe(1);
    expect(summary.sentCount).toBe(3);
    expect(summary.totalDelivered).toBe(1600);
    expect(summary.totalClicked).toBe(20);
    expect(summary.deliveredCampaignCount).toBe(3);
    expect(summary.clickedCampaignCount).toBe(2);
    expect(summary.ctrCampaignCount).toBe(2);
    expect(summary.partialDelivered).toBe(true);
    expect(summary.partialClicked).toBe(true);
    expect(summary.partialCtr).toBe(true);
    expect(summary.deliveryCtr).toBeCloseTo((20 / 1100) * 100, 6);
  });

  it("returns null CTR on zero denominator or missing pairs", () => {
    expect(computeCampaignCtr(0, 0)).toBeNull();
    expect(computeCampaignCtr(0, 5)).toBeNull();
    expect(computeCampaignCtr(null, 5)).toBeNull();
    expect(computeCampaignCtr(100, null)).toBeNull();
    expect(computeCampaignCtr(100, 0)).toBe(0);

    const summary = computeMonitoringSummary([makeRow("1", "sent", 0, 0)]);
    expect(summary.totalDelivered).toBe(0);
    expect(summary.totalClicked).toBe(0);
    expect(summary.deliveryCtr).toBeNull();
  });

  it("enforces permissions, disabled sync flag, local mode, and demo isolation on manual sync", () => {
    const realRow = makeRow("real-1", "sent", 100, 5);
    expect(
      canManualSyncRow(realRow, {
        canEdit: true,
        syncEnabled: true,
        local: false,
        demoMode: false,
      }),
    ).toBe(true);
    expect(
      canManualSyncRow(realRow, {
        canEdit: false, // Viewer
        syncEnabled: true,
        local: false,
        demoMode: false,
      }),
    ).toBe(false);
    expect(
      canManualSyncRow(realRow, {
        canEdit: true,
        syncEnabled: false, // Flag off
        local: false,
        demoMode: false,
      }),
    ).toBe(false);
    expect(
      canManualSyncRow(realRow, {
        canEdit: true,
        syncEnabled: true,
        local: true, // Local dev
        demoMode: false,
      }),
    ).toBe(false);

    const demoRows = buildDemoMonitoringRows("2026-12");
    expect(demoRows).toHaveLength(16);
    expect(demoRows.every((r) => isDemoCampaignId(r.campaign.id))).toBe(true);
    expect(
      demoRows.every(
        (r) =>
          !canManualSyncRow(r, {
            canEdit: true,
            syncEnabled: true,
            local: false,
            demoMode: false,
          }),
      ),
    ).toBe(true);
    // Demo covers sync error WITH preserved cached metrics, genuine zero clicks, and missing image.
    const errWithCache = demoRows.find((r) => r.syncStatus === "error");
    expect(errWithCache?.stats?.delivered).toBeGreaterThan(0);
    expect(demoRows.some((r) => r.stats?.clicked === 0)).toBe(true);
    expect(demoRows.some((r) => r.stats?.delivered !== null && r.stats?.clicked === null)).toBe(true);
    expect(demoRows.some((r) => r.stats === null && r.syncStatus === "never_synced")).toBe(true);
    expect(demoRows.some((r) => r.campaign.status === "failed")).toBe(true);
  });
});
