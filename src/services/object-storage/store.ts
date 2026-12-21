import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  maskAccessKey,
  type ObjectStorageConfigInput,
  type ObjectStorageConnectionStatus,
  type ObjectStorageConnectionSummary,
  type ObjectStorageCredentials,
  type ObjectStorageProvider,
  type ObjectStorageUsageInfo,
} from "@/features/object-storage/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";
import { ObjectStorageError } from "./client";
import {
  decryptObjectStorageCredentials,
  encryptObjectStorageCredentials,
  extractObjectStorageEnvelopeVersion,
  objectStorageCredentialScope,
  objectStorageEncryptionKey,
  objectStorageKeyVersion,
} from "./credentials";

const WORKSPACE_ID = "default";
const TABLE = "object_storage_connections";

export interface StoredObjectStorageConnection {
  id: string;
  workspaceId: string;
  name: string;
  provider: ObjectStorageProvider;
  endpoint: string;
  region: string;
  bucket: string;
  objectPrefix: string;
  forcePathStyle: boolean;
  encryptedCredentials: string | null;
  encryptionKeyVersion: string;
  credentialScope: string | null;
  accessKeyMask: string | null;
  enabled: boolean;
  connectionStatus: ObjectStorageConnectionStatus;
  lastVerifiedAt: string | null;
  lastErrorCode: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  revision: string;
}

export interface ObjectStorageStoreOptions {
  isLocal: boolean;
  metaRootOverride?: string;
}

function localFile(metaRoot = dataDirectory()): string {
  return path.join(metaRoot, "object-storage", "v1", "connections.json");
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new ObjectStorageError(
      "Object Storage configuration requires server-side Supabase credentials.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

function mapDbRow(row: Record<string, unknown>): StoredObjectStorageConnection {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    name: String(row.name),
    provider: row.provider as ObjectStorageProvider,
    endpoint: String(row.endpoint),
    region: String(row.region),
    bucket: String(row.bucket),
    objectPrefix: String(row.object_prefix ?? ""),
    forcePathStyle: Boolean(row.force_path_style),
    encryptedCredentials: (row.encrypted_credentials as string | null) ?? null,
    encryptionKeyVersion: String(row.encryption_key_version ?? "1"),
    credentialScope: (row.credential_scope as string | null) ?? null,
    accessKeyMask: (row.access_key_mask as string | null) ?? null,
    enabled: Boolean(row.enabled ?? true),
    connectionStatus: (row.connection_status as ObjectStorageConnectionStatus) ?? "not_configured",
    lastVerifiedAt: (row.last_verified_at as string | null) ?? null,
    lastErrorCode: (row.last_error_code as string | null) ?? null,
    createdBy: (row.created_by as string | null) ?? null,
    updatedBy: (row.updated_by as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    revision: String(row.revision),
  };
}

async function readLocalAll(file: string): Promise<StoredObjectStorageConnection[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredObjectStorageConnection[]) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new ObjectStorageError("Could not read local Object Storage connections.", 500, "storage_error");
  }
}

function isMissingRelationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const msg = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

export async function listRawConnections(
  opts: ObjectStorageStoreOptions,
): Promise<StoredObjectStorageConnection[]> {
  if (opts.isLocal) {
    return readLocalAll(localFile(opts.metaRootOverride));
  }
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissingRelationError(error)) {
      throw new ObjectStorageError(
        "Database table public.object_storage_connections is not available yet. Apply standalone migration 20261221000600_object_storage_standalone.sql before saving connections.",
        503,
        "migration_required",
      );
    }
    throw new ObjectStorageError(
      "Could not load Object Storage connections. Verify standalone migration 20261221000600_object_storage_standalone.sql.",
      503,
      "storage_error",
    );
  }
  return ((data ?? []) as Record<string, unknown>[]).map(mapDbRow);
}

export async function getRawConnectionById(
  id: string,
  opts: ObjectStorageStoreOptions,
): Promise<StoredObjectStorageConnection | null> {
  if (opts.isLocal) {
    const all = await readLocalAll(localFile(opts.metaRootOverride));
    return all.find((c) => c.id === id) ?? null;
  }
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return mapDbRow(data as Record<string, unknown>);
}

function getRequiredEncryptionKey(version = objectStorageKeyVersion()): {
  key: Buffer;
  version: string;
} {
  const key = objectStorageEncryptionKey(version);
  if (!key) {
    throw new ObjectStorageError(
      "OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY is missing or invalid (must be 32-byte base64).",
      503,
      "encryption_key_missing",
    );
  }
  return { key, version };
}

