import { randomUUID, timingSafeEqual } from "node:crypto";
import type { CampaignStatus, PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  DEFAULT_STATUS_SYNC_TIME_BUDGET_MS,
  evaluateAutoSyncEligibility,
  isValidProviderCampaignId,
  isWebpushrAutoSyncEnabled,
  isWebpushrStatusSyncEnabled,
  mapProviderCampaignStatus,
  MAX_STATUS_SYNC_BATCH_SIZE,
  MAX_STATUS_SYNC_TIME_BUDGET_MS,
  WEBPUSHR_STATUS_MIN_INTERVAL_MS,
  type CampaignDeliveryStatsRecord,
  type CampaignStatusSyncView,
  type StatusSyncErrorCode,
  type SyncState,
} from "@/features/webpushr/campaigns/status-sync-model";
import type { WebpushrCredentials } from "@/features/webpushr/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { getHostedCampaign, listHostedCampaigns } from "./campaigns";
import { WebpushrError } from "./errors";
import {
  WebpushrStatusClient,
  type ParsedWebpushrStatusMetrics,
  type WebpushrStatusFetchOutcome,
} from "./status-client";
import { resolveOperationalWebpushrConnection } from "./website-isolation";

const WORKSPACE_ID = "default";
const STATS_TABLE = "webpushr_campaign_delivery_stats";
const CAMPAIGNS_TABLE = "webpushr_campaigns";

const STATS_COLUMNS =
  "id,workspace_id,campaign_id,provider_campaign_id,connection_fingerprint,provider_status,total_attempts,successfully_sent,failed_to_send,delivered,clicked,closed,last_successful_sync_at,last_attempted_sync_at,last_sync_error_code,last_sync_error_message,consecutive_failures,created_at,updated_at";

const SYSTEMIC_SYNC_ERRORS = new Set<StatusSyncErrorCode>([
  "auth_failed",
  "rate_limited",
  "configuration_required",
]);

