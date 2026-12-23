import { randomUUID } from "node:crypto";
import {
  computeBatchCounters,
  DEFAULT_BATCH_LEASE_SECONDS,
  DEFAULT_BATCH_MAX_ITEMS_PER_STEP,
  DEFAULT_BATCH_TIME_BUDGET_MS,
  deriveBatchStatus,
  estimateBatchDurationMs,
  isWebpushrBulkDeliveryEnabled,
  resolveHistoricalSimulatedNowMs,
  WEBPUSHR_MIN_RATE_INTERVAL_MS,
  type BatchDetailResponse,
  type BatchItemStatus,
  type BatchStatus,
  type BulkPreflightItem,
  type BulkPreflightResult,
  type BulkPreflightSummary,
  type ScheduleBatchItemRecord,
  type ScheduleBatchRecord,
  type SimulatedPayloadPreview,
  type SimulationMode,
} from "@/features/webpushr/batches/batch-model";
import { evaluateCampaignEligibility } from "@/features/webpushr/campaigns/eligibility";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  findDuplicateCampaignWarnings,
  isWebpushrDeliveryEnabled,
  WEBPUSHR_DEFAULT_BUFFER_MINUTES,
} from "@/features/webpushr/campaigns/scheduling-model";
import type { WebpushrCredentials } from "@/features/webpushr/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { checkAssetExists } from "./assets/storage";
import { readPublicAssetBaseUrl } from "./assets/validation";
import { getHostedCampaign, listHostedCampaigns } from "./campaigns";
import type { WebpushrSendAllPayload } from "./client";
import { computeCampaignContentFingerprint } from "./content-fingerprint";
import { WebpushrError } from "./errors";
import {
  buildWebpushrSendAllPayload,
  scheduleSingleCampaign,
  type ScheduleSingleCampaignResult,
} from "./scheduling";
import { resolveOperationalWebpushrConnection } from "./website-isolation";

const WORKSPACE_ID = "default";
const BATCHES_TABLE = "webpushr_schedule_batches";
const ITEMS_TABLE = "webpushr_schedule_batch_items";
const ATTEMPTS_TABLE = "webpushr_campaign_schedule_attempts";

const SYSTEMIC_ERROR_CODES = new Set([
  "auth_failed",
  "authentication_failure",
  "configuration_required",
  "storage_error",
  "rate_limited",
]);

export interface BatchSelectionItem {
  campaignId: string;
  expectedRevision: string;
}

export interface BulkScheduleConnection {
  connected: boolean;
  websiteName: string | null;
  websiteUrl: string | null;
  connectionFingerprint: string | null;
  credentials: WebpushrCredentials | null;
}

export interface BulkScheduleStore {
  findBatchByOperationId(operationId: string): Promise<ScheduleBatchRecord | null>;
  getBatch(batchId: string): Promise<ScheduleBatchRecord | null>;
  listBatches(opts: {
    limit: number;
    offset: number;
    activeOnly?: boolean;
  }): Promise<{ batches: ScheduleBatchRecord[]; total: number }>;
  listBatchItems(batchId: string): Promise<ScheduleBatchItemRecord[]>;
  findActiveReservations(
    campaignIds: readonly string[],
    excludeBatchId?: string,
  ): Promise<Set<string>>;
  createBatchWithItems(input: {
    operationId: string;
    createdBy: string;
    connectionFingerprint: string | null;
    eligibleCount: number;
    items: {
      campaignId: string;
      campaignRevision: string;
      position: number;
      plannedAt: string;
      status: BatchItemStatus;
      errorCode?: string | null;
      errorMessage?: string | null;
    }[];
  }): Promise<{ batch: ScheduleBatchRecord; items: ScheduleBatchItemRecord[] }>;
  updateBatch(
    batchId: string,
    patch: Partial<{
      status: BatchStatus;
      pauseReason: string | null;
      confirmedAt: string | null;
      confirmedBy: string | null;
      startedAt: string | null;
      finishedAt: string | null;
      eligibleCount: number;
    }>,
  ): Promise<ScheduleBatchRecord>;
  claimNextItem(
    batchId: string,
    workerId: string,
    leaseSeconds: number,
    nowMs: number,
  ): Promise<ScheduleBatchItemRecord | null>;
  updateItem(
    itemId: string,
    patch: Partial<{
      status: BatchItemStatus;
      submissionStarted: boolean;
      attemptId: string | null;
      providerCampaignId: string | null;
      errorCode: string | null;
      errorMessage: string | null;
      operationId: string;
      claimedAt: string | null;
      claimedBy: string | null;
      leaseExpiresAt: string | null;
      finishedAt: string | null;
      campaignRevision: string;
    }>,
  ): Promise<ScheduleBatchItemRecord>;
  recomputeBatch(batchId: string): Promise<ScheduleBatchRecord>;
  markCampaignUnknown?(campaignId: string, errorCode: string, message: string): Promise<void>;
}

export interface BulkSchedulingDeps {
  store?: BulkScheduleStore;
  nowMs?: () => number;
  deliveryEnabled?: boolean;
  bulkDeliveryEnabled?: boolean;
  publicBaseUrlConfigured?: boolean;
  loadCampaign?: (id: string) => Promise<PushCampaign | null>;
  listAllCampaigns?: (timeZone: string) => Promise<PushCampaign[]>;
  loadConnection?: () => Promise<BulkScheduleConnection>;
  checkImageExists?: (assetId: string) => Promise<boolean>;
  hasActiveAttempt?: (campaignId: string) => Promise<boolean>;
  claimRateSlot?: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  scheduleSingle?: (args: {
    campaignId: string;
    expectedRevision: string;
    operationId: string;
    actorUserId: string;
    connectionFingerprint?: string;
  }) => Promise<ScheduleSingleCampaignResult>;
  writeAudit?: (
    action: string,
    batchId: string,
    actorUserId: string,
    metadata: Record<string, unknown>,
  ) => Promise<void>;
}

function mapBatchRow(row: Record<string, unknown>): ScheduleBatchRecord {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    operationId: String(row.operation_id),
    createdBy: (row.created_by as string | null) ?? null,
    confirmedBy: (row.confirmed_by as string | null) ?? null,
    connectionFingerprint: (row.connection_fingerprint as string | null) ?? null,
    status: row.status as BatchStatus,
    pauseReason: (row.pause_reason as string | null) ?? null,
    totalCount: Number(row.total_count ?? 0),
    eligibleCount: Number(row.eligible_count ?? 0),
    scheduledCount: Number(row.scheduled_count ?? 0),
    failedCount: Number(row.failed_count ?? 0),
    blockedCount: Number(row.blocked_count ?? 0),
    unknownCount: Number(row.unknown_count ?? 0),
    cancelledCount: Number(row.cancelled_count ?? 0),
    createdAt: String(row.created_at),
    confirmedAt: (row.confirmed_at as string | null) ?? null,
    startedAt: (row.started_at as string | null) ?? null,
    finishedAt: (row.finished_at as string | null) ?? null,
    updatedAt: String(row.updated_at),
    revision: String(row.revision),
  };
}

