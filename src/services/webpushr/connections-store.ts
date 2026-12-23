import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  maskWebpushrApiKey,
  type WebpushrAadVersion,
  type WebpushrConnectionUsageInfo,
  type WebpushrCreateConnectionInput,
  type WebpushrEnvironment,
  type WebpushrUpdateConnectionInput,
  type WebpushrWebsiteConnectionStatus,
  type WebpushrWebsiteConnectionSummary,
} from "@/features/webpushr/connections-model";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  type WebpushrCredentials,
} from "@/features/webpushr/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";
import { WebpushrClient } from "./client";
import {
  decryptWebpushrConnectionCredentials,
  encryptWebpushrConnectionCredentials,
  extractWebpushrEnvelopeVersion,
  webpushrCredentialScope,
  webpushrEncryptionKey,
  webpushrKeyVersion,
} from "./credentials";
import { WebpushrError } from "./errors";

const WORKSPACE_ID = "default";
const TABLE = "webpushr_website_connections";

export interface StoredWebpushrWebsiteConnection {
  id: string;
  workspaceId: string;
  websiteName: string;
  websiteUrl: string;
  environment: WebpushrEnvironment;
  encryptedCredentials: string | null;
  encryptionKeyVersion: number | null;
  credentialScope: string | null;
  apiKeyMask: string | null;
  aadVersion: WebpushrAadVersion;
  connectionStatus: WebpushrWebsiteConnectionStatus;
  enabled: boolean;
  deliveryEnabled: boolean;
  timezone: string;
  defaultDeliveryTime: string;
  defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
  verifiedAt: string | null;
  credentialsRotatedAt: string | null;
  identityAcknowledgedAt: string | null;
  lastErrorCode: string | null;
  isLegacyMigrated: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  revision: string;
}

export interface WebpushrConnectionsStoreOptions {
  isLocal: boolean;
  metaRootOverride?: string;
  supabaseClientOverride?: SupabaseClient;
  /** Optional offline fetch seam for WebpushrClient verification. */
  fetchImpl?: typeof fetch;
  /** Optional explicit usage reader (used by tests & route layer). */
  usageResolver?: (
    connectionId: string,
  ) => Promise<WebpushrConnectionUsageInfo>;
  /** Optional encryption key lookup override (for isolated unit tests). */
  encryptionKeyOverride?: Buffer;
}

export function computeWebsiteConnectionFingerprint(
  websiteUrl: string,
  credentialScope: string,
): string {
  return createHash("sha256")
    .update(`${websiteUrl}|${credentialScope}`)
    .digest("hex")
    .slice(0, 32);
}

function emptyUsage(): WebpushrConnectionUsageInfo {
  return {
    campaignCount: 0,
    attemptCount: 0,
    batchCount: 0,
    batchItemCount: 0,
    statsCount: 0,
  };
}

function localFile(metaRoot = dataDirectory()): string {
  return path.join(metaRoot, "webpushr-connections", "v1", "connections.json");
}