export function decryptStoredConnectionCredentials(
  record: StoredObjectStorageConnection,
): ObjectStorageCredentials {
  if (!record.encryptedCredentials || !record.credentialScope) {
    throw new ObjectStorageError(
      "Storage credentials are not configured for this connection.",
      400,
      "credentials_missing",
    );
  }
  const version =
    extractObjectStorageEnvelopeVersion(record.encryptedCredentials) ??
    record.encryptionKeyVersion;
  const key = objectStorageEncryptionKey(version);
  if (!key) {
    throw new ObjectStorageError(
      "Object Storage encryption key for saved credentials is unavailable.",
      503,
      "encryption_key_missing",
    );
  }
  return decryptObjectStorageCredentials(
    record.encryptedCredentials,
    key,
    record.id,
    record.credentialScope,
    version,
    record.workspaceId,
  );
}

export function toSafeConnectionSummary(
  record: StoredObjectStorageConnection,
  usage: ObjectStorageUsageInfo,
  isBoundInWebpushr: boolean,
): ObjectStorageConnectionSummary {
  const usedBy = isBoundInWebpushr
    ? Array.from(new Set([...usage.usedBy, "Webpushr Image Storage"]))
    : usage.usedBy;
  const hasAssets = usage.referencedAssets > 0;
  let deleteBlockReason: string | null = null;
  if (isBoundInWebpushr) {
    deleteBlockReason = "Active Webpushr storage binding uses this connection.";
  } else if (usage.protectedAssets > 0) {
    deleteBlockReason = `${usage.protectedAssets} protected asset(s) still depend on this connection.`;
  } else if (hasAssets) {
    deleteBlockReason = `${usage.referencedAssets} managed asset(s) still reference this connection.`;
  }

  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    endpoint: record.endpoint,
    region: record.region,
    bucket: record.bucket,
    objectPrefix: record.objectPrefix,
    forcePathStyle: record.forcePathStyle,
    enabled: record.enabled,
    credentialsConfigured: Boolean(record.encryptedCredentials && record.credentialScope),
    accessKeyMask: record.accessKeyMask,
    encryptionKeyVersion: record.encryptedCredentials ? record.encryptionKeyVersion : null,
    connectionStatus: record.enabled ? record.connectionStatus : "disabled",
    lastVerifiedAt: record.lastVerifiedAt,
    lastErrorCode: record.lastErrorCode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    usage: { ...usage, usedBy },
    hasAssets,
    canDelete: deleteBlockReason === null,
    deleteBlockReason,
  };
}

export async function createConnectionRecord(
  input: ObjectStorageConfigInput & {
    credentials: ObjectStorageCredentials;
    actorUserId: string | null;
    initialStatus?: ObjectStorageConnectionStatus;
    lastVerifiedAt?: string | null;
    lastErrorCode?: string | null;
  },
  opts: ObjectStorageStoreOptions,
): Promise<StoredObjectStorageConnection> {
  const id = randomUUID();
  const { key, version } = getRequiredEncryptionKey();
  const scope = objectStorageCredentialScope(id, input.credentials, WORKSPACE_ID);
  const encrypted = encryptObjectStorageCredentials(
    input.credentials,
    key,
    id,
    scope,
    version,
    WORKSPACE_ID,
  );
  const now = new Date().toISOString();
  const record: StoredObjectStorageConnection = {
    id,
    workspaceId: WORKSPACE_ID,
    name: input.name,
    provider: input.provider,
    endpoint: input.endpoint,
    region: input.region,
    bucket: input.bucket,
    objectPrefix: input.objectPrefix ?? "",
    forcePathStyle: input.forcePathStyle,
    encryptedCredentials: encrypted,
    encryptionKeyVersion: version,
    credentialScope: scope,
    accessKeyMask: maskAccessKey(input.credentials.accessKeyId),
    enabled: true,
    connectionStatus: input.initialStatus ?? "not_configured",
    lastVerifiedAt: input.lastVerifiedAt ?? null,
    lastErrorCode: input.lastErrorCode ?? null,
    createdBy: input.actorUserId,
    updatedBy: input.actorUserId,
    createdAt: now,
    updatedAt: now,
    revision: randomUUID(),
  };

  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const all = await readLocalAll(file);
      if (all.some((c) => c.name.toLowerCase() === record.name.toLowerCase())) {
        throw new ObjectStorageError(
          `A storage connection named "${record.name}" already exists.`,
          409,
          "duplicate_name",
        );
      }
      await writePrivateJson(file, [record, ...all]);
      return record;
    });
  }

  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .insert({
      id: record.id,
      workspace_id: WORKSPACE_ID,
      name: record.name,
      provider: record.provider,
      endpoint: record.endpoint,
      region: record.region,
      bucket: record.bucket,
      object_prefix: record.objectPrefix,
      force_path_style: record.forcePathStyle,
      encrypted_credentials: record.encryptedCredentials,
      encryption_key_version: record.encryptionKeyVersion,
      credential_scope: record.credentialScope,
      access_key_mask: record.accessKeyMask,
      enabled: true,
      connection_status: record.connectionStatus,
      last_verified_at: record.lastVerifiedAt,
      last_error_code: record.lastErrorCode,
      created_by: input.actorUserId,
      updated_by: input.actorUserId,
      revision: record.revision,
    })
    .select("*")
    .single();
  if (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ObjectStorageError(
        `A storage connection named "${record.name}" already exists.`,
        409,
        "duplicate_name",
      );
    }
    if (isMissingRelationError(error)) {
      throw new ObjectStorageError(
        "Database table public.object_storage_connections is not available yet. Apply standalone migration 20261221000600_object_storage_standalone.sql before saving connections.",
        503,
        "migration_required",
      );
    }
    throw new ObjectStorageError("Could not save Object Storage connection.", 500, "storage_error");
  }
  return mapDbRow(data as Record<string, unknown>);
}