function mapItemRow(row: Record<string, unknown>): ScheduleBatchItemRecord {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    campaignId: String(row.campaign_id),
    campaignRevision: String(row.campaign_revision),
    operationId: String(row.operation_id),
    position: Number(row.position ?? 0),
    plannedAt: String(row.planned_at),
    status: row.status as BatchItemStatus,
    submissionStarted: Boolean(row.submission_started),
    attemptId: (row.attempt_id as string | null) ?? null,
    providerCampaignId: (row.provider_campaign_id as string | null) ?? null,
    errorCode: (row.error_code as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    attemptCount: Number(row.attempt_count ?? 0),
    claimedAt: (row.claimed_at as string | null) ?? null,
    claimedBy: (row.claimed_by as string | null) ?? null,
    leaseExpiresAt: (row.lease_expires_at as string | null) ?? null,
    startedAt: (row.started_at as string | null) ?? null,
    finishedAt: (row.finished_at as string | null) ?? null,
    updatedAt: String(row.updated_at),
  };
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Bulk scheduling requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

export function createSupabaseBulkScheduleStore(): BulkScheduleStore {
  return {
    async findBatchByOperationId(operationId) {
      const db = requireDb();
      const { data, error } = await db
        .from(BATCHES_TABLE)
        .select("*")
        .eq("workspace_id", WORKSPACE_ID)
        .eq("operation_id", operationId)
        .maybeSingle();
      if (error) {
        throw new WebpushrError("Could not read scheduling batch.", 503, "storage_error");
      }
      return data ? mapBatchRow(data as Record<string, unknown>) : null;
    },

    async getBatch(batchId) {
      const db = requireDb();
      const { data, error } = await db
        .from(BATCHES_TABLE)
        .select("*")
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", batchId)
        .maybeSingle();
      if (error) {
        throw new WebpushrError("Could not read scheduling batch.", 503, "storage_error");
      }
      return data ? mapBatchRow(data as Record<string, unknown>) : null;
    },

    async listBatches(opts) {
      const db = requireDb();
      let query = db
        .from(BATCHES_TABLE)
        .select("*", { count: "exact" })
        .eq("workspace_id", WORKSPACE_ID)
        .order("created_at", { ascending: false })
        .range(opts.offset, opts.offset + Math.max(opts.limit, 1) - 1);
      if (opts.activeOnly) {
        query = query.in("status", ["pending_confirmation", "queued", "running", "paused"]);
      }
      const { data, count, error } = await query;
      if (error) {
        throw new WebpushrError("Could not read scheduling batches.", 503, "storage_error");
      }
      return {
        batches: ((data ?? []) as Record<string, unknown>[]).map(mapBatchRow),
        total: count ?? 0,
      };
    },

    async listBatchItems(batchId) {
      const db = requireDb();
      const { data, error } = await db
        .from(ITEMS_TABLE)
        .select("*")
        .eq("workspace_id", WORKSPACE_ID)
        .eq("batch_id", batchId)
        .order("position", { ascending: true })
        .order("id", { ascending: true });
      if (error) {
        throw new WebpushrError("Could not read scheduling batch items.", 503, "storage_error");
      }
      return ((data ?? []) as Record<string, unknown>[]).map(mapItemRow);
    },

    async findActiveReservations(campaignIds, excludeBatchId) {
      if (campaignIds.length === 0) return new Set();
      const db = requireDb();
      const { data, error } = await db
        .from(ITEMS_TABLE)
        .select("campaign_id,batch_id,status,webpushr_schedule_batches!inner(status)")
        .eq("workspace_id", WORKSPACE_ID)
        .in("campaign_id", [...campaignIds])
        .in("status", ["pending", "processing", "unknown"]);
      if (error) return new Set();

      const reserved = new Set<string>();
      for (const row of (data ?? []) as {
        campaign_id: string;
        batch_id: string;
        status: BatchItemStatus;
        webpushr_schedule_batches?: { status?: BatchStatus } | { status?: BatchStatus }[];
      }[]) {
        if (excludeBatchId && row.batch_id === excludeBatchId) continue;
        const rel = Array.isArray(row.webpushr_schedule_batches)
          ? row.webpushr_schedule_batches[0]
          : row.webpushr_schedule_batches;
        if (
          row.status === "processing" ||
          row.status === "unknown" ||
          rel?.status === "queued" ||
          rel?.status === "running" ||
          rel?.status === "paused"
        ) {
          reserved.add(row.campaign_id);
        }
      }
      return reserved;
    },

    async createBatchWithItems(input) {
      const db = requireDb();
      const blockedCount = input.items.filter((i) => i.status === "blocked").length;
      const { data: batchRow, error: batchErr } = await db
        .from(BATCHES_TABLE)
        .insert({
          workspace_id: WORKSPACE_ID,
          operation_id: input.operationId,
          created_by: input.createdBy,
          connection_fingerprint: input.connectionFingerprint,
          status: "pending_confirmation",
          total_count: input.items.length,
          eligible_count: input.eligibleCount,
          blocked_count: blockedCount,
          revision: randomUUID(),
        })
        .select("*")
        .single();

      if (batchErr || !batchRow) {
        if (batchErr?.code === "23505") {
          const existing = await this.findBatchByOperationId(input.operationId);
          if (existing) {
            return { batch: existing, items: await this.listBatchItems(existing.id) };
          }
        }
        throw new WebpushrError("Could not create scheduling batch.", 503, "storage_error");
      }

      const batch = mapBatchRow(batchRow as Record<string, unknown>);
      const { data: itemRows, error: itemErr } = await db
        .from(ITEMS_TABLE)
        .insert(
          input.items.map((item) => ({
            batch_id: batch.id,
            workspace_id: WORKSPACE_ID,
            campaign_id: item.campaignId,
            campaign_revision: item.campaignRevision,
            operation_id: randomUUID(),
            position: item.position,
            planned_at: item.plannedAt,
            status: item.status,
            error_code: item.errorCode ?? null,
            error_message: item.errorMessage?.slice(0, 240) ?? null,
          })),
        )
        .select("*");

      if (itemErr || !itemRows) {
        throw new WebpushrError("Could not persist scheduling batch items.", 503, "storage_error");
      }
      return {
        batch,
        items: (itemRows as Record<string, unknown>[]).map(mapItemRow),
      };
    },

    async updateBatch(batchId, patch) {
      const db = requireDb();
      const dbPatch: Record<string, unknown> = { revision: randomUUID() };
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.pauseReason !== undefined) dbPatch.pause_reason = patch.pauseReason;
      if (patch.confirmedAt !== undefined) dbPatch.confirmed_at = patch.confirmedAt;
      if (patch.confirmedBy !== undefined) dbPatch.confirmed_by = patch.confirmedBy;
      if (patch.startedAt !== undefined) dbPatch.started_at = patch.startedAt;
      if (patch.finishedAt !== undefined) dbPatch.finished_at = patch.finishedAt;
      if (patch.eligibleCount !== undefined) dbPatch.eligible_count = patch.eligibleCount;

      const { data, error } = await db
        .from(BATCHES_TABLE)
        .update(dbPatch)
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", batchId)
        .select("*")
        .single();
      if (error || !data) {
        throw new WebpushrError("Could not update scheduling batch.", 503, "storage_error");
      }
      return mapBatchRow(data as Record<string, unknown>);
    },

    async claimNextItem(batchId, workerId, leaseSeconds) {
      const db = requireDb();
      const { data, error } = await db.rpc("claim_next_webpushr_batch_item", {
        p_batch_id: batchId,
        p_worker_id: workerId,
        p_lease_seconds: leaseSeconds,
      });
      if (error || !data) {
        throw new WebpushrError(
          "Could not claim next batch item. Verify the Phase 6.2 migration.",
          503,
          "storage_error",
        );
      }
      const res = data as { claimed: boolean; item?: Record<string, unknown> };
      return res.claimed && res.item ? mapItemRow(res.item) : null;
    },

    async updateItem(itemId, patch) {
      const db = requireDb();
      const dbPatch: Record<string, unknown> = {};
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.submissionStarted !== undefined) dbPatch.submission_started = patch.submissionStarted;
      if (patch.attemptId !== undefined) dbPatch.attempt_id = patch.attemptId;
      if (patch.providerCampaignId !== undefined) dbPatch.provider_campaign_id = patch.providerCampaignId;
      if (patch.errorCode !== undefined) dbPatch.error_code = patch.errorCode;
      if (patch.errorMessage !== undefined) dbPatch.error_message = patch.errorMessage?.slice(0, 240) ?? null;
      if (patch.operationId !== undefined) dbPatch.operation_id = patch.operationId;
      if (patch.claimedAt !== undefined) dbPatch.claimed_at = patch.claimedAt;
      if (patch.claimedBy !== undefined) dbPatch.claimed_by = patch.claimedBy;
      if (patch.leaseExpiresAt !== undefined) dbPatch.lease_expires_at = patch.leaseExpiresAt;
      if (patch.finishedAt !== undefined) dbPatch.finished_at = patch.finishedAt;
      if (patch.campaignRevision !== undefined) dbPatch.campaign_revision = patch.campaignRevision;

      const { data, error } = await db
        .from(ITEMS_TABLE)
        .update(dbPatch)
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", itemId)
        .select("*")
        .single();
      if (error || !data) {
        throw new WebpushrError("Could not update scheduling batch item.", 503, "storage_error");
      }
      return mapItemRow(data as Record<string, unknown>);
    },

    async recomputeBatch(batchId) {
      const db = requireDb();
      await db.rpc("recompute_webpushr_batch_counters", { p_batch_id: batchId });
      const updated = await this.getBatch(batchId);
      if (!updated) {
        throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
      }
      return updated;
    },

    async markCampaignUnknown(campaignId, errorCode, message) {
      const db = requireDb();
      await db
        .from("webpushr_campaigns")
        .update({
          status: "schedule_unknown",
          last_schedule_error_code: errorCode,
          last_schedule_error: message.slice(0, 240),
        })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", campaignId)
        .in("status", ["draft", "scheduling"]);
    },
  };
}

/**
 * Isolated in-memory persistent queue store for offline tests & simulations.
 * NEVER touches Supabase or production campaign tables.
 */
