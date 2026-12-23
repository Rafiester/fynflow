import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CampaignStatus } from "@/features/webpushr/campaigns/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import {
  withFileLock,
  WorkspaceConflict,
  writePrivateJson,
} from "@/services/local/private-file";
import { WebpushrAssetError } from "./errors";
import type { StorageProvider } from "./providers/types";
import {
  readConfiguredRetentionDays,
  readPublicAssetBaseUrl,
  WORKSPACE_ID,
} from "./validation";

export type AssetVisibility = "private" | "published";
export type AssetDeletionState = "active" | "deleting" | "deleted" | "failed";

export interface CampaignAssetRecord {
  id: string;
  workspaceId: string;
  storageProvider: StorageProvider;
  storageBucket: string | null;
  storageConnectionId?: string | null;
  storageKey: string;
  publicToken: string;
  originalFilename: string;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
  checksum: string;
  visibility: AssetVisibility;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  expiresAt: string | null;
  deletedAt: string | null;
  orphanedAt: string | null;
  deletionState: AssetDeletionState;
  deletionError: string | null;
  deletionStartedAt: string | null;
  lastReconciledAt: string | null;
  storageRevision?: string;
  activeMigrationId?: string | null;
  retainedSourceProvider?: StorageProvider | null;
  retainedSourceBucket?: string | null;
  retainedSourceConnectionId?: string | null;
  retainedSourceKey?: string | null;
  retainedSourceExpiresAt?: string | null;
  retainedSourceMigrationId?: string | null;
  retainedSourceVerifiedAt?: string | null;
}

/** Client-safe metadata DTO — never exposes storageKey, publicToken, or filesystem paths. */
export interface PublicCampaignAssetMeta {
  id: string;
  fileName: string;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
  checksum: string;
  storageProvider: StorageProvider;
  storageBucket: string | null;
  storageConnectionId?: string | null;
  visibility: AssetVisibility;
  previewUrl: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  expiresAt: string | null;
  missingFile?: boolean;
}

export interface StorageUsageSummary {
  physicalFileCount: number;
  totalStorageBytes: number;
  maxStorageBytes: number;
  remainingBytes: number;
  referencedCount: number;
  orphanedCount: number;
  protectedCount: number;
  missingFileCount: number;
  retentionDays: number;
  publicBaseUrlConfigured: boolean;
}

const TABLE = "webpushr_campaign_assets";
const COLUMNS =
  "id,workspace_id,storage_provider,storage_bucket,storage_connection_id,storage_key,public_token,original_filename,mime_type,width,height,size_bytes,checksum,visibility,created_by,created_at,updated_at,published_at,expires_at,deleted_at,orphaned_at,deletion_state,deletion_error,deletion_started_at,last_reconciled_at,storage_revision,active_migration_id,retained_source_provider,retained_source_bucket,retained_source_connection_id,retained_source_key,retained_source_expires_at,retained_source_migration_id,retained_source_verified_at";

type AssetRow = {
  id: string;
  workspace_id: string;
  storage_provider?: StorageProvider | null;
  storage_bucket?: string | null;
  storage_connection_id?: string | null;
  storage_key: string;
  public_token: string;
  original_filename: string;
  mime_type: "image/webp";
  width: number;
  height: number;
  size_bytes: number;
  checksum: string;
  visibility: AssetVisibility;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  expires_at: string | null;
  deleted_at: string | null;
  orphaned_at?: string | null;
  deletion_state?: AssetDeletionState | null;
  deletion_error?: string | null;
  deletion_started_at?: string | null;
  last_reconciled_at?: string | null;
  storage_revision?: string | null;
  active_migration_id?: string | null;
  retained_source_provider?: StorageProvider | null;
  retained_source_bucket?: string | null;
  retained_source_connection_id?: string | null;
  retained_source_key?: string | null;
  retained_source_expires_at?: string | null;
  retained_source_migration_id?: string | null;
  retained_source_verified_at?: string | null;
};

