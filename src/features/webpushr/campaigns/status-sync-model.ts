import { z } from "zod";
import type { CampaignStatus } from "./model";

export const WEBPUSHR_STATUS_SYNC_FLAG = "WEBPUSHR_STATUS_SYNC_ENABLED";
export const WEBPUSHR_AUTO_SYNC_FLAG = "WEBPUSHR_AUTO_SYNC_ENABLED";
export const WEBPUSHR_STATUS_MIN_INTERVAL_MS = 1100;
export const MAX_STATUS_SYNC_BATCH_SIZE = 20;
export const DEFAULT_STATUS_SYNC_TIME_BUDGET_MS = 20_000;
export const MAX_STATUS_SYNC_TIME_BUDGET_MS = 25_000;

export const PROVIDER_CAMPAIGN_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Independent read-only feature flag for Webpushr campaign status sync.
 * Intentionally separate from WEBPUSHR_DELIVERY_ENABLED and WEBPUSHR_BULK_DELIVERY_ENABLED.
 */
export function isWebpushrStatusSyncEnabled(): boolean {
  return process.env.WEBPUSHR_STATUS_SYNC_ENABLED === "true";
}

/**
 * Automatic background status sync flag (requires BOTH status sync AND auto sync true).
 */
export function isWebpushrAutoSyncEnabled(): boolean {
  return (
    isWebpushrStatusSyncEnabled() &&
    process.env.WEBPUSHR_AUTO_SYNC_ENABLED === "true"
  );
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface AutoSyncEligibilityResult {
  eligible: boolean;
  priority: number;
  needsManualReview: boolean;
  reason: string;
}

/**
 * Deterministic daily automatic synchronization policy (target: 23:00 WIB / 16:00 UTC).
 * - Draft / Cancelled / Schedule Unknown / Failed / SIM-* / connection mismatch -> Skip
 * - Scheduled before plannedAt -> Skip
 * - Scheduled after plannedAt -> Daily (with failure backoff & manual review flag after repeated checks)
 * - Sent age 0–7 days -> Daily (anchored on deliveredAt ?? firstObservedSentAt, NEVER plannedAt)
 * - Sent age 8–30 days -> Every 3 days
 * - Sent age > 30 days -> Manual only
 * - Sent without anchor -> Daily (to observe valid provider Sent status)
 */
export function evaluateAutoSyncEligibility(
  campaign: {
    status: CampaignStatus;
    providerCampaignId?: string | null;
    plannedAt: string;
    deliveredAt?: string | null;
    firstObservedSentAt?: string | null;
  },
  stats: Pick<
    CampaignDeliveryStatsRecord,
    "connectionFingerprint" | "lastSuccessfulSyncAt" | "lastAttemptedSyncAt" | "consecutiveFailures"
  > | null,
  opts: {
    connectionFingerprint: string | null;
    nowMs: number;
  },
): AutoSyncEligibilityResult {
  if (campaign.status === "draft") {
    return { eligible: false, priority: 99, needsManualReview: false, reason: "Draft campaign." };
  }
  if (campaign.status === "cancelled") {
    return { eligible: false, priority: 99, needsManualReview: false, reason: "Cancelled campaign." };
  }
  if (campaign.status === "failed") {
    return { eligible: false, priority: 99, needsManualReview: false, reason: "Failed campaigns are manual sync only." };
  }
  if (campaign.status === "scheduling" || campaign.status === "schedule_unknown") {
    return { eligible: false, priority: 99, needsManualReview: true, reason: "Requires manual scheduling reconciliation." };
  }
  if (!isValidProviderCampaignId(campaign.providerCampaignId)) {
    return { eligible: false, priority: 99, needsManualReview: false, reason: "Missing, invalid, or simulated provider ID." };
  }
  if (!opts.connectionFingerprint) {
    return { eligible: false, priority: 99, needsManualReview: false, reason: "Webpushr is not connected." };
  }
  if (stats && stats.connectionFingerprint !== opts.connectionFingerprint) {
    return { eligible: false, priority: 99, needsManualReview: true, reason: "Connection fingerprint mismatch." };
  }

  // Failure backoff based on lastAttemptedSyncAt & consecutiveFailures (6h -> 12h -> 24h cap).
  const failures = stats?.consecutiveFailures ?? 0;
  const lastAttemptMs = stats?.lastAttemptedSyncAt
    ? Date.parse(stats.lastAttemptedSyncAt)
    : null;
  if (failures > 0 && lastAttemptMs !== null && Number.isFinite(lastAttemptMs)) {
    const backoffHours = failures === 1 ? 6 : failures === 2 ? 12 : 24;
    if (opts.nowMs - lastAttemptMs < backoffHours * HOUR_MS) {
      return {
        eligible: false,
        priority: 99,
        needsManualReview: failures >= 5,
        reason: `Failure backoff (${backoffHours}h cooldown).`,
      };
    }
  }

  const lastSuccessMs = stats?.lastSuccessfulSyncAt
    ? Date.parse(stats.lastSuccessfulSyncAt)
    : null;

  if (campaign.status === "scheduled") {
    const plannedMs = Date.parse(campaign.plannedAt);
    if (!Number.isFinite(plannedMs) || opts.nowMs < plannedMs) {
      return {
        eligible: false,
        priority: 99,
        needsManualReview: false,
        reason: "Scheduled campaign is before planned delivery time.",
      };
    }
    // Check if stuck in Scheduled after prolonged checks (7+ days past plannedAt or 5+ failures).
    const overdueDays = (opts.nowMs - plannedMs) / DAY_MS;
    const needsManualReview = overdueDays >= 7 || failures >= 5;
    if (lastSuccessMs !== null && Number.isFinite(lastSuccessMs)) {
      const minIntervalMs = overdueDays >= 7 ? 3 * DAY_MS : 18 * HOUR_MS;
      if (opts.nowMs - lastSuccessMs < minIntervalMs) {
        return {
          eligible: false,
          priority: 99,
          needsManualReview,
          reason: "Recently checked; waiting for next interval.",
        };
      }
    }
    return {
      eligible: true,
      priority: lastSuccessMs === null ? 0 : 1,
      needsManualReview,
      reason: needsManualReview
        ? "Overdue Scheduled campaign — manual review recommended."
        : "Scheduled past planned time; eligible for daily sync.",
    };
  }

  // Sent campaign: age anchored strictly on deliveredAt ?? firstObservedSentAt (NEVER plannedAt).
  const anchorRaw = campaign.deliveredAt ?? campaign.firstObservedSentAt ?? null;
  const anchorMs = anchorRaw ? Date.parse(anchorRaw) : null;

  if (anchorMs === null || !Number.isFinite(anchorMs)) {
    if (lastSuccessMs !== null && Number.isFinite(lastSuccessMs) && opts.nowMs - lastSuccessMs < 18 * HOUR_MS) {
      return {
        eligible: false,
        priority: 99,
        needsManualReview: false,
        reason: "Synced recently; awaiting observation anchor.",
      };
    }
    return {
      eligible: true,
      priority: lastSuccessMs === null ? 0 : 2,
      needsManualReview: false,
      reason: "Sent campaign without anchor timestamp; eligible for daily sync.",
    };
  }

  const ageDays = Math.max(0, (opts.nowMs - anchorMs) / DAY_MS);
  if (ageDays > 30) {
    return {
      eligible: false,
      priority: 99,
      needsManualReview: false,
      reason: "Sent more than 30 days ago (manual sync only).",
    };
  }

  // Age 0–7 days: daily (18h guard avoids skipping slightly jittered daily runs).
  // Age 8–30 days: every 3 days (66h guard for jitter tolerance).
  const requiredIntervalMs = ageDays <= 7 ? 18 * HOUR_MS : 66 * HOUR_MS;
  if (
    lastSuccessMs !== null &&
    Number.isFinite(lastSuccessMs) &&
    opts.nowMs - lastSuccessMs < requiredIntervalMs
  ) {
    return {
      eligible: false,
      priority: 99,
      needsManualReview: false,
      reason:
        ageDays <= 7
          ? "Sent 0–7 days ago; already synced today."
          : "Sent 8–30 days ago; waiting for 3-day interval.",
    };
  }

  return {
    eligible: true,
    priority: lastSuccessMs === null ? 0 : ageDays <= 7 ? 2 : 3,
    needsManualReview: false,
    reason:
      ageDays <= 7
        ? "Sent 0–7 days ago; eligible for daily sync."
        : "Sent 8–30 days ago; eligible for 3-day sync.",
  };
}

export function isValidProviderCampaignId(id: string | null | undefined): id is string {
  if (!id) return false;
  const trimmed = id.trim();
  if (!PROVIDER_CAMPAIGN_ID_REGEX.test(trimmed)) return false;
  // Synthetic offline simulation IDs must never be sent to the provider.
  if (/^SIM-/i.test(trimmed)) return false;
  return true;
}

export type NormalizedProviderStatus = "sent" | "unknown";

/**
 * Conservative mapping strictly limited to documented Webpushr status values.
 * Only exact case-insensitive "Sent" maps to "sent"; any undocumented value
 * maps to "unknown" and must never alter the existing FynFlow campaign status.
 */
export function mapProviderCampaignStatus(
  rawStatus: string | null | undefined,
): NormalizedProviderStatus {
  if (typeof rawStatus !== "string") return "unknown";
  if (rawStatus.trim().toLowerCase() === "sent") return "sent";
  return "unknown";
}

/**
 * Parses a non-negative integer metric from a provider JSON value.
 * - `undefined` / `null` / `""` -> `null` (preserves missing metrics without coercing to 0)
 * - integer number or digit-only string -> safe integer
 * - negative, decimal, non-numeric, NaN, or unsafe integer -> `"invalid"`
 */
export function parseProviderMetricValue(value: unknown): number | null | "invalid" {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return "invalid";
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    if (!/^\d+$/.test(trimmed)) return "invalid";
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0) return "invalid";
    return parsed;
  }
  return "invalid";
}