export function createMemoryBulkScheduleStore(): BulkScheduleStore {
  const batches = new Map<string, ScheduleBatchRecord>();
  const items = new Map<string, ScheduleBatchItemRecord>();

  const getItemsForBatch = (batchId: string) =>
    Array.from(items.values())
      .filter((i) => i.batchId === batchId)
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      .map((i) => ({ ...i }));

  const recomputeSync = (batchId: string): ScheduleBatchRecord => {
    const batch = batches.get(batchId);
    if (!batch) {
      throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
    }
    const list = getItemsForBatch(batchId);
    const counters = computeBatchCounters(list);
    const nextStatus = deriveBatchStatus(batch.status, counters);
    const finishedAt =
      nextStatus !== batch.status &&
      (nextStatus === "completed" ||
        nextStatus === "partial" ||
        nextStatus === "failed" ||
        nextStatus === "cancelled")
        ? (batch.finishedAt ?? new Date().toISOString())
        : batch.finishedAt;

    const updated: ScheduleBatchRecord = {
      ...batch,
      status: nextStatus,
      totalCount: counters.totalCount,
      scheduledCount: counters.scheduledCount,
      failedCount: counters.failedCount,
      blockedCount: counters.blockedCount,
      unknownCount: counters.unknownCount,
      cancelledCount: counters.cancelledCount,
      finishedAt,
      updatedAt: new Date().toISOString(),
      revision: randomUUID(),
    };
    batches.set(batchId, updated);
    return { ...updated };
  };

  return {
    async findBatchByOperationId(operationId) {
      for (const b of batches.values()) {
        if (b.operationId === operationId) return { ...b };
      }
      return null;
    },
    async getBatch(batchId) {
      const b = batches.get(batchId);
      return b ? { ...b } : null;
    },
    async listBatches(opts) {
      const all = Array.from(batches.values())
        .filter((b) =>
          opts.activeOnly
            ? b.status === "pending_confirmation" ||
              b.status === "queued" ||
              b.status === "running" ||
              b.status === "paused"
            : true,
        )
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return {
        batches: all.slice(opts.offset, opts.offset + opts.limit).map((b) => ({ ...b })),
        total: all.length,
      };
    },
    async listBatchItems(batchId) {
      return getItemsForBatch(batchId);
    },
    async findActiveReservations(campaignIds, excludeBatchId) {
      const targets = new Set(campaignIds);
      const reserved = new Set<string>();
      for (const item of items.values()) {
        if (!targets.has(item.campaignId)) continue;
        if (excludeBatchId && item.batchId === excludeBatchId) continue;
        const batch = batches.get(item.batchId);
        if (
          item.status === "processing" ||
          item.status === "unknown" ||
          (item.status === "pending" &&
            (batch?.status === "queued" ||
              batch?.status === "running" ||
              batch?.status === "paused"))
        ) {
          reserved.add(item.campaignId);
        }
      }
      return reserved;
    },
    async createBatchWithItems(input) {
      const existing = await this.findBatchByOperationId(input.operationId);
      if (existing) {
        return { batch: existing, items: getItemsForBatch(existing.id) };
      }
      const now = new Date().toISOString();
      const id = randomUUID();
      const blockedCount = input.items.filter((i) => i.status === "blocked").length;
      const batch: ScheduleBatchRecord = {
        id,
        workspaceId: WORKSPACE_ID,
        operationId: input.operationId,
        createdBy: input.createdBy,
        confirmedBy: null,
        connectionFingerprint: input.connectionFingerprint,
        status: "pending_confirmation",
        pauseReason: null,
        totalCount: input.items.length,
        eligibleCount: input.eligibleCount,
        scheduledCount: 0,
        failedCount: 0,
        blockedCount,
        unknownCount: 0,
        cancelledCount: 0,
        createdAt: now,
        confirmedAt: null,
        startedAt: null,
        finishedAt: null,
        updatedAt: now,
        revision: randomUUID(),
      };
      batches.set(id, batch);
      for (const item of input.items) {
        const itemId = randomUUID();
        items.set(itemId, {
          id: itemId,
          batchId: id,
          workspaceId: WORKSPACE_ID,
          campaignId: item.campaignId,
          campaignRevision: item.campaignRevision,
          operationId: randomUUID(),
          position: item.position,
          plannedAt: item.plannedAt,
          status: item.status,
          submissionStarted: false,
          attemptId: null,
          providerCampaignId: null,
          errorCode: item.errorCode ?? null,
          errorMessage: item.errorMessage ?? null,
          attemptCount: 0,
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
          startedAt: null,
          finishedAt: null,
          updatedAt: now,
        });
      }
      return { batch: { ...batch }, items: getItemsForBatch(id) };
    },
    async updateBatch(batchId, patch) {
      const existing = batches.get(batchId);
      if (!existing) throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
      const next: ScheduleBatchRecord = {
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
        revision: randomUUID(),
      };
      batches.set(batchId, next);
      return { ...next };
    },
    async claimNextItem(batchId, workerId, leaseSeconds, nowMs) {
      const batch = batches.get(batchId);
      if (!batch) return null;
      if (batch.status !== "queued" && batch.status !== "running") return null;

      // Safe lease recovery
      const nowIso = new Date(nowMs).toISOString();
      for (const item of items.values()) {
        if (
          item.batchId === batchId &&
          item.status === "processing" &&
          item.leaseExpiresAt &&
          Date.parse(item.leaseExpiresAt) < nowMs
        ) {
          if (item.submissionStarted) {
            items.set(item.id, {
              ...item,
              status: "unknown",
              errorCode: "worker_lease_expired_after_submit",
              errorMessage:
                "Worker stopped after submission started. Verify status in Webpushr before retrying.",
              claimedAt: null,
              claimedBy: null,
              leaseExpiresAt: null,
              finishedAt: nowIso,
              updatedAt: nowIso,
            });
          } else {
            items.set(item.id, {
              ...item,
              status: "pending",
              claimedAt: null,
              claimedBy: null,
              leaseExpiresAt: null,
              updatedAt: nowIso,
            });
          }
        }
      }

      const reservedElsewhere = new Set<string>();
      for (const other of items.values()) {
        if (
          other.batchId !== batchId &&
          (other.status === "processing" || other.status === "unknown")
        ) {
          reservedElsewhere.add(other.campaignId);
        }
      }

      const next = Array.from(items.values())
        .filter(
          (i) =>
            i.batchId === batchId &&
            i.status === "pending" &&
            !reservedElsewhere.has(i.campaignId),
        )
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))[0];

      if (!next) {
        recomputeSync(batchId);
        return null;
      }

      batches.set(batchId, {
        ...batch,
        status: "running",
        startedAt: batch.startedAt ?? nowIso,
        pauseReason: null,
        updatedAt: nowIso,
        revision: randomUUID(),
      });

      const claimed: ScheduleBatchItemRecord = {
        ...next,
        status: "processing",
        submissionStarted: false,
        attemptCount: next.attemptCount + 1,
        claimedAt: nowIso,
        claimedBy: workerId,
        leaseExpiresAt: new Date(nowMs + Math.max(leaseSeconds, 15) * 1000).toISOString(),
        startedAt: next.startedAt ?? nowIso,
        updatedAt: nowIso,
      };
      items.set(next.id, claimed);
      return { ...claimed };
    },
    async updateItem(itemId, patch) {
      const existing = items.get(itemId);
      if (!existing) throw new WebpushrError("Batch item not found.", 404, "validation_error");
      const next: ScheduleBatchItemRecord = {
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      items.set(itemId, next);
      return { ...next };
    },
    async recomputeBatch(batchId) {
      return recomputeSync(batchId);
    },
  };
}

async function defaultWriteBatchAudit(
  action: string,
  batchId: string,
  actorUserId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  if (!getSupabaseSecretKey()) return;
  try {
    const db = createSupabaseAdminClient();
    await db.from("audit_logs").insert({
      actor_user_id: actorUserId,
      action,
      entity_type: "webpushr_schedule_batch",
      entity_id: batchId,
      metadata,
    });
  } catch {
    // Non-fatal; must never trigger re-submission.
  }
}

