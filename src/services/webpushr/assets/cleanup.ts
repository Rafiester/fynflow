import { randomUUID, timingSafeEqual } from "node:crypto";
import type { CampaignStatus } from "@/features/webpushr/campaigns/model";
import type {
  AssetOverviewStats,
  CleanupExecuteResult,
  CleanupPreviewResult,
  CleanupRunRecord,
  CleanupRunStatus,
  CleanupScope,
  CleanupTrigger,
  ManagedAssetItem,
  ManagedAssetReference,
} from "@/features/webpushr/storage/storage-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { createLocalCampaignsStore } from "../local-campaigns";
import { evaluateAssetEligibility } from "./eligibility";
import { WebpushrAssetError } from "./errors";
import { getStorageAdapter } from "./providers";
import {
  claimHostedAssetDeleting,
  createLocalAssetMetadataStore,
  listHostedActiveAssets,
  markHostedAssetDeleted,
  markHostedAssetDeletionFailed,
  type CampaignAssetRecord,
} from "./metadata";
import {
  appendLocalCleanupRun,
  getAssetRetentionSettings,
  recordLastCleanupMeta,
  type SettingsRuntimeOptions,
} from "./settings";
import { readConfiguredMaxStorageBytes, WORKSPACE_ID } from "./validation";

const MAX_CLEANUP_BATCH = 50;
const localCleanupLocks = new Set<string>();

export interface CleanupRuntimeOptions extends SettingsRuntimeOptions {
  nowMs?: number;
  /** Test seam to simulate partial physical deletion failures cleanly. */
  deleteFileFn?: (root: string, storageKey: string) => Promise<boolean>;
}

/**
 * Constant-time Bearer token verification using WEBPUSHR_CLEANUP_CRON_SECRET.
 * Fail-closed when secret is missing or shorter than 16 characters.
 */