function mapRow(row: AssetRow): CampaignAssetRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    storageProvider: row.storage_provider ?? "filesystem",
    storageBucket: row.storage_bucket ?? null,
    storageConnectionId: row.storage_connection_id ?? null,
    storageKey: row.storage_key,
    publicToken: row.public_token,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    checksum: row.checksum,
    visibility: row.visibility,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    deletedAt: row.deleted_at,
    orphanedAt: row.orphaned_at ?? null,
    deletionState: row.deletion_state ?? "active",
    deletionError: row.deletion_error ?? null,
    deletionStartedAt: row.deletion_started_at ?? null,
    lastReconciledAt: row.last_reconciled_at ?? null,
    storageRevision: row.storage_revision ?? undefined,
    activeMigrationId: row.active_migration_id ?? null,
    retainedSourceProvider: row.retained_source_provider ?? null,
    retainedSourceBucket: row.retained_source_bucket ?? null,
    retainedSourceConnectionId: row.retained_source_connection_id ?? null,
    retainedSourceKey: row.retained_source_key ?? null,
    retainedSourceExpiresAt: row.retained_source_expires_at ?? null,
    retainedSourceMigrationId: row.retained_source_migration_id ?? null,
    retainedSourceVerifiedAt: row.retained_source_verified_at ?? null,
  };
}

export function toPublicAssetMeta(
  record: CampaignAssetRecord,
  missingFile?: boolean,
): PublicCampaignAssetMeta {
  return {
    id: record.id,
    fileName: record.originalFilename,
    mimeType: record.mimeType,
    width: record.width,
    height: record.height,
    sizeBytes: record.sizeBytes,
    checksum: record.checksum,
    storageProvider: record.storageProvider ?? "filesystem",
    storageBucket: record.storageBucket ?? null,
    storageConnectionId: record.storageConnectionId ?? null,
    visibility: record.visibility,
    previewUrl: `/api/workspace/webpushr/assets/${record.id}`,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    publishedAt: record.publishedAt,
    expiresAt: record.expiresAt,
    ...(missingFile !== undefined ? { missingFile } : {}),
  };
}

export function buildPublicImageUrl(publicToken: string): string | null {
  const baseUrl = readPublicAssetBaseUrl();
  if (!baseUrl) return null;
  return `${baseUrl}/api/webpushr/images/${encodeURIComponent(publicToken)}`;
}

/**
 * Protects any asset still used by draft, scheduled, or retryable failed campaigns.
 */
export function isAssetProtectedByStatuses(
  statuses: readonly CampaignStatus[],
): boolean {
  return statuses.some(
    (s) => s === "draft" || s === "scheduled" || s === "failed",
  );
}

/**
 * Retention MUST be computed from verified delivery timestamp — never upload date or planned date.
 */
export function computeRetentionExpiresAt(
  verifiedDeliveredAtIso: string,
  retentionDays = readConfiguredRetentionDays(),
): string {
  const deliveredMs = Date.parse(verifiedDeliveredAtIso);
  if (!Number.isFinite(deliveredMs)) {
    throw new WebpushrAssetError(
      "A valid verified delivery timestamp is required to compute retention.",
      400,
      "validation_error",
    );
  }
  const expiresMs = deliveredMs + retentionDays * 24 * 60 * 60 * 1000;
  return new Date(expiresMs).toISOString();
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new WebpushrAssetError(
      "Campaign image metadata storage requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

function dbError() {
  return new WebpushrAssetError(
    "Campaign image metadata storage is unavailable. Verify the database migration and try again.",
    503,
    "storage_error",
  );
}

// ---------- Local Metadata Store (JSON alongside campaigns.json) ----------

function localAssetsFilePath(root = dataDirectory()): string {
  return path.join(root, "webpushr-campaigns", "v1", "assets.json");
}

async function readLocalAll(file: string): Promise<CampaignAssetRecord[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new WebpushrAssetError(
        "The local campaign assets metadata file is unreadable.",
        500,
        "storage_error",
      );
    }
    return parsed as CampaignAssetRecord[];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    if (err instanceof WebpushrAssetError) throw err;
    throw new WebpushrAssetError(
      "Could not read local campaign asset metadata.",
      500,
      "storage_error",
    );
  }
}

