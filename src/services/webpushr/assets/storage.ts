import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CampaignStatus } from "@/features/webpushr/campaigns/model";
import { createLocalCampaignsStore } from "../local-campaigns";
import { WebpushrAssetError } from "./errors";
import {
  buildPublicImageUrl,
  createLocalAssetMetadataStore,
  getHostedAssetById,
  getHostedAssetByPublicToken,
  getHostedAssetReferenceStatuses,
  insertHostedAssetMetadata,
  isAssetProtectedByStatuses,
  listHostedActiveAssets,
  markHostedAssetDeleted,
  markHostedAssetPublished,
  sumHostedActiveAssetBytes,
  toPublicAssetMeta,
  type CampaignAssetRecord,
  type PublicCampaignAssetMeta,
  type StorageUsageSummary,
} from "./metadata";
import { createSupabaseAdminClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { WORKSPACE_ID } from "./validation";
import { getStorageAdapter } from "./providers";
import { getAssetRetentionSettings } from "./settings";
import {
  buildStorageKey,
  generatePublicToken,
  isValidPublicToken,
  readConfiguredMaxStorageBytes,
  readConfiguredRetentionDays,
  readPublicAssetBaseUrl,
  sanitizeOriginalFilename,
  validateOptimizedWebpBuffer,
} from "./validation";

export interface AssetRuntimeOptions {
  isLocal: boolean;
  /** Optional isolated root directory (tests only). */
  assetRootOverride?: string;
  /** Optional isolated local metadata root directory (tests only). */
  metaRootOverride?: string;
  /** Optional mock Supabase client (tests only). */
  supabaseClientOverride?: SupabaseClient;
}

function adapterForRecord(record: CampaignAssetRecord, opts: AssetRuntimeOptions) {
  return getStorageAdapter(record.storageProvider ?? "filesystem", {
    isLocal: opts.isLocal,
    bucketName: record.storageBucket,
    storageConnectionId: record.storageConnectionId ?? null,
    assetRootOverride: opts.assetRootOverride,
    metaRootOverride: opts.metaRootOverride,
    supabaseClientOverride: opts.supabaseClientOverride,
  });
}

export async function calculateStorageUsageBytes(
  opts: AssetRuntimeOptions,
): Promise<number> {
  if (opts.isLocal) {
    return createLocalAssetMetadataStore(opts.metaRootOverride).sumActiveBytes();
  }
  return sumHostedActiveAssetBytes();
}

export async function checkAssetExists(
  assetId: string,
  opts: AssetRuntimeOptions,
): Promise<boolean> {
  const record = opts.isLocal
    ? await createLocalAssetMetadataStore(opts.metaRootOverride).getById(assetId)
    : await getHostedAssetById(assetId);
  if (!record) return false;
  try {
    return await adapterForRecord(record, opts).exists(record.storageKey);
  } catch {
    return false;
  }
}

export async function saveOptimizedAsset(
  input: {
    bytes: Uint8Array;
    originalFilename: string | null | undefined;
    actorUserId: string | null;
  },
  opts: AssetRuntimeOptions,
): Promise<PublicCampaignAssetMeta> {
  // 1. Validate WebP signature, size (<=2MB), width (<=500px), and SHA-256 independently.
  const validated = validateOptimizedWebpBuffer(input.bytes);

  // 2. Resolve the persisted active provider (NO silent fallback across providers).
  const settings = await getAssetRetentionSettings(opts);
  const adapter = getStorageAdapter(settings.storageProvider, {
    isLocal: opts.isLocal,
    storageConnectionId: settings.storageConnectionId ?? null,
    assetRootOverride: opts.assetRootOverride,
    metaRootOverride: opts.metaRootOverride,
    supabaseClientOverride: opts.supabaseClientOverride,
  });

  // 3. Enforce configurable application storage quota before uploading.
  const maxStorageBytes = readConfiguredMaxStorageBytes();
  const usedBytes = await calculateStorageUsageBytes(opts);
  if (usedBytes + validated.sizeBytes > maxStorageBytes) {
    throw new WebpushrAssetError(
      "Campaign image storage quota has been reached. Remove unused images or increase the quota.",
      507,
      "quota_exceeded",
    );
  }

  const assetId = randomUUID();
  const storageKey = buildStorageKey(assetId);
  const publicToken = generatePublicToken();
  const originalFilename = sanitizeOriginalFilename(input.originalFilename);

  // 4. Upload optimized WebP through the active provider adapter.
  await adapter.upload(storageKey, input.bytes);

  // 5. Persist metadata recording origin provider & bucket; compensate on failure.
  try {
    const record = opts.isLocal
      ? await createLocalAssetMetadataStore(opts.metaRootOverride).insert({
          id: assetId,
          storageProvider: adapter.provider,
          storageBucket: adapter.bucketName,
          storageConnectionId: adapter.connectionId ?? null,
          storageKey,
          publicToken,
          originalFilename,
          width: validated.width,
          height: validated.height,
          sizeBytes: validated.sizeBytes,
          checksum: validated.checksum,
          createdBy: null,
        })
      : await insertHostedAssetMetadata({
          id: assetId,
          storageProvider: adapter.provider,
          storageBucket: adapter.bucketName,
          storageConnectionId: adapter.connectionId ?? null,
          storageKey,
          publicToken,
          originalFilename,
          width: validated.width,
          height: validated.height,
          sizeBytes: validated.sizeBytes,
          checksum: validated.checksum,
          createdBy: input.actorUserId,
        });
    return toPublicAssetMeta(record, false);
  } catch (err) {
    await adapter.delete(storageKey).catch(() => undefined);
    throw err;
  }
}

export async function getAssetMetadata(
  assetId: string,
  opts: AssetRuntimeOptions,
): Promise<PublicCampaignAssetMeta | null> {
  const record = opts.isLocal
    ? await createLocalAssetMetadataStore(opts.metaRootOverride).getById(assetId)
    : await getHostedAssetById(assetId);
  if (!record) return null;
  let exists = false;
  try {
    exists = await adapterForRecord(record, opts).exists(record.storageKey);
  } catch {
    exists = false;
  }
  return toPublicAssetMeta(record, !exists);
}

export async function readPrivateAsset(
  assetId: string,
  opts: AssetRuntimeOptions,
): Promise<{ bytes: Uint8Array; record: CampaignAssetRecord }> {
  const record = opts.isLocal
    ? await createLocalAssetMetadataStore(opts.metaRootOverride).getById(assetId)
    : await getHostedAssetById(assetId);
  if (!record) {
    throw new WebpushrAssetError("Campaign image not found.", 404, "not_found");
  }
  const bytes = await adapterForRecord(record, opts).download(record.storageKey);
  return { bytes, record };
}

/**
 * Serves ONLY published, active, non-deleted, non-expired assets by cryptographically
 * random token, downloading from the asset's origin provider and streaming bytes.
 */
export async function readPublishedAssetByToken(
  publicToken: string,
  opts: AssetRuntimeOptions,
): Promise<{ bytes: Uint8Array; record: CampaignAssetRecord } | null> {
  if (!isValidPublicToken(publicToken)) return null;
  const record = opts.isLocal
    ? await createLocalAssetMetadataStore(opts.metaRootOverride).getByPublicToken(
        publicToken,
      )
    : await getHostedAssetByPublicToken(publicToken);

  if (!record) return null;
  if (record.deletedAt !== null) return null;
  if (record.deletionState !== "active") return null;
  if (record.visibility !== "published") return null;
  if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) {
    return null;
  }

  try {
    const bytes = await adapterForRecord(record, opts).download(record.storageKey);
    return { bytes, record };
  } catch {
    return null;
  }
}