async function defaultHasActiveAttempt(campaignId: string): Promise<boolean> {
  if (!getSupabaseSecretKey()) return false;
  const db = createSupabaseAdminClient();
  const { count } = await db
    .from(ATTEMPTS_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("campaign_id", campaignId)
    .in("status", ["pending", "submitting", "unknown"]);
  return (count ?? 0) > 0;
}

async function defaultClaimRateSlot(): Promise<boolean> {
  if (!getSupabaseSecretKey()) return true;
  const db = createSupabaseAdminClient();
  const { data, error } = await db.rpc("claim_webpushr_rate_slot", {
    p_min_interval_ms: WEBPUSHR_MIN_RATE_INTERVAL_MS,
  });
  if (error) return true;
  return Boolean(data);
}

/**
 * Bulk scheduling preflight — reads trusted persisted data, computes SHA-256
 * fingerprints server-side, evaluates approval & image confirmation, and
 * separates content eligibility from delivery feature flags.
 * NEVER publishes images or calls Webpushr.
 */
export async function runBulkPreflight(
  input: {
    items: readonly BatchSelectionItem[];
    connectionId?: string;
    connectionFingerprint?: string;
    excludeBatchId?: string;
  },
  deps: BulkSchedulingDeps = {},
): Promise<BulkPreflightResult> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const nowMs = (deps.nowMs ?? Date.now)();
  const deliveryEnabled = deps.deliveryEnabled ?? isWebpushrDeliveryEnabled();
  const bulkDeliveryEnabled =
    deps.bulkDeliveryEnabled ?? isWebpushrBulkDeliveryEnabled();
  const publicBaseUrlConfigured =
    deps.publicBaseUrlConfigured ?? readPublicAssetBaseUrl() !== null;
  const loadCampaign =
    deps.loadCampaign ??
    (async (id: string) => getHostedCampaign(id).catch(() => null));
  const listAll =
    deps.listAllCampaigns ??
    ((timeZone: string) => listHostedCampaigns({ scope: "all", timeZone }));
  const checkImage =
    deps.checkImageExists ??
    ((assetId: string) => checkAssetExists(assetId, { isLocal: false }));
  const hasActiveAttempt = deps.hasActiveAttempt ?? defaultHasActiveAttempt;

  // Deduplicate selected campaign IDs cleanly.
  const uniqueMap = new Map<string, string>();
  for (const sel of input.items) {
    if (!uniqueMap.has(sel.campaignId)) {
      uniqueMap.set(sel.campaignId, sel.expectedRevision);
    }
  }
  const duplicateSelectionsRemoved = input.items.length - uniqueMap.size;
  const uniqueIds = Array.from(uniqueMap.keys());

  const [workspaceCampaigns, activeReservations, preloadedList] = await Promise.all([
    listAll("Asia/Jakarta").catch(() => [] as PushCampaign[]),
    store.findActiveReservations(uniqueIds, input.excludeBatchId),
    Promise.all(uniqueIds.map((id) => loadCampaign(id))),
  ]);
  const preloadedMap = new Map<string, PushCampaign | null>();
  const distinctConnIds = new Set<string>();
  for (let i = 0; i < uniqueIds.length; i += 1) {
    const c = preloadedList[i] ?? null;
    preloadedMap.set(uniqueIds[i]!, c);
    if (c?.connectionId) distinctConnIds.add(c.connectionId);
  }
  if (distinctConnIds.size > 1) {
    throw new WebpushrError(
      "Mixed-website batches are not allowed. Select campaigns from a single website.",
      400,
      "validation_error",
    );
  }
  const targetConnId =
    input.connectionId ??
    (distinctConnIds.size === 1 ? Array.from(distinctConnIds)[0]! : null);
  const conn = deps.loadConnection
    ? await deps.loadConnection()
    : await resolveOperationalWebpushrConnection(targetConnId, { isLocal: false });
  const connectionConsistent =
    !input.connectionFingerprint ||
    !conn.connectionFingerprint ||
    input.connectionFingerprint === conn.connectionFingerprint;

  const loadedCampaigns: { campaign: PushCampaign; expectedRevision: string }[] = [];
  const results: BulkPreflightItem[] = [];

  for (const campaignId of uniqueIds) {
    const expectedRevision = uniqueMap.get(campaignId)!;
    const campaign = preloadedMap.get(campaignId) ?? null;
    if (!campaign) {
      results.push({
        campaignId,
        campaignName: "Unknown Campaign",
        plannedAt: "",
        timezone: "Asia/Jakarta",
        revision: expectedRevision,
        status: "draft",
        eligible: false,
        classification: "blocked",
        eligibility: {
          draftValid: false,
          importEligible: false,
          contentApproved: false,
          imageConfirmed: false,
          deliveryValid: false,
          schedulingEligible: false,
          modifiedAfterApproval: false,
          approvalBadge: "review_required",
          issues: [
            {
              code: "not_found",
              field: "campaignId",
              severity: "blocked",
              message: "Campaign not found in workspace.",
            },
          ],
        },
        duplicateWarnings: [],
        hasActiveAttempt: false,
        hasActiveBatchReservation: false,
      });
      continue;
    }
    loadedCampaigns.push({ campaign, expectedRevision });
  }

  // Track in-batch duplicates by (plannedAt, title, url).
  const batchDupCounts = new Map<string, PushCampaign[]>();
  for (const { campaign } of loadedCampaigns) {
    const title = (campaign.notificationTitle ?? "").trim().toLowerCase();
    const url = (campaign.targetUrl ?? "").trim().toLowerCase();
    const ts = Date.parse(campaign.plannedAt);
    if (!title || !url || !Number.isFinite(ts)) continue;
    const key = `${ts}|${title}|${url}`;
    const arr = batchDupCounts.get(key) ?? [];
    arr.push(campaign);
    batchDupCounts.set(key, arr);
  }

  for (const { campaign, expectedRevision } of loadedCampaigns) {
    const [imageAvailable, blockingAttempt] = await Promise.all([
      campaign.imageAssetId
        ? checkImage(campaign.imageAssetId).catch(() => false)
        : Promise.resolve(true),
      hasActiveAttempt(campaign.id),
    ]);

    const hasReservation = activeReservations.has(campaign.id);
    const computedContentFingerprint = computeCampaignContentFingerprint({
      notificationTitle: campaign.notificationTitle,
      notificationMessage: campaign.notificationMessage,
      targetUrl: campaign.targetUrl,
      imageAssetId: campaign.imageAssetId ?? null,
      audience: campaign.audience,
      connectionFingerprint: conn.connectionFingerprint,
    });

    const baseEligibility = evaluateCampaignEligibility(campaign, {
      connected: conn.connected,
      websiteUrl: conn.websiteUrl,
      imageAvailable,
      publicBaseUrlConfigured,
      minBufferMinutes: WEBPUSHR_DEFAULT_BUFFER_MINUTES,
      nowMs,
      computedContentFingerprint,
      requireFingerprintMatch: true,
      hasBlockingAttempt: blockingAttempt,
    });

    const extraIssues = [...baseEligibility.issues];
    if (campaign.revision !== expectedRevision) {
      extraIssues.push({
        code: "revision_conflict",
        field: "revision",
        severity: "blocked",
        message: "Draft was modified in another session. Reload before scheduling.",
      });
    }
    if (!connectionConsistent) {
      extraIssues.push({
        code: "connection_changed",
        field: "connection",
        severity: "blocked",
        message: "Webpushr connection settings changed. Refresh preflight before scheduling.",
      });
    }
    if (hasReservation) {
      extraIssues.push({
        code: "active_batch_reservation",
        field: "status",
        severity: "blocked",
        message: "Campaign is already reserved in another active scheduling batch.",
      });
    }

    const dupWarnings: BulkPreflightItem["duplicateWarnings"] = [];
    for (const w of findDuplicateCampaignWarnings(campaign, workspaceCampaigns)) {
      dupWarnings.push({
        campaignId: w.campaignId,
        campaignName: w.campaignName,
        source: "workspace",
      });
    }
    const title = (campaign.notificationTitle ?? "").trim().toLowerCase();
    const url = (campaign.targetUrl ?? "").trim().toLowerCase();
    const ts = Date.parse(campaign.plannedAt);
    if (title && url && Number.isFinite(ts)) {
      const peers = batchDupCounts.get(`${ts}|${title}|${url}`) ?? [];
      for (const peer of peers) {
        if (peer.id !== campaign.id && !dupWarnings.some((d) => d.campaignId === peer.id)) {
          dupWarnings.push({
            campaignId: peer.id,
            campaignName: peer.campaignName,
            source: "batch",
          });
        }
      }
    }

    const eligible =
      baseEligibility.schedulingEligible &&
      campaign.revision === expectedRevision &&
      connectionConsistent &&
      !hasReservation;

    let classification: BulkPreflightItem["classification"] = "eligible";
    if (!eligible) {
      if (
        baseEligibility.approvalBadge === "image_review_required" ||
        (!baseEligibility.contentApproved &&
          (baseEligibility.approvalBadge === "review_required" ||
            baseEligibility.approvalBadge === "modified_after_approval" ||
            baseEligibility.approvalBadge === "manual_draft"))
      ) {
        classification = "needs_review";
      } else {
        classification = "blocked";
      }
    } else if (dupWarnings.length > 0) {
      classification = "duplicate";
    } else if (extraIssues.some((i) => i.severity === "warning")) {
      classification = "warning";
    }

    results.push({
      campaignId: campaign.id,
      campaignName: campaign.campaignName,
      plannedAt: campaign.plannedAt,
      timezone: campaign.timezone,
      revision: campaign.revision,
      status: campaign.status,
      eligible,
      classification,
      eligibility: {
        ...baseEligibility,
        schedulingEligible: eligible,
        issues: extraIssues,
      },
      duplicateWarnings: dupWarnings,
      hasActiveAttempt: blockingAttempt,
      hasActiveBatchReservation: hasReservation,
    });
  }

  // Deterministic ordering: planned delivery ascending, then campaign ID.
  results.sort((a, b) => {
    const am = Date.parse(a.plannedAt);
    const bm = Date.parse(b.plannedAt);
    if (Number.isFinite(am) && Number.isFinite(bm) && am !== bm) return am - bm;
    return a.campaignId.localeCompare(b.campaignId);
  });

  const summary: BulkPreflightSummary = {
    totalSelected: input.items.length,
    uniqueCampaigns: results.length,
    duplicateSelectionsRemoved,
    eligible: results.filter((r) => r.eligible).length,
    warning: results.filter((r) => r.classification === "warning").length,
    blocked: results.filter((r) => r.classification === "blocked").length,
    duplicate: results.filter((r) => r.classification === "duplicate").length,
    needsReview: results.filter((r) => r.classification === "needs_review").length,
    estimatedDurationMs: estimateBatchDurationMs(
      results.filter((r) => r.eligible).length,
    ),
  };

  return {
    deliveryEnabled,
    bulkDeliveryEnabled,
    connected: conn.connected,
    websiteName: conn.websiteName,
    websiteUrl: conn.websiteUrl,
    connectionFingerprint: conn.connectionFingerprint,
    connectionConsistent,
    items: results,
    summary,
  };
}