export type SyncState =
  | "never_synced"
  | "synced"
  | "error"
  | "connection_mismatch"
  | "not_eligible";

export type StatusSyncErrorCode =
  | "auth_failed"
  | "rate_limited"
  | "invalid_campaign_id"
  | "campaign_id_mismatch"
  | "invalid_response"
  | "timeout"
  | "provider_unavailable"
  | "configuration_required"
  | "connection_mismatch"
  | "not_eligible"
  | "storage_error";

export interface CampaignDeliveryStatsRecord {
  id: string;
  workspaceId: string;
  campaignId: string;
  providerCampaignId: string;
  connectionFingerprint: string;
  providerStatus: string | null;
  normalizedProviderStatus: NormalizedProviderStatus;
  totalAttempts: number | null;
  successfullySent: number | null;
  failedToSend: number | null;
  delivered: number | null;
  clicked: number | null;
  closed: number | null;
  lastSuccessfulSyncAt: string | null;
  lastAttemptedSyncAt: string | null;
  lastSyncErrorCode: StatusSyncErrorCode | null;
  lastSyncErrorMessage: string | null;
  consecutiveFailures: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Separates scheduling status, provider campaign status, and sync status explicitly.
 */
export interface CampaignStatusSyncView {
  campaignId: string;
  schedulingStatus: CampaignStatus;
  providerCampaignId: string | null;
  providerStatus: string | null;
  normalizedProviderStatus: NormalizedProviderStatus;
  syncStatus: SyncState;
  syncEnabled: boolean;
  eligible: boolean;
  eligibilityReason: string | null;
  stats: CampaignDeliveryStatsRecord | null;
}

export const singleStatusSyncSchema = z.object({}).strict().default({});

export const bulkStatusSyncSchema = z
  .object({
    campaignIds: z
      .array(z.string().uuid("Invalid campaign ID."))
      .min(1, "Select at least one campaign.")
      .max(MAX_STATUS_SYNC_BATCH_SIZE, `Maximum ${MAX_STATUS_SYNC_BATCH_SIZE} campaigns per sync.`)
      .optional(),
    maxItems: z
      .number()
      .int()
      .min(1)
      .max(MAX_STATUS_SYNC_BATCH_SIZE)
      .optional(),
    timeBudgetMs: z
      .number()
      .int()
      .min(1000)
      .max(MAX_STATUS_SYNC_TIME_BUDGET_MS)
      .optional(),
  })
  .strict();

export type BulkStatusSyncInput = z.infer<typeof bulkStatusSyncSchema>;