async function mutateLocalAll<T>(
  file: string,
  fn: (records: CampaignAssetRecord[]) => {
    next: CampaignAssetRecord[];
    result: T;
  },
): Promise<T> {
  try {
    return await withFileLock(file, async () => {
      const current = await readLocalAll(file);
      const { next, result } = fn(current);
      await writePrivateJson(file, next);
      return result;
    });
  } catch (err) {
    if (err instanceof WorkspaceConflict) {
      throw new WebpushrAssetError(err.message, 409, "conflict");
    }
    if (err instanceof WebpushrAssetError) throw err;
    throw new WebpushrAssetError(
      "Could not save local campaign asset metadata.",
      500,
      "storage_error",
    );
  }
}

export function createLocalAssetMetadataStore(metaRoot?: string) {
  const file = localAssetsFilePath(metaRoot);

  return {
    async listActive(): Promise<CampaignAssetRecord[]> {
      const all = await readLocalAll(file);
      return all.filter((r) => r.deletedAt === null);
    },

    async sumActiveBytes(): Promise<number> {
      const all = await readLocalAll(file);
      return all
        .filter((r) => r.deletedAt === null)
        .reduce((acc, r) => acc + r.sizeBytes, 0);
    },

    async getById(id: string): Promise<CampaignAssetRecord | null> {
      const all = await readLocalAll(file);
      return all.find((r) => r.id === id && r.deletedAt === null) ?? null;
    },

    async getByIds(ids: readonly string[]): Promise<Map<string, CampaignAssetRecord>> {
      if (ids.length === 0) return new Map();
      const set = new Set(ids);
      const all = await readLocalAll(file);
      const map = new Map<string, CampaignAssetRecord>();
      for (const r of all) {
        if (r.deletedAt === null && set.has(r.id)) {
          map.set(r.id, r);
        }
      }
      return map;
    },

    async getByPublicToken(token: string): Promise<CampaignAssetRecord | null> {
      const all = await readLocalAll(file);
      return all.find((r) => r.publicToken === token && r.deletedAt === null) ?? null;
    },

    async insert(input: {
      id: string;
      storageProvider?: StorageProvider;
      storageBucket?: string | null;
      storageConnectionId?: string | null;
      storageKey: string;
      publicToken: string;
      originalFilename: string;
      width: number;
      height: number;
      sizeBytes: number;
      checksum: string;
      createdBy: string | null;
    }): Promise<CampaignAssetRecord> {
      return mutateLocalAll(file, (records) => {
        const now = new Date().toISOString();
        const created: CampaignAssetRecord = {
          id: input.id,
          workspaceId: WORKSPACE_ID,
          storageProvider: input.storageProvider ?? "filesystem",
          storageBucket: input.storageBucket ?? null,
          storageConnectionId: input.storageConnectionId ?? null,
          storageKey: input.storageKey,
          publicToken: input.publicToken,
          originalFilename: input.originalFilename,
          mimeType: "image/webp",
          width: input.width,
          height: input.height,
          sizeBytes: input.sizeBytes,
          checksum: input.checksum,
          visibility: "private",
          createdBy: input.createdBy,
          createdAt: now,
          updatedAt: now,
          publishedAt: null,
          expiresAt: null,
          deletedAt: null,
          orphanedAt: null,
          deletionState: "active",
          deletionError: null,
          deletionStartedAt: null,
          lastReconciledAt: null,
          storageRevision: randomUUID(),
          activeMigrationId: null,
          retainedSourceProvider: null,
          retainedSourceBucket: null,
          retainedSourceConnectionId: null,
          retainedSourceKey: null,
          retainedSourceExpiresAt: null,
          retainedSourceMigrationId: null,
          retainedSourceVerifiedAt: null,
        };
        return { next: [...records, created], result: created };
      });
    },

    async setOrphanedAt(id: string, orphanedAt: string | null): Promise<void> {
      await mutateLocalAll(file, (records) => {
        const idx = records.findIndex((r) => r.id === id && r.deletedAt === null);
        if (idx === -1) return { next: records, result: undefined };
        const next = [...records];
        next[idx] = {
          ...records[idx]!,
          orphanedAt,
          updatedAt: new Date().toISOString(),
        };
        return { next, result: undefined };
      });
    },

    async claimDeleting(id: string): Promise<CampaignAssetRecord | null> {
      return mutateLocalAll(file, (records) => {
        const idx = records.findIndex(
          (r) =>
            r.id === id &&
            r.deletedAt === null &&
            (r.deletionState === "active" ||
              r.deletionState === "failed" ||
              !r.deletionState),
        );
        if (idx === -1) return { next: records, result: null };
        const now = new Date().toISOString();
        const updated: CampaignAssetRecord = {
          ...records[idx]!,
          deletionState: "deleting",
          deletionStartedAt: now,
          deletionError: null,
          visibility: "private",
          updatedAt: now,
        };
        const next = [...records];
        next[idx] = updated;
        return { next, result: updated };
      });
    },

    async markDeletionFailed(id: string, reason: string): Promise<void> {
      await mutateLocalAll(file, (records) => {
        const idx = records.findIndex((r) => r.id === id && r.deletedAt === null);
        if (idx === -1) return { next: records, result: undefined };
        const next = [...records];
        next[idx] = {
          ...records[idx]!,
          deletionState: "failed",
          deletionError: reason,
          updatedAt: new Date().toISOString(),
        };
        return { next, result: undefined };
      });
    },

    async markDeleted(id: string): Promise<CampaignAssetRecord | null> {
      return mutateLocalAll(file, (records) => {
        const idx = records.findIndex((r) => r.id === id && r.deletedAt === null);
        if (idx === -1) return { next: records, result: null };
        const now = new Date().toISOString();
        const updated: CampaignAssetRecord = {
          ...records[idx]!,
          deletedAt: now,
          deletionState: "deleted",
          deletionError: null,
          visibility: "private",
          updatedAt: now,
        };
        const next = [...records];
        next[idx] = updated;
        return { next, result: updated };
      });
    },

    async markPublished(
      id: string,
      publishedAtIso = new Date().toISOString(),
    ): Promise<CampaignAssetRecord | null> {
      return mutateLocalAll(file, (records) => {
        const idx = records.findIndex((r) => r.id === id && r.deletedAt === null);
        if (idx === -1) return { next: records, result: null };
        const existing = records[idx]!;
        const updated: CampaignAssetRecord = {
          ...existing,
          visibility: "published",
          publishedAt: existing.publishedAt ?? publishedAtIso,
          publicToken: existing.publicToken || randomUUID(),
          updatedAt: new Date().toISOString(),
        };
        const next = [...records];
        next[idx] = updated;
        return { next, result: updated };
      });
    },

    async markPrivate(id: string): Promise<CampaignAssetRecord | null> {
      return mutateLocalAll(file, (records) => {
        const idx = records.findIndex((r) => r.id === id && r.deletedAt === null);
        if (idx === -1) return { next: records, result: null };
        const existing = records[idx]!;
        const updated: CampaignAssetRecord = {
          ...existing,
          visibility: "private",
          publishedAt: null,
          updatedAt: new Date().toISOString(),
        };
        const next = [...records];
        next[idx] = updated;
        return { next, result: updated };
      });
    },

    async mutateById<T>(
      id: string,
      fn: (record: CampaignAssetRecord) => { record: CampaignAssetRecord | null; result: T },
    ): Promise<T | null> {
      return mutateLocalAll(file, (records) => {
        const idx = records.findIndex((r) => r.id === id && r.deletedAt === null);
        if (idx === -1) return { next: records, result: null };
        const { record, result } = fn(records[idx]!);
        if (!record) return { next: records, result };
        const next = [...records];
        next[idx] = record;
        return { next, result };
      });
    },
  };
}