export async function getAssetReferenceStatuses(
  assetId: string | undefined,
  opts: AssetRuntimeOptions,
): Promise<{ assetId: string; status: CampaignStatus }[]> {
  if (opts.isLocal) {
    const campaigns = await createLocalCampaignsStore(opts.metaRootOverride).list({
      scope: "all",
      timeZone: "Asia/Jakarta",
    });
    return campaigns
      .filter((c) => c.imageAssetId && (!assetId || c.imageAssetId === assetId))
      .map((c) => ({ assetId: c.imageAssetId!, status: c.status }));
  }
  return getHostedAssetReferenceStatuses(assetId);
}

/**
 * Safely deletes an unreferenced asset through its origin storage provider.
 */
export async function removeUnreferencedAsset(
  assetId: string,
  opts: AssetRuntimeOptions,
): Promise<{ deleted: boolean }> {
  const refs = await getAssetReferenceStatuses(assetId, opts);
  if (refs.length > 0) {
    const isProtected = isAssetProtectedByStatuses(refs.map((r) => r.status));
    throw new WebpushrAssetError(
      isProtected
        ? "Cannot delete an image that is still used by a draft, scheduled, or retryable campaign."
        : "Cannot delete an image that is still referenced by existing campaigns.",
      409,
      "conflict",
    );
  }

  const record = opts.isLocal
    ? await createLocalAssetMetadataStore(opts.metaRootOverride).getById(assetId)
    : await getHostedAssetById(assetId);
  if (!record) {
    throw new WebpushrAssetError("Campaign image not found.", 404, "not_found");
  }

  // Delete from origin provider FIRST so failure never marks metadata falsely deleted.
  await adapterForRecord(record, opts).delete(record.storageKey);

  if (opts.isLocal) {
    await createLocalAssetMetadataStore(opts.metaRootOverride).markDeleted(assetId);
  } else {
    await markHostedAssetDeleted(assetId);
  }
  return { deleted: true };
}