export async function createScheduleBatch(
  input: {
    operationId: string;
    items: readonly BatchSelectionItem[];
    actorUserId: string;
    connectionFingerprint?: string;
  },
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse & { preflight: BulkPreflightResult }> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;

  // Idempotent batch creation: return existing batch if operationId already persisted.
  const existing = await store.findBatchByOperationId(input.operationId);
  if (existing) {
    const items = await store.listBatchItems(existing.id);
    const preflight = await runBulkPreflight(
      {
        items: items.map((i) => ({
          campaignId: i.campaignId,
          expectedRevision: i.campaignRevision,
        })),
        connectionFingerprint: existing.connectionFingerprint ?? undefined,
        excludeBatchId: existing.id,
      },
      deps,
    );
    return {
      batch: existing,
      items,
      hasMore: items.some((i) => i.status === "pending" || i.status === "processing"),
      executionModel: "bounded_serverless_resume",
      preflight,
    };
  }

  const preflight = await runBulkPreflight(
    {
      items: input.items,
      connectionFingerprint: input.connectionFingerprint,
    },
    deps,
  );

  const created = await store.createBatchWithItems({
    operationId: input.operationId,
    createdBy: input.actorUserId,
    connectionFingerprint: preflight.connectionFingerprint,
    eligibleCount: preflight.summary.eligible,
    items: preflight.items.map((item, idx) => ({
      campaignId: item.campaignId,
      campaignRevision: item.revision,
      position: idx,
      plannedAt: item.plannedAt || new Date().toISOString(),
      status: item.eligible ? "pending" : "blocked",
      errorCode: item.eligible
        ? null
        : (item.eligibility.issues.find((i) => i.severity === "blocked")?.code ?? "blocked"),
      errorMessage: item.eligible
        ? null
        : (item.eligibility.issues.find((i) => i.severity === "blocked")?.message ??
          "Campaign is not eligible for scheduling."),
    })),
  });

  await writeAudit("webpushr_schedule_batch_created", created.batch.id, input.actorUserId, {
    operationId: input.operationId,
    totalCount: created.batch.totalCount,
    eligibleCount: created.batch.eligibleCount,
    blockedCount: created.batch.blockedCount,
  });

  return {
    batch: created.batch,
    items: created.items,
    hasMore: created.items.some((i) => i.status === "pending"),
    executionModel: "bounded_serverless_resume",
    preflight,
  };
}

export async function getScheduleBatchDetail(
  batchId: string,
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
  }
  const items = await store.listBatchItems(batchId);
  return {
    batch,
    items,
    hasMore: items.some((i) => i.status === "pending" || i.status === "processing"),
    executionModel: "bounded_serverless_resume",
  };
}

export async function listScheduleBatches(
  opts: { limit?: number; offset?: number; activeOnly?: boolean } = {},
  deps: BulkSchedulingDeps = {},
): Promise<{ batches: ScheduleBatchRecord[]; total: number }> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  return store.listBatches({ limit, offset, activeOnly: opts.activeOnly });
}

export async function confirmScheduleBatch(
  input: {
    batchId: string;
    actorUserId: string;
    connectionFingerprint?: string;
  },
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;
  const deliveryEnabled = deps.deliveryEnabled ?? isWebpushrDeliveryEnabled();
  const bulkDeliveryEnabled =
    deps.bulkDeliveryEnabled ?? isWebpushrBulkDeliveryEnabled();

  if (!deliveryEnabled) {
    throw new WebpushrError(
      "Live campaign scheduling is disabled (WEBPUSHR_DELIVERY_ENABLED=false).",
      403,
      "configuration_required",
    );
  }
  if (!bulkDeliveryEnabled) {
    throw new WebpushrError(
      "Bulk campaign scheduling is disabled (WEBPUSHR_BULK_DELIVERY_ENABLED=false).",
      403,
      "configuration_required",
    );
  }

  const batch = await store.getBatch(input.batchId);
  if (!batch) {
    throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
  }
  // Idempotent confirmation if already queued/running.
  if (batch.status === "queued" || batch.status === "running") {
    return getScheduleBatchDetail(batch.id, deps);
  }
  if (batch.status !== "pending_confirmation") {
    throw new WebpushrError(
      `Batch cannot be confirmed in status "${batch.status}".`,
      409,
      "validation_error",
    );
  }

  let targetConnId = (batch as { connectionId?: string | null }).connectionId ?? null;
  if (!targetConnId && !deps.loadConnection) {
    const batchItems = await store.listBatchItems(batch.id);
    const firstItem = batchItems[0];
    if (firstItem) {
      const c = await (deps.loadCampaign ?? getHostedCampaign)(firstItem.campaignId).catch(() => null);
      targetConnId = c?.connectionId ?? null;
    }
  }
  const conn = deps.loadConnection
    ? await deps.loadConnection()
    : await resolveOperationalWebpushrConnection(targetConnId, { isLocal: false });
  if (!conn.connected) {
    throw new WebpushrError("Webpushr is not connected.", 400, "validation_error");
  }
  if (
    (input.connectionFingerprint &&
      conn.connectionFingerprint &&
      input.connectionFingerprint !== conn.connectionFingerprint) ||
    (batch.connectionFingerprint &&
      conn.connectionFingerprint &&
      batch.connectionFingerprint !== conn.connectionFingerprint)
  ) {
    throw new WebpushrError(
      "Webpushr connection settings changed after preflight. Create a new batch and confirm again.",
      409,
      "validation_error",
    );
  }

  const items = await store.listBatchItems(batch.id);
  const pendingCampaignIds = items
    .filter((i) => i.status === "pending")
    .map((i) => i.campaignId);
  if (pendingCampaignIds.length === 0) {
    throw new WebpushrError(
      "No eligible campaigns remain to schedule in this batch.",
      400,
      "validation_error",
    );
  }

  const activeReservations = await store.findActiveReservations(
    pendingCampaignIds,
    batch.id,
  );
  if (activeReservations.size > 0) {
    throw new WebpushrError(
      "One or more selected campaigns are already reserved in another active batch.",
      409,
      "validation_error",
    );
  }

  const updated = await store.updateBatch(batch.id, {
    status: "queued",
    confirmedAt: new Date((deps.nowMs ?? Date.now)()).toISOString(),
    confirmedBy: input.actorUserId,
    pauseReason: null,
  });

  await writeAudit("webpushr_schedule_batch_confirmed", batch.id, input.actorUserId, {
    eligibleCount: pendingCampaignIds.length,
  });

  return {
    batch: updated,
    items,
    hasMore: true,
    executionModel: "bounded_serverless_resume",
  };
}

export interface ProcessBatchStepResult extends BatchDetailResponse {
  processedCount: number;
  stoppedReason:
    | "budget_exhausted"
    | "max_items_reached"
    | "no_pending_items"
    | "paused"
    | "systemic_error"
    | "batch_not_active";
}

/**
 * Bounded sequential queue processor designed for serverless runtimes.
 * Claims and processes ONE campaign at a time via `scheduleSingleCampaign()`,
 * persisting every checkpoint immediately before moving to the next item.
 * When `hasMore` is true, caller must invoke `POST .../process` again.
 */