// ---------- Hosted Supabase Metadata Store ----------

export async function listHostedActiveAssets(): Promise<CampaignAssetRecord[]> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", WORKSPACE_ID)
    .is("deleted_at", null);
  if (error) throw dbError();
  return ((data ?? []) as AssetRow[]).map(mapRow);
}

export async function sumHostedActiveAssetBytes(): Promise<number> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select("size_bytes")
    .eq("workspace_id", WORKSPACE_ID)
    .is("deleted_at", null);
  if (error) throw dbError();
  return ((data ?? []) as { size_bytes: number }[]).reduce(
    (acc, r) => acc + (r.size_bytes ?? 0),
    0,
  );
}

export async function getHostedAssetById(
  id: string,
): Promise<CampaignAssetRecord | null> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw dbError();
  return data ? mapRow(data as AssetRow) : null;
}

export async function getHostedAssetsByIds(
  ids: readonly string[],
): Promise<Map<string, CampaignAssetRecord>> {
  if (ids.length === 0) return new Map();
  const db = requireDb();
  const uniqueIds = Array.from(new Set(ids));
  const { data, error } = await db
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", WORKSPACE_ID)
    .in("id", uniqueIds)
    .is("deleted_at", null);
  if (error) throw dbError();
  const map = new Map<string, CampaignAssetRecord>();
  for (const row of (data ?? []) as AssetRow[]) {
    map.set(row.id, mapRow(row));
  }
  return map;
}