function requireDb(override?: SupabaseClient): SupabaseClient {
  if (override) return override;
  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Webpushr connections require server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

function requireEncryptionKey(
  opts: WebpushrConnectionsStoreOptions,
  version = webpushrKeyVersion(),
): { key: Buffer; version: string } {
  if (opts.encryptionKeyOverride) {
    if (opts.encryptionKeyOverride.length !== 32) {
      throw new WebpushrError(
        "Webpushr encryption key must be exactly 32 bytes.",
        503,
        "configuration_required",
      );
    }
    return { key: opts.encryptionKeyOverride, version };
  }
  const key = webpushrEncryptionKey(version);
  if (!key) {
    throw new WebpushrError(
      "Configure WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY (32-byte Base64) on the server before saving Webpushr credentials.",
      503,
      "configuration_required",
    );
  }
  return { key, version };
}

function mapRow(r: Record<string, unknown>): StoredWebpushrWebsiteConnection {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id ?? WORKSPACE_ID),
    websiteName: String(r.website_name),
    websiteUrl: String(r.website_url),
    environment: r.environment as WebpushrEnvironment,
    encryptedCredentials: (r.encrypted_credentials as string | null) ?? null,
    encryptionKeyVersion:
      r.encryption_key_version === null || r.encryption_key_version === undefined
        ? null
        : Number(r.encryption_key_version),
    credentialScope: (r.credential_scope as string | null) ?? null,
    apiKeyMask: (r.api_key_mask as string | null) ?? null,
    aadVersion: Number(r.aad_version ?? 2) === 1 ? 1 : 2,
    connectionStatus: (r.connection_status as WebpushrWebsiteConnectionStatus) ?? "not_configured",
    enabled: Boolean(r.enabled ?? true),
    deliveryEnabled: Boolean(r.delivery_enabled ?? false),
    timezone: String(r.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE),
    defaultDeliveryTime: String(r.default_delivery_time ?? DEFAULT_WEBPUSHR_DELIVERY_TIME),
    defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
    verifiedAt: (r.verified_at as string | null) ?? null,
    credentialsRotatedAt: (r.credentials_rotated_at as string | null) ?? null,
    identityAcknowledgedAt: (r.identity_acknowledged_at as string | null) ?? null,
    lastErrorCode: (r.last_error_code as string | null) ?? null,
    isLegacyMigrated: Boolean(r.is_legacy_migrated ?? false),
    createdBy: (r.created_by as string | null) ?? null,
    updatedBy: (r.updated_by as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    revision: String(r.revision),
  };
}

async function readLocalAll(file: string): Promise<StoredWebpushrWebsiteConnection[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredWebpushrWebsiteConnection[]) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new WebpushrError("Could not read local Webpushr connections.", 500, "storage_error");
  }
}

export function decryptStoredWebsiteCredentials(
  record: StoredWebpushrWebsiteConnection,
  opts: WebpushrConnectionsStoreOptions,
): WebpushrCredentials {
  if (!record.encryptedCredentials || !record.credentialScope) {
    throw new WebpushrError(
      "Credentials are not configured for this website connection.",
      400,
      "validation_error",
    );
  }
  const envelopeVersion = extractWebpushrEnvelopeVersion(record.encryptedCredentials);
  if (
    !envelopeVersion ||
    (record.encryptionKeyVersion !== null && Number(envelopeVersion) !== record.encryptionKeyVersion)
  ) {
    throw new WebpushrError(
      "Could not decrypt saved Webpushr credentials. Replace credentials to reconnect.",
      503,
      "configuration_required",
    );
  }
  const { key } = requireEncryptionKey(opts, envelopeVersion);
  try {
    const credentials = decryptWebpushrConnectionCredentials(record.encryptedCredentials, key, {
      connectionId: record.id,
      scope: record.credentialScope,
      aadVersion: record.aadVersion,
      expectedKeyVersion: envelopeVersion,
      workspaceId: record.workspaceId,
    });
    if (webpushrCredentialScope(credentials, record.workspaceId) !== record.credentialScope) {
      throw new Error();
    }
    return credentials;
  } catch {
    throw new WebpushrError(
      "Could not decrypt saved Webpushr credentials. Verify encryption key or replace credentials.",
      503,
      "configuration_required",
    );
  }
}

