import { z } from "zod";
import type { CampaignEligibilityResult } from "../campaigns/eligibility";
import type { PushCampaign } from "../campaigns/model";

export const BATCH_STATUSES = [
  "pending_confirmation",
  "queued",
  "running",
  "paused",
  "completed",
  "partial",
  "failed",
  "cancelled",
] as const;

export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const BATCH_ITEM_STATUSES = [
  "pending",
  "processing",
  "scheduled",
  "blocked",
  "failed",
  "unknown",
  "cancelled",
] as const;

export type BatchItemStatus = (typeof BATCH_ITEM_STATUSES)[number];

export const MAX_BULK_BATCH_SIZE = 100;
export const WEBPUSHR_MIN_RATE_INTERVAL_MS = 1100;
export const DEFAULT_BATCH_LEASE_SECONDS = 60;
export const DEFAULT_BATCH_TIME_BUDGET_MS = 20_000;
export const DEFAULT_BATCH_MAX_ITEMS_PER_STEP = 10;

export const SIMULATION_MODES = [
  "actual_schedule",
  "historical_simulation",
] as const;

export type SimulationMode = (typeof SIMULATION_MODES)[number];

export interface SimulatedPayloadPreview {
  campaignId: string;
  campaignName: string;
  plannedAt: string;
  timezone: string;
  audience: PushCampaign["audience"];
  imageAssetId: string | null;
  imageLabel: string | null;
  sourceApprovalStatus: PushCampaign["sourceApprovalStatus"] | null;
  reviewStatus: PushCampaign["reviewStatus"] | null;
  imageReviewStatus: PushCampaign["imageReviewStatus"] | null;
  /** Clearly separates local eligibility validation from live provider acceptance. */
  validationSource: "local_eligibility";
  providerAccepted: boolean;
  /** Safe payload preview — NEVER contains API keys, tokens, or storage credentials. */
  payload: {
    name: string;
    title: string;
    message: string;
    target_url: string;
    image?: string;
    send_at: string;
  } | null;
  blockedReason: string | null;
}

/**
 * Computes a deterministic virtual clock timestamp for historical simulation:
 * 24 hours before the earliest valid campaign planned timestamp.
 */
export function resolveHistoricalSimulatedNowMs(
  campaigns: readonly Pick<PushCampaign, "plannedAt">[],
  fallbackNowMs = Date.now(),
): number {
  const times = campaigns
    .map((c) => Date.parse(c.plannedAt))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (times.length === 0) return fallbackNowMs;
  return times[0]! - 24 * 60 * 60 * 1000;
}

export function isWebpushrBulkDeliveryEnabled(): boolean {
  return (
    process.env.WEBPUSHR_DELIVERY_ENABLED === "true" &&
    process.env.WEBPUSHR_BULK_DELIVERY_ENABLED === "true"
  );
}

export interface BulkPreflightItem {
  campaignId: string;
  campaignName: string;
  plannedAt: string;
  timezone: string;
  revision: string;
  status: PushCampaign["status"];
  eligible: boolean;
  classification: "eligible" | "warning" | "needs_review" | "blocked" | "duplicate";
  eligibility: CampaignEligibilityResult;
  duplicateWarnings: {
    campaignId: string;
    campaignName: string;
    source: "batch" | "workspace";
  }[];
  hasActiveAttempt: boolean;
  hasActiveBatchReservation: boolean;
}

export interface BulkPreflightSummary {
  totalSelected: number;
  uniqueCampaigns: number;
  duplicateSelectionsRemoved: number;
  eligible: number;
  warning: number;
  blocked: number;
  duplicate: number;
  needsReview: number;
  estimatedDurationMs: number;
}

export interface BulkPreflightResult {
  deliveryEnabled: boolean;
  bulkDeliveryEnabled: boolean;
  connected: boolean;
  websiteName: string | null;
  websiteUrl: string | null;
  connectionFingerprint: string | null;
  connectionConsistent: boolean;
  items: BulkPreflightItem[];
  summary: BulkPreflightSummary;
}

export interface ScheduleBatchRecord {
  id: string;
  workspaceId: string;
  operationId: string;
  createdBy: string | null;
  confirmedBy: string | null;
  connectionFingerprint: string | null;
  status: BatchStatus;
  pauseReason: string | null;
  totalCount: number;
  eligibleCount: number;
  scheduledCount: number;
  failedCount: number;
  blockedCount: number;
  unknownCount: number;
  cancelledCount: number;
  createdAt: string;
  confirmedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  revision: string;
}