function mapStatsRow(row: Record<string, unknown>): CampaignDeliveryStatsRecord {
  const numOrNull = (val: unknown): number | null => {
    if (val === null || val === undefined) return null;
    const n = Number(val);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  };
  const providerStatus = (row.provider_status as string | null) ?? null;
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    campaignId: String(row.campaign_id),
    providerCampaignId: String(row.provider_campaign_id),
    connectionFingerprint: String(row.connection_fingerprint),
    providerStatus,
    normalizedProviderStatus: mapProviderCampaignStatus(providerStatus),
    totalAttempts: numOrNull(row.total_attempts),
    successfullySent: numOrNull(row.successfully_sent),
    failedToSend: numOrNull(row.failed_to_send),
    delivered: numOrNull(row.delivered),
    clicked: numOrNull(row.clicked),
    closed: numOrNull(row.closed),
    lastSuccessfulSyncAt: (row.last_successful_sync_at as string | null) ?? null,
    lastAttemptedSyncAt: (row.last_attempted_sync_at as string | null) ?? null,
    lastSyncErrorCode: (row.last_sync_error_code as StatusSyncErrorCode | null) ?? null,
    lastSyncErrorMessage: (row.last_sync_error_message as string | null) ?? null,
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export interface StatusSyncStore {
  getByCampaignId(campaignId: string): Promise<CampaignDeliveryStatsRecord | null>;
  listByCampaignIds(
    campaignIds: readonly string[],
  ): Promise<Map<string, CampaignDeliveryStatsRecord>>;
  /**
   * Idempotently saves a successful sync snapshot ONLY if `attemptedAtIso` is not
   * older than the stored `lastSuccessfulSyncAt` (prevents stale responses from
   * overwriting newer metrics).
   */
  upsertSuccess(input: {
    campaignId: string;
    providerCampaignId: string;
    connectionFingerprint: string;
    metrics: ParsedWebpushrStatusMetrics;
    attemptedAtIso: string;
  }): Promise<{ record: CampaignDeliveryStatsRecord; applied: boolean }>;
  /**
   * Records a sync failure while STRICTLY preserving last known good metrics,
   * providerStatus, and lastSuccessfulSyncAt.
   */
  recordFailure(input: {
    campaignId: string;
    providerCampaignId: string;
    connectionFingerprint: string;
    errorCode: StatusSyncErrorCode;
    errorMessage: string;
    attemptedAtIso: string;
  }): Promise<CampaignDeliveryStatsRecord>;
  /**
   * Transitions a campaign from `scheduled` -> `sent` ONLY on verified provider "Sent".
   * NEVER invents `delivered_at` and never changes status on sync errors or unknown values.
   */
  markCampaignSentIfScheduled(campaignId: string): Promise<boolean>;
  /**
   * Records `first_observed_sent_at` ONCE when Webpushr first confirms "Sent"
   * using trusted server clock. Immutable once set; never sets `delivered_at`.
   */
  recordFirstObservedSentIfMissing?(
    campaignId: string,
    observedAtIso: string,
  ): Promise<boolean>;
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Campaign status sync requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

export function createSupabaseStatusSyncStore(): StatusSyncStore {
  return {
    async getByCampaignId(campaignId) {
      const db = requireDb();
      const { data, error } = await db
        .from(STATS_TABLE)
        .select(STATS_COLUMNS)
        .eq("workspace_id", WORKSPACE_ID)
        .eq("campaign_id", campaignId)
        .maybeSingle();
      if (error) {
        throw new WebpushrError(
          "Could not read campaign delivery stats. Verify the Phase 7.1 migration.",
          503,
          "storage_error",
        );
      }
      return data ? mapStatsRow(data as Record<string, unknown>) : null;
    },

    async listByCampaignIds(campaignIds) {
      if (campaignIds.length === 0) return new Map();
      const db = requireDb();
      const { data, error } = await db
        .from(STATS_TABLE)
        .select(STATS_COLUMNS)
        .eq("workspace_id", WORKSPACE_ID)
        .in("campaign_id", [...new Set(campaignIds)]);
      if (error) {
        throw new WebpushrError(
          "Could not read campaign delivery stats.",
          503,
          "storage_error",
        );
      }
      const map = new Map<string, CampaignDeliveryStatsRecord>();
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        const mapped = mapStatsRow(row);
        map.set(mapped.campaignId, mapped);
      }
      return map;
    },

    async upsertSuccess(input) {
      const db = requireDb();
      const existing = await this.getByCampaignId(input.campaignId);
      if (existing) {
        // Atomic stale-response guard at DB update boundary: only overwrite when
        // attemptedAtIso is >= stored last_successful_sync_at.
        const { data: updated, error: updErr } = await db
          .from(STATS_TABLE)
          .update({
            provider_campaign_id: input.providerCampaignId,
            connection_fingerprint: input.connectionFingerprint,
            provider_status: input.metrics.providerStatus,
            total_attempts: input.metrics.totalAttempts,
            successfully_sent: input.metrics.successfullySent,
            failed_to_send: input.metrics.failedToSend,
            delivered: input.metrics.delivered,
            clicked: input.metrics.clicked,
            closed: input.metrics.closed,
            last_successful_sync_at: input.attemptedAtIso,
            last_attempted_sync_at: input.attemptedAtIso,
            last_sync_error_code: null,
            last_sync_error_message: null,
            consecutive_failures: 0,
          })
          .eq("workspace_id", WORKSPACE_ID)
          .eq("campaign_id", input.campaignId)
          .or(`last_successful_sync_at.is.null,last_successful_sync_at.lte.${input.attemptedAtIso}`)
          .select(STATS_COLUMNS)
          .maybeSingle();

        if (updErr) {
          throw new WebpushrError(
            "Could not persist campaign delivery stats.",
            503,
            "storage_error",
          );
        }
        if (!updated) {
          const fresh = await this.getByCampaignId(input.campaignId);
          return { record: fresh ?? existing, applied: false };
        }
        return { record: mapStatsRow(updated as Record<string, unknown>), applied: true };
      }

      const { data: inserted, error: insErr } = await db
        .from(STATS_TABLE)
        .insert({
          workspace_id: WORKSPACE_ID,
          campaign_id: input.campaignId,
          provider_campaign_id: input.providerCampaignId,
          connection_fingerprint: input.connectionFingerprint,
          provider_status: input.metrics.providerStatus,
          total_attempts: input.metrics.totalAttempts,
          successfully_sent: input.metrics.successfullySent,
          failed_to_send: input.metrics.failedToSend,
          delivered: input.metrics.delivered,
          clicked: input.metrics.clicked,
          closed: input.metrics.closed,
          last_successful_sync_at: input.attemptedAtIso,
          last_attempted_sync_at: input.attemptedAtIso,
          last_sync_error_code: null,
          last_sync_error_message: null,
          consecutive_failures: 0,
        })
        .select(STATS_COLUMNS)
        .single();

      if (insErr || !inserted) {
        // Concurrent insert won the race — retry once through the atomic stale-guarded update.
        if (insErr?.code === "23505") {
          const { data: raced } = await db
            .from(STATS_TABLE)
            .update({
              provider_campaign_id: input.providerCampaignId,
              connection_fingerprint: input.connectionFingerprint,
              provider_status: input.metrics.providerStatus,
              total_attempts: input.metrics.totalAttempts,
              successfully_sent: input.metrics.successfullySent,
              failed_to_send: input.metrics.failedToSend,
              delivered: input.metrics.delivered,
              clicked: input.metrics.clicked,
              closed: input.metrics.closed,
              last_successful_sync_at: input.attemptedAtIso,
              last_attempted_sync_at: input.attemptedAtIso,
              last_sync_error_code: null,
              last_sync_error_message: null,
              consecutive_failures: 0,
            })
            .eq("workspace_id", WORKSPACE_ID)
            .eq("campaign_id", input.campaignId)
            .or(`last_successful_sync_at.is.null,last_successful_sync_at.lte.${input.attemptedAtIso}`)
            .select(STATS_COLUMNS)
            .maybeSingle();
          if (raced) {
            return { record: mapStatsRow(raced as Record<string, unknown>), applied: true };
          }
          const fresh = await this.getByCampaignId(input.campaignId);
          if (fresh) return { record: fresh, applied: false };
        }
        throw new WebpushrError(
          "Could not persist campaign delivery stats.",
          503,
          "storage_error",
        );
      }
      return { record: mapStatsRow(inserted as Record<string, unknown>), applied: true };
    },

    async recordFailure(input) {
      const existing = await this.getByCampaignId(input.campaignId);
      const db = requireDb();

      // Strictly preserve last known good provider_status, metrics, and last_successful_sync_at.
      // Atomic stale-failure guard: ignore failures older than a newer successful sync.
      if (existing) {
        if (
          existing.lastSuccessfulSyncAt &&
          Date.parse(input.attemptedAtIso) < Date.parse(existing.lastSuccessfulSyncAt)
        ) {
          return existing;
        }
        const { data, error } = await db
          .from(STATS_TABLE)
          .update({
            last_attempted_sync_at: input.attemptedAtIso,
            last_sync_error_code: input.errorCode,
            last_sync_error_message: input.errorMessage.slice(0, 240),
            consecutive_failures: existing.consecutiveFailures + 1,
          })
          .eq("workspace_id", WORKSPACE_ID)
          .eq("campaign_id", input.campaignId)
          .or(`last_successful_sync_at.is.null,last_successful_sync_at.lte.${input.attemptedAtIso}`)
          .select(STATS_COLUMNS)
          .maybeSingle();
        if (error) {
          throw new WebpushrError(
            "Could not update campaign sync error status.",
            503,
            "storage_error",
          );
        }
        if (!data) {
          const fresh = await this.getByCampaignId(input.campaignId);
          return fresh ?? existing;
        }
        return mapStatsRow(data as Record<string, unknown>);
      }

      const { data, error } = await db
        .from(STATS_TABLE)
        .insert({
          workspace_id: WORKSPACE_ID,
          campaign_id: input.campaignId,
          provider_campaign_id: input.providerCampaignId,
          connection_fingerprint: input.connectionFingerprint,
          provider_status: null,
          total_attempts: null,
          successfully_sent: null,
          failed_to_send: null,
          delivered: null,
          clicked: null,
          closed: null,
          last_successful_sync_at: null,
          last_attempted_sync_at: input.attemptedAtIso,
          last_sync_error_code: input.errorCode,
          last_sync_error_message: input.errorMessage.slice(0, 240),
          consecutive_failures: 1,
        })
        .select(STATS_COLUMNS)
        .single();
      if (error || !data) {
        throw new WebpushrError(
          "Could not persist campaign sync error status.",
          503,
          "storage_error",
        );
      }
      return mapStatsRow(data as Record<string, unknown>);
    },

    async markCampaignSentIfScheduled(campaignId) {
      const db = requireDb();
      // NEVER invent delivered_at — provider status API does not supply an actual delivery timestamp.
      const { data, error } = await db
        .from(CAMPAIGNS_TABLE)
        .update({ status: "sent" })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", campaignId)
        .eq("status", "scheduled")
        .select("id")
        .maybeSingle();
      if (error) {
        throw new WebpushrError(
          "Could not reconcile campaign status to Sent.",
          503,
          "storage_error",
        );
      }
      return Boolean(data);
    },

    async recordFirstObservedSentIfMissing(campaignId, observedAtIso) {
      const db = requireDb();
      const { data, error } = await db
        .from(CAMPAIGNS_TABLE)
        .update({ first_observed_sent_at: observedAtIso })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", campaignId)
        .is("first_observed_sent_at", null)
        .select("id")
        .maybeSingle();
      if (error) {
        return false;
      }
      return Boolean(data);
    },
  };
}

/**
 * Isolated in-memory store for offline tests & simulations.
 * NEVER touches Supabase or production campaign tables.
 */
export function createMemoryStatusSyncStore(
  campaigns?: Map<string, PushCampaign>,
): StatusSyncStore {
  const rows = new Map<string, CampaignDeliveryStatsRecord>();

  return {
    async getByCampaignId(campaignId) {
      const found = rows.get(campaignId);
      return found ? { ...found } : null;
    },

    async listByCampaignIds(campaignIds) {
      const map = new Map<string, CampaignDeliveryStatsRecord>();
      for (const id of campaignIds) {
        const found = rows.get(id);
        if (found) map.set(id, { ...found });
      }
      return map;
    },

    async upsertSuccess(input) {
      const existing = rows.get(input.campaignId);
      if (
        existing?.lastSuccessfulSyncAt &&
        Date.parse(input.attemptedAtIso) < Date.parse(existing.lastSuccessfulSyncAt)
      ) {
        return { record: { ...existing }, applied: false };
      }

      const next: CampaignDeliveryStatsRecord = {
        id: existing?.id ?? randomUUID(),
        workspaceId: WORKSPACE_ID,
        campaignId: input.campaignId,
        providerCampaignId: input.providerCampaignId,
        connectionFingerprint: input.connectionFingerprint,
        providerStatus: input.metrics.providerStatus,
        normalizedProviderStatus: input.metrics.normalizedProviderStatus,
        totalAttempts: input.metrics.totalAttempts,
        successfullySent: input.metrics.successfullySent,
        failedToSend: input.metrics.failedToSend,
        delivered: input.metrics.delivered,
        clicked: input.metrics.clicked,
        closed: input.metrics.closed,
        lastSuccessfulSyncAt: input.attemptedAtIso,
        lastAttemptedSyncAt: input.attemptedAtIso,
        lastSyncErrorCode: null,
        lastSyncErrorMessage: null,
        consecutiveFailures: 0,
        createdAt: existing?.createdAt ?? input.attemptedAtIso,
        updatedAt: input.attemptedAtIso,
      };
      rows.set(input.campaignId, next);
      return { record: { ...next }, applied: true };
    },

    async recordFailure(input) {
      const existing = rows.get(input.campaignId);
      // Stale-failure guard: ignore failures older than a newer successful sync.
      if (
        existing?.lastSuccessfulSyncAt &&
        Date.parse(input.attemptedAtIso) < Date.parse(existing.lastSuccessfulSyncAt)
      ) {
        return { ...existing };
      }
      const next: CampaignDeliveryStatsRecord = existing
        ? {
            ...existing,
            lastAttemptedSyncAt: input.attemptedAtIso,
            lastSyncErrorCode: input.errorCode,
            lastSyncErrorMessage: input.errorMessage.slice(0, 240),
            consecutiveFailures: existing.consecutiveFailures + 1,
            updatedAt: input.attemptedAtIso,
          }
        : {
            id: randomUUID(),
            workspaceId: WORKSPACE_ID,
            campaignId: input.campaignId,
            providerCampaignId: input.providerCampaignId,
            connectionFingerprint: input.connectionFingerprint,
            providerStatus: null,
            normalizedProviderStatus: "unknown",
            totalAttempts: null,
            successfullySent: null,
            failedToSend: null,
            delivered: null,
            clicked: null,
            closed: null,
            lastSuccessfulSyncAt: null,
            lastAttemptedSyncAt: input.attemptedAtIso,
            lastSyncErrorCode: input.errorCode,
            lastSyncErrorMessage: input.errorMessage.slice(0, 240),
            consecutiveFailures: 1,
            createdAt: input.attemptedAtIso,
            updatedAt: input.attemptedAtIso,
          };
      rows.set(input.campaignId, next);
      return { ...next };
    },

    async markCampaignSentIfScheduled(campaignId) {
      const camp = campaigns?.get(campaignId);
      if (!camp || camp.status !== "scheduled") return false;
      camp.status = "sent";
      return true;
    },

    async recordFirstObservedSentIfMissing(campaignId, observedAtIso) {
      const camp = campaigns?.get(campaignId);
      if (!camp || camp.firstObservedSentAt) return false;
      camp.firstObservedSentAt = observedAtIso;
      return true;
    },
  };
}

export function evaluateCampaignStatusSyncEligibility(
  campaign: Pick<PushCampaign, "status" | "providerCampaignId">,
  opts: {
    connectionFingerprint: string | null;
    existingStats?: CampaignDeliveryStatsRecord | null;
  },
): { eligible: boolean; reason: string | null; code: StatusSyncErrorCode | null } {
  if (campaign.status === "draft") {
    return {
      eligible: false,
      code: "not_eligible",
      reason: "Draft campaigns have not been scheduled with Webpushr.",
    };
  }
  if (campaign.status === "scheduling" || campaign.status === "schedule_unknown") {
    return {
      eligible: false,
      code: "not_eligible",
      reason: "Campaign requires manual scheduling reconciliation before status sync.",
    };
  }
  if (!campaign.providerCampaignId) {
    return {
      eligible: false,
      code: "not_eligible",
      reason: "Campaign does not have a Webpushr campaign ID.",
    };
  }
  if (/^SIM-/i.test(campaign.providerCampaignId.trim())) {
    return {
      eligible: false,
      code: "invalid_campaign_id",
      reason: "Simulated campaigns (SIM-*) cannot be synchronized with Webpushr.",
    };
  }
  if (!isValidProviderCampaignId(campaign.providerCampaignId)) {
    return {
      eligible: false,
      code: "invalid_campaign_id",
      reason: "Campaign has an invalid Webpushr campaign ID.",
    };
  }
  if (!opts.connectionFingerprint) {
    return {
      eligible: false,
      code: "configuration_required",
      reason: "Webpushr is not connected.",
    };
  }
  if (
    opts.existingStats &&
    opts.existingStats.connectionFingerprint !== opts.connectionFingerprint
  ) {
    return {
      eligible: false,
      code: "connection_mismatch",
      reason:
        "Existing delivery stats belong to a different Webpushr website connection.",
    };
  }
  return { eligible: true, code: null, reason: null };
}

function resolveSyncState(
  eligible: boolean,
  eligibilityCode: StatusSyncErrorCode | null,
  stats: CampaignDeliveryStatsRecord | null,
): SyncState {
  if (eligibilityCode === "connection_mismatch") return "connection_mismatch";
  if (!eligible) return "not_eligible";
  if (!stats) return "never_synced";
  if (stats.lastSyncErrorCode) return "error";
  if (stats.lastSuccessfulSyncAt) return "synced";
  return "never_synced";
}

export interface StatusSyncDeps {
  store?: StatusSyncStore;
  syncEnabled?: boolean;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
  loadCampaign?: (id: string) => Promise<PushCampaign | null>;
  listAllCampaigns?: () => Promise<PushCampaign[]>;
  loadConnection?: () => Promise<{
    connected: boolean;
    connectionFingerprint: string | null;
    credentials: WebpushrCredentials | null;
  }>;
  claimRateSlot?: () => Promise<boolean>;
  fetchStatus?: (
    credentials: WebpushrCredentials,
    providerCampaignId: string,
  ) => Promise<WebpushrStatusFetchOutcome>;
}

async function defaultClaimRateSlot(): Promise<boolean> {
  if (!getSupabaseSecretKey()) return false;
  const db = createSupabaseAdminClient();
  const { data, error } = await db.rpc("claim_webpushr_rate_slot", {
    p_min_interval_ms: WEBPUSHR_STATUS_MIN_INTERVAL_MS,
  });
  if (error) return true;
  return Boolean(data);
}

/**
 * Pure read-only stats snapshot loader. NEVER invokes Webpushr API.
 */
export async function getCampaignDeliveryStatsView(
  campaignId: string,
  deps: StatusSyncDeps = {},
): Promise<CampaignStatusSyncView> {
  const store = deps.store ?? createSupabaseStatusSyncStore();
  const loadCampaign =
    deps.loadCampaign ??
    (async (id: string) => getHostedCampaign(id).catch(() => null));
  const syncEnabled = deps.syncEnabled ?? isWebpushrStatusSyncEnabled();

  const campaign = await loadCampaign(campaignId);
  if (!campaign) {
    throw new WebpushrError("Campaign not found.", 404, "validation_error");
  }

  const [stats, conn] = await Promise.all([
    store.getByCampaignId(campaign.id),
    (deps.loadConnection
      ? deps.loadConnection()
      : resolveOperationalWebpushrConnection(campaign.connectionId ?? null, { isLocal: false })
    ).catch(() => ({
      connected: false,
      connectionFingerprint: null,
      credentials: null,
    })),
  ]);

  const eligibility = evaluateCampaignStatusSyncEligibility(campaign, {
    connectionFingerprint: conn.connectionFingerprint,
    existingStats: stats,
  });

  return {
    campaignId: campaign.id,
    schedulingStatus: campaign.status,
    providerCampaignId: campaign.providerCampaignId ?? null,
    providerStatus: stats?.providerStatus ?? null,
    normalizedProviderStatus: stats?.normalizedProviderStatus ?? "unknown",
    syncStatus: resolveSyncState(eligibility.eligible, eligibility.code, stats),
    syncEnabled,
    eligible: eligibility.eligible,
    eligibilityReason: eligibility.reason,
    stats,
  };
}

export interface SingleStatusSyncResult {
  campaignId: string;
  outcome: "synced" | "skipped" | "failed" | "stale_ignored";
  statusTransitionedToSent: boolean;
  errorCode: StatusSyncErrorCode | null;
  errorMessage: string | null;
  view: CampaignStatusSyncView;
}

/**
 * Synchronizes status and performance metrics for a single eligible campaign.
 * Strictly read-only toward Webpushr and never modifies delivery assets or timestamps.
 */
export async function syncSingleCampaignStatus(
  campaignId: string,
  deps: StatusSyncDeps = {},
): Promise<SingleStatusSyncResult> {
  const syncEnabled = deps.syncEnabled ?? isWebpushrStatusSyncEnabled();
  if (!syncEnabled) {
    throw new WebpushrError(
      "Campaign status synchronization is disabled (WEBPUSHR_STATUS_SYNC_ENABLED=false).",
      403,
      "configuration_required",
    );
  }

  const store = deps.store ?? createSupabaseStatusSyncStore();
  const loadCampaign =
    deps.loadCampaign ??
    (async (id: string) => getHostedCampaign(id).catch(() => null));
  const claimRate = deps.claimRateSlot ?? defaultClaimRateSlot;
  const sleep =
    deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const nowIso = new Date((deps.nowMs ?? Date.now)()).toISOString();

  const campaign = await loadCampaign(campaignId);
  if (!campaign) {
    throw new WebpushrError("Campaign not found.", 404, "validation_error");
  }

  const [existingStats, conn] = await Promise.all([
    store.getByCampaignId(campaign.id),
    deps.loadConnection
      ? deps.loadConnection()
      : resolveOperationalWebpushrConnection(campaign.connectionId ?? null, { isLocal: false }),
  ]);

  const eligibility = evaluateCampaignStatusSyncEligibility(campaign, {
    connectionFingerprint: conn.connected ? conn.connectionFingerprint : null,
    existingStats,
  });

  if (!eligibility.eligible || !conn.credentials || !conn.connectionFingerprint) {
    const reason = eligibility.reason ?? "Webpushr is not connected.";
    const code = eligibility.code ?? "configuration_required";
    return {
      campaignId: campaign.id,
      outcome: "skipped",
      statusTransitionedToSent: false,
      errorCode: code,
      errorMessage: reason,
      view: {
        campaignId: campaign.id,
        schedulingStatus: campaign.status,
        providerCampaignId: campaign.providerCampaignId ?? null,
        providerStatus: existingStats?.providerStatus ?? null,
        normalizedProviderStatus: existingStats?.normalizedProviderStatus ?? "unknown",
        syncStatus: resolveSyncState(false, code, existingStats),
        syncEnabled,
        eligible: false,
        eligibilityReason: reason,
        stats: existingStats,
      },
    };
  }

  // Respect shared DB rate limiter (1100 ms minimum across scheduling + status sync).
  let slotClaimed = await claimRate();
  if (!slotClaimed) {
    await sleep(WEBPUSHR_STATUS_MIN_INTERVAL_MS);
    slotClaimed = await claimRate();
  }
  if (!slotClaimed) {
    return {
      campaignId: campaign.id,
      outcome: "failed",
      statusTransitionedToSent: false,
      errorCode: "rate_limited",
      errorMessage: "Webpushr rate limit cooldown required. Try again shortly.",
      view: {
        campaignId: campaign.id,
        schedulingStatus: campaign.status,
        providerCampaignId: campaign.providerCampaignId,
        providerStatus: existingStats?.providerStatus ?? null,
        normalizedProviderStatus: existingStats?.normalizedProviderStatus ?? "unknown",
        syncStatus: existingStats?.lastSyncErrorCode ? "error" : existingStats ? "synced" : "never_synced",
        syncEnabled,
        eligible: true,
        eligibilityReason: null,
        stats: existingStats,
      },
    };
  }

  const fetchStatus =
    deps.fetchStatus ??
    ((credentials, id) =>
      new WebpushrStatusClient(credentials, { sleep }).fetchCampaignStatus(id));

  const providerResult = await fetchStatus(
    conn.credentials,
    campaign.providerCampaignId!,
  );

  if (!providerResult.ok) {
    const updatedStats = await store.recordFailure({
      campaignId: campaign.id,
      providerCampaignId: campaign.providerCampaignId!,
      connectionFingerprint: conn.connectionFingerprint,
      errorCode: providerResult.errorCode,
      errorMessage: providerResult.message,
      attemptedAtIso: nowIso,
    });
    return {
      campaignId: campaign.id,
      outcome: "failed",
      statusTransitionedToSent: false,
      errorCode: providerResult.errorCode,
      errorMessage: providerResult.message,
      view: {
        campaignId: campaign.id,
        schedulingStatus: campaign.status, // Never mark campaign failed on sync error!
        providerCampaignId: campaign.providerCampaignId,
        providerStatus: updatedStats.providerStatus,
        normalizedProviderStatus: updatedStats.normalizedProviderStatus,
        syncStatus: "error",
        syncEnabled,
        eligible: true,
        eligibilityReason: null,
        stats: updatedStats,
      },
    };
  }

  const { record: updatedStats, applied } = await store.upsertSuccess({
    campaignId: campaign.id,
    providerCampaignId: campaign.providerCampaignId!,
    connectionFingerprint: conn.connectionFingerprint,
    metrics: providerResult.data,
    attemptedAtIso: nowIso,
  });

  if (!applied) {
    return {
      campaignId: campaign.id,
      outcome: "stale_ignored",
      statusTransitionedToSent: false,
      errorCode: null,
      errorMessage: "Older sync response ignored to preserve newer metrics.",
      view: {
        campaignId: campaign.id,
        schedulingStatus: campaign.status,
        providerCampaignId: campaign.providerCampaignId,
        providerStatus: updatedStats.providerStatus,
        normalizedProviderStatus: updatedStats.normalizedProviderStatus,
        syncStatus: "synced",
        syncEnabled,
        eligible: true,
        eligibilityReason: null,
        stats: updatedStats,
      },
    };
  }

  // Reconcile Scheduled -> Sent ONLY when provider explicitly reports "Sent".
  // Unknown statuses never alter existing campaign status.
  let transitioned = false;
  let nextSchedulingStatus: CampaignStatus = campaign.status;
  if (providerResult.data.normalizedProviderStatus === "sent") {
    if (campaign.status === "scheduled") {
      transitioned = await store.markCampaignSentIfScheduled(campaign.id);
      if (transitioned) nextSchedulingStatus = "sent";
    }
    // Immutable server-side fallback anchor for retention (TD-33); never sets deliveredAt.
    // Guard against simulation IDs defensively.
    if (
      isValidProviderCampaignId(campaign.providerCampaignId) &&
      !campaign.firstObservedSentAt &&
      store.recordFirstObservedSentIfMissing
    ) {
      await store.recordFirstObservedSentIfMissing(campaign.id, nowIso);
    }
  }

  return {
    campaignId: campaign.id,
    outcome: "synced",
    statusTransitionedToSent: transitioned,
    errorCode: null,
    errorMessage: null,
    view: {
      campaignId: campaign.id,
      schedulingStatus: nextSchedulingStatus,
      providerCampaignId: campaign.providerCampaignId,
      providerStatus: updatedStats.providerStatus,
      normalizedProviderStatus: updatedStats.normalizedProviderStatus,
      syncStatus: "synced",
      syncEnabled,
      eligible: true,
      eligibilityReason: null,
      stats: updatedStats,
    },
  };
}

export interface BulkStatusSyncResult {
  totalEligible: number;
  processedCount: number;
  syncedCount: number;
  skippedCount: number;
  failedCount: number;
  transitionedToSentCount: number;
  hasMore: boolean;
  stoppedReason: "completed" | "budget_exhausted" | "max_items" | "systemic_error";
  results: SingleStatusSyncResult[];
}

/**
 * Bounded sequential multi-campaign synchronization orchestrator.
 * Supports partial success and serves as the foundation for Phase 7.3 automatic sync.
 */
export async function syncMultipleCampaignStatuses(
  input: {
    campaignIds?: readonly string[];
    maxItems?: number;
    timeBudgetMs?: number;
  } = {},
  deps: StatusSyncDeps = {},
): Promise<BulkStatusSyncResult> {
  const syncEnabled = deps.syncEnabled ?? isWebpushrStatusSyncEnabled();
  if (!syncEnabled) {
    throw new WebpushrError(
      "Campaign status synchronization is disabled (WEBPUSHR_STATUS_SYNC_ENABLED=false).",
      403,
      "configuration_required",
    );
  }

  const getNow = deps.nowMs ?? Date.now;
  const startMs = getNow();
  const maxItems = Math.min(
    MAX_STATUS_SYNC_BATCH_SIZE,
    Math.max(1, input.maxItems ?? MAX_STATUS_SYNC_BATCH_SIZE),
  );
  const timeBudgetMs = Math.min(
    MAX_STATUS_SYNC_TIME_BUDGET_MS,
    Math.max(1000, input.timeBudgetMs ?? DEFAULT_STATUS_SYNC_TIME_BUDGET_MS),
  );

  const listAll =
    deps.listAllCampaigns ??
    (() => listHostedCampaigns({ scope: "history", timeZone: "Asia/Jakarta" }));
  const store = deps.store ?? createSupabaseStatusSyncStore();
  const sleep =
    deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  const allCampaigns = await listAll();
  type StatusConn = {
    connected: boolean;
    connectionFingerprint: string | null;
    credentials: WebpushrCredentials | null;
  };
  const connCache = new Map<string, StatusConn>();
  const resolveForCampaign = async (c: PushCampaign): Promise<StatusConn> => {
    if (deps.loadConnection) return deps.loadConnection();
    const key = c.connectionId ?? "";
    if (!key) {
      return {
        connected: false,
        connectionFingerprint: null,
        credentials: null,
      };
    }
    const hit = connCache.get(key);
    if (hit) return hit;
    const resolved = await resolveOperationalWebpushrConnection(key, { isLocal: false });
    connCache.set(key, resolved);
    return resolved;
  };

  const requestedSet = input.campaignIds?.length
    ? new Set(input.campaignIds)
    : null;

  const candidates = allCampaigns.filter((c) =>
    requestedSet ? requestedSet.has(c.id) : true,
  );
  const statsMap = await store.listByCampaignIds(candidates.map((c) => c.id));
  const resolvedByCampaign = new Map<string, StatusConn>();
  for (const c of candidates) {
    resolvedByCampaign.set(c.id, await resolveForCampaign(c));
  }

  // Eligible campaigns (both Scheduled and Sent are included so post-send metrics update).
  const eligibleCandidates = candidates.filter((c) => {
    const conn = resolvedByCampaign.get(c.id);
    return evaluateCampaignStatusSyncEligibility(c, {
      connectionFingerprint: conn?.connected ? conn.connectionFingerprint : null,
      existingStats: statsMap.get(c.id) ?? null,
    }).eligible;
  });

  // Sort least-recently-attempted first so Phase 7.3 rotation stays fair.
  eligibleCandidates.sort((a, b) => {
    const aMs = statsMap.get(a.id)?.lastAttemptedSyncAt
      ? Date.parse(statsMap.get(a.id)!.lastAttemptedSyncAt!)
      : 0;
    const bMs = statsMap.get(b.id)?.lastAttemptedSyncAt
      ? Date.parse(statsMap.get(b.id)!.lastAttemptedSyncAt!)
      : 0;
    return aMs - bMs || a.id.localeCompare(b.id);
  });

  const results: SingleStatusSyncResult[] = [];
  let syncedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let transitionedToSentCount = 0;
  let stoppedReason: BulkStatusSyncResult["stoppedReason"] = "completed";

  for (let i = 0; i < eligibleCandidates.length; i += 1) {
    if (results.length >= maxItems) {
      stoppedReason = "max_items";
      break;
    }
    if (results.length > 0 && getNow() - startMs >= timeBudgetMs) {
      stoppedReason = "budget_exhausted";
      break;
    }
    if (i > 0) {
      await sleep(WEBPUSHR_STATUS_MIN_INTERVAL_MS);
    }

    const target = eligibleCandidates[i]!;
    const targetConn = resolvedByCampaign.get(target.id)!;
    const single = await syncSingleCampaignStatus(target.id, {
      ...deps,
      loadCampaign: async (id) => (id === target.id ? target : null),
      loadConnection: async () => targetConn,
    });
    results.push(single);

    if (single.outcome === "synced") {
      syncedCount += 1;
      if (single.statusTransitionedToSent) transitionedToSentCount += 1;
    } else if (single.outcome === "skipped" || single.outcome === "stale_ignored") {
      skippedCount += 1;
    } else {
      failedCount += 1;
      if (single.errorCode && SYSTEMIC_SYNC_ERRORS.has(single.errorCode)) {
        stoppedReason = "systemic_error";
        break;
      }
    }
  }

  return {
    totalEligible: eligibleCandidates.length,
    processedCount: results.length,
    syncedCount,
    skippedCount,
    failedCount,
    transitionedToSentCount,
    hasMore: results.length < eligibleCandidates.length && stoppedReason !== "systemic_error",
    stoppedReason,
    results,
  };
}

/**
 * Constant-time Bearer token verification using WEBPUSHR_STATUS_SYNC_CRON_SECRET.
 * Fail-closed when secret is missing or shorter than 16 characters.
 */
export function verifyStatusSyncCronAuthorization(
  authorizationHeader: string | null,
): { ok: true } | { ok: false; status: number; error: string } {
  const configured = process.env.WEBPUSHR_STATUS_SYNC_CRON_SECRET?.trim() ?? "";
  if (configured.length < 16) {
    return {
      ok: false,
      status: 503,
      error: "Status sync scheduler secret is not configured.",
    };
  }
  if (!authorizationHeader || !authorizationHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }
  const token = authorizationHeader.slice("Bearer ".length).trim();
  const a = Buffer.from(token);
  const b = Buffer.from(configured);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }
  return { ok: true };
}