export function toSafeWebsiteConnectionSummary(
  record: StoredWebpushrWebsiteConnection,
  usage: WebpushrConnectionUsageInfo = emptyUsage(),
): WebpushrWebsiteConnectionSummary {
  const totalRefs =
    usage.campaignCount +
    usage.attemptCount +
    usage.batchCount +
    usage.batchItemCount +
    usage.statsCount;
  const deleteBlockReason =
    totalRefs > 0
      ? `Connection is still referenced by ${usage.campaignCount} campaign(s), ${usage.batchCount} batch(es), and historical records.`
      : null;

  return {
    id: record.id,
    websiteName: record.websiteName,
    websiteUrl: record.websiteUrl,
    environment: record.environment,
    credentialsConfigured: Boolean(record.encryptedCredentials && record.credentialScope),
    apiKeyMask: record.apiKeyMask,
    encryptionKeyVersion: record.encryptedCredentials ? record.encryptionKeyVersion : null,
    aadVersion: record.aadVersion,
    connectionStatus: record.enabled ? record.connectionStatus : "disabled",
    enabled: record.enabled,
    deliveryEnabled: record.deliveryEnabled,
    timezone: record.timezone,
    defaultDeliveryTime: record.defaultDeliveryTime,
    defaultAudience: record.defaultAudience,
    verifiedAt: record.verifiedAt,
    credentialsRotatedAt: record.credentialsRotatedAt,
    identityAcknowledgedAt: record.identityAcknowledgedAt,
    lastErrorCode: record.lastErrorCode,
    isLegacyMigrated: record.isLegacyMigrated,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    usage,
    canDelete: deleteBlockReason === null,
    deleteBlockReason,
  };
}

export async function listRawWebsiteConnections(
  opts: WebpushrConnectionsStoreOptions,
): Promise<StoredWebpushrWebsiteConnection[]> {
  if (opts.isLocal) {
    return readLocalAll(localFile(opts.metaRootOverride));
  }
  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .order("created_at", { ascending: false });
  if (error) {
    throw new WebpushrError(
      "Could not load Webpushr website connections. Verify migration 20261224000100.",
      503,
      "storage_error",
    );
  }
  return ((data ?? []) as Record<string, unknown>[]).map(mapRow);
}

export async function getRawWebsiteConnectionById(
  id: string,
  opts: WebpushrConnectionsStoreOptions,
): Promise<StoredWebpushrWebsiteConnection | null> {
  if (opts.isLocal) {
    const all = await readLocalAll(localFile(opts.metaRootOverride));
    return all.find((c) => c.id === id) ?? null;
  }
  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return mapRow(data as Record<string, unknown>);
}

async function resolveConnectionUsage(
  id: string,
  opts: WebpushrConnectionsStoreOptions,
): Promise<WebpushrConnectionUsageInfo> {
  if (opts.usageResolver) return opts.usageResolver(id);
  if (opts.isLocal) return emptyUsage();

  const db = requireDb(opts.supabaseClientOverride);
  const countTable = async (table: string) => {
    const { count } = await db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", WORKSPACE_ID)
      .eq("connection_id", id);
    return count ?? 0;
  };
  const [campaignCount, attemptCount, batchCount, batchItemCount, statsCount] =
    await Promise.all([
      countTable("webpushr_campaigns"),
      countTable("webpushr_campaign_schedule_attempts"),
      countTable("webpushr_schedule_batches"),
      countTable("webpushr_schedule_batch_items"),
      countTable("webpushr_campaign_delivery_stats"),
    ]);
  return { campaignCount, attemptCount, batchCount, batchItemCount, statsCount };
}

export async function listWebsiteConnectionSummaries(
  opts: WebpushrConnectionsStoreOptions,
): Promise<WebpushrWebsiteConnectionSummary[]> {
  const rows = await listRawWebsiteConnections(opts);
  const usages = await Promise.all(rows.map((r) => resolveConnectionUsage(r.id, opts)));
  return rows.map((r, i) => toSafeWebsiteConnectionSummary(r, usages[i] ?? emptyUsage()));
}

/**
 * Strictly requires an explicit connection ID. Never auto-selects or substitutes
 * another connection when missing, disabled, unverified, or failing decryption.
 */
