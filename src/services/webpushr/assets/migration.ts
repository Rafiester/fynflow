import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CampaignStatus } from "@/features/webpushr/campaigns/model";
import type {
  RetainedSourceCleanupPreview,
  RetainedSourceCleanupResult,
  RetainedSourceSummary,
  StorageEndpointRef,
  StorageMigrationItemStatus,
  StorageMigrationItemView,
  StorageMigrationKind,
  StorageMigrationPreflight,
  StorageMigrationStatus,
  StorageMigrationSummary,
  StorageProvider,
} from "@/features/webpushr/storage/storage-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";
import { createLocalCampaignsStore } from "../local-campaigns";
import { WebpushrAssetError } from "./errors";
import {
  createLocalAssetMetadataStore,
  listHostedActiveAssets,
  type CampaignAssetRecord,
} from "./metadata";
import { getStorageAdapter } from "./providers";
import type { AssetStorageAdapter } from "./providers/types";
import {
  getAssetRetentionSettings,
  type SettingsRuntimeOptions,
} from "./settings";
import { isValidPublicToken, WORKSPACE_ID } from "./validation";

export const DEFAULT_MIGRATION_RETENTION_DAYS = 7;
export const DEFAULT_STEP_MAX_ITEMS = 5;
export const DEFAULT_STEP_MAX_MS = 20_000;
const MIGRATION_LEASE_SECONDS = 120;
const MAX_HISTORY = 25;