export async function updateConnectionMetadata(
  id: string,
  expectedRevision: string,
  patch: Partial<ObjectStorageConfigInput> & {
    enabled?: boolean;
    connectionStatus?: ObjectStorageConnectionStatus;
    lastVerifiedAt?: string | null;
    lastErrorCode?: string | null;
  },
  ctx: {
    actorUserId: string | null;
    hasReferencedAssets: boolean;
  },
  opts: ObjectStorageStoreOptions,
): Promise<StoredObjectStorageConnection> {
  const locationFieldsChanged = (existing: StoredObjectStorageConnection) =>
    (patch.provider !== undefined && patch.provider !== existing.provider) ||
    (patch.endpoint !== undefined && patch.endpoint !== existing.endpoint) ||
    (patch.region !== undefined && patch.region !== existing.region) ||
    (patch.bucket !== undefined && patch.bucket !== existing.bucket) ||
    (patch.objectPrefix !== undefined && patch.objectPrefix !== existing.objectPrefix);

  const now = new Date().toISOString();
  const nextRevision = randomUUID();

  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const idx = all.findIndex((c) => c.id === id);
      if (idx === -1) {
        throw new ObjectStorageError("Storage connection not found.", 404, "not_found");
      }
      const existing = all[idx]!;
      if (existing.revision !== expectedRevision) {
        throw new ObjectStorageError(
          "Connection was modified in another session. Reload and try again.",
          409,
          "revision_conflict",
        );
      }
      if (ctx.hasReferencedAssets && locationFieldsChanged(existing)) {
        throw new ObjectStorageError(
          "Cannot change endpoint, region, bucket, or prefix while managed assets depend on this connection. Create a new connection instead.",
          409,
          "immutable_location",
        );
      }
      if (
        patch.name &&
        all.some((c) => c.id !== id && c.name.toLowerCase() === patch.name!.toLowerCase())
      ) {
        throw new ObjectStorageError(
          `A storage connection named "${patch.name}" already exists.`,
          409,
          "duplicate_name",
        );
      }
      const updated: StoredObjectStorageConnection = {
        ...existing,
        ...patch,
        updatedBy: ctx.actorUserId,
        updatedAt: now,
        revision: nextRevision,
      };
      all[idx] = updated;
      await writePrivateJson(file, all);
      return updated;
    });
  }

  const existing = await getRawConnectionById(id, opts);
  if (!existing) {
    throw new ObjectStorageError("Storage connection not found.", 404, "not_found");
  }
  if (existing.revision !== expectedRevision) {
    throw new ObjectStorageError(
      "Connection was modified in another session. Reload and try again.",
      409,
      "revision_conflict",
    );
  }
  if (ctx.hasReferencedAssets && locationFieldsChanged(existing)) {
    throw new ObjectStorageError(
      "Cannot change endpoint, region, bucket, or prefix while managed assets depend on this connection. Create a new connection instead.",
      409,
      "immutable_location",
    );
  }

  const db = requireDb();
  const updateBody: Record<string, unknown> = {
    updated_by: ctx.actorUserId,
    updated_at: now,
    revision: nextRevision,
  };
  if (patch.name !== undefined) updateBody.name = patch.name;
  if (patch.provider !== undefined) updateBody.provider = patch.provider;
  if (patch.endpoint !== undefined) updateBody.endpoint = patch.endpoint;
  if (patch.region !== undefined) updateBody.region = patch.region;
  if (patch.bucket !== undefined) updateBody.bucket = patch.bucket;
  if (patch.objectPrefix !== undefined) updateBody.object_prefix = patch.objectPrefix;
  if (patch.forcePathStyle !== undefined) updateBody.force_path_style = patch.forcePathStyle;
  if (patch.enabled !== undefined) updateBody.enabled = patch.enabled;
  if (patch.connectionStatus !== undefined) updateBody.connection_status = patch.connectionStatus;
  if (patch.lastVerifiedAt !== undefined) updateBody.last_verified_at = patch.lastVerifiedAt;
  if (patch.lastErrorCode !== undefined) updateBody.last_error_code = patch.lastErrorCode;

  const { data, error } = await db
    .from(TABLE)
    .update(updateBody)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("revision", expectedRevision)
    .select("*")
    .maybeSingle();
  if (error) {
    throw new ObjectStorageError("Could not update Object Storage connection.", 500, "storage_error");
  }
  if (!data) {
    throw new ObjectStorageError("Connection was modified in another session.", 409, "revision_conflict");
  }
  return mapDbRow(data as Record<string, unknown>);
}