export function verifyCleanupCronAuthorization(
  authorizationHeader: string | null,
): { ok: true } | { ok: false; status: number; error: string } {
  const configured = process.env.WEBPUSHR_CLEANUP_CRON_SECRET?.trim() ?? "";
  if (configured.length < 16) {
    return {
      ok: false,
      status: 503,
      error: "Cleanup scheduler secret is not configured.",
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

async function loadCampaignReferencesByAsset(
  opts: CleanupRuntimeOptions,
): Promise<Map<string, ManagedAssetReference[]>> {
  const map = new Map<string, ManagedAssetReference[]>();
  const addRef = (assetId: string, ref: ManagedAssetReference) => {
    const list = map.get(assetId);
    if (list) list.push(ref);
    else map.set(assetId, [ref]);
  };

  if (opts.isLocal) {
    const campaigns = await createLocalCampaignsStore(opts.metaRootOverride).list({
      scope: "all",
      timeZone: "Asia/Jakarta",
    });
    for (const c of campaigns) {
      if (!c.imageAssetId) continue;
      addRef(c.imageAssetId, {
        campaignId: c.id,
        campaignName: c.campaignName,
        status: c.status,
        deliveredAt: c.deliveredAt ?? null,
        firstObservedSentAt: c.firstObservedSentAt ?? null,
      });
    }
    return map;
  }

  if (!getSupabaseSecretKey()) {
    throw new WebpushrAssetError(
      "Supabase server configuration is required.",
      503,
      "configuration_required",
    );
  }
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("webpushr_campaigns")
    .select("id,campaign_name,status,image_asset_id,delivered_at,first_observed_sent_at")
    .eq("workspace_id", WORKSPACE_ID)
    .not("image_asset_id", "is", null);
  if (error) {
    throw new WebpushrAssetError(
      "Could not inspect campaign image references.",
      503,
      "storage_error",
    );
  }
  for (const row of (data ?? []) as {
    id: string;
    campaign_name: string;
    status: CampaignStatus;
    image_asset_id: string;
    delivered_at: string | null;
    first_observed_sent_at: string | null;
  }[]) {
    addRef(row.image_asset_id, {
      campaignId: row.id,
      campaignName: row.campaign_name,
      status: row.status,
      deliveredAt: row.delivered_at ?? null,
      firstObservedSentAt: row.first_observed_sent_at ?? null,
    });
  }
  return map;
}

async function resolveUploaderNames(
  records: readonly CampaignAssetRecord[],
  isLocal: boolean,
): Promise<Map<string, string>> {
  if (isLocal) {
    return new Map();
  }
  const ids = Array.from(
    new Set(records.map((r) => r.createdBy).filter((id): id is string => Boolean(id))),
  );
  if (ids.length === 0 || !getSupabaseSecretKey()) return new Map();
  const db = createSupabaseAdminClient();
  const { data } = await db
    .from("user_profiles")
    .select("id,full_name")
    .in("id", ids);
  return new Map(
    ((data ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]),
  );
}

/**
 * Loads managed assets + overview stats from metadata & campaign references ONLY
 * (zero full filesystem directory scan on regular UI loads).
 */
export async function loadManagedAssetsOverview(
  opts: CleanupRuntimeOptions,
): Promise<{
  assets: ManagedAssetItem[];
  overview: AssetOverviewStats;
  settings: Awaited<ReturnType<typeof getAssetRetentionSettings>>;
}> {
  const [settings, records, refsByAsset] = await Promise.all([
    getAssetRetentionSettings(opts),
    opts.isLocal
      ? createLocalAssetMetadataStore(opts.metaRootOverride).listActive()
      : listHostedActiveAssets(),
    loadCampaignReferencesByAsset(opts),
  ]);

  const names = await resolveUploaderNames(records, opts.isLocal);
  const nowMs = opts.nowMs ?? Date.now();

  let storageUsedBytes = 0;
  let protectedImages = 0;
  let unreferencedImages = 0;
  let expiredImages = 0;
  let missingFiles = 0;
  let reclaimableBytes = 0;
  const byProvider = {
    supabase: { count: 0, bytes: 0 },
    filesystem: { count: 0, bytes: 0 },
    object_storage: { count: 0, bytes: 0 },
  };
  const byConnection: AssetOverviewStats["byConnection"] = {};

  const assets: ManagedAssetItem[] = records.map((record) => {
    const references = refsByAsset.get(record.id) ?? [];
    const evalRes = evaluateAssetEligibility(
      {
        id: record.id,
        sizeBytes: record.sizeBytes,
        orphanedAt: record.orphanedAt,
        deletionState: record.deletionState,
        references,
      },
      {
        imageRetentionDays: settings.imageRetentionDays,
        orphanRetentionDays: settings.orphanRetentionDays,
        nowMs,
      },
    );

    const isMigrating = Boolean(record.activeMigrationId);
    const effectiveLifecycle = isMigrating ? "migrating" : evalRes.lifecycleStatus;
    const effectiveEligible = isMigrating ? false : evalRes.eligibleForCleanup;
    const effectiveCategory = isMigrating ? null : evalRes.cleanupCategory;
    const effectiveReason = isMigrating
      ? "Asset is currently participating in a storage migration or rollback."
      : evalRes.protectionReason;

    const providerKey =
      record.storageProvider === "supabase"
        ? "supabase"
        : record.storageProvider === "object_storage"
          ? "object_storage"
          : "filesystem";
    byProvider[providerKey].count += 1;
    byProvider[providerKey].bytes += record.sizeBytes;
    if (record.storageProvider === "object_storage" && record.storageConnectionId) {
      const entry = byConnection[record.storageConnectionId] ?? {
        count: 0,
        bytes: 0,
        retainedCount: 0,
        retainedBytes: 0,
      };
      entry.count += 1;
      entry.bytes += record.sizeBytes;
      byConnection[record.storageConnectionId] = entry;
    }
    if (record.retainedSourceProvider === "object_storage" && record.retainedSourceConnectionId) {
      const entry = byConnection[record.retainedSourceConnectionId] ?? {
        count: 0,
        bytes: 0,
        retainedCount: 0,
        retainedBytes: 0,
      };
      entry.retainedCount += 1;
      entry.retainedBytes += record.sizeBytes;
      byConnection[record.retainedSourceConnectionId] = entry;
    }

    storageUsedBytes += record.sizeBytes;
    if (
      effectiveLifecycle === "protected" ||
      effectiveLifecycle === "available" ||
      effectiveLifecycle === "deleting" ||
      effectiveLifecycle === "migrating"
    ) {
      protectedImages += 1;
    }
    if (effectiveLifecycle === "unreferenced") unreferencedImages += 1;
    if (effectiveLifecycle === "expired") expiredImages += 1;
    if (effectiveLifecycle === "missing_file") missingFiles += 1;
    if (effectiveEligible) reclaimableBytes += evalRes.reclaimableBytes;

    return {
      id: record.id,
      fileName: record.originalFilename,
      mimeType: record.mimeType,
      width: record.width,
      height: record.height,
      sizeBytes: record.sizeBytes,
      storageProvider: record.storageProvider ?? "filesystem",
      storageBucket: record.storageBucket ?? null,
      storageConnectionId: record.storageConnectionId ?? null,
      visibility: record.visibility,
      previewUrl: `/api/workspace/webpushr/assets/${record.id}`,
      uploadedAt: record.createdAt,
      uploadedByName: opts.isLocal
        ? "Local Workspace"
        : record.createdBy
          ? (names.get(record.createdBy) ?? null)
          : null,
      orphanedAt: record.orphanedAt,
      deletionState: record.deletionState,
      referenceCount: references.length,
      references,
      verifiedDeliveredAt: evalRes.verifiedDeliveredAt,
      expiresAt: evalRes.expiresAt,
      lifecycleStatus: effectiveLifecycle,
      eligibleForCleanup: effectiveEligible,
      cleanupCategory: effectiveCategory,
      protectionReason: effectiveReason,
      activeMigrationId: record.activeMigrationId ?? null,
      retainedSource:
        record.retainedSourceProvider && record.retainedSourceKey
          ? {
              provider: record.retainedSourceProvider,
              bucket: record.retainedSourceBucket ?? null,
              connectionId: record.retainedSourceConnectionId ?? null,
              expiresAt: record.retainedSourceExpiresAt ?? null,
              sizeBytes: record.sizeBytes,
              canRollback: !isMigrating && Boolean(record.retainedSourceMigrationId),
            }
          : null,
    };
  });

  assets.sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt));

  const storageLimitBytes = readConfiguredMaxStorageBytes();
  const usagePercent =
    storageLimitBytes > 0
      ? Math.min(100, Math.round((storageUsedBytes / storageLimitBytes) * 10000) / 100)
      : 0;

  return {
    settings,
    assets,
    overview: {
      storageUsedBytes,
      storageLimitBytes,
      availableQuotaBytes: Math.max(0, storageLimitBytes - storageUsedBytes),
      usagePercent,
      totalImages: assets.length,
      protectedImages,
      unreferencedImages,
      expiredImages,
      missingFiles,
      reclaimableBytes,
      byProvider,
      byConnection,
    },
  };
}

function selectScopeCandidates(
  assets: readonly ManagedAssetItem[],
  scope: CleanupScope,
  selectedIds?: readonly string[],
): ManagedAssetItem[] {
  if (scope === "selected") {
    const idSet = new Set(selectedIds ?? []);
    return assets.filter((a) => idSet.has(a.id));
  }
  if (scope === "expired") {
    return assets.filter((a) => a.cleanupCategory === "expired");
  }
  if (scope === "orphan") {
    return assets.filter((a) => a.cleanupCategory === "orphan");
  }
  return assets.filter((a) => a.eligibleForCleanup);
}

/**
 * Pure read-only preview (Dry Run) — never modifies files, metadata, or run history.
 */
export async function previewAssetCleanup(
  input: { scope: CleanupScope; assetIds?: readonly string[] },
  opts: CleanupRuntimeOptions,
): Promise<CleanupPreviewResult> {
  const { assets } = await loadManagedAssetsOverview(opts);
  const candidates = selectScopeCandidates(assets, input.scope, input.assetIds);

  const items: CleanupPreviewResult["items"] = [];
  let protectedSkipped = 0;
  let reclaimableBytes = 0;

  for (const asset of candidates) {
    if (asset.eligibleForCleanup && asset.cleanupCategory) {
      items.push({
        id: asset.id,
        fileName: asset.fileName,
        category: asset.cleanupCategory,
        sizeBytes: asset.sizeBytes,
      });
      reclaimableBytes += asset.sizeBytes;
    } else {
      protectedSkipped += 1;
    }
  }

  return {
    scope: input.scope,
    eligibleCount: items.length,
    reclaimableBytes,
    protectedSkipped,
    items,
  };
}

async function detachExpiredCampaignReferences(
  assetId: string,
  references: readonly ManagedAssetReference[],
  opts: CleanupRuntimeOptions,
): Promise<void> {
  const historicalIds = references
    .filter((r) => r.status === "sent" || r.status === "cancelled")
    .map((r) => r.campaignId);
  if (historicalIds.length === 0) return;

  if (opts.isLocal) {
    await createLocalCampaignsStore(opts.metaRootOverride).detachAssetFromCampaigns(
      assetId,
      historicalIds,
    );
    return;
  }

  const db = createSupabaseAdminClient();
  const { error } = await db
    .from("webpushr_campaigns")
    .update({
      image_asset_id: null,
      image_retention_removed_at: new Date().toISOString(),
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("image_asset_id", assetId)
    .in("id", historicalIds)
    .in("status", ["sent", "cancelled"]);
  if (error) {
    throw new WebpushrAssetError(
      "Could not release expired campaign image references.",
      503,
      "storage_error",
    );
  }
}

/**
 * Executes safe two-phase cleanup with concurrency lock, fresh server-side
 * reference re-validation, bounded batching, and honest per-item reporting.
 */
export async function executeAssetCleanup(
  input: {
    scope: CleanupScope;
    assetIds?: readonly string[];
    trigger: CleanupTrigger;
    actorUserId: string | null;
  },
  opts: CleanupRuntimeOptions,
): Promise<CleanupExecuteResult> {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const runId = randomUUID();
  const settings = await getAssetRetentionSettings(opts);

  if (input.trigger === "scheduled" && !settings.cleanupEnabled) {
    const skippedRun: CleanupRunRecord = {
      id: runId,
      trigger: input.trigger,
      status: "skipped",
      imagesEvaluated: 0,
      imagesDeleted: 0,
      protectedSkipped: 0,
      failedDeletions: 0,
      storageReclaimedBytes: 0,
      durationMs: Date.now() - startedMs,
      startedAt,
      finishedAt: new Date().toISOString(),
      error: "Automatic cleanup is disabled in retention settings.",
    };
    if (opts.isLocal) {
      await appendLocalCleanupRun(skippedRun, opts.metaRootOverride);
    } else if (getSupabaseSecretKey()) {
      const db = createSupabaseAdminClient();
      await db.from("webpushr_asset_cleanup_runs").insert({
        id: runId,
        workspace_id: WORKSPACE_ID,
        trigger: skippedRun.trigger,
        status: "skipped",
        started_at: startedAt,
        finished_at: skippedRun.finishedAt,
        error: skippedRun.error,
      });
    }
    await recordLastCleanupMeta("skipped", skippedRun.error, opts).catch(() => undefined);
    return { run: skippedRun, items: [] };
  }

  if (input.trigger === "dry_run") {
    const preview = await previewAssetCleanup(
      { scope: input.scope, assetIds: input.assetIds },
      opts,
    );
    const run: CleanupRunRecord = {
      id: runId,
      trigger: "dry_run",
      status: "succeeded",
      imagesEvaluated: preview.eligibleCount + preview.protectedSkipped,
      imagesDeleted: 0,
      protectedSkipped: preview.protectedSkipped,
      failedDeletions: 0,
      storageReclaimedBytes: 0,
      durationMs: Date.now() - startedMs,
      startedAt,
      finishedAt: new Date().toISOString(),
      error: null,
    };
    return {
      run,
      items: preview.items.map((item) => ({
        id: item.id,
        fileName: item.fileName,
        outcome: "skipped" as const,
        reason: `Dry run (${item.category})`,
      })),
    };
  }

  const localLockKey = opts.metaRootOverride ?? "default";
  if (opts.isLocal) {
    if (localCleanupLocks.has(localLockKey)) {
      throw new WebpushrAssetError(
        "Another asset cleanup is already running. Try again shortly.",
        409,
        "conflict",
      );
    }
    localCleanupLocks.add(localLockKey);
  } else {
    const db = createSupabaseAdminClient();
    const { error: lockErr } = await db.from("webpushr_asset_cleanup_runs").insert({
      id: runId,
      workspace_id: WORKSPACE_ID,
      trigger: input.trigger,
      status: "running",
      lease_until: new Date(startedMs + 5 * 60 * 1000).toISOString(),
      started_at: startedAt,
      requested_by: input.actorUserId,
    });
    if (lockErr) {
      if (lockErr.code === "23505") {
        throw new WebpushrAssetError(
          "Another asset cleanup is already running. Try again shortly.",
          409,
          "conflict",
        );
      }
      throw new WebpushrAssetError(
        "Could not start cleanup execution. Verify the database migration.",
        503,
        "storage_error",
      );
    }
  }

  const deleteFn = opts.deleteFileFn;
  const localMeta = createLocalAssetMetadataStore(opts.metaRootOverride);
  const outcomes: CleanupExecuteResult["items"] = [];

  let imagesEvaluated = 0;
  let imagesDeleted = 0;
  let protectedSkipped = 0;
  let failedDeletions = 0;
  let storageReclaimedBytes = 0;
  let runError: string | null = null;

  try {
    const { assets } = await loadManagedAssetsOverview(opts);
    const candidates = selectScopeCandidates(assets, input.scope, input.assetIds).slice(
      0,
      MAX_CLEANUP_BATCH,
    );
    const recordsList = opts.isLocal
      ? await localMeta.listActive()
      : await listHostedActiveAssets();
    const recordById = new Map(recordsList.map((r) => [r.id, r]));

    for (const candidate of candidates) {
      imagesEvaluated += 1;

      const freshRefsMap = await loadCampaignReferencesByAsset(opts);
      const freshRefs = freshRefsMap.get(candidate.id) ?? [];
      const freshRecord = recordById.get(candidate.id);
      if (!freshRecord) {
        protectedSkipped += 1;
        outcomes.push({
          id: candidate.id,
          fileName: candidate.fileName,
          outcome: "skipped",
          reason: "Asset already removed.",
        });
        continue;
      }

      const freshEval = evaluateAssetEligibility(
        {
          id: freshRecord.id,
          sizeBytes: freshRecord.sizeBytes,
          orphanedAt: freshRecord.orphanedAt,
          deletionState: freshRecord.deletionState,
          references: freshRefs,
        },
        {
          imageRetentionDays: settings.imageRetentionDays,
          orphanRetentionDays: settings.orphanRetentionDays,
          nowMs: opts.nowMs ?? Date.now(),
        },
      );

      if (freshRecord.activeMigrationId) {
        protectedSkipped += 1;
        outcomes.push({
          id: freshRecord.id,
          fileName: freshRecord.originalFilename,
          outcome: "skipped",
          reason: "Asset is currently participating in a storage migration or rollback.",
        });
        continue;
      }

      if (!freshEval.eligibleForCleanup) {
        protectedSkipped += 1;
        outcomes.push({
          id: freshRecord.id,
          fileName: freshRecord.originalFilename,
          outcome: "skipped",
          reason: freshEval.protectionReason ?? "Protected asset.",
        });
        continue;
      }

      const claimed = opts.isLocal
        ? await localMeta.claimDeleting(freshRecord.id)
        : await claimHostedAssetDeleting(freshRecord.id);
      if (!claimed) {
        protectedSkipped += 1;
        outcomes.push({
          id: freshRecord.id,
          fileName: freshRecord.originalFilename,
          outcome: "skipped",
          reason: "Asset is already being processed.",
        });
        continue;
      }

      try {
        if (freshEval.cleanupCategory === "expired" && freshRefs.length > 0) {
          await detachExpiredCampaignReferences(freshRecord.id, freshRefs, opts);
        }

        // Delete strictly through the asset's origin provider adapter.
        let removedFile: boolean;
        if (deleteFn) {
          removedFile = await deleteFn(
            opts.assetRootOverride ?? "",
            claimed.storageKey,
          );
        } else {
          const originAdapter = getStorageAdapter(claimed.storageProvider ?? "filesystem", {
            isLocal: opts.isLocal,
            bucketName: claimed.storageBucket,
            storageConnectionId: claimed.storageConnectionId ?? null,
            assetRootOverride: opts.assetRootOverride,
            metaRootOverride: opts.metaRootOverride,
            supabaseClientOverride: opts.supabaseClientOverride,
          });
          removedFile = await originAdapter.delete(claimed.storageKey);
        }

        if (opts.isLocal) {
          await localMeta.markDeleted(claimed.id);
        } else {
          await markHostedAssetDeleted(claimed.id);
        }

        imagesDeleted += 1;
        const reclaimed = removedFile ? claimed.sizeBytes : 0;
        storageReclaimedBytes += reclaimed;
        outcomes.push({
          id: claimed.id,
          fileName: claimed.originalFilename,
          outcome: "deleted",
          reclaimedBytes: reclaimed,
          ...(removedFile ? {} : { reason: "Physical file was already missing." }),
        });
      } catch (err) {
        failedDeletions += 1;
        const safeReason =
          err instanceof WebpushrAssetError
            ? err.message
            : "Could not delete image file from storage.";
        if (opts.isLocal) {
          await localMeta.markDeletionFailed(claimed.id, safeReason).catch(() => undefined);
        } else {
          await markHostedAssetDeletionFailed(claimed.id, safeReason).catch(() => undefined);
        }
        outcomes.push({
          id: claimed.id,
          fileName: claimed.originalFilename,
          outcome: "failed",
          reason: safeReason,
        });
      }
    }
  } catch (err) {
    runError =
      err instanceof WebpushrAssetError
        ? err.message
        : "Asset cleanup stopped unexpectedly.";
  } finally {
    if (opts.isLocal) {
      localCleanupLocks.delete(localLockKey);
    }
  }

  const finalStatus: CleanupRunStatus = runError
    ? imagesDeleted > 0
      ? "partial"
      : "failed"
    : failedDeletions > 0
      ? imagesDeleted > 0
        ? "partial"
        : "failed"
      : "succeeded";

  const finishedAt = new Date().toISOString();
  const durationMs = Math.max(0, Date.now() - startedMs);

  const run: CleanupRunRecord = {
    id: runId,
    trigger: input.trigger,
    status: finalStatus,
    imagesEvaluated,
    imagesDeleted,
    protectedSkipped,
    failedDeletions,
    storageReclaimedBytes,
    durationMs,
    startedAt,
    finishedAt,
    error: runError,
  };

  if (opts.isLocal) {
    await appendLocalCleanupRun(run, opts.metaRootOverride);
  } else {
    const db = createSupabaseAdminClient();
    await db
      .from("webpushr_asset_cleanup_runs")
      .update({
        status: finalStatus,
        images_evaluated: imagesEvaluated,
        images_deleted: imagesDeleted,
        protected_skipped: protectedSkipped,
        failed_deletions: failedDeletions,
        storage_reclaimed_bytes: storageReclaimedBytes,
        duration_ms: durationMs,
        lease_until: null,
        finished_at: finishedAt,
        error: runError,
      })
      .eq("id", runId);
  }

  await recordLastCleanupMeta(finalStatus, runError, opts).catch(() => undefined);

  return { run, items: outcomes };
}