export interface MigrationBatchRecord {
  id: string;
  workspaceId: string;
  kind: StorageMigrationKind;
  sourceProvider: StorageProvider;
  sourceBucket: string | null;
  sourceConnectionId: string | null;
  destinationProvider: StorageProvider;
  destinationBucket: string | null;
  destinationConnectionId: string | null;
  status: StorageMigrationStatus;
  retentionDays: number;
  totalAssets: number;
  completedAssets: number;
  processingAssets: number;
  failedAssets: number;
  skippedAssets: number;
  transferredBytes: number;
  leaseOwner: string | null;
  leaseUntil: string | null;
  requestedBy: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface MigrationItemRecord {
  id: string;
  migrationId: string;
  assetId: string;
  workspaceId: string;
  status: StorageMigrationItemStatus;
  sourceProvider: StorageProvider;
  sourceBucket: string | null;
  sourceConnectionId: string | null;
  sourceKey: string;
  sourceRevision: string;
  destinationProvider: StorageProvider;
  destinationBucket: string | null;
  destinationConnectionId: string | null;
  destinationKey: string;
  expectedSizeBytes: number;
  expectedChecksum: string;
  verifiedSizeBytes: number | null;
  verifiedChecksum: string | null;
  uploadStartedAt: string | null;
  uploadAmbiguous: boolean;
  sourceRetainedUntil: string | null;
  sourceCleanedAt: string | null;
  attempts: number;
  lastError: string | null;
  leaseUntil: string | null;
  updatedAt: string;
  completedAt: string | null;
}

export interface MigrationRuntimeOptions extends SettingsRuntimeOptions {
  nowMs?: number;
  /** Optional adapter factory for strictly offline unit/integration tests. */
  adapterFactory?: (ref: StorageEndpointRef) => AssetStorageAdapter;
}

interface LocalMigrationState {
  batches: MigrationBatchRecord[];
  items: MigrationItemRecord[];
}

function localStatePath(metaRoot = dataDirectory()): string {
  return path.join(metaRoot, "webpushr-campaigns", "v1", "storage-migrations.json");
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sameEndpoint(a: StorageEndpointRef, b: StorageEndpointRef): boolean {
  if (a.provider !== b.provider) return false;
  if (a.provider === "object_storage") {
    return (a.connectionId ?? null) === (b.connectionId ?? null);
  }
  return (a.bucket ?? null) === (b.bucket ?? null) || !a.bucket || !b.bucket;
}

export function endpointKey(ref: {
  provider: StorageProvider;
  bucket?: string | null;
  connectionId?: string | null;
}): string {
  if (ref.provider === "object_storage") {
    return `object_storage:${ref.connectionId ?? ""}`;
  }
  return `${ref.provider}:${ref.bucket ?? ""}`;
}

function resolveAdapter(ref: StorageEndpointRef, opts: MigrationRuntimeOptions): AssetStorageAdapter {
  if (opts.adapterFactory) return opts.adapterFactory(ref);
  return getStorageAdapter(ref.provider, {
    isLocal: opts.isLocal,
    bucketName: ref.bucket,
    storageConnectionId: ref.connectionId,
    assetRootOverride: opts.assetRootOverride,
    metaRootOverride: opts.metaRootOverride,
    supabaseClientOverride: opts.supabaseClientOverride,
  });
}

function requireDb(override?: SupabaseClient): SupabaseClient {
  if (override) return override;
  if (!getSupabaseSecretKey()) {
    throw new WebpushrAssetError(
      "Storage migration requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

async function readLocalState(metaRoot?: string): Promise<LocalMigrationState> {
  const file = localStatePath(metaRoot);
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<LocalMigrationState>;
    return {
      batches: Array.isArray(parsed.batches) ? parsed.batches : [],
      items: Array.isArray(parsed.items) ? parsed.items : [],
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { batches: [], items: [] };
    }
    throw new WebpushrAssetError("Could not read local migration state.", 500, "storage_error");
  }
}

async function mutateLocalState<T>(
  metaRoot: string | undefined,
  fn: (state: LocalMigrationState) => { next: LocalMigrationState; result: T },
): Promise<T> {
  const file = localStatePath(metaRoot);
  return withFileLock(file, async () => {
    const current = await readLocalState(metaRoot);
    const { next, result } = fn(current);
    await writePrivateJson(file, next);
    return result;
  });
}

function recomputeLocalBatch(state: LocalMigrationState, batchId: string, nowIso: string): MigrationBatchRecord | null {
  const idx = state.batches.findIndex((b) => b.id === batchId);
  if (idx === -1) return null;
  const batch = state.batches[idx]!;
  const items = state.items.filter((i) => i.migrationId === batchId);
  const completedAssets = items.filter((i) => i.status === "migrated" || i.status === "rolled_back").length;
  const processingAssets = items.filter(
    (i) => i.status === "processing" || i.status === "uploading" || i.status === "verifying",
  ).length;
  const failedAssets = items.filter((i) => i.status === "failed").length;
  const skippedAssets = items.filter((i) => i.status === "skipped").length;
  const pendingAssets = items.filter((i) => i.status === "pending").length;
  const transferredBytes = items
    .filter((i) => i.status === "migrated" || i.status === "rolled_back")
    .reduce((acc, i) => acc + (i.verifiedSizeBytes ?? 0), 0);

  let nextStatus = batch.status;
  let finishedAt = batch.finishedAt;
  if (batch.status === "running" && pendingAssets === 0 && processingAssets === 0) {
    nextStatus = failedAssets > 0 ? "completed_with_errors" : "completed";
    finishedAt = nowIso;
  }

  const updated: MigrationBatchRecord = {
    ...batch,
    totalAssets: items.length,
    completedAssets,
    processingAssets,
    failedAssets,
    skippedAssets,
    transferredBytes,
    status: nextStatus,
    finishedAt,
    updatedAt: nowIso,
  };
  state.batches[idx] = updated;
  return updated;
}

function mapBatchRow(r: Record<string, unknown>): MigrationBatchRecord {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id ?? WORKSPACE_ID),
    kind: (r.kind as StorageMigrationKind) ?? "migration",
    sourceProvider: r.source_provider as StorageProvider,
    sourceBucket: (r.source_bucket as string | null) ?? null,
    sourceConnectionId: (r.source_connection_id as string | null) ?? null,
    destinationProvider: r.destination_provider as StorageProvider,
    destinationBucket: (r.destination_bucket as string | null) ?? null,
    destinationConnectionId: (r.destination_connection_id as string | null) ?? null,
    status: r.status as StorageMigrationStatus,
    retentionDays: Number(r.retention_days ?? DEFAULT_MIGRATION_RETENTION_DAYS),
    totalAssets: Number(r.total_assets ?? 0),
    completedAssets: Number(r.completed_assets ?? 0),
    processingAssets: Number(r.processing_assets ?? 0),
    failedAssets: Number(r.failed_assets ?? 0),
    skippedAssets: Number(r.skipped_assets ?? 0),
    transferredBytes: Number(r.transferred_bytes ?? 0),
    leaseOwner: (r.lease_owner as string | null) ?? null,
    leaseUntil: (r.lease_until as string | null) ?? null,
    requestedBy: (r.requested_by as string | null) ?? null,
    startedAt: String(r.started_at),
    updatedAt: String(r.updated_at),
    finishedAt: (r.finished_at as string | null) ?? null,
    error: (r.error as string | null) ?? null,
  };
}

function mapItemRow(r: Record<string, unknown>): MigrationItemRecord {
  return {
    id: String(r.id),
    migrationId: String(r.migration_id),
    assetId: String(r.asset_id),
    workspaceId: String(r.workspace_id ?? WORKSPACE_ID),
    status: r.status as StorageMigrationItemStatus,
    sourceProvider: r.source_provider as StorageProvider,
    sourceBucket: (r.source_bucket as string | null) ?? null,
    sourceConnectionId: (r.source_connection_id as string | null) ?? null,
    sourceKey: String(r.source_key),
    sourceRevision: String(r.source_revision),
    destinationProvider: r.destination_provider as StorageProvider,
    destinationBucket: (r.destination_bucket as string | null) ?? null,
    destinationConnectionId: (r.destination_connection_id as string | null) ?? null,
    destinationKey: String(r.destination_key),
    expectedSizeBytes: Number(r.expected_size_bytes ?? 0),
    expectedChecksum: String(r.expected_checksum),
    verifiedSizeBytes:
      r.verified_size_bytes === null || r.verified_size_bytes === undefined
        ? null
        : Number(r.verified_size_bytes),
    verifiedChecksum: (r.verified_checksum as string | null) ?? null,
    uploadStartedAt: (r.upload_started_at as string | null) ?? null,
    uploadAmbiguous: Boolean(r.upload_ambiguous),
    sourceRetainedUntil: (r.source_retained_until as string | null) ?? null,
    sourceCleanedAt: (r.source_cleaned_at as string | null) ?? null,
    attempts: Number(r.attempts ?? 0),
    lastError: (r.last_error as string | null) ?? null,
    leaseUntil: (r.lease_until as string | null) ?? null,
    updatedAt: String(r.updated_at),
    completedAt: (r.completed_at as string | null) ?? null,
  };
}

async function listActiveAssets(opts: MigrationRuntimeOptions): Promise<CampaignAssetRecord[]> {
  return opts.isLocal
    ? createLocalAssetMetadataStore(opts.metaRootOverride).listActive()
    : listHostedActiveAssets();
}

async function loadCampaignStatusesByAsset(
  opts: MigrationRuntimeOptions,
): Promise<Map<string, CampaignStatus[]>> {
  const map = new Map<string, CampaignStatus[]>();
  const push = (assetId: string, status: CampaignStatus) => {
    const arr = map.get(assetId);
    if (arr) arr.push(status);
    else map.set(assetId, [status]);
  };
  if (opts.isLocal) {
    const campaigns = await createLocalCampaignsStore(opts.metaRootOverride).list({
      scope: "all",
      timeZone: "Asia/Jakarta",
    });
    for (const c of campaigns) {
      if (c.imageAssetId) push(c.imageAssetId, c.status);
    }
    return map;
  }
  const db = requireDb(opts.supabaseClientOverride);
  const { data } = await db
    .from("webpushr_campaigns")
    .select("image_asset_id,status")
    .eq("workspace_id", WORKSPACE_ID)
    .not("image_asset_id", "is", null);
  for (const row of (data ?? []) as { image_asset_id: string; status: CampaignStatus }[]) {
    push(row.image_asset_id, row.status);
  }
  return map;
}

function isProtectedByActiveCampaign(statuses: readonly CampaignStatus[]): boolean {
  return statuses.some(
    (s) =>
      s === "draft" ||
      s === "scheduling" ||
      s === "schedule_unknown" ||
      s === "scheduled" ||
      s === "failed",
  );
}

function evaluateAssetForMigration(
  asset: CampaignAssetRecord,
  destination: StorageEndpointRef,
): { eligible: true } | { eligible: false; reason: string; alreadyOnDest?: boolean } {
  if (asset.deletionState && asset.deletionState !== "active") {
    return { eligible: false, reason: `Asset deletion state is "${asset.deletionState}".` };
  }
  if (asset.activeMigrationId) {
    return { eligible: false, reason: "Asset is already claimed by another migration." };
  }
  if (asset.retainedSourceKey && asset.retainedSourceProvider) {
    return {
      eligible: false,
      reason:
        "Retained recovery copy exists from a previous migration. Roll back or clean up the retained copy after its recovery window before migrating again.",
    };
  }
  if (!asset.checksum || !/^[0-9a-f]{64}$/.test(asset.checksum)) {
    return { eligible: false, reason: "Asset is missing a valid SHA-256 checksum." };
  }
  if (asset.visibility === "published" && !isValidPublicToken(asset.publicToken)) {
    return {
      eligible: false,
      reason: "Published image URL token could not be safely validated.",
    };
  }
  const srcRef: StorageEndpointRef = {
    provider: asset.storageProvider,
    bucket: asset.storageBucket,
    connectionId: asset.storageConnectionId ?? null,
  };
  if (sameEndpoint(srcRef, destination)) {
    return {
      eligible: false,
      reason: "Asset is already stored on the destination provider.",
      alreadyOnDest: true,
    };
  }
  return { eligible: true };
}

export async function computeRetainedSourceSummary(
  assets: readonly CampaignAssetRecord[],
  opts: MigrationRuntimeOptions,
): Promise<RetainedSourceSummary> {
  const nowMs = opts.nowMs ?? Date.now();
  const statusesByAsset = await loadCampaignStatusesByAsset(opts);
  const byProvider: RetainedSourceSummary["byProvider"] = {};

  let totalRetainedCount = 0;
  let totalRetainedBytes = 0;
  let reclaimableCount = 0;
  let reclaimableBytes = 0;
  let protectedCount = 0;
  let activePeriodCount = 0;

  for (const a of assets) {
    if (!a.retainedSourceProvider || !a.retainedSourceKey) continue;
    totalRetainedCount += 1;
    totalRetainedBytes += a.sizeBytes;

    const pKey = endpointKey({
      provider: a.retainedSourceProvider,
      bucket: a.retainedSourceBucket ?? null,
      connectionId: a.retainedSourceConnectionId ?? null,
    });
    const entry = byProvider[pKey] ?? {
      count: 0,
      bytes: 0,
      provider: a.retainedSourceProvider,
      connectionId: a.retainedSourceConnectionId ?? null,
      bucket: a.retainedSourceBucket ?? null,
    };
    entry.count += 1;
    entry.bytes += a.sizeBytes;
    byProvider[pKey] = entry;

    const statuses = statusesByAsset.get(a.id) ?? [];
    const expiresMs = a.retainedSourceExpiresAt ? Date.parse(a.retainedSourceExpiresAt) : 0;
    const periodActive = expiresMs > nowMs;
    const campaignProtected =
      a.activeMigrationId !== null && a.activeMigrationId !== undefined
        ? true
        : isProtectedByActiveCampaign(statuses) || a.visibility === "published";

    if (periodActive) {
      activePeriodCount += 1;
    } else if (campaignProtected) {
      protectedCount += 1;
    } else {
      reclaimableCount += 1;
      reclaimableBytes += a.sizeBytes;
    }
  }

  return {
    totalRetainedCount,
    totalRetainedBytes,
    reclaimableCount,
    reclaimableBytes,
    protectedCount,
    activePeriodCount,
    byProvider,
  };
}

function toBatchSummary(
  batch: MigrationBatchRecord,
  items: readonly MigrationItemRecord[],
  assetsById: ReadonlyMap<string, CampaignAssetRecord>,
): StorageMigrationSummary {
  const pendingAssets = items.filter((i) => i.status === "pending").length;
  const totalBytes = items.reduce((acc, i) => acc + i.expectedSizeBytes, 0);
  const rollbackEligibleCount = items.filter((i) => {
    if (i.status !== "migrated" || i.sourceCleanedAt) return false;
    const asset = assetsById.get(i.assetId);
    return Boolean(
      asset &&
        asset.retainedSourceMigrationId === batch.id &&
        asset.retainedSourceKey &&
        !asset.activeMigrationId,
    );
  }).length;

  return {
    id: batch.id,
    kind: batch.kind,
    sourceProvider: batch.sourceProvider,
    sourceBucket: batch.sourceBucket,
    sourceConnectionId: batch.sourceConnectionId,
    destinationProvider: batch.destinationProvider,
    destinationBucket: batch.destinationBucket,
    destinationConnectionId: batch.destinationConnectionId,
    status: batch.status,
    retentionDays: batch.retentionDays,
    totalAssets: items.length || batch.totalAssets,
    completedAssets: batch.completedAssets,
    processingAssets: batch.processingAssets,
    failedAssets: batch.failedAssets,
    skippedAssets: batch.skippedAssets,
    pendingAssets,
    transferredBytes: batch.transferredBytes,
    totalBytes,
    startedAt: batch.startedAt,
    updatedAt: batch.updatedAt,
    finishedAt: batch.finishedAt,
    error: batch.error,
    canRollback: batch.kind === "migration" && rollbackEligibleCount > 0,
    rollbackEligibleCount,
  };
}

export async function listStorageMigrations(
  opts: MigrationRuntimeOptions,
): Promise<{
  activeMigration: StorageMigrationSummary | null;
  migrations: StorageMigrationSummary[];
}> {
  const assets = await listActiveAssets(opts);
  const assetsById = new Map(assets.map((a) => [a.id, a]));

  if (opts.isLocal) {
    const state = await readLocalState(opts.metaRootOverride);
    const sorted = state.batches
      .slice()
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, MAX_HISTORY);
    const summaries = sorted.map((b) =>
      toBatchSummary(
        b,
        state.items.filter((i) => i.migrationId === b.id),
        assetsById,
      ),
    );
    const activeMigration =
      summaries.find((s) => s.status === "running" || s.status === "paused") ?? null;
    return { activeMigration, migrations: summaries };
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data: batchRows, error } = await db
    .from("webpushr_storage_migrations")
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .order("started_at", { ascending: false })
    .limit(MAX_HISTORY);
  if (error || !batchRows) return { activeMigration: null, migrations: [] };
  const batches = (batchRows as Record<string, unknown>[]).map(mapBatchRow);
  const batchIds = batches.map((b) => b.id);
  const itemsByBatch = new Map<string, MigrationItemRecord[]>();
  if (batchIds.length > 0) {
    const { data: itemRows } = await db
      .from("webpushr_storage_migration_items")
      .select("*")
      .in("migration_id", batchIds);
    for (const row of (itemRows ?? []) as Record<string, unknown>[]) {
      const item = mapItemRow(row);
      const list = itemsByBatch.get(item.migrationId);
      if (list) list.push(item);
      else itemsByBatch.set(item.migrationId, [item]);
    }
  }
  const summaries = batches.map((b) =>
    toBatchSummary(b, itemsByBatch.get(b.id) ?? [], assetsById),
  );
  const activeMigration =
    summaries.find((s) => s.status === "running" || s.status === "paused") ?? null;
  return { activeMigration, migrations: summaries };
}

export async function getStorageMigrationDetail(
  migrationId: string,
  opts: MigrationRuntimeOptions,
): Promise<{ batch: StorageMigrationSummary; items: StorageMigrationItemView[] }> {
  const assets = await listActiveAssets(opts);
  const assetsById = new Map(assets.map((a) => [a.id, a]));

  let batch: MigrationBatchRecord | null = null;
  let items: MigrationItemRecord[] = [];
  if (opts.isLocal) {
    const state = await readLocalState(opts.metaRootOverride);
    batch = state.batches.find((b) => b.id === migrationId) ?? null;
    items = state.items.filter((i) => i.migrationId === migrationId);
  } else {
    const db = requireDb(opts.supabaseClientOverride);
    const { data: bRow } = await db
      .from("webpushr_storage_migrations")
      .select("*")
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", migrationId)
      .maybeSingle();
    if (bRow) {
      batch = mapBatchRow(bRow as Record<string, unknown>);
      const { data: iRows } = await db
        .from("webpushr_storage_migration_items")
        .select("*")
        .eq("migration_id", migrationId)
        .order("updated_at", { ascending: true });
      items = ((iRows ?? []) as Record<string, unknown>[]).map(mapItemRow);
    }
  }

  if (!batch) {
    throw new WebpushrAssetError("Storage migration not found.", 404, "not_found");
  }

  return {
    batch: toBatchSummary(batch, items, assetsById),
    items: items.map((i) => ({
      id: i.id,
      migrationId: i.migrationId,
      assetId: i.assetId,
      fileName: assetsById.get(i.assetId)?.originalFilename ?? "campaign-image.webp",
      status: i.status,
      sourceProvider: i.sourceProvider,
      sourceBucket: i.sourceBucket,
      sourceConnectionId: i.sourceConnectionId,
      destinationProvider: i.destinationProvider,
      destinationBucket: i.destinationBucket,
      destinationConnectionId: i.destinationConnectionId,
      expectedSizeBytes: i.expectedSizeBytes,
      verifiedSizeBytes: i.verifiedSizeBytes,
      uploadAmbiguous: i.uploadAmbiguous,
      sourceRetainedUntil: i.sourceRetainedUntil,
      sourceCleanedAt: i.sourceCleanedAt,
      attempts: i.attempts,
      lastError: i.lastError,
      updatedAt: i.updatedAt,
      completedAt: i.completedAt,
    })),
  };
}

export async function preflightStorageMigration(
  destination: StorageEndpointRef,
  opts: MigrationRuntimeOptions,
): Promise<StorageMigrationPreflight> {
  const [settings, assets] = await Promise.all([
    getAssetRetentionSettings(opts),
    listActiveAssets(opts),
  ]);

  const source: StorageEndpointRef = {
    provider: settings.storageProvider,
    bucket: null,
    connectionId: settings.storageConnectionId ?? null,
  };

  let targetVerified = false;
  let targetError: string | null = null;
  let resolvedBucket = destination.bucket;
  try {
    const adapter = resolveAdapter(destination, opts);
    const probe = await adapter.checkHealth({ verifyWrite: true });
    targetVerified = probe.readVerified && probe.writeVerified;
    resolvedBucket = probe.bucketName ?? destination.bucket;
    targetError = targetVerified
      ? null
      : (probe.errorMessage ?? "Target storage did not pass read/write verification.");
  } catch (err) {
    targetError = err instanceof Error ? err.message : "Target storage is unavailable.";
  }

  let eligibleCount = 0;
  let transferBytes = 0;
  let protectedSkippedCount = 0;
  let alreadyOnDestinationCount = 0;
  let publishedUrlCount = 0;

  const destResolved: StorageEndpointRef = {
    ...destination,
    bucket: resolvedBucket,
  };

  for (const a of assets) {
    if (a.visibility === "published") publishedUrlCount += 1;
    const verdict = evaluateAssetForMigration(a, destResolved);
    if (verdict.eligible) {
      eligibleCount += 1;
      transferBytes += a.sizeBytes;
    } else if (verdict.alreadyOnDest) {
      alreadyOnDestinationCount += 1;
    } else {
      protectedSkippedCount += 1;
    }
  }

  return {
    source,
    destination: destResolved,
    totalManagedAssets: assets.length,
    eligibleCount,
    transferBytes,
    protectedSkippedCount,
    alreadyOnDestinationCount,
    publishedUrlCount,
    targetVerified,
    targetError,
    retentionDays: DEFAULT_MIGRATION_RETENTION_DAYS,
  };
}

export async function startStorageMigration(
  input: {
    destination: StorageEndpointRef;
    actorUserId: string | null;
    retentionDays?: number;
    skipHealthCheck?: boolean;
  },
  opts: MigrationRuntimeOptions,
): Promise<StorageMigrationSummary> {
  const settings = await getAssetRetentionSettings(opts);
  const sourceRef: StorageEndpointRef = {
    provider: settings.storageProvider,
    bucket: null,
    connectionId: settings.storageConnectionId ?? null,
  };

  let destBucket = input.destination.bucket;
  if (!input.skipHealthCheck) {
    const dstAdapter = resolveAdapter(input.destination, opts);
    const probe = await dstAdapter.checkHealth({ verifyWrite: true });
    if (!probe.readVerified || !probe.writeVerified) {
      throw new WebpushrAssetError(
        probe.errorMessage ?? "Destination storage failed read/write verification.",
        503,
        "configuration_required",
      );
    }
    destBucket = probe.bucketName ?? destBucket;
  }

  const destRef: StorageEndpointRef = {
    provider: input.destination.provider,
    bucket: destBucket,
    connectionId: input.destination.provider === "object_storage" ? input.destination.connectionId : null,
  };

  const assets = await listActiveAssets(opts);
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  const batchId = randomUUID();
  const retentionDays = Math.max(
    1,
    Math.min(90, Math.trunc(input.retentionDays ?? DEFAULT_MIGRATION_RETENTION_DAYS)),
  );

  const items: MigrationItemRecord[] = [];
  for (const a of assets) {
    const verdict = evaluateAssetForMigration(a, destRef);
    if (!verdict.eligible && verdict.alreadyOnDest) {
      continue;
    }
    items.push({
      id: randomUUID(),
      migrationId: batchId,
      assetId: a.id,
      workspaceId: WORKSPACE_ID,
      status: verdict.eligible ? "pending" : "skipped",
      sourceProvider: a.storageProvider,
      sourceBucket: a.storageBucket,
      sourceConnectionId: a.storageConnectionId ?? null,
      sourceKey: a.storageKey,
      sourceRevision: a.storageRevision ?? randomUUID(),
      destinationProvider: destRef.provider,
      destinationBucket: destRef.bucket,
      destinationConnectionId: destRef.connectionId,
      destinationKey: a.storageKey,
      expectedSizeBytes: a.sizeBytes,
      expectedChecksum: a.checksum,
      verifiedSizeBytes: null,
      verifiedChecksum: null,
      uploadStartedAt: null,
      uploadAmbiguous: false,
      sourceRetainedUntil: null,
      sourceCleanedAt: null,
      attempts: 0,
      lastError: verdict.eligible ? null : verdict.reason,
      leaseUntil: null,
      updatedAt: nowIso,
      completedAt: verdict.eligible ? null : nowIso,
    });
  }

  const batch: MigrationBatchRecord = {
    id: batchId,
    workspaceId: WORKSPACE_ID,
    kind: "migration",
    sourceProvider: sourceRef.provider,
    sourceBucket: sourceRef.bucket,
    sourceConnectionId: sourceRef.connectionId,
    destinationProvider: destRef.provider,
    destinationBucket: destRef.bucket,
    destinationConnectionId: destRef.connectionId,
    status: items.some((i) => i.status === "pending") ? "running" : "completed",
    retentionDays,
    totalAssets: items.length,
    completedAssets: 0,
    processingAssets: 0,
    failedAssets: 0,
    skippedAssets: items.filter((i) => i.status === "skipped").length,
    transferredBytes: 0,
    leaseOwner: null,
    leaseUntil: null,
    requestedBy: input.actorUserId,
    startedAt: nowIso,
    updatedAt: nowIso,
    finishedAt: items.some((i) => i.status === "pending") ? null : nowIso,
    error: null,
  };

  if (opts.isLocal) {
    await mutateLocalState(opts.metaRootOverride, (state) => {
      if (state.batches.some((b) => b.status === "running")) {
        throw new WebpushrAssetError(
          "Another storage migration is already running.",
          409,
          "conflict",
        );
      }
      state.batches.unshift(batch);
      state.items.push(...items);
      return { next: state, result: undefined };
    });
  } else {
    const db = requireDb(opts.supabaseClientOverride);
    const { error: bErr } = await db.from("webpushr_storage_migrations").insert({
      id: batch.id,
      workspace_id: WORKSPACE_ID,
      kind: batch.kind,
      source_provider: batch.sourceProvider,
      source_bucket: batch.sourceBucket,
      source_connection_id: batch.sourceConnectionId,
      destination_provider: batch.destinationProvider,
      destination_bucket: batch.destinationBucket,
      destination_connection_id: batch.destinationConnectionId,
      status: batch.status,
      retention_days: batch.retentionDays,
      total_assets: batch.totalAssets,
      skipped_assets: batch.skippedAssets,
      requested_by: batch.requestedBy,
      started_at: batch.startedAt,
      finished_at: batch.finishedAt,
    });
    if (bErr) {
      if (bErr.code === "23505") {
        throw new WebpushrAssetError(
          "Another storage migration is already running.",
          409,
          "conflict",
        );
      }
      throw new WebpushrAssetError(
        "Could not create storage migration batch. Verify migration 20261223000100.",
        503,
        "storage_error",
      );
    }
    if (items.length > 0) {
      const { error: iErr } = await db.from("webpushr_storage_migration_items").insert(
        items.map((i) => ({
          id: i.id,
          migration_id: i.migrationId,
          asset_id: i.assetId,
          workspace_id: WORKSPACE_ID,
          status: i.status,
          source_provider: i.sourceProvider,
          source_bucket: i.sourceBucket,
          source_connection_id: i.sourceConnectionId,
          source_key: i.sourceKey,
          source_revision: i.sourceRevision,
          destination_provider: i.destinationProvider,
          destination_bucket: i.destinationBucket,
          destination_connection_id: i.destinationConnectionId,
          destination_key: i.destinationKey,
          expected_size_bytes: i.expectedSizeBytes,
          expected_checksum: i.expectedChecksum,
          last_error: i.lastError,
          completed_at: i.completedAt,
        })),
      );
      if (iErr) {
        await db
          .from("webpushr_storage_migrations")
          .update({ status: "failed", error: "Could not enqueue migration items." })
          .eq("id", batch.id);
        throw new WebpushrAssetError(
          "Could not enqueue storage migration items.",
          503,
          "storage_error",
        );
      }
    }
  }

  return toBatchSummary(batch, items, new Map(assets.map((a) => [a.id, a])));
}

async function claimNextItem(
  migrationId: string,
  opts: MigrationRuntimeOptions,
): Promise<MigrationItemRecord | null> {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseUntil = new Date(nowMs + MIGRATION_LEASE_SECONDS * 1000).toISOString();

  if (opts.isLocal) {
    const claimed = await mutateLocalState(opts.metaRootOverride, (state) => {
      const batch = state.batches.find((b) => b.id === migrationId);
      if (!batch || batch.status !== "running") {
        return { next: state, result: null as MigrationItemRecord | null };
      }
      const candidates = state.items.filter(
        (i) =>
          i.migrationId === migrationId &&
          (i.status === "pending" ||
            ((i.status === "processing" || i.status === "uploading" || i.status === "verifying") &&
              (!i.leaseUntil || Date.parse(i.leaseUntil) < nowMs))),
      );
      candidates.sort((a, b) => {
        const ar = a.status === "pending" ? 1 : 0;
        const br = b.status === "pending" ? 1 : 0;
        if (ar !== br) return ar - br;
        return Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
      });
      const item = candidates[0];
      if (!item) return { next: state, result: null as MigrationItemRecord | null };
      item.status = item.uploadAmbiguous ? "verifying" : "processing";
      item.attempts += 1;
      item.leaseUntil = leaseUntil;
      item.updatedAt = nowIso;
      return { next: state, result: { ...item } };
    });

    if (!claimed) return null;

    // Atomically set activeMigrationId on the local asset record.
    const metaStore = createLocalAssetMetadataStore(opts.metaRootOverride);
    const reserved = await metaStore.mutateById(claimed.assetId, (record) => {
      if (record.activeMigrationId && record.activeMigrationId !== migrationId) {
        return { record: null, result: false };
      }
      return {
        record: { ...record, activeMigrationId: migrationId },
        result: true,
      };
    });
    if (!reserved) {
      await finishItem(
        claimed.id,
        migrationId,
        {
          status: "skipped",
          lastError: "Asset is unavailable or reserved by another migration.",
        },
        opts,
      );
      return null;
    }
    return claimed;
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db.rpc("claim_webpushr_storage_migration_item", {
    p_migration_id: migrationId,
    p_lease_seconds: MIGRATION_LEASE_SECONDS,
  });
  if (error || !Array.isArray(data) || data.length === 0) return null;
  const item = mapItemRow(data[0] as Record<string, unknown>);
  if (item.status === "skipped") return null;
  return item;
}

async function updateItemCheckpoint(
  itemId: string,
  patch: Partial<Pick<MigrationItemRecord, "status" | "uploadStartedAt" | "uploadAmbiguous" | "lastError">>,
  opts: MigrationRuntimeOptions,
): Promise<void> {
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  if (opts.isLocal) {
    await mutateLocalState(opts.metaRootOverride, (state) => {
      const item = state.items.find((i) => i.id === itemId);
      if (item) {
        Object.assign(item, patch, { updatedAt: nowIso });
      }
      return { next: state, result: undefined };
    });
    return;
  }
  const db = requireDb(opts.supabaseClientOverride);
  const body: Record<string, unknown> = { updated_at: nowIso };
  if (patch.status !== undefined) body.status = patch.status;
  if (patch.uploadStartedAt !== undefined) body.upload_started_at = patch.uploadStartedAt;
  if (patch.uploadAmbiguous !== undefined) body.upload_ambiguous = patch.uploadAmbiguous;
  if (patch.lastError !== undefined) body.last_error = patch.lastError?.slice(0, 240) ?? null;
  await db.from("webpushr_storage_migration_items").update(body).eq("id", itemId);
}

async function finishItem(
  itemId: string,
  migrationId: string,
  outcome: {
    status: "migrated" | "rolled_back" | "skipped" | "failed";
    verifiedSizeBytes?: number | null;
    verifiedChecksum?: string | null;
    uploadAmbiguous?: boolean;
    sourceRetainedUntil?: string | null;
    lastError?: string | null;
  },
  opts: MigrationRuntimeOptions,
): Promise<void> {
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  if (opts.isLocal) {
    await mutateLocalState(opts.metaRootOverride, (state) => {
      const item = state.items.find((i) => i.id === itemId);
      if (item) {
        item.status = outcome.status;
        if (outcome.verifiedSizeBytes !== undefined) item.verifiedSizeBytes = outcome.verifiedSizeBytes;
        if (outcome.verifiedChecksum !== undefined) item.verifiedChecksum = outcome.verifiedChecksum;
        if (outcome.uploadAmbiguous !== undefined) item.uploadAmbiguous = outcome.uploadAmbiguous;
        if (outcome.sourceRetainedUntil !== undefined) item.sourceRetainedUntil = outcome.sourceRetainedUntil;
        item.lastError = outcome.lastError ?? null;
        item.leaseUntil = null;
        item.completedAt = nowIso;
        item.updatedAt = nowIso;
      }
      recomputeLocalBatch(state, migrationId, nowIso);
      return { next: state, result: undefined };
    });
    return;
  }

  const db = requireDb(opts.supabaseClientOverride);
  await db
    .from("webpushr_storage_migration_items")
    .update({
      status: outcome.status,
      verified_size_bytes: outcome.verifiedSizeBytes ?? null,
      verified_checksum: outcome.verifiedChecksum ?? null,
      ...(outcome.uploadAmbiguous !== undefined ? { upload_ambiguous: outcome.uploadAmbiguous } : {}),
      source_retained_until: outcome.sourceRetainedUntil ?? null,
      last_error: outcome.lastError ? outcome.lastError.slice(0, 240) : null,
      lease_until: null,
      completed_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", itemId);
  await db.rpc("recompute_webpushr_storage_migration_counters", { p_migration_id: migrationId });
}

async function releaseAssetClaim(
  assetId: string,
  migrationId: string,
  opts: MigrationRuntimeOptions,
): Promise<void> {
  if (opts.isLocal) {
    await createLocalAssetMetadataStore(opts.metaRootOverride).mutateById(assetId, (record) => {
      if (record.activeMigrationId !== migrationId) return { record: null, result: false };
      return { record: { ...record, activeMigrationId: null }, result: true };
    });
    return;
  }
  const db = requireDb(opts.supabaseClientOverride);
  await db
    .from("webpushr_campaign_assets")
    .update({ active_migration_id: null })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", assetId)
    .eq("active_migration_id", migrationId);
}

async function swapAssetReferenceCas(
  input: {
    assetId: string;
    migrationId: string;
    kind: StorageMigrationKind;
    expectedRevision: string;
    newProvider: StorageProvider;
    newBucket: string | null;
    newConnectionId: string | null;
    newKey: string;
    retainedSource: {
      provider: StorageProvider;
      bucket: string | null;
      connectionId: string | null;
      key: string;
      expiresAt: string;
      verifiedAt: string;
    } | null;
  },
  opts: MigrationRuntimeOptions,
): Promise<boolean> {
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  const nextRevision = randomUUID();

  if (opts.isLocal) {
    const swapped = await createLocalAssetMetadataStore(opts.metaRootOverride).mutateById(
      input.assetId,
      (record) => {
        if ((record.storageRevision ?? "") !== input.expectedRevision) {
          return { record: null, result: false };
        }
        return {
          record: {
            ...record,
            storageProvider: input.newProvider,
            storageBucket: input.newBucket,
            storageConnectionId: input.newConnectionId,
            storageKey: input.newKey,
            storageRevision: nextRevision,
            activeMigrationId: null,
            retainedSourceProvider: input.retainedSource?.provider ?? null,
            retainedSourceBucket: input.retainedSource?.bucket ?? null,
            retainedSourceConnectionId: input.retainedSource?.connectionId ?? null,
            retainedSourceKey: input.retainedSource?.key ?? null,
            retainedSourceExpiresAt: input.retainedSource?.expiresAt ?? null,
            retainedSourceMigrationId: input.retainedSource ? input.migrationId : null,
            retainedSourceVerifiedAt: input.retainedSource?.verifiedAt ?? null,
            updatedAt: nowIso,
          },
          result: true,
        };
      },
    );
    return Boolean(swapped);
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from("webpushr_campaign_assets")
    .update({
      storage_provider: input.newProvider,
      storage_bucket: input.newBucket,
      storage_connection_id: input.newConnectionId,
      storage_key: input.newKey,
      storage_revision: nextRevision,
      active_migration_id: null,
      retained_source_provider: input.retainedSource?.provider ?? null,
      retained_source_bucket: input.retainedSource?.bucket ?? null,
      retained_source_connection_id: input.retainedSource?.connectionId ?? null,
      retained_source_key: input.retainedSource?.key ?? null,
      retained_source_expires_at: input.retainedSource?.expiresAt ?? null,
      retained_source_migration_id: input.retainedSource ? input.migrationId : null,
      retained_source_verified_at: input.retainedSource?.verifiedAt ?? null,
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", input.assetId)
    .eq("storage_revision", input.expectedRevision)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  return !error && Boolean(data);
}

/**
 * Processes a bounded slice of pending/interrupted items for a running migration or rollback.
 * Guarantees independent destination SHA-256 verification, collision protection,
 * ambiguous-upload reconciliation, and atomic CAS reference swapping.
 */
export async function processStorageMigrationStep(
  migrationId: string,
  limits: { maxItems?: number; maxMs?: number } = {},
  opts: MigrationRuntimeOptions,
): Promise<{
  batch: StorageMigrationSummary;
  processedCount: number;
  items: StorageMigrationItemView[];
}> {
  const maxItems = Math.max(1, Math.min(20, limits.maxItems ?? DEFAULT_STEP_MAX_ITEMS));
  const maxMs = Math.max(1000, Math.min(45_000, limits.maxMs ?? DEFAULT_STEP_MAX_MS));
  const startedWall = Date.now();

  let processedCount = 0;
  for (let n = 0; n < maxItems; n += 1) {
    if (Date.now() - startedWall >= maxMs) break;

    const detailPre = await getStorageMigrationDetail(migrationId, opts);
    if (detailPre.batch.status !== "running") break;

    const item = await claimNextItem(migrationId, opts);
    if (!item) break;
    processedCount += 1;

    try {
      const assets = await listActiveAssets(opts);
      const asset = assets.find((a) => a.id === item.assetId);
      if (!asset) {
        await finishItem(item.id, migrationId, { status: "skipped", lastError: "Asset no longer exists." }, opts);
        continue;
      }

      if ((asset.storageRevision ?? "") !== item.sourceRevision) {
        await releaseAssetClaim(asset.id, migrationId, opts);
        await finishItem(
          item.id,
          migrationId,
          { status: "skipped", lastError: "Asset storage reference changed concurrently." },
          opts,
        );
        continue;
      }

      if (asset.visibility === "published" && !isValidPublicToken(asset.publicToken)) {
        await releaseAssetClaim(asset.id, migrationId, opts);
        await finishItem(
          item.id,
          migrationId,
          { status: "skipped", lastError: "Published URL token could not be verified safely." },
          opts,
        );
        continue;
      }

      const srcRef: StorageEndpointRef = {
        provider: item.sourceProvider,
        bucket: item.sourceBucket,
        connectionId: item.sourceConnectionId,
      };
      const dstRef: StorageEndpointRef = {
        provider: item.destinationProvider,
        bucket: item.destinationBucket,
        connectionId: item.destinationConnectionId,
      };
      const srcAdapter = resolveAdapter(srcRef, opts);
      const dstAdapter = resolveAdapter(dstRef, opts);

      const expectedSize = item.expectedSizeBytes;
      const expectedChecksum = item.expectedChecksum;

      if (detailPre.batch.kind === "rollback") {
        // Rollback ONLY verifies that the retained original bytes still exist and match SHA-256.
        const origExists = await dstAdapter.exists(item.destinationKey);
        if (!origExists) {
          throw new WebpushrAssetError("Retained original file is no longer present.", 404, "not_found");
        }
        const origBytes = await dstAdapter.download(item.destinationKey);
        const origChecksum = sha256Hex(origBytes);
        if (origBytes.byteLength !== expectedSize || origChecksum !== expectedChecksum) {
          throw new WebpushrAssetError(
            "Retained original failed SHA-256 integrity verification.",
            500,
            "checksum_mismatch",
          );
        }
        const swapped = await swapAssetReferenceCas(
          {
            assetId: asset.id,
            migrationId,
            kind: "rollback",
            expectedRevision: item.sourceRevision,
            newProvider: dstRef.provider,
            newBucket: dstAdapter.bucketName ?? dstRef.bucket,
            newConnectionId: dstRef.connectionId,
            newKey: item.destinationKey,
            retainedSource: null,
          },
          opts,
        );
        if (!swapped) {
          await releaseAssetClaim(asset.id, migrationId, opts);
          await finishItem(item.id, migrationId, { status: "failed", lastError: "Asset revision changed before rollback swap." }, opts);
          continue;
        }
        await finishItem(
          item.id,
          migrationId,
          {
            status: "rolled_back",
            verifiedSizeBytes: origBytes.byteLength,
            verifiedChecksum: origChecksum,
            uploadAmbiguous: false,
          },
          opts,
        );
        continue;
      }

      // Check destination first (handles both collision protection AND ambiguous upload recovery).
      let verifiedAtDest = false;
      const dstExists = await dstAdapter.exists(item.destinationKey);
      if (dstExists) {
        const existingBytes = await dstAdapter.download(item.destinationKey);
        const existingHash = sha256Hex(existingBytes);
        if (existingBytes.byteLength === expectedSize && existingHash === expectedChecksum) {
          verifiedAtDest = true;
        } else if (item.uploadAmbiguous) {
          throw new WebpushrAssetError(
            "Ambiguous upload reconciliation found corrupted or mismatched bytes at destination.",
            500,
            "checksum_mismatch",
          );
        } else {
          throw new WebpushrAssetError(
            "Destination key collision: unrelated object already exists.",
            409,
            "key_collision",
          );
        }
      }

      if (!verifiedAtDest) {
        // Read exact original binary without recompression.
        const sourceBytes = await srcAdapter.download(item.sourceKey);
        const sourceHash = sha256Hex(sourceBytes);
        if (sourceBytes.byteLength !== expectedSize || sourceHash !== expectedChecksum) {
          throw new WebpushrAssetError(
            "Source object failed size or SHA-256 verification before transfer.",
            500,
            "checksum_mismatch",
          );
        }

        // Persist ambiguous-upload checkpoint BEFORE mutating destination.
        await updateItemCheckpoint(
          item.id,
          {
            status: "uploading",
            uploadStartedAt: new Date(opts.nowMs ?? Date.now()).toISOString(),
            uploadAmbiguous: true,
          },
          opts,
        );

        await dstAdapter.upload(item.destinationKey, sourceBytes);
      }

      // Independent destination download + SHA-256 verification (never trust S3 ETag alone).
      await updateItemCheckpoint(item.id, { status: "verifying" }, opts);
      const dstBytes = await dstAdapter.download(item.destinationKey);
      const dstHash = sha256Hex(dstBytes);
      if (dstBytes.byteLength !== expectedSize || dstHash !== expectedChecksum) {
        throw new WebpushrAssetError(
          "Destination object failed independent SHA-256 checksum verification.",
          500,
          "checksum_mismatch",
        );
      }

      const nowMs = opts.nowMs ?? Date.now();
      const verifiedAt = new Date(nowMs).toISOString();
      const retainedUntil = new Date(
        nowMs + detailPre.batch.retentionDays * 24 * 60 * 60 * 1000,
      ).toISOString();

      const swapped = await swapAssetReferenceCas(
        {
          assetId: asset.id,
          migrationId,
          kind: "migration",
          expectedRevision: item.sourceRevision,
          newProvider: dstRef.provider,
          newBucket: dstAdapter.bucketName ?? dstRef.bucket,
          newConnectionId: dstRef.connectionId,
          newKey: item.destinationKey,
          retainedSource: {
            provider: item.sourceProvider,
            bucket: item.sourceBucket,
            connectionId: item.sourceConnectionId,
            key: item.sourceKey,
            expiresAt: retainedUntil,
            verifiedAt,
          },
        },
        opts,
      );

      if (!swapped) {
        await releaseAssetClaim(asset.id, migrationId, opts);
        await finishItem(
          item.id,
          migrationId,
          {
            status: "failed",
            uploadAmbiguous: false,
            lastError: "Asset storage reference changed concurrently during migration.",
          },
          opts,
        );
        continue;
      }

      await finishItem(
        item.id,
        migrationId,
        {
          status: "migrated",
          verifiedSizeBytes: dstBytes.byteLength,
          verifiedChecksum: dstHash,
          uploadAmbiguous: false,
          sourceRetainedUntil: retainedUntil,
        },
        opts,
      );
    } catch (err) {
      await releaseAssetClaim(item.assetId, migrationId, opts).catch(() => undefined);
      const message =
        err instanceof Error ? err.message : "Asset migration step failed.";
      await finishItem(
        item.id,
        migrationId,
        {
          status: "failed",
          lastError: message,
        },
        opts,
      );
    }
  }

  // Ensure batch status is recomputed if no more items remain.
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  if (opts.isLocal) {
    await mutateLocalState(opts.metaRootOverride, (state) => {
      recomputeLocalBatch(state, migrationId, nowIso);
      return { next: state, result: undefined };
    });
  } else {
    const db = requireDb(opts.supabaseClientOverride);
    await db.rpc("recompute_webpushr_storage_migration_counters", { p_migration_id: migrationId });
  }

  const finalDetail = await getStorageMigrationDetail(migrationId, opts);
  return {
    batch: finalDetail.batch,
    processedCount,
    items: finalDetail.items,
  };
}

export async function controlStorageMigration(
  migrationId: string,
  action: "pause" | "resume" | "retry_failed" | "stop",
  opts: MigrationRuntimeOptions,
): Promise<StorageMigrationSummary> {
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();

  if (opts.isLocal) {
    await mutateLocalState(opts.metaRootOverride, (state) => {
      const batch = state.batches.find((b) => b.id === migrationId);
      if (!batch) {
        throw new WebpushrAssetError("Storage migration not found.", 404, "not_found");
      }
      if (action === "pause" && batch.status === "running") {
        batch.status = "paused";
        batch.updatedAt = nowIso;
      } else if (action === "resume" && (batch.status === "paused" || batch.status === "stopped")) {
        if (state.batches.some((b) => b.id !== migrationId && b.status === "running")) {
          throw new WebpushrAssetError("Another storage migration is already running.", 409, "conflict");
        }
        batch.status = "running";
        batch.finishedAt = null;
        batch.updatedAt = nowIso;
      } else if (action === "retry_failed") {
        if (state.batches.some((b) => b.id !== migrationId && b.status === "running")) {
          throw new WebpushrAssetError("Another storage migration is already running.", 409, "conflict");
        }
        for (const item of state.items) {
          if (item.migrationId === migrationId && item.status === "failed") {
            item.status = "pending";
            item.lastError = null;
            item.leaseUntil = null;
            item.completedAt = null;
            item.updatedAt = nowIso;
          }
        }
        batch.status = "running";
        batch.finishedAt = null;
        recomputeLocalBatch(state, migrationId, nowIso);
      } else if (action === "stop") {
        for (const item of state.items) {
          if (item.migrationId === migrationId && item.status === "pending") {
            item.status = "skipped";
            item.lastError = "Stopped by administrator.";
            item.completedAt = nowIso;
            item.updatedAt = nowIso;
          }
        }
        batch.status = "stopped";
        batch.finishedAt = nowIso;
        recomputeLocalBatch(state, migrationId, nowIso);
      }
      return { next: state, result: undefined };
    });
  } else {
    const db = requireDb(opts.supabaseClientOverride);
    if (action === "pause") {
      await db
        .from("webpushr_storage_migrations")
        .update({ status: "paused", updated_at: nowIso })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", migrationId)
        .eq("status", "running");
    } else if (action === "resume") {
      const { error } = await db
        .from("webpushr_storage_migrations")
        .update({ status: "running", finished_at: null, updated_at: nowIso })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", migrationId)
        .in("status", ["paused", "stopped"]);
      if (error?.code === "23505") {
        throw new WebpushrAssetError("Another storage migration is already running.", 409, "conflict");
      }
    } else if (action === "retry_failed") {
      await db
        .from("webpushr_storage_migration_items")
        .update({
          status: "pending",
          last_error: null,
          lease_until: null,
          completed_at: null,
          updated_at: nowIso,
        })
        .eq("migration_id", migrationId)
        .eq("status", "failed");
      await db
        .from("webpushr_storage_migrations")
        .update({ status: "running", finished_at: null, updated_at: nowIso })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", migrationId);
      await db.rpc("recompute_webpushr_storage_migration_counters", { p_migration_id: migrationId });
    } else if (action === "stop") {
      await db
        .from("webpushr_storage_migration_items")
        .update({
          status: "skipped",
          last_error: "Stopped by administrator.",
          completed_at: nowIso,
          updated_at: nowIso,
        })
        .eq("migration_id", migrationId)
        .eq("status", "pending");
      await db
        .from("webpushr_storage_migrations")
        .update({ status: "stopped", finished_at: nowIso, updated_at: nowIso })
        .eq("workspace_id", WORKSPACE_ID)
        .eq("id", migrationId);
      await db.rpc("recompute_webpushr_storage_migration_counters", { p_migration_id: migrationId });
    }
  }

  return (await getStorageMigrationDetail(migrationId, opts)).batch;
}

export async function startStorageRollback(
  migrationId: string,
  actorUserId: string | null,
  opts: MigrationRuntimeOptions,
): Promise<StorageMigrationSummary> {
  const detail = await getStorageMigrationDetail(migrationId, opts);
  if (detail.batch.kind !== "migration") {
    throw new WebpushrAssetError("Cannot roll back a rollback batch.", 400, "validation_error");
  }
  const assets = await listActiveAssets(opts);
  const assetsById = new Map(assets.map((a) => [a.id, a]));
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  const rollbackId = randomUUID();

  const items: MigrationItemRecord[] = [];
  for (const prevItem of detail.items) {
    if (prevItem.status !== "migrated" || prevItem.sourceCleanedAt) continue;
    const asset = assetsById.get(prevItem.assetId);
    if (
      !asset ||
      asset.activeMigrationId ||
      !asset.retainedSourceProvider ||
      !asset.retainedSourceKey ||
      asset.retainedSourceMigrationId !== migrationId
    ) {
      continue;
    }
    items.push({
      id: randomUUID(),
      migrationId: rollbackId,
      assetId: asset.id,
      workspaceId: WORKSPACE_ID,
      status: "pending",
      sourceProvider: asset.storageProvider,
      sourceBucket: asset.storageBucket,
      sourceConnectionId: asset.storageConnectionId ?? null,
      sourceKey: asset.storageKey,
      sourceRevision: asset.storageRevision ?? randomUUID(),
      destinationProvider: asset.retainedSourceProvider,
      destinationBucket: asset.retainedSourceBucket ?? null,
      destinationConnectionId: asset.retainedSourceConnectionId ?? null,
      destinationKey: asset.retainedSourceKey,
      expectedSizeBytes: asset.sizeBytes,
      expectedChecksum: asset.checksum,
      verifiedSizeBytes: null,
      verifiedChecksum: null,
      uploadStartedAt: null,
      uploadAmbiguous: false,
      sourceRetainedUntil: null,
      sourceCleanedAt: null,
      attempts: 0,
      lastError: null,
      leaseUntil: null,
      updatedAt: nowIso,
      completedAt: null,
    });
  }

  if (items.length === 0) {
    throw new WebpushrAssetError(
      "No eligible assets remain with verified retained originals for rollback.",
      409,
      "conflict",
    );
  }

  const batch: MigrationBatchRecord = {
    id: rollbackId,
    workspaceId: WORKSPACE_ID,
    kind: "rollback",
    sourceProvider: detail.batch.destinationProvider,
    sourceBucket: detail.batch.destinationBucket,
    sourceConnectionId: detail.batch.destinationConnectionId,
    destinationProvider: detail.batch.sourceProvider,
    destinationBucket: detail.batch.sourceBucket,
    destinationConnectionId: detail.batch.sourceConnectionId,
    status: "running",
    retentionDays: detail.batch.retentionDays,
    totalAssets: items.length,
    completedAssets: 0,
    processingAssets: 0,
    failedAssets: 0,
    skippedAssets: 0,
    transferredBytes: 0,
    leaseOwner: null,
    leaseUntil: null,
    requestedBy: actorUserId,
    startedAt: nowIso,
    updatedAt: nowIso,
    finishedAt: null,
    error: null,
  };

  if (opts.isLocal) {
    await mutateLocalState(opts.metaRootOverride, (state) => {
      if (state.batches.some((b) => b.status === "running")) {
        throw new WebpushrAssetError("Another storage migration is already running.", 409, "conflict");
      }
      state.batches.unshift(batch);
      state.items.push(...items);
      return { next: state, result: undefined };
    });
  } else {
    const db = requireDb(opts.supabaseClientOverride);
    const { error: bErr } = await db.from("webpushr_storage_migrations").insert({
      id: batch.id,
      workspace_id: WORKSPACE_ID,
      kind: batch.kind,
      source_provider: batch.sourceProvider,
      source_bucket: batch.sourceBucket,
      source_connection_id: batch.sourceConnectionId,
      destination_provider: batch.destinationProvider,
      destination_bucket: batch.destinationBucket,
      destination_connection_id: batch.destinationConnectionId,
      status: batch.status,
      retention_days: batch.retentionDays,
      total_assets: batch.totalAssets,
      requested_by: batch.requestedBy,
      started_at: batch.startedAt,
    });
    if (bErr) {
      throw new WebpushrAssetError("Could not start rollback migration.", bErr.code === "23505" ? 409 : 503, "conflict");
    }
    await db.from("webpushr_storage_migration_items").insert(
      items.map((i) => ({
        id: i.id,
        migration_id: i.migrationId,
        asset_id: i.assetId,
        workspace_id: WORKSPACE_ID,
        status: i.status,
        source_provider: i.sourceProvider,
        source_bucket: i.sourceBucket,
        source_connection_id: i.sourceConnectionId,
        source_key: i.sourceKey,
        source_revision: i.sourceRevision,
        destination_provider: i.destinationProvider,
        destination_bucket: i.destinationBucket,
        destination_connection_id: i.destinationConnectionId,
        destination_key: i.destinationKey,
        expected_size_bytes: i.expectedSizeBytes,
        expected_checksum: i.expectedChecksum,
      })),
    );
  }

  return toBatchSummary(batch, items, assetsById);
}

export async function previewRetainedSourceCleanup(
  opts: MigrationRuntimeOptions,
): Promise<RetainedSourceCleanupPreview> {
  const [assets, statusesByAsset] = await Promise.all([
    listActiveAssets(opts),
    loadCampaignStatusesByAsset(opts),
  ]);
  const nowMs = opts.nowMs ?? Date.now();
  const items: RetainedSourceCleanupPreview["items"] = [];
  let reclaimableBytes = 0;
  let protectedSkipped = 0;

  for (const a of assets) {
    if (!a.retainedSourceProvider || !a.retainedSourceKey) continue;
    const expiresMs = a.retainedSourceExpiresAt ? Date.parse(a.retainedSourceExpiresAt) : 0;
    const statuses = statusesByAsset.get(a.id) ?? [];
    const protectedByState =
      Boolean(a.activeMigrationId) ||
      expiresMs > nowMs ||
      isProtectedByActiveCampaign(statuses) ||
      a.visibility === "published";

    if (protectedByState) {
      protectedSkipped += 1;
      continue;
    }
    items.push({
      assetId: a.id,
      fileName: a.originalFilename,
      sourceProvider: a.retainedSourceProvider,
      sourceBucket: a.retainedSourceBucket ?? null,
      sourceConnectionId: a.retainedSourceConnectionId ?? null,
      sizeBytes: a.sizeBytes,
      expiredAt: a.retainedSourceExpiresAt ?? null,
    });
    reclaimableBytes += a.sizeBytes;
  }

  return {
    eligibleCount: items.length,
    reclaimableBytes,
    protectedSkipped,
    items,
  };
}

export async function executeRetainedSourceCleanup(
  opts: MigrationRuntimeOptions,
): Promise<RetainedSourceCleanupResult> {
  const preview = await previewRetainedSourceCleanup(opts);
  const assets = await listActiveAssets(opts);
  const assetsById = new Map(assets.map((a) => [a.id, a]));
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();

  let deletedCount = 0;
  let reclaimedBytes = 0;
  let skippedCount = preview.protectedSkipped;
  let failedCount = 0;
  const items: RetainedSourceCleanupResult["items"] = [];

  for (const candidate of preview.items) {
    const asset = assetsById.get(candidate.assetId);
    if (!asset || !asset.retainedSourceProvider || !asset.retainedSourceKey || asset.activeMigrationId) {
      skippedCount += 1;
      items.push({
        assetId: candidate.assetId,
        fileName: candidate.fileName,
        outcome: "skipped",
        reason: "Asset is no longer eligible.",
      });
      continue;
    }

    const activeRef: StorageEndpointRef = {
      provider: asset.storageProvider,
      bucket: asset.storageBucket,
      connectionId: asset.storageConnectionId ?? null,
    };
    const retainedRef: StorageEndpointRef = {
      provider: asset.retainedSourceProvider,
      bucket: asset.retainedSourceBucket ?? null,
      connectionId: asset.retainedSourceConnectionId ?? null,
    };

    if (sameEndpoint(activeRef, retainedRef) && asset.storageKey === asset.retainedSourceKey) {
      skippedCount += 1;
      items.push({
        assetId: asset.id,
        fileName: asset.originalFilename,
        outcome: "skipped",
        reason: "Retained source matches the active storage location.",
      });
      continue;
    }

    try {
      // NEVER delete retained source until destination is independently re-verified.
      const dstAdapter = resolveAdapter(activeRef, opts);
      const dstBytes = await dstAdapter.download(asset.storageKey);
      if (dstBytes.byteLength !== asset.sizeBytes || sha256Hex(dstBytes) !== asset.checksum) {
        throw new WebpushrAssetError(
          "Active destination copy failed verification; source copy was preserved.",
          409,
          "checksum_mismatch",
        );
      }

      const srcAdapter = resolveAdapter(retainedRef, opts);
      const deleted = await srcAdapter.delete(asset.retainedSourceKey);

      if (opts.isLocal) {
        await createLocalAssetMetadataStore(opts.metaRootOverride).mutateById(asset.id, (r) => ({
          record: {
            ...r,
            retainedSourceProvider: null,
            retainedSourceBucket: null,
            retainedSourceConnectionId: null,
            retainedSourceKey: null,
            retainedSourceExpiresAt: null,
            retainedSourceMigrationId: null,
            retainedSourceVerifiedAt: null,
            updatedAt: nowIso,
          },
          result: true,
        }));
        if (asset.retainedSourceMigrationId) {
          await mutateLocalState(opts.metaRootOverride, (state) => {
            const mi = state.items.find(
              (i) => i.migrationId === asset.retainedSourceMigrationId && i.assetId === asset.id,
            );
            if (mi) mi.sourceCleanedAt = nowIso;
            return { next: state, result: undefined };
          });
        }
      } else {
        const db = requireDb(opts.supabaseClientOverride);
        await db
          .from("webpushr_campaign_assets")
          .update({
            retained_source_provider: null,
            retained_source_bucket: null,
            retained_source_connection_id: null,
            retained_source_key: null,
            retained_source_expires_at: null,
            retained_source_migration_id: null,
            retained_source_verified_at: null,
          })
          .eq("workspace_id", WORKSPACE_ID)
          .eq("id", asset.id);
        if (asset.retainedSourceMigrationId) {
          await db
            .from("webpushr_storage_migration_items")
            .update({ source_cleaned_at: nowIso })
            .eq("migration_id", asset.retainedSourceMigrationId)
            .eq("asset_id", asset.id);
        }
      }

      deletedCount += 1;
      const freed = deleted ? asset.sizeBytes : 0;
      reclaimedBytes += freed;
      items.push({
        assetId: asset.id,
        fileName: asset.originalFilename,
        outcome: "deleted",
        reclaimedBytes: freed,
      });
    } catch (err) {
      failedCount += 1;
      items.push({
        assetId: asset.id,
        fileName: asset.originalFilename,
        outcome: "failed",
        reason: err instanceof Error ? err.message : "Could not clean up retained source.",
      });
    }
  }

  return { deletedCount, reclaimedBytes, skippedCount, failedCount, items };
}