export async function replaceConnectionCredentialsRecord(
  id: string,
  expectedRevision: string,
  credentials: ObjectStorageCredentials,
  meta: {
    actorUserId: string | null;
    status: ObjectStorageConnectionStatus;
    lastVerifiedAt: string | null;
    lastErrorCode: string | null;
  },
  opts: ObjectStorageStoreOptions,
): Promise<StoredObjectStorageConnection> {
  const { key, version } = getRequiredEncryptionKey();
  const scope = objectStorageCredentialScope(id, credentials, WORKSPACE_ID);
  const encrypted = encryptObjectStorageCredentials(
    credentials,
    key,
    id,
    scope,
    version,
    WORKSPACE_ID,
  );
  const now = new Date().toISOString();
  const nextRevision = randomUUID();

  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const idx = all.findIndex((c) => c.id === id);
      if (idx === -1) throw new ObjectStorageError("Storage connection not found.", 404, "not_found");
      if (all[idx]!.revision !== expectedRevision) {
        throw new ObjectStorageError("Connection was modified in another session.", 409, "revision_conflict");
      }
      const updated: StoredObjectStorageConnection = {
        ...all[idx]!,
        encryptedCredentials: encrypted,
        encryptionKeyVersion: version,
        credentialScope: scope,
        accessKeyMask: maskAccessKey(credentials.accessKeyId),
        connectionStatus: meta.status,
        lastVerifiedAt: meta.lastVerifiedAt,
        lastErrorCode: meta.lastErrorCode,
        updatedBy: meta.actorUserId,
        updatedAt: now,
        revision: nextRevision,
      };
      all[idx] = updated;
      await writePrivateJson(file, all);
      return updated;
    });
  }

  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .update({
      encrypted_credentials: encrypted,
      encryption_key_version: version,
      credential_scope: scope,
      access_key_mask: maskAccessKey(credentials.accessKeyId),
      connection_status: meta.status,
      last_verified_at: meta.lastVerifiedAt,
      last_error_code: meta.lastErrorCode,
      updated_by: meta.actorUserId,
      updated_at: now,
      revision: nextRevision,
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("revision", expectedRevision)
    .select("*")
    .maybeSingle();
  if (error || !data) {
    throw new ObjectStorageError("Could not rotate credentials. Reload and try again.", 409, "revision_conflict");
  }
  return mapDbRow(data as Record<string, unknown>);
}

export async function deleteConnectionRecord(
  id: string,
  expectedRevision: string,
  opts: ObjectStorageStoreOptions,
): Promise<boolean> {
  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const existing = all.find((c) => c.id === id);
      if (!existing) throw new ObjectStorageError("Storage connection not found.", 404, "not_found");
      if (existing.revision !== expectedRevision) {
        throw new ObjectStorageError("Connection was modified in another session.", 409, "revision_conflict");
      }
      await writePrivateJson(
        file,
        all.filter((c) => c.id !== id),
      );
      return true;
    });
  }

  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .delete()
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("revision", expectedRevision)
    .select("id")
    .maybeSingle();
  if (error || !data) {
    throw new ObjectStorageError("Could not delete connection (may have been modified).", 409, "revision_conflict");
  }
  return true;
}