export interface StatusSyncLockStore {
  claim(owner: string, leaseSeconds: number, nowMs: number): Promise<boolean>;
  release(
    owner: string,
    summary: {
      status: "succeeded" | "partial" | "failed" | "skipped";
      processedCount: number;
      remainingCount: number;
      nowIso: string;
    },
  ): Promise<void>;
}

export function createSupabaseStatusSyncLockStore(): StatusSyncLockStore {
  return {
    async claim(owner, leaseSeconds) {
      const db = requireDb();
      const { data, error } = await db.rpc("claim_webpushr_status_sync_lock", {
        p_owner: owner,
        p_lease_seconds: leaseSeconds,
      });
      if (error) {
        throw new WebpushrError(
          "Could not acquire status sync lock. Verify the Phase 7.3 migration.",
          503,
          "storage_error",
        );
      }
      return Boolean(data);
    },
    async release(owner, summary) {
      const db = requireDb();
      await db
        .from("webpushr_status_sync_lock")
        .update({
          lease_owner: null,
          lease_expires_at: null,
          last_run_at: summary.nowIso,
          last_run_status: summary.status,
          last_processed_count: summary.processedCount,
          last_remaining_count: summary.remainingCount,
        })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("lease_owner", owner);
    },
  };
}

export function createMemoryStatusSyncLockStore(): StatusSyncLockStore {
  let leaseOwner: string | null = null;
  let leaseExpiresAtMs: number | null = null;
  return {
    async claim(owner, leaseSeconds, nowMs) {
      if (leaseExpiresAtMs !== null && leaseExpiresAtMs >= nowMs) {
        return false;
      }
      leaseOwner = owner;
      leaseExpiresAtMs = nowMs + Math.max(15, leaseSeconds) * 1000;
      return true;
    },
    async release(owner) {
      if (leaseOwner === owner) {
        leaseOwner = null;
        leaseExpiresAtMs = null;
      }
    },
  };
}