/**
 * Reserved helper for Phase 4 scheduling publication.
 */
export async function prepareAssetPublication(
  assetId: string,
  opts: AssetRuntimeOptions,
): Promise<{ asset: PublicCampaignAssetMeta; publicUrl: string | null }> {
  const record = opts.isLocal
    ? await createLocalAssetMetadataStore(opts.metaRootOverride).markPublished(assetId)
    : await markHostedAssetPublished(assetId);
  if (!record) {
    throw new WebpushrAssetError("Campaign image not found.", 404, "not_found");
  }
  return {
    asset: toPublicAssetMeta(record, false),
    publicUrl: buildPublicImageUrl(record.publicToken),
  };
}

/**
 * Safely reverts a published asset back to private after definitive rejection
 * ONLY if no other scheduling, unknown, scheduled, or sent campaign still needs it.
 */
export async function rollbackAssetPublicationIfUnused(
  assetId: string,
  excludeCampaignId: string,
  opts: AssetRuntimeOptions,
): Promise<boolean> {
  const refs = await getAssetReferenceStatuses(assetId, opts);
  const stillNeeded = refs.some((r) => {
    if (r.assetId !== assetId) return false;
    return (
      r.status === "scheduling" ||
      r.status === "schedule_unknown" ||
      r.status === "scheduled" ||
      r.status === "sent"
    );
  });
  void excludeCampaignId;
  if (stillNeeded) return false;

  if (opts.isLocal) {
    const store = createLocalAssetMetadataStore(opts.metaRootOverride);
    const current = await store.getById(assetId);
    if (!current || current.visibility !== "published") return false;
    await store.markPrivate(assetId);
    return true;
  }

  if (!getSupabaseSecretKey()) return false;
  const db = createSupabaseAdminClient();
  const { error } = await db
    .from("webpushr_campaign_assets")
    .update({ visibility: "private", published_at: null })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", assetId)
    .is("deleted_at", null);
  return !error;
}