export async function processScheduleBatchStep(
  input: {
    batchId: string;
    actorUserId: string;
    workerId?: string;
    maxItems?: number;
    timeBudgetMs?: number;
    leaseSeconds?: number;
  },
  deps: BulkSchedulingDeps = {},
): Promise<ProcessBatchStepResult> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const getNow = deps.nowMs ?? Date.now;
  const loadCampaign =
    deps.loadCampaign ??
    (async (id: string) => getHostedCampaign(id).catch(() => null));
  const checkImage =
    deps.checkImageExists ??
    ((assetId: string) => checkAssetExists(assetId, { isLocal: false }));
  const publicBaseUrlConfigured =
    deps.publicBaseUrlConfigured ?? readPublicAssetBaseUrl() !== null;
  const claimRate = deps.claimRateSlot ?? defaultClaimRateSlot;
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const scheduleSingle = deps.scheduleSingle ?? scheduleSingleCampaign;
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;

  const startMs = getNow();
  const maxItems = input.maxItems ?? DEFAULT_BATCH_MAX_ITEMS_PER_STEP;
  const timeBudgetMs = input.timeBudgetMs ?? DEFAULT_BATCH_TIME_BUDGET_MS;
  const leaseSeconds = input.leaseSeconds ?? DEFAULT_BATCH_LEASE_SECONDS;
  const workerId = input.workerId ?? `worker-${randomUUID().slice(0, 8)}`;

  const deliveryEnabled = deps.deliveryEnabled ?? isWebpushrDeliveryEnabled();
  const bulkDeliveryEnabled =
    deps.bulkDeliveryEnabled ?? isWebpushrBulkDeliveryEnabled();

  if (!deliveryEnabled || !bulkDeliveryEnabled) {
    const existing = await store.getBatch(input.batchId);
    if (!existing) {
      throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
    }
    if (existing.status === "queued" || existing.status === "running") {
      await store.updateBatch(existing.id, {
        status: "paused",
        pauseReason: !deliveryEnabled
          ? "WEBPUSHR_DELIVERY_ENABLED is disabled."
          : "WEBPUSHR_BULK_DELIVERY_ENABLED is disabled.",
      });
    }
    throw new WebpushrError(
      !deliveryEnabled
        ? "Live campaign scheduling is disabled (WEBPUSHR_DELIVERY_ENABLED=false)."
        : "Bulk campaign scheduling is disabled (WEBPUSHR_BULK_DELIVERY_ENABLED=false).",
      403,
      "configuration_required",
    );
  }

  let processedCount = 0;
  let stoppedReason: ProcessBatchStepResult["stoppedReason"] = "no_pending_items";

  while (processedCount < maxItems) {
    if (processedCount > 0 && getNow() - startMs >= timeBudgetMs) {
      stoppedReason = "budget_exhausted";
      break;
    }

    const latestBatch = await store.getBatch(input.batchId);
    if (!latestBatch) {
      throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
    }
    if (latestBatch.status === "paused") {
      stoppedReason = "paused";
      break;
    }
    if (latestBatch.status !== "queued" && latestBatch.status !== "running") {
      stoppedReason = "batch_not_active";
      break;
    }

    // Check connection consistency before claiming/submitting next item.
    let stepConnId = (latestBatch as { connectionId?: string | null }).connectionId ?? null;
    if (!stepConnId && !deps.loadConnection) {
      const batchItems = await store.listBatchItems(latestBatch.id);
      const pending = batchItems.find((i) => i.status === "pending") ?? batchItems[0];
      if (pending) {
        const c = await loadCampaign(pending.campaignId);
        stepConnId = c?.connectionId ?? null;
      }
    }
    const conn = deps.loadConnection
      ? await deps.loadConnection()
      : await resolveOperationalWebpushrConnection(stepConnId, { isLocal: false });
    if (!conn.connected) {
      await store.updateBatch(latestBatch.id, {
        status: "paused",
        pauseReason: "Webpushr connection is unavailable.",
      });
      stoppedReason = "systemic_error";
      break;
    }
    if (
      latestBatch.connectionFingerprint &&
      conn.connectionFingerprint &&
      latestBatch.connectionFingerprint !== conn.connectionFingerprint
    ) {
      await store.updateBatch(latestBatch.id, {
        status: "paused",
        pauseReason: "Webpushr connection fingerprint changed during batch execution.",
      });
      stoppedReason = "systemic_error";
      break;
    }

    const item = await store.claimNextItem(
      latestBatch.id,
      workerId,
      leaseSeconds,
      getNow(),
    );
    if (!item) {
      stoppedReason = "no_pending_items";
      break;
    }

    // Revalidate campaign state, revision, approval, fingerprint & image before submission.
    const campaign = await loadCampaign(item.campaignId);
    const nowIso = new Date(getNow()).toISOString();

    if (!campaign) {
      await store.updateItem(item.id, {
        status: "blocked",
        errorCode: "not_found",
        errorMessage: "Campaign was deleted before scheduling.",
        claimedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        finishedAt: nowIso,
      });
      await store.recomputeBatch(latestBatch.id);
      processedCount += 1;
      continue;
    }

    if (campaign.revision !== item.campaignRevision) {
      await store.updateItem(item.id, {
        status: "blocked",
        errorCode: "revision_conflict",
        errorMessage: "Campaign was modified after batch confirmation.",
        claimedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        finishedAt: nowIso,
      });
      await store.recomputeBatch(latestBatch.id);
      processedCount += 1;
      continue;
    }

    const imageAvailable = campaign.imageAssetId
      ? await checkImage(campaign.imageAssetId).catch(() => false)
      : true;
    const computedFp = computeCampaignContentFingerprint({
      notificationTitle: campaign.notificationTitle,
      notificationMessage: campaign.notificationMessage,
      targetUrl: campaign.targetUrl,
      imageAssetId: campaign.imageAssetId ?? null,
      audience: campaign.audience,
      connectionFingerprint: conn.connectionFingerprint,
    });

    const eligibility = evaluateCampaignEligibility(campaign, {
      connected: conn.connected,
      websiteUrl: conn.websiteUrl,
      imageAvailable,
      publicBaseUrlConfigured,
      minBufferMinutes: WEBPUSHR_DEFAULT_BUFFER_MINUTES,
      nowMs: getNow(),
      computedContentFingerprint: computedFp,
      requireFingerprintMatch: true,
    });

    if (!eligibility.schedulingEligible) {
      const firstBlocked = eligibility.issues.find((i) => i.severity === "blocked");
      await store.updateItem(item.id, {
        status: "blocked",
        errorCode: firstBlocked?.code ?? "ineligible",
        errorMessage:
          firstBlocked?.message ?? "Campaign is no longer eligible for scheduling.",
        claimedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        finishedAt: nowIso,
      });
      await store.recomputeBatch(latestBatch.id);
      processedCount += 1;
      continue;
    }

    // Shared distributed rate limiter interval guard (1100 ms minimum across single + bulk).
    let slotClaimed = await claimRate();
    if (!slotClaimed) {
      await sleep(WEBPUSHR_MIN_RATE_INTERVAL_MS);
      slotClaimed = await claimRate();
    }
    if (!slotClaimed) {
      await store.updateItem(item.id, {
        status: "pending",
        submissionStarted: false,
        claimedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
      });
      await store.updateBatch(latestBatch.id, {
        status: "paused",
        pauseReason: "Rate limit cooldown required. Resume shortly.",
      });
      stoppedReason = "systemic_error";
      break;
    }

    // Mark submissionStarted=true BEFORE invoking single scheduler so expired leases
    // can never auto-resubmit an uncertain external request.
    await store.updateItem(item.id, { submissionStarted: true });

    try {
      const result = await scheduleSingle({
        campaignId: item.campaignId,
        expectedRevision: item.campaignRevision,
        operationId: item.operationId,
        actorUserId: input.actorUserId,
        connectionFingerprint: latestBatch.connectionFingerprint ?? undefined,
      });

      const finishedIso = new Date(getNow()).toISOString();
      if (result.outcome === "accepted") {
        await store.updateItem(item.id, {
          status: "scheduled",
          attemptId: result.attemptId ?? null,
          providerCampaignId: result.providerCampaignId ?? null,
          errorCode: null,
          errorMessage: null,
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
          finishedAt: finishedIso,
        });
      } else if (result.outcome === "duplicate_operation") {
        await store.updateItem(item.id, {
          status: result.providerCampaignId ? "scheduled" : "unknown",
          attemptId: result.attemptId ?? null,
          providerCampaignId: result.providerCampaignId ?? null,
          errorCode: result.providerCampaignId ? null : "duplicate_operation_unresolved",
          errorMessage: result.providerCampaignId
            ? null
            : "Duplicate operation recorded. Verify status in Webpushr.",
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
          finishedAt: finishedIso,
        });
      } else if (result.outcome === "unknown") {
        await store.updateItem(item.id, {
          status: "unknown",
          attemptId: result.attemptId ?? null,
          errorCode: result.errorCode ?? "unknown_outcome",
          errorMessage:
            "Scheduling status is uncertain. Verify in Webpushr before retrying.",
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
          finishedAt: finishedIso,
        });
      } else {
        await store.updateItem(item.id, {
          status: "failed",
          attemptId: result.attemptId ?? null,
          errorCode: result.errorCode ?? "provider_rejected",
          errorMessage: result.message.slice(0, 240),
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
          finishedAt: finishedIso,
        });
        if (result.errorCode && SYSTEMIC_ERROR_CODES.has(result.errorCode)) {
          await store.updateBatch(latestBatch.id, {
            status: "paused",
            pauseReason: `Paused due to systemic error (${result.errorCode}).`,
          });
          await store.recomputeBatch(latestBatch.id);
          processedCount += 1;
          stoppedReason = "systemic_error";
          break;
        }
      }
    } catch (err) {
      const code = err instanceof WebpushrError ? err.code : "unknown_error";
      const msg =
        err instanceof WebpushrError
          ? err.message
          : "Unexpected failure while scheduling campaign.";
      const finishedIso = new Date(getNow()).toISOString();

      if (code === "rate_limited") {
        await store.updateItem(item.id, {
          status: "pending",
          submissionStarted: false,
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
        });
        await store.updateBatch(latestBatch.id, {
          status: "paused",
          pauseReason: "Rate limit reached. Resume after cooldown.",
        });
        stoppedReason = "systemic_error";
        break;
      }

      if (SYSTEMIC_ERROR_CODES.has(code)) {
        await store.updateItem(item.id, {
          status: "pending",
          submissionStarted: false,
          claimedAt: null,
          claimedBy: null,
          leaseExpiresAt: null,
        });
        await store.updateBatch(latestBatch.id, {
          status: "paused",
          pauseReason: msg.slice(0, 240),
        });
        stoppedReason = "systemic_error";
        break;
      }

      // Ambiguous thrown error after submissionStarted=true -> protect as unknown!
      await store.updateItem(item.id, {
        status: "unknown",
        errorCode: code,
        errorMessage: "Scheduling status is uncertain. Verify in Webpushr before retrying.",
        claimedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        finishedAt: finishedIso,
      });
      await store.markCampaignUnknown?.(
        item.campaignId,
        code,
        "Scheduling status is uncertain. Check Webpushr before submitting again.",
      );
    }

    await store.recomputeBatch(latestBatch.id);
    processedCount += 1;
  }

  if (processedCount >= maxItems && stoppedReason === "no_pending_items") {
    stoppedReason = "max_items_reached";
  }

  const finalDetail = await getScheduleBatchDetail(input.batchId, deps);
  await writeAudit("webpushr_schedule_batch_processed", input.batchId, input.actorUserId, {
    processedCount,
    stoppedReason,
    batchStatus: finalDetail.batch.status,
  });

  return {
    ...finalDetail,
    processedCount,
    stoppedReason,
  };
}