export interface AutoStatusSyncSummary {
  status: "succeeded" | "partial" | "failed" | "skipped";
  eligibleCount: number;
  processedCount: number;
  syncedCount: number;
  failedCount: number;
  skippedCount: number;
  remainingCount: number;
  manualReviewCount: number;
  transitionedToSentCount: number;
  stoppedReason:
    | "completed"
    | "budget_exhausted"
    | "max_items"
    | "systemic_error"
    | "lock_busy"
    | "flags_disabled"
    | "not_connected";
}

/**
 * Automated daily status sync runner (target: 23:00 WIB / 16:00 UTC).
 * Reuses `syncSingleCampaignStatus()`, shared DB rate limiter (1100 ms),
 * and atomic DB lease lock to prevent overlapping executions.
 */
export async function runAutomaticStatusSync(
  deps: StatusSyncDeps & {
    autoSyncEnabled?: boolean;
    lockStore?: StatusSyncLockStore;
    maxItems?: number;
    timeBudgetMs?: number;
  } = {},
): Promise<AutoStatusSyncSummary> {
  const autoEnabled = deps.autoSyncEnabled ?? isWebpushrAutoSyncEnabled();
  const syncEnabled = deps.syncEnabled ?? isWebpushrStatusSyncEnabled();

  if (!syncEnabled || !autoEnabled) {
    return {
      status: "skipped",
      eligibleCount: 0,
      processedCount: 0,
      syncedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      remainingCount: 0,
      manualReviewCount: 0,
      transitionedToSentCount: 0,
      stoppedReason: "flags_disabled",
    };
  }

  const getNow = deps.nowMs ?? Date.now;
  const startMs = getNow();
  const owner = `cron-${randomUUID().slice(0, 8)}`;
  const lockStore = deps.lockStore ?? createSupabaseStatusSyncLockStore();

  const claimed = await lockStore.claim(owner, 60, startMs);
  if (!claimed) {
    return {
      status: "skipped",
      eligibleCount: 0,
      processedCount: 0,
      syncedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      remainingCount: 0,
      manualReviewCount: 0,
      transitionedToSentCount: 0,
      stoppedReason: "lock_busy",
    };
  }

  let runStatus: AutoStatusSyncSummary["status"] = "succeeded";
  let eligibleCount = 0;
  let processedCount = 0;
  let syncedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let manualReviewCount = 0;
  let transitionedToSentCount = 0;
  let stoppedReason: AutoStatusSyncSummary["stoppedReason"] = "completed";

  try {
    const maxItems = Math.min(
      MAX_STATUS_SYNC_BATCH_SIZE,
      Math.max(1, deps.maxItems ?? MAX_STATUS_SYNC_BATCH_SIZE),
    );
    const timeBudgetMs = Math.min(
      MAX_STATUS_SYNC_TIME_BUDGET_MS,
      Math.max(1000, deps.timeBudgetMs ?? DEFAULT_STATUS_SYNC_TIME_BUDGET_MS),
    );

    const store = deps.store ?? createSupabaseStatusSyncStore();
    const listAll =
      deps.listAllCampaigns ??
      (() => listHostedCampaigns({ scope: "history", timeZone: "Asia/Jakarta" }));
    const sleep =
      deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

    const allCampaigns = await listAll();
    type AutoStatusConn = {
      connected: boolean;
      connectionFingerprint: string | null;
      credentials: WebpushrCredentials | null;
    };
    const connCache = new Map<string, AutoStatusConn>();
    const resolveForCampaign = async (c: PushCampaign): Promise<AutoStatusConn> => {
      if (deps.loadConnection) return deps.loadConnection();
      const key = c.connectionId ?? "";
      if (!key) {
        return {
          connected: false,
          connectionFingerprint: null,
          credentials: null,
        };
      }
      const hit = connCache.get(key);
      if (hit) return hit;
      const resolved = await resolveOperationalWebpushrConnection(key, { isLocal: false });
      connCache.set(key, resolved);
      return resolved;
    };

    const statsMap = await store.listByCampaignIds(allCampaigns.map((c) => c.id));
    const eligibleEntries: {
      campaign: PushCampaign;
      conn: AutoStatusConn;
      priority: number;
      lastAttemptMs: number;
    }[] = [];

    let anyConnected = false;
    for (const c of allCampaigns) {
      const cConn = await resolveForCampaign(c);
      if (cConn.connected && cConn.connectionFingerprint) {
        anyConnected = true;
      } else {
        continue;
      }
      const stats = statsMap.get(c.id) ?? null;
      const decision = evaluateAutoSyncEligibility(c, stats, {
        connectionFingerprint: cConn.connectionFingerprint,
        nowMs: getNow(),
      });
      if (decision.needsManualReview) manualReviewCount += 1;
      if (decision.eligible) {
        eligibleEntries.push({
          campaign: c,
          conn: cConn,
          priority: decision.priority,
          lastAttemptMs: stats?.lastAttemptedSyncAt
            ? Date.parse(stats.lastAttemptedSyncAt)
            : 0,
        });
      }
    }

    if (!anyConnected) {
      runStatus = "skipped";
      stoppedReason = "not_connected";
      return {
        status: runStatus,
        eligibleCount: 0,
        processedCount: 0,
        syncedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        remainingCount: 0,
        manualReviewCount,
        transitionedToSentCount: 0,
        stoppedReason,
      };
    }

    // Prioritize overdue/never-synced, then fair least-recently-attempted rotation.
    eligibleEntries.sort(
      (a, b) =>
        a.priority - b.priority ||
        a.lastAttemptMs - b.lastAttemptMs ||
        a.campaign.id.localeCompare(b.campaign.id),
    );
    eligibleCount = eligibleEntries.length;

    for (let i = 0; i < eligibleEntries.length; i += 1) {
      if (processedCount >= maxItems) {
        stoppedReason = "max_items";
        break;
      }
      if (processedCount > 0 && getNow() - startMs >= timeBudgetMs) {
        stoppedReason = "budget_exhausted";
        break;
      }
      if (i > 0) {
        await sleep(WEBPUSHR_STATUS_MIN_INTERVAL_MS);
      }

      const target = eligibleEntries[i]!.campaign;
      const targetConn = eligibleEntries[i]!.conn;
      const single = await syncSingleCampaignStatus(target.id, {
        ...deps,
        store,
        syncEnabled: true,
        loadCampaign: async (id) => (id === target.id ? target : null),
        loadConnection: async () => targetConn,
      });
      processedCount += 1;
      if (single.outcome === "synced") {
        syncedCount += 1;
        if (single.statusTransitionedToSent) transitionedToSentCount += 1;
      } else if (single.outcome === "skipped" || single.outcome === "stale_ignored") {
        skippedCount += 1;
      } else {
        failedCount += 1;
        if (single.errorCode && SYSTEMIC_SYNC_ERRORS.has(single.errorCode)) {
          stoppedReason = "systemic_error";
          break;
        }
      }
    }

    runStatus =
      failedCount > 0 ? (syncedCount > 0 ? "partial" : "failed") : "succeeded";

    return {
      status: runStatus,
      eligibleCount,
      processedCount,
      syncedCount,
      failedCount,
      skippedCount,
      remainingCount: Math.max(0, eligibleCount - processedCount),
      manualReviewCount,
      transitionedToSentCount,
      stoppedReason,
    };
  } finally {
    await lockStore
      .release(owner, {
        status: runStatus,
        processedCount,
        remainingCount: Math.max(0, eligibleCount - processedCount),
        nowIso: new Date(getNow()).toISOString(),
      })
      .catch(() => undefined);
  }
}