export async function requireWebsiteConnectionForOperation(
  connectionId: string,
  opts: WebpushrConnectionsStoreOptions,
  checks: { requireDeliveryEnabled?: boolean } = {},
): Promise<{
  record: StoredWebpushrWebsiteConnection;
  credentials: WebpushrCredentials;
  connectionFingerprint: string;
}> {
  if (!connectionId.trim()) {
    throw new WebpushrError("Explicit website connection ID is required.", 400, "validation_error");
  }
  const record = await getRawWebsiteConnectionById(connectionId, opts);
  if (!record) {
    throw new WebpushrError("Selected Webpushr website connection was not found.", 404, "not_found");
  }
  if (!record.enabled || record.connectionStatus === "disabled") {
    throw new WebpushrError(
      `Website connection "${record.websiteName}" is disabled.`,
      409,
      "configuration_required",
    );
  }
  if (record.connectionStatus !== "connected" || !record.verifiedAt || !record.credentialScope) {
    throw new WebpushrError(
      `Website connection "${record.websiteName}" has not been verified.`,
      409,
      "configuration_required",
    );
  }
  if (checks.requireDeliveryEnabled && !record.deliveryEnabled) {
    throw new WebpushrError(
      `Delivery is disabled for website connection "${record.websiteName}".`,
      403,
      "configuration_required",
    );
  }
  const credentials = decryptStoredWebsiteCredentials(record, opts);
  return {
    record,
    credentials,
    connectionFingerprint: computeWebsiteConnectionFingerprint(
      record.websiteUrl,
      record.credentialScope,
    ),
  };
}

export async function createWebsiteConnection(
  input: WebpushrCreateConnectionInput & { actorUserId: string | null },
  opts: WebpushrConnectionsStoreOptions,
): Promise<StoredWebpushrWebsiteConnection> {
  const id = randomUUID();
  const { key, version } = requireEncryptionKey(opts);
  // Verify authentication against Webpushr first. Note: auth success NEVER verifies website domain.
  const client = new WebpushrClient(input.credentials, opts.fetchImpl);
  const { verifiedAt } = await client.verifyAuthentication();

  const scope = webpushrCredentialScope(input.credentials, WORKSPACE_ID);
  const encrypted = encryptWebpushrConnectionCredentials(
    input.credentials,
    key,
    id,
    scope,
    version,
    WORKSPACE_ID,
  );
  const now = new Date().toISOString();
  const record: StoredWebpushrWebsiteConnection = {
    id,
    workspaceId: WORKSPACE_ID,
    websiteName: input.websiteName,
    websiteUrl: input.websiteUrl,
    environment: input.environment,
    encryptedCredentials: encrypted,
    encryptionKeyVersion: Number(version),
    credentialScope: scope,
    apiKeyMask: maskWebpushrApiKey(input.credentials.apiKey),
    aadVersion: 2,
    connectionStatus: "connected",
    enabled: true,
    // Always default false regardless of environment (subordinate to global env flags).
    deliveryEnabled: false,
    timezone: input.preferences?.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE,
    defaultDeliveryTime: input.preferences?.defaultDeliveryTime ?? DEFAULT_WEBPUSHR_DELIVERY_TIME,
    defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
    verifiedAt,
    credentialsRotatedAt: null,
    identityAcknowledgedAt: now,
    lastErrorCode: null,
    isLegacyMigrated: false,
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
      if (all.some((c) => c.websiteName.toLowerCase() === record.websiteName.toLowerCase())) {
        throw new WebpushrError(
          `A website connection named "${record.websiteName}" already exists.`,
          409,
          "validation_error",
        );
      }
      await writePrivateJson(file, [record, ...all]);
      return record;
    });
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from(TABLE)
    .insert({
      id: record.id,
      workspace_id: WORKSPACE_ID,
      website_name: record.websiteName,
      website_url: record.websiteUrl,
      environment: record.environment,
      encrypted_credentials: record.encryptedCredentials,
      encryption_key_version: record.encryptionKeyVersion,
      credential_scope: record.credentialScope,
      api_key_mask: record.apiKeyMask,
      aad_version: 2,
      connection_status: record.connectionStatus,
      enabled: true,
      delivery_enabled: false,
      timezone: record.timezone,
      default_delivery_time: record.defaultDeliveryTime,
      default_audience: record.defaultAudience,
      verified_at: record.verifiedAt,
      identity_acknowledged_at: record.identityAcknowledgedAt,
      is_legacy_migrated: false,
      created_by: input.actorUserId,
      updated_by: input.actorUserId,
      revision: record.revision,
    })
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") {
      throw new WebpushrError(
        `A website connection named "${record.websiteName}" already exists.`,
        409,
        "validation_error",
      );
    }
    throw new WebpushrError("Could not save Webpushr website connection.", 503, "storage_error");
  }
  return mapRow(data as Record<string, unknown>);
}

