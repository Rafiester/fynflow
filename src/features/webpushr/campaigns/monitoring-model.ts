import type { PushCampaign } from "./model";
import type {
  CampaignDeliveryStatsRecord,
  CampaignStatusSyncView,
  SyncState,
} from "./status-sync-model";

export interface MonitoringRow {
  campaign: PushCampaign;
  syncView: CampaignStatusSyncView | null;
  stats: CampaignDeliveryStatsRecord | null;
  syncStatus: SyncState;
  eligible: boolean;
  ctr: number | null;
  isDemo?: boolean;
  batchId?: string | null;
}

export interface MonitoringSummary {
  totalCampaigns: number;
  scheduledCount: number;
  sentCount: number;
  totalDelivered: number | null;
  totalClicked: number | null;
  /** Aggregate Delivery CTR: SUM(clicked) / SUM(delivered) * 100 over valid paired rows only. */
  deliveryCtr: number | null;
  deliveredCampaignCount: number;
  clickedCampaignCount: number;
  ctrCampaignCount: number;
  partialDelivered: boolean;
  partialClicked: boolean;
  partialCtr: boolean;
}

export const SYNC_STATUS_META: Record<
  SyncState,
  {
    label: string;
    variant: "neutral" | "success" | "warning" | "info" | "error";
    description: string;
  }
> = {
  never_synced: {
    label: "Never Synced",
    variant: "neutral",
    description: "No provider status snapshot has been fetched yet.",
  },
  synced: {
    label: "Synced",
    variant: "success",
    description: "Latest provider status snapshot fetched successfully.",
  },
  error: {
    label: "Sync Failed",
    variant: "warning",
    description:
      "The latest sync attempt failed. Last known good metrics are preserved; this is not a delivery failure.",
  },
  connection_mismatch: {
    label: "Connection Changed",
    variant: "warning",
    description:
      "Cached stats belong to a different Webpushr website connection and are paused from syncing.",
  },
  not_eligible: {
    label: "Not Eligible",
    variant: "neutral",
    description: "Campaign cannot be synced (missing or simulated provider ID, or pending reconciliation).",
  },
};

export const OPTIONAL_MONITORING_COLUMNS = [
  { id: "providerCampaignId", label: "Provider Campaign ID" },
  { id: "providerStatus", label: "Provider Status" },
  { id: "totalAttempts", label: "Total Attempts" },
  { id: "successfullySent", label: "Successfully Sent" },
  { id: "failedToSend", label: "Failed to Send" },
  { id: "closed", label: "Closed" },
  { id: "syncStatus", label: "Sync Status" },
] as const;

export type OptionalMonitoringColumnId =
  (typeof OPTIONAL_MONITORING_COLUMNS)[number]["id"];

export function isDemoCampaignId(id: string): boolean {
  return id.startsWith("demo-campaign-");
}

/**
 * Single-campaign CTR (%). Never coerces missing metrics to 0.
 * Returns null when delivered/clicked is missing or denominator is 0.
 */
export function computeCampaignCtr(
  delivered: number | null | undefined,
  clicked: number | null | undefined,
): number | null {
  if (
    delivered === null ||
    delivered === undefined ||
    clicked === null ||
    clicked === undefined
  ) {
    return null;
  }
  if (!Number.isFinite(delivered) || !Number.isFinite(clicked) || delivered <= 0 || clicked < 0) {
    return null;
  }
  return (clicked / delivered) * 100;
}

/**
 * Computes consistent monitoring KPI summary over the filtered dataset.
 * Delivery CTR is ALWAYS computed as:
 *   SUM(clicked) / SUM(delivered) * 100
 * across ONLY campaigns that have BOTH valid non-null delivered and clicked metrics
 * (never averaging individual CTR percentages).
 */
export function computeMonitoringSummary(
  rows: readonly Pick<MonitoringRow, "campaign" | "stats">[],
): MonitoringSummary {
  let scheduledCount = 0;
  let sentCount = 0;
  let deliveredSum = 0;
  let deliveredCampaignCount = 0;
  let clickedSum = 0;
  let clickedCampaignCount = 0;
  let ctrDeliveredSum = 0;
  let ctrClickedSum = 0;
  let ctrCampaignCount = 0;

  for (const row of rows) {
    if (row.campaign.status === "scheduled") scheduledCount += 1;
    if (row.campaign.status === "sent") sentCount += 1;

    const d = row.stats?.delivered;
    const c = row.stats?.clicked;
    const hasDelivered = typeof d === "number" && Number.isFinite(d) && d >= 0;
    const hasClicked = typeof c === "number" && Number.isFinite(c) && c >= 0;

    if (hasDelivered) {
      deliveredSum += d;
      deliveredCampaignCount += 1;
    }
    if (hasClicked) {
      clickedSum += c;
      clickedCampaignCount += 1;
    }
    if (hasDelivered && hasClicked) {
      ctrDeliveredSum += d;
      ctrClickedSum += c;
      ctrCampaignCount += 1;
    }
  }

  const totalCampaigns = rows.length;
  const deliveryCtr =
    ctrCampaignCount > 0 && ctrDeliveredSum > 0
      ? (ctrClickedSum / ctrDeliveredSum) * 100
      : null;

  return {
    totalCampaigns,
    scheduledCount,
    sentCount,
    totalDelivered: deliveredCampaignCount > 0 ? deliveredSum : null,
    totalClicked: clickedCampaignCount > 0 ? clickedSum : null,
    deliveryCtr,
    deliveredCampaignCount,
    clickedCampaignCount,
    ctrCampaignCount,
    partialDelivered:
      deliveredCampaignCount > 0 && deliveredCampaignCount < totalCampaigns,
    partialClicked:
      clickedCampaignCount > 0 && clickedCampaignCount < totalCampaigns,
    partialCtr: ctrCampaignCount > 0 && ctrCampaignCount < totalCampaigns,
  };
}

const intFormatter = new Intl.NumberFormat("en-US");

export function formatMetricCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return intFormatter.format(Math.trunc(value));
}

export function formatCtrPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(2)}%`;
}

export function canManualSyncRow(
  row: MonitoringRow,
  opts: { canEdit: boolean; syncEnabled: boolean; local: boolean; demoMode: boolean },
): boolean {
  if (opts.demoMode || opts.local || !opts.canEdit || !opts.syncEnabled) return false;
  if (isDemoCampaignId(row.campaign.id)) return false;
  return row.eligible;
}