export async function pauseScheduleBatch(
  input: { batchId: string; actorUserId: string; reason?: string },
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;
  const batch = await store.getBatch(input.batchId);
  if (!batch) {
    throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
  }
  if (batch.status !== "queued" && batch.status !== "running") {
    throw new WebpushrError(
      `Only queued or running batches can be paused (current: ${batch.status}).`,
      409,
      "validation_error",
    );
  }
  await store.updateBatch(batch.id, {
    status: "paused",
    pauseReason: input.reason?.trim() || "Paused by operator.",
  });
  await writeAudit("webpushr_schedule_batch_paused", batch.id, input.actorUserId, {
    reason: input.reason ?? null,
  });
  return getScheduleBatchDetail(batch.id, deps);
}

export async function resumeScheduleBatch(
  input: { batchId: string; actorUserId: string },
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;
  const deliveryEnabled = deps.deliveryEnabled ?? isWebpushrDeliveryEnabled();
  const bulkDeliveryEnabled =
    deps.bulkDeliveryEnabled ?? isWebpushrBulkDeliveryEnabled();

  if (!deliveryEnabled || !bulkDeliveryEnabled) {
    throw new WebpushrError(
      !deliveryEnabled
        ? "Live campaign scheduling is disabled (WEBPUSHR_DELIVERY_ENABLED=false)."
        : "Bulk campaign scheduling is disabled (WEBPUSHR_BULK_DELIVERY_ENABLED=false).",
      403,
      "configuration_required",
    );
  }

  const batch = await store.getBatch(input.batchId);
  if (!batch) {
    throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
  }
  if (batch.status !== "paused") {
    throw new WebpushrError(
      `Only paused batches can be resumed (current: ${batch.status}).`,
      409,
      "validation_error",
    );
  }

  let resumeConnId = (batch as { connectionId?: string | null }).connectionId ?? null;
  if (!resumeConnId && !deps.loadConnection) {
    const batchItems = await store.listBatchItems(batch.id);
    const pending = batchItems.find((i) => i.status === "pending") ?? batchItems[0];
    if (pending) {
      const c = await (deps.loadCampaign ?? getHostedCampaign)(pending.campaignId).catch(() => null);
      resumeConnId = c?.connectionId ?? null;
    }
  }
  const conn = deps.loadConnection
    ? await deps.loadConnection()
    : await resolveOperationalWebpushrConnection(resumeConnId, { isLocal: false });
  if (!conn.connected) {
    throw new WebpushrError("Webpushr is not connected.", 400, "validation_error");
  }
  if (
    batch.connectionFingerprint &&
    conn.connectionFingerprint &&
    batch.connectionFingerprint !== conn.connectionFingerprint
  ) {
    throw new WebpushrError(
      "Webpushr connection settings changed. Create a new batch to confirm the new website.",
      409,
      "validation_error",
    );
  }

  const items = await store.listBatchItems(batch.id);
  const hasPending = items.some((i) => i.status === "pending");
  if (!hasPending) {
    await store.recomputeBatch(batch.id);
    return getScheduleBatchDetail(batch.id, deps);
  }

  await store.updateBatch(batch.id, { status: "queued", pauseReason: null });
  await writeAudit("webpushr_schedule_batch_resumed", batch.id, input.actorUserId, {});
  return getScheduleBatchDetail(batch.id, deps);
}

export async function stopScheduleBatch(
  input: { batchId: string; actorUserId: string },
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;
  const batch = await store.getBatch(input.batchId);
  if (!batch) {
    throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
  }
  if (
    batch.status === "completed" ||
    batch.status === "partial" ||
    batch.status === "failed" ||
    batch.status === "cancelled"
  ) {
    return getScheduleBatchDetail(batch.id, deps);
  }

  const items = await store.listBatchItems(batch.id);
  const nowIso = new Date((deps.nowMs ?? Date.now)()).toISOString();
  let cancelledCount = 0;

  // Cancel ONLY unsubmitted pending items; never modify scheduled/unknown/processing items.
  for (const item of items) {
    if (item.status === "pending") {
      await store.updateItem(item.id, {
        status: "cancelled",
        errorCode: "stopped_by_operator",
        errorMessage: "Cancelled before submission.",
        finishedAt: nowIso,
      });
      cancelledCount += 1;
    }
  }

  await store.updateBatch(batch.id, {
    status: "paused",
    pauseReason: "Stopped by operator.",
  });
  await store.recomputeBatch(batch.id);

  await writeAudit("webpushr_schedule_batch_stopped", batch.id, input.actorUserId, {
    cancelledCount,
  });
  return getScheduleBatchDetail(batch.id, deps);
}

export async function retryFailedBatchItems(
  input: {
    batchId: string;
    actorUserId: string;
    itemIds?: readonly string[];
  },
  deps: BulkSchedulingDeps = {},
): Promise<BatchDetailResponse & { retriedCount: number }> {
  const store = deps.store ?? createSupabaseBulkScheduleStore();
  const writeAudit = deps.writeAudit ?? defaultWriteBatchAudit;
  const loadCampaign =
    deps.loadCampaign ??
    (async (id: string) => getHostedCampaign(id).catch(() => null));
  const deliveryEnabled = deps.deliveryEnabled ?? isWebpushrDeliveryEnabled();
  const bulkDeliveryEnabled =
    deps.bulkDeliveryEnabled ?? isWebpushrBulkDeliveryEnabled();

  if (!deliveryEnabled || !bulkDeliveryEnabled) {
    throw new WebpushrError(
      !deliveryEnabled
        ? "Live campaign scheduling is disabled (WEBPUSHR_DELIVERY_ENABLED=false)."
        : "Bulk campaign scheduling is disabled (WEBPUSHR_BULK_DELIVERY_ENABLED=false).",
      403,
      "configuration_required",
    );
  }

  const batch = await store.getBatch(input.batchId);
  if (!batch) {
    throw new WebpushrError("Scheduling batch not found.", 404, "validation_error");
  }

  const items = await store.listBatchItems(batch.id);
  const filterSet = input.itemIds?.length ? new Set(input.itemIds) : null;
  let retriedCount = 0;

  // Retry ONLY definitive failures (never unknown, scheduled, cancelled, or blocked).
  for (const item of items) {
    if (filterSet && !filterSet.has(item.id)) continue;
    if (item.status !== "failed") continue;
    const latestCampaign = await loadCampaign(item.campaignId);
    if (!latestCampaign || latestCampaign.status !== "draft") continue;

    await store.updateItem(item.id, {
      status: "pending",
      submissionStarted: false,
      operationId: randomUUID(), // Fresh traceable attempt ID for explicit operator retry.
      campaignRevision: latestCampaign.revision,
      errorCode: null,
      errorMessage: null,
      claimedAt: null,
      claimedBy: null,
      leaseExpiresAt: null,
      finishedAt: null,
    });
    retriedCount += 1;
  }

  if (retriedCount > 0) {
    await store.updateBatch(batch.id, {
      status: "queued",
      pauseReason: null,
      finishedAt: null,
    });
    await store.recomputeBatch(batch.id);
  }

  await writeAudit("webpushr_schedule_batch_retried", batch.id, input.actorUserId, {
    retriedCount,
  });

  const detail = await getScheduleBatchDetail(batch.id, deps);
  return { ...detail, retriedCount };
}