export async function getHostedAssetByPublicToken(
  token: string,
): Promise<CampaignAssetRecord | null> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("public_token", token)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw dbError();
  return data ? mapRow(data as AssetRow) : null;
}

export async function insertHostedAssetMetadata(input: {
  id: string;
  storageProvider: StorageProvider;
  storageBucket: string | null;
  storageConnectionId?: string | null;
  storageKey: string;
  publicToken: string;
  originalFilename: string;
  width: number;
  height: number;
  sizeBytes: number;
  checksum: string;
  createdBy: string | null;
}): Promise<CampaignAssetRecord> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .insert({
      id: input.id,
      workspace_id: WORKSPACE_ID,
      storage_provider: input.storageProvider,
      storage_bucket: input.storageBucket,
      storage_connection_id: input.storageConnectionId ?? null,
      storage_key: input.storageKey,
      public_token: input.publicToken,
      original_filename: input.originalFilename,
      mime_type: "image/webp",
      width: input.width,
      height: input.height,
      size_bytes: input.sizeBytes,
      checksum: input.checksum,
      visibility: "private",
      created_by: input.createdBy,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) throw dbError();
  return mapRow(data as AssetRow);
}

export async function setHostedAssetOrphanedAt(
  id: string,
  orphanedAt: string | null,
): Promise<void> {
  const db = requireDb();
  await db
    .from(TABLE)
    .update({ orphaned_at: orphanedAt })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .is("deleted_at", null);
}

export async function claimHostedAssetDeleting(
  id: string,
): Promise<CampaignAssetRecord | null> {
  const db = requireDb();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from(TABLE)
    .update({
      deletion_state: "deleting",
      deletion_started_at: now,
      deletion_error: null,
      visibility: "private",
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .is("deleted_at", null)
    .in("deletion_state", ["active", "failed"])
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw dbError();
  return data ? mapRow(data as AssetRow) : null;
}

export async function markHostedAssetDeletionFailed(
  id: string,
  reason: string,
): Promise<void> {
  const db = requireDb();
  await db
    .from(TABLE)
    .update({
      deletion_state: "failed",
      deletion_error: reason.slice(0, 240),
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .is("deleted_at", null);
}

export async function markHostedAssetDeleted(
  id: string,
): Promise<CampaignAssetRecord | null> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .update({
      deleted_at: new Date().toISOString(),
      deletion_state: "deleted",
      deletion_error: null,
      visibility: "private",
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .is("deleted_at", null)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw dbError();
  return data ? mapRow(data as AssetRow) : null;
}

export async function markHostedAssetPublished(
  id: string,
  publishedAtIso = new Date().toISOString(),
): Promise<CampaignAssetRecord | null> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .update({
      visibility: "published",
      published_at: publishedAtIso,
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .is("deleted_at", null)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw dbError();
  return data ? mapRow(data as AssetRow) : null;
}

export async function getHostedAssetReferenceStatuses(
  assetId?: string,
): Promise<{ assetId: string; status: CampaignStatus }[]> {
  const db = requireDb();
  let query = db
    .from("webpushr_campaigns")
    .select("image_asset_id,status")
    .eq("workspace_id", WORKSPACE_ID)
    .not("image_asset_id", "is", null);
  if (assetId) {
    query = query.eq("image_asset_id", assetId);
  }
  const { data, error } = await query;
  if (error) throw dbError();
  return ((data ?? []) as { image_asset_id: string; status: CampaignStatus }[]).map(
    (row) => ({
      assetId: row.image_asset_id,
      status: row.status,
    }),
  );
}