export async function identifyOrphanedAssets(
  opts: AssetRuntimeOptions,
): Promise<{
  orphanedRecords: CampaignAssetRecord[];
  untrackedFiles: { storageKey: string; sizeBytes: number }[];
  missingFileRecords: CampaignAssetRecord[];
}> {
  const [records, refs] = await Promise.all([
    opts.isLocal
      ? createLocalAssetMetadataStore(opts.metaRootOverride).listActive()
      : listHostedActiveAssets(),
    getAssetReferenceStatuses(undefined, opts),
  ]);

  const providersUsed = new Set(
    records.map((r) => `${r.storageProvider}:${r.storageBucket ?? ""}:${r.storageConnectionId ?? ""}`),
  );
  const physicalFiles: { storageKey: string; sizeBytes: number; providerKey: string }[] = [];
  for (const key of providersUsed) {
    const [provider, bucket, connectionId] = key.split(":");
    try {
      const adapter = getStorageAdapter(provider as "filesystem" | "supabase" | "object_storage", {
        isLocal: opts.isLocal,
        bucketName: bucket || null,
        storageConnectionId: connectionId || null,
        assetRootOverride: opts.assetRootOverride,
        metaRootOverride: opts.metaRootOverride,
        supabaseClientOverride: opts.supabaseClientOverride,
      });
      const list = await adapter.listObjects();
      for (const obj of list) {
        physicalFiles.push({ ...obj, providerKey: key });
      }
    } catch {
      // Old provider unavailable: surface via missing checks cleanly.
    }
  }

  const referencedIds = new Set(refs.map((r) => r.assetId));
  const physicalKeySet = new Set(physicalFiles.map((f) => `${f.providerKey}|${f.storageKey}`));
  const recordKeySet = new Set(
    records.map(
      (r) =>
        `${r.storageProvider}:${r.storageBucket ?? ""}:${r.storageConnectionId ?? ""}|${r.storageKey}`,
    ),
  );

  return {
    orphanedRecords: records.filter((r) => !referencedIds.has(r.id)),
    untrackedFiles: physicalFiles
      .filter((f) => !recordKeySet.has(`${f.providerKey}|${f.storageKey}`))
      .map(({ storageKey, sizeBytes }) => ({ storageKey, sizeBytes })),
    missingFileRecords: records.filter(
      (r) =>
        !physicalKeySet.has(
          `${r.storageProvider}:${r.storageBucket ?? ""}:${r.storageConnectionId ?? ""}|${r.storageKey}`,
        ),
    ),
  };
}

export async function getStorageUsageSummary(
  opts: AssetRuntimeOptions,
): Promise<StorageUsageSummary> {
  const [records, refs, orphans] = await Promise.all([
    opts.isLocal
      ? createLocalAssetMetadataStore(opts.metaRootOverride).listActive()
      : listHostedActiveAssets(),
    getAssetReferenceStatuses(undefined, opts),
    identifyOrphanedAssets(opts),
  ]);

  const statusesByAsset = new Map<string, CampaignStatus[]>();
  for (const ref of refs) {
    const list = statusesByAsset.get(ref.assetId);
    if (list) list.push(ref.status);
    else statusesByAsset.set(ref.assetId, [ref.status]);
  }

  const totalStorageBytes = records.reduce((acc, r) => acc + r.sizeBytes, 0);
  const maxStorageBytes = readConfiguredMaxStorageBytes();

  let referencedCount = 0;
  let orphanedCount = 0;
  let protectedCount = 0;

  for (const record of records) {
    const statuses = statusesByAsset.get(record.id) ?? [];
    if (statuses.length > 0) {
      referencedCount += 1;
      if (isAssetProtectedByStatuses(statuses)) {
        protectedCount += 1;
      }
    } else {
      orphanedCount += 1;
    }
  }

  return {
    physicalFileCount: records.length - orphans.missingFileRecords.length,
    totalStorageBytes,
    maxStorageBytes,
    remainingBytes: Math.max(0, maxStorageBytes - totalStorageBytes),
    referencedCount,
    orphanedCount,
    protectedCount,
    missingFileCount: orphans.missingFileRecords.length,
    retentionDays: readConfiguredRetentionDays(),
    publicBaseUrlConfigured: readPublicAssetBaseUrl() !== null,
  };
}