export async function updateWebsiteConnection(
  id: string,
  expectedRevision: string,
  patch: WebpushrUpdateConnectionInput & { enabled?: boolean; actorUserId: string | null },
  opts: WebpushrConnectionsStoreOptions,
): Promise<StoredWebpushrWebsiteConnection> {
  const now = new Date().toISOString();
  const nextRevision = randomUUID();

  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const idx = all.findIndex((c) => c.id === id);
      if (idx === -1) throw new WebpushrError("Website connection not found.", 404, "not_found");
      const existing = all[idx]!;
      if (existing.revision !== expectedRevision) {
        throw new WebpushrError(
          "Website connection was modified in another session. Reload and try again.",
          409,
          "conflict",
        );
      }
      if (
        patch.websiteName &&
        all.some((c) => c.id !== id && c.websiteName.toLowerCase() === patch.websiteName!.toLowerCase())
      ) {
        throw new WebpushrError(
          `A website connection named "${patch.websiteName}" already exists.`,
          409,
          "validation_error",
        );
      }
      const urlChanged =
        patch.websiteUrl !== undefined && patch.websiteUrl !== existing.websiteUrl;
      const nextEnabled = patch.enabled ?? existing.enabled;
      const updated: StoredWebpushrWebsiteConnection = {
        ...existing,
        websiteName: patch.websiteName ?? existing.websiteName,
        websiteUrl: patch.websiteUrl ?? existing.websiteUrl,
        environment: patch.environment ?? existing.environment,
        enabled: nextEnabled,
        deliveryEnabled:
          !nextEnabled || urlChanged
            ? false
            : (patch.deliveryEnabled ?? existing.deliveryEnabled),
        connectionStatus: urlChanged
          ? "not_configured"
          : !nextEnabled
            ? "disabled"
            : existing.connectionStatus === "disabled" && existing.verifiedAt
              ? "connected"
              : existing.connectionStatus,
        verifiedAt: urlChanged ? null : existing.verifiedAt,
        timezone: patch.preferences?.timezone ?? existing.timezone,
        defaultDeliveryTime: patch.preferences?.defaultDeliveryTime ?? existing.defaultDeliveryTime,
        updatedBy: patch.actorUserId,
        updatedAt: now,
        revision: nextRevision,
      };
      all[idx] = updated;
      await writePrivateJson(file, all);
      return updated;
    });
  }

  const existing = await getRawWebsiteConnectionById(id, opts);
  if (!existing) throw new WebpushrError("Website connection not found.", 404, "not_found");
  if (existing.revision !== expectedRevision) {
    throw new WebpushrError(
      "Website connection was modified in another session. Reload and try again.",
      409,
      "conflict",
    );
  }
  const urlChanged =
    patch.websiteUrl !== undefined && patch.websiteUrl !== existing.websiteUrl;
  const nextEnabled = patch.enabled ?? existing.enabled;
  const body: Record<string, unknown> = {
    updated_by: patch.actorUserId,
    updated_at: now,
    revision: nextRevision,
  };
  if (patch.websiteName !== undefined) body.website_name = patch.websiteName;
  if (patch.websiteUrl !== undefined) body.website_url = patch.websiteUrl;
  if (patch.environment !== undefined) body.environment = patch.environment;
  if (patch.enabled !== undefined) body.enabled = patch.enabled;
  if (!nextEnabled || urlChanged) {
    body.delivery_enabled = false;
  } else if (patch.deliveryEnabled !== undefined) {
    body.delivery_enabled = patch.deliveryEnabled;
  }
  if (urlChanged) {
    body.connection_status = "not_configured";
    body.verified_at = null;
  } else if (!nextEnabled) {
    body.connection_status = "disabled";
  } else if (existing.connectionStatus === "disabled" && existing.verifiedAt) {
    body.connection_status = "connected";
  }
  if (patch.preferences?.timezone !== undefined) body.timezone = patch.preferences.timezone;
  if (patch.preferences?.defaultDeliveryTime !== undefined) {
    body.default_delivery_time = patch.preferences.defaultDeliveryTime;
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from(TABLE)
    .update(body)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("revision", expectedRevision)
    .select("*")
    .maybeSingle();
  if (error || !data) {
    throw new WebpushrError("Could not update website connection (concurrent edit).", 409, "conflict");
  }
  return mapRow(data as Record<string, unknown>);
}