export interface ScheduleBatchItemRecord {
  id: string;
  batchId: string;
  workspaceId: string;
  campaignId: string;
  campaignRevision: string;
  operationId: string;
  position: number;
  plannedAt: string;
  status: BatchItemStatus;
  submissionStarted: boolean;
  attemptId: string | null;
  providerCampaignId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  attemptCount: number;
  claimedAt: string | null;
  claimedBy: string | null;
  leaseExpiresAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface BatchDetailResponse {
  batch: ScheduleBatchRecord;
  items: ScheduleBatchItemRecord[];
  /** True when queued/pending items remain and caller must invoke POST .../process again. */
  hasMore: boolean;
  executionModel: "bounded_serverless_resume";
  simulation?: boolean;
  simulationMode?: SimulationMode;
  simulatedClockIso?: string | null;
  banner?: string;
  payloadPreviews?: SimulatedPayloadPreview[];
}

export interface BatchCounters {
  totalCount: number;
  pendingCount: number;
  processingCount: number;
  scheduledCount: number;
  failedCount: number;
  blockedCount: number;
  unknownCount: number;
  cancelledCount: number;
}

export function computeBatchCounters(
  items: readonly Pick<ScheduleBatchItemRecord, "status">[],
): BatchCounters {
  const counters: BatchCounters = {
    totalCount: items.length,
    pendingCount: 0,
    processingCount: 0,
    scheduledCount: 0,
    failedCount: 0,
    blockedCount: 0,
    unknownCount: 0,
    cancelledCount: 0,
  };
  for (const item of items) {
    switch (item.status) {
      case "pending":
        counters.pendingCount += 1;
        break;
      case "processing":
        counters.processingCount += 1;
        break;
      case "scheduled":
        counters.scheduledCount += 1;
        break;
      case "failed":
        counters.failedCount += 1;
        break;
      case "blocked":
        counters.blockedCount += 1;
        break;
      case "unknown":
        counters.unknownCount += 1;
        break;
      case "cancelled":
        counters.cancelledCount += 1;
        break;
    }
  }
  return counters;
}

/**
 * Derives terminal batch status once no pending or processing items remain.
 * `completed` means every targeted scheduling request was accepted by the provider,
 * NOT that notifications were already delivered to subscribers.
 */
export function deriveBatchStatus(
  currentStatus: BatchStatus,
  counters: BatchCounters,
): BatchStatus {
  if (
    currentStatus !== "queued" &&
    currentStatus !== "running" &&
    currentStatus !== "paused"
  ) {
    return currentStatus;
  }
  if (counters.pendingCount > 0 || counters.processingCount > 0) {
    return currentStatus;
  }
  if (
    counters.scheduledCount > 0 &&
    counters.failedCount === 0 &&
    counters.blockedCount === 0 &&
    counters.unknownCount === 0 &&
    counters.cancelledCount === 0
  ) {
    return "completed";
  }
  if (counters.scheduledCount > 0 || counters.unknownCount > 0) {
    return "partial";
  }
  if (
    counters.cancelledCount > 0 &&
    counters.failedCount === 0 &&
    counters.blockedCount === 0
  ) {
    return "cancelled";
  }
  return "failed";
}

/**
 * Estimates sequential processing duration based on rate-limit spacing plus
 * conservative per-request network overhead. Never a guaranteed SLA.
 */
export function estimateBatchDurationMs(
  eligibleCount: number,
  minIntervalMs = WEBPUSHR_MIN_RATE_INTERVAL_MS,
): number {
  if (eligibleCount <= 0) return 0;
  const overheadPerItemMs = 400;
  return (
    eligibleCount * overheadPerItemMs +
    Math.max(0, eligibleCount - 1) * minIntervalMs
  );
}

const batchSelectionItemSchema = z
  .object({
    campaignId: z.string().uuid(),
    expectedRevision: z.string().uuid(),
  })
  .strict();

export const batchPreflightSchema = z
  .object({
    items: z
      .array(batchSelectionItemSchema)
      .min(1, "Select at least one campaign.")
      .max(MAX_BULK_BATCH_SIZE, `Maximum ${MAX_BULK_BATCH_SIZE} campaigns per batch.`),
    connectionFingerprint: z.string().min(8).max(128).optional(),
  })
  .strict();

export const createBatchSchema = z
  .object({
    operationId: z.string().uuid("Invalid batch operation identifier."),
    items: z
      .array(batchSelectionItemSchema)
      .min(1, "Select at least one campaign.")
      .max(MAX_BULK_BATCH_SIZE, `Maximum ${MAX_BULK_BATCH_SIZE} campaigns per batch.`),
    connectionFingerprint: z.string().min(8).max(128).optional(),
  })
  .strict();

export const confirmBatchSchema = z
  .object({
    confirmed: z.literal(true, {
      errorMap: () => ({
        message:
          "Confirm that you have reviewed the target website, audience, approvals, and schedules for all eligible campaigns.",
      }),
    }),
    connectionFingerprint: z.string().min(8).max(128).optional(),
  })
  .strict();

export const processBatchSchema = z
  .object({
    maxItems: z.number().int().min(1).max(25).optional(),
    workerId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const pauseBatchSchema = z
  .object({
    reason: z.string().trim().max(240).optional(),
  })
  .strict();

export const retryBatchSchema = z
  .object({
    itemIds: z.array(z.string().uuid()).max(MAX_BULK_BATCH_SIZE).optional(),
  })
  .strict();