/**
 * Isolated offline simulation runner using an in-memory store, shared
 * production payload builder (`buildWebpushrSendAllPayload`), and caller-supplied
 * mock sender. Guarantees:
 * - Zero production DB writes and zero external HTTP requests
 * - Original campaign timestamps, copy, URLs (incl. query params), images, and
 *   approval statuses are preserved verbatim (never rewritten with synthetic dates)
 * - `actual_schedule` uses real time and blocks past dates via normal eligibility rules
 * - `historical_simulation` injects a virtual clock strictly for this simulation run
 */
export async function simulateBulkScheduleBatch(input: {
  campaigns: readonly PushCampaign[];
  connectionFingerprint: string | null;
  websiteUrl: string;
  nowMs?: number;
  mode?: SimulationMode;
  simulatedNowMs?: number;
  mockSend: (
    campaign: PushCampaign,
    payload: WebpushrSendAllPayload,
  ) => Promise<ScheduleSingleCampaignResult>;
  maxItemsPerStep?: number;
  publicBaseUrlConfigured?: boolean;
  requireFingerprintMatch?: boolean;
  imageExists?: (assetId: string) => Promise<boolean>;
}): Promise<
  ProcessBatchStepResult & {
    simulation: true;
    simulationMode: SimulationMode;
    simulatedClockIso: string;
    payloadPreviews: SimulatedPayloadPreview[];
  }
> {
  const mode: SimulationMode = input.mode ?? "actual_schedule";
  const actualNowMs = input.nowMs ?? Date.now();
  const effectiveNowMs =
    mode === "historical_simulation"
      ? (input.simulatedNowMs ??
        resolveHistoricalSimulatedNowMs(input.campaigns, actualNowMs))
      : actualNowMs;

  // Defensive clone so caller snapshots / draft records are NEVER mutated.
  const snapshots: PushCampaign[] = input.campaigns.map((c) => ({ ...c }));
  const byId = new Map(snapshots.map((c) => [c.id, c]));
  const payloadByCampaignId = new Map<string, WebpushrSendAllPayload | null>();
  const mockAcceptedByCampaignId = new Map<string, boolean>();
  const memoryStore = createMemoryBulkScheduleStore();

  const deps: BulkSchedulingDeps = {
    store: memoryStore,
    nowMs: () => effectiveNowMs,
    deliveryEnabled: true,
    bulkDeliveryEnabled: true,
    publicBaseUrlConfigured: input.publicBaseUrlConfigured ?? true,
    loadCampaign: async (id) => byId.get(id) ?? null,
    listAllCampaigns: async () => [...snapshots],
    loadConnection: async () => ({
      connected: true,
      websiteName: "Offline Simulation",
      websiteUrl: input.websiteUrl,
      connectionFingerprint: input.connectionFingerprint,
      credentials: { apiKey: "sim_key", authToken: "sim_token" },
    }),
    checkImageExists: input.imageExists ?? (async () => true),
    hasActiveAttempt: async () => false,
    claimRateSlot: async () => true,
    sleep: async () => undefined,
    scheduleSingle: async (args) => {
      const target = byId.get(args.campaignId);
      if (!target) {
        return { outcome: "rejected", errorCode: "not_found", message: "Missing campaign" };
      }
      const imageUrl = target.imageAssetId
        ? `https://simulation.local/api/webpushr/images/SIM-${target.imageAssetId}`
        : undefined;
      let payload: WebpushrSendAllPayload;
      try {
        payload = buildWebpushrSendAllPayload(target, { imageUrl });
      } catch (err) {
        payloadByCampaignId.set(target.id, null);
        return {
          outcome: "rejected",
          errorCode: "invalid_send_at",
          message:
            err instanceof Error
              ? err.message
              : "Invalid scheduled delivery time.",
        };
      }
      payloadByCampaignId.set(target.id, payload);
      const sendResult = await input.mockSend(target, payload);
      mockAcceptedByCampaignId.set(target.id, sendResult.outcome === "accepted");
      return sendResult;
    },
    writeAudit: async () => undefined,
  };

  const created = await createScheduleBatch(
    {
      operationId: randomUUID(),
      items: snapshots.map((c) => ({
        campaignId: c.id,
        expectedRevision: c.revision,
      })),
      actorUserId: "offline-simulator",
      ...(input.connectionFingerprint
        ? { connectionFingerprint: input.connectionFingerprint }
        : {}),
    },
    deps,
  );
  let stepResult: ProcessBatchStepResult;
  const hasPendingItems = created.items.some((i) => i.status === "pending");
  if (hasPendingItems) {
    await confirmScheduleBatch(
      {
        batchId: created.batch.id,
        actorUserId: "offline-simulator",
        ...(input.connectionFingerprint
          ? { connectionFingerprint: input.connectionFingerprint }
          : {}),
      },
      deps,
    );
    stepResult = await processScheduleBatchStep(
      {
        batchId: created.batch.id,
        actorUserId: "offline-simulator",
        maxItems: input.maxItemsPerStep ?? Math.max(snapshots.length, 1),
      },
      deps,
    );
  } else {
    // All campaigns were blocked during preflight: finalize the simulated batch
    // so every blocked reason is returned clearly instead of throwing HTTP 400.
    await memoryStore.updateBatch(created.batch.id, {
      status: "failed",
      finishedAt: new Date(effectiveNowMs).toISOString(),
    });
    const finalizedBatch = await memoryStore.recomputeBatch(created.batch.id);
    const finalizedItems = await memoryStore.listBatchItems(created.batch.id);
    stepResult = {
      batch: finalizedBatch,
      items: finalizedItems,
      hasMore: false,
      executionModel: "bounded_serverless_resume",
      processedCount: 0,
      stoppedReason: "no_pending_items",
    };
  }

  // Build safe payload previews preserving exact original campaign snapshots.
  const itemByCampaignId = new Map(
    stepResult.items.map((item) => [item.campaignId, item]),
  );
  const payloadPreviews: SimulatedPayloadPreview[] = snapshots.map((c) => {
    const batchItem = itemByCampaignId.get(c.id);
    const capturedPayload = payloadByCampaignId.get(c.id);
    let previewPayload: WebpushrSendAllPayload | null = capturedPayload ?? null;
    if (previewPayload === null && capturedPayload === undefined) {
      try {
        previewPayload = buildWebpushrSendAllPayload(c, {
          imageUrl: c.imageAssetId
            ? `https://simulation.local/api/webpushr/images/SIM-${c.imageAssetId}`
            : undefined,
        });
      } catch {
        previewPayload = null;
      }
    }
    return {
      campaignId: c.id,
      campaignName: c.campaignName,
      plannedAt: c.plannedAt,
      timezone: c.timezone,
      audience: c.audience,
      imageAssetId: c.imageAssetId ?? null,
      imageLabel: c.imageAsset?.fileName ?? (c.imageAssetId ? `Asset ${c.imageAssetId.slice(0, 8)}` : null),
      sourceApprovalStatus: c.sourceApprovalStatus ?? null,
      reviewStatus: c.reviewStatus ?? null,
      imageReviewStatus: c.imageReviewStatus ?? null,
      validationSource: "local_eligibility",
      providerAccepted: mockAcceptedByCampaignId.get(c.id) === true,
      payload: previewPayload,
      blockedReason:
        batchItem && (batchItem.status === "blocked" || batchItem.status === "failed")
          ? (batchItem.errorMessage ?? null)
          : null,
    };
  });

  return {
    ...stepResult,
    simulation: true,
    simulationMode: mode,
    simulatedClockIso: new Date(effectiveNowMs).toISOString(),
    payloadPreviews,
  };
}