/**
 * Replaces credentials safely:
 * - Validates candidate credentials via WebpushrClient BEFORE modifying existing ciphertext.
 * - Preserves existing credentials verbatim on validation failure.
 * - Upgrades envelope to connection-bound v2 AAD.
 * - Disables delivery_enabled and sets credentialsRotatedAt so prior approvals cannot be reused blindly.
 */
export async function replaceWebsiteConnectionCredentials(
  id: string,
  expectedRevision: string,
  input: {
    credentials: WebpushrCredentials;
    acknowledgeWebsiteIdentity: true;
    actorUserId: string | null;
  },
  opts: WebpushrConnectionsStoreOptions,
): Promise<{
  record: StoredWebpushrWebsiteConnection;
  credentialsRotated: true;
  approvalReverificationRequired: true;
}> {
  const existing = await getRawWebsiteConnectionById(id, opts);
  if (!existing) throw new WebpushrError("Website connection not found.", 404, "not_found");
  if (existing.revision !== expectedRevision) {
    throw new WebpushrError(
      "Website connection was modified in another session. Reload and try again.",
      409,
      "conflict",
    );
  }

  const { key, version } = requireEncryptionKey(opts);
  const client = new WebpushrClient(input.credentials, opts.fetchImpl);
  const { verifiedAt } = await client.verifyAuthentication();

  const scope = webpushrCredentialScope(input.credentials, WORKSPACE_ID);
  const encrypted = encryptWebpushrConnectionCredentials(
    input.credentials,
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
    const updated = await withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const idx = all.findIndex((c) => c.id === id);
      if (idx === -1) throw new WebpushrError("Website connection not found.", 404, "not_found");
      if (all[idx]!.revision !== expectedRevision) {
        throw new WebpushrError("Website connection was modified in another session.", 409, "conflict");
      }
      const next: StoredWebpushrWebsiteConnection = {
        ...all[idx]!,
        encryptedCredentials: encrypted,
        encryptionKeyVersion: Number(version),
        credentialScope: scope,
        apiKeyMask: maskWebpushrApiKey(input.credentials.apiKey),
        aadVersion: 2,
        connectionStatus: all[idx]!.enabled ? "connected" : "disabled",
        deliveryEnabled: false,
        verifiedAt,
        credentialsRotatedAt: now,
        identityAcknowledgedAt: now,
        lastErrorCode: null,
        updatedBy: input.actorUserId,
        updatedAt: now,
        revision: nextRevision,
      };
      all[idx] = next;
      await writePrivateJson(file, all);
      return next;
    });
    return { record: updated, credentialsRotated: true, approvalReverificationRequired: true };
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from(TABLE)
    .update({
      encrypted_credentials: encrypted,
      encryption_key_version: Number(version),
      credential_scope: scope,
      api_key_mask: maskWebpushrApiKey(input.credentials.apiKey),
      aad_version: 2,
      connection_status: existing.enabled ? "connected" : "disabled",
      delivery_enabled: false,
      verified_at: verifiedAt,
      credentials_rotated_at: now,
      identity_acknowledged_at: now,
      last_error_code: null,
      updated_by: input.actorUserId,
      updated_at: now,
      revision: nextRevision,
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("revision", expectedRevision)
    .select("*")
    .maybeSingle();
  if (error || !data) {
    throw new WebpushrError("Could not rotate credentials (concurrent edit).", 409, "conflict");
  }
  return {
    record: mapRow(data as Record<string, unknown>),
    credentialsRotated: true,
    approvalReverificationRequired: true,
  };
}

/**
 * Tests saved credentials via POST /v1/authentication.
 * Never mutates website_name / website_url and never claims domain ownership verification.
 */
export async function testWebsiteConnection(
  id: string,
  opts: WebpushrConnectionsStoreOptions,
): Promise<{ verifiedAt: string; websiteIdentityVerified: false }> {
  const record = await getRawWebsiteConnectionById(id, opts);
  if (!record) throw new WebpushrError("Website connection not found.", 404, "not_found");
  const credentials = decryptStoredWebsiteCredentials(record, opts);
  const client = new WebpushrClient(credentials, opts.fetchImpl);
  const { verifiedAt } = await client.verifyAuthentication();

  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    await withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const idx = all.findIndex((c) => c.id === id);
      if (idx === -1) return;
      all[idx] = {
        ...all[idx]!,
        verifiedAt,
        connectionStatus: all[idx]!.enabled ? "connected" : "disabled",
        lastErrorCode: null,
        updatedAt: verifiedAt,
      };
      await writePrivateJson(file, all);
    });
  } else {
    const db = requireDb(opts.supabaseClientOverride);
    await db
      .from(TABLE)
      .update({
        verified_at: verifiedAt,
        connection_status: record.enabled ? "connected" : "disabled",
        last_error_code: null,
      })
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", id);
  }
  return { verifiedAt, websiteIdentityVerified: false };
}

export async function removeWebsiteConnection(
  id: string,
  expectedRevision: string,
  opts: WebpushrConnectionsStoreOptions,
): Promise<{ deleted: true }> {
  const usage = await resolveConnectionUsage(id, opts);
  const totalRefs =
    usage.campaignCount +
    usage.attemptCount +
    usage.batchCount +
    usage.batchItemCount +
    usage.statsCount;
  if (totalRefs > 0) {
    throw new WebpushrError(
      `Cannot remove connection referenced by ${usage.campaignCount} campaign(s) and historical records.`,
      409,
      "conflict",
    );
  }

  if (opts.isLocal) {
    const file = localFile(opts.metaRootOverride);
    await withFileLock(file, async () => {
      const all = await readLocalAll(file);
      const existing = all.find((c) => c.id === id);
      if (!existing) throw new WebpushrError("Website connection not found.", 404, "not_found");
      if (existing.revision !== expectedRevision) {
        throw new WebpushrError("Website connection was modified in another session.", 409, "conflict");
      }
      await writePrivateJson(
        file,
        all.filter((c) => c.id !== id),
      );
    });
    return { deleted: true };
  }

  const db = requireDb(opts.supabaseClientOverride);
  const { data, error } = await db
    .from(TABLE)
    .delete()
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("revision", expectedRevision)
    .select("id")
    .maybeSingle();
  if (error || !data) {
    throw new WebpushrError(
      "Could not remove website connection (referenced or modified concurrently).",
      409,
      "conflict",
    );
  }
  return { deleted: true };
}
