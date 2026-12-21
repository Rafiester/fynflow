import { createHash } from "node:crypto";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  type WebpushrConnectionState,
  type WebpushrCredentials,
  type WebpushrPermissions,
  type WebpushrPreferences,
  type WebpushrStatus,
} from "@/features/webpushr/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { WebpushrClient } from "./client";
import {
  decryptWebpushrCredentials,
  encryptWebpushrCredentials,
  extractWebpushrEnvelopeVersion,
  webpushrCredentialScope,
  webpushrEncryptionKey,
  webpushrKeyVersion,
} from "./credentials";
import { WebpushrError } from "./errors";

const WORKSPACE_ID = "default";
const TABLE = "webpushr_connection";

type ConnectionRow = {
  website_name: string | null;
  website_url: string | null;
  encrypted_credentials: string | null;
  encryption_key_version: number | null;
  credential_scope: string | null;
  timezone: string;
  default_delivery_time: string;
  default_audience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
  verified_at: string | null;
  updated_at: string;
};

const SELECT_SAFE =
  "website_name,website_url,credential_scope,encryption_key_version,timezone,default_delivery_time,default_audience,verified_at,updated_at";
const SELECT_FULL = `${SELECT_SAFE},encrypted_credentials`;

function requireDatabase() {
  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Webpushr requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

function storageError() {
  return new WebpushrError(
    "Webpushr storage is unavailable. Verify the database migration and try again.",
    503,
    "storage_error",
  );
}

function requireActiveEncryptionKey(version = webpushrKeyVersion()): { key: Buffer; version: string } {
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

function resolveState(row: ConnectionRow, encryptionReady: boolean): WebpushrConnectionState {
  const hasCreds = Boolean(row.credential_scope);
  if (hasCreds && row.verified_at) return "connected";
  if (hasCreds && !row.verified_at) return "verification_failed";
  if (!encryptionReady) return "configuration_required";
  return "not_connected";
}

function toStatus(row: ConnectionRow, permissions: WebpushrPermissions): WebpushrStatus {
  const encryptionReady = Boolean(webpushrEncryptionKey());
  const credentialsConfigured = Boolean(row.credential_scope);
  const connected = credentialsConfigured && Boolean(row.verified_at);
  return {
    state: resolveState(row, encryptionReady),
    connected,
    credentialsConfigured,
    encryptionReady,
    storageMode: "hosted_supabase",
    websiteName: row.website_name,
    websiteUrl: row.website_url,
    timezone: row.timezone || DEFAULT_WEBPUSHR_TIMEZONE,
    defaultDeliveryTime: row.default_delivery_time || DEFAULT_WEBPUSHR_DELIVERY_TIME,
    defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
    verifiedAt: row.verified_at,
    updatedAt: row.updated_at,
    permissions,
  };
}

async function readSafeRow(): Promise<ConnectionRow> {
  const db = requireDatabase();
  const result = await db
    .from(TABLE)
    .select(SELECT_SAFE)
    .eq("workspace_id", WORKSPACE_ID)
    .single();
  if (result.error || !result.data) throw storageError();
  return { ...(result.data as Omit<ConnectionRow, "encrypted_credentials">), encrypted_credentials: null };
}

async function readSavedCredentials(): Promise<WebpushrCredentials> {
  const db = requireDatabase();
  const result = await db
    .from(TABLE)
    .select(SELECT_FULL)
    .eq("workspace_id", WORKSPACE_ID)
    .single();
  if (result.error || !result.data) throw storageError();
  const row = result.data as ConnectionRow;
  if (!row.encrypted_credentials || !row.credential_scope) {
    throw new WebpushrError(
      "Save Webpushr credentials before testing the connection.",
      400,
      "validation_error",
    );
  }
  const envelopeVersion = extractWebpushrEnvelopeVersion(row.encrypted_credentials);
  if (!envelopeVersion || (row.encryption_key_version && Number(envelopeVersion) !== row.encryption_key_version)) {
    throw new WebpushrError(
      "Could not decrypt the saved Webpushr credentials. Replace credentials to reconnect.",
      503,
      "configuration_required",
    );
  }
  const { key } = requireActiveEncryptionKey(envelopeVersion);
  try {
    const credentials = decryptWebpushrCredentials(
      row.encrypted_credentials,
      key,
      row.credential_scope,
      envelopeVersion,
    );
    if (webpushrCredentialScope(credentials) !== row.credential_scope) {
      throw new Error();
    }
    return credentials;
  } catch {
    throw new WebpushrError(
      "Could not decrypt the saved Webpushr credentials. Verify the encryption key or replace credentials.",
      503,
      "configuration_required",
    );
  }
}

export async function loadHostedWebpushrStatus(permissions: WebpushrPermissions): Promise<WebpushrStatus> {
  const row = await readSafeRow();
  return toStatus(row, permissions);
}

export function computeConnectionFingerprint(
  websiteUrl: string,
  credentialScope: string,
): string {
  return createHash("sha256")
    .update(`${websiteUrl}|${credentialScope}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Reads only the non-secret connection fingerprint using SELECT_SAFE.
 * Never loads or decrypts encrypted credentials and never calls Webpushr.
 */
export async function loadHostedWebpushrConnectionFingerprint(): Promise<string | null> {
  if (!getSupabaseSecretKey()) return null;
  try {
    const row = await readSafeRow();
    if (!row.credential_scope || !row.verified_at || !row.website_url) return null;
    return computeConnectionFingerprint(row.website_url, row.credential_scope);
  } catch {
    return null;
  }
}

/**
 * Trusted server-only loader returning decrypted credentials, website metadata,
 * and a non-secret fingerprint for scheduling verification.
 * Never returns credentials to any client route.
 */
export async function loadHostedWebpushrSchedulingConnection(): Promise<{
  connected: boolean;
  websiteName: string | null;
  websiteUrl: string | null;
  connectionFingerprint: string | null;
  credentials: WebpushrCredentials | null;
}> {
  const db = requireDatabase();
  const result = await db
    .from(TABLE)
    .select(SELECT_FULL)
    .eq("workspace_id", WORKSPACE_ID)
    .single();
  if (result.error || !result.data) {
    return {
      connected: false,
      websiteName: null,
      websiteUrl: null,
      connectionFingerprint: null,
      credentials: null,
    };
  }
  const row = result.data as ConnectionRow;
  if (
    !row.encrypted_credentials ||
    !row.credential_scope ||
    !row.verified_at ||
    !row.website_url
  ) {
    return {
      connected: false,
      websiteName: row.website_name,
      websiteUrl: row.website_url,
      connectionFingerprint: null,
      credentials: null,
    };
  }
  const envelopeVersion = extractWebpushrEnvelopeVersion(row.encrypted_credentials);
  if (
    !envelopeVersion ||
    (row.encryption_key_version && Number(envelopeVersion) !== row.encryption_key_version)
  ) {
    return {
      connected: false,
      websiteName: row.website_name,
      websiteUrl: row.website_url,
      connectionFingerprint: null,
      credentials: null,
    };
  }
  const key = webpushrEncryptionKey(envelopeVersion);
  if (!key) {
    return {
      connected: false,
      websiteName: row.website_name,
      websiteUrl: row.website_url,
      connectionFingerprint: null,
      credentials: null,
    };
  }
  try {
    const credentials = decryptWebpushrCredentials(
      row.encrypted_credentials,
      key,
      row.credential_scope,
      envelopeVersion,
    );
    if (webpushrCredentialScope(credentials) !== row.credential_scope) {
      throw new Error();
    }
    return {
      connected: true,
      websiteName: row.website_name,
      websiteUrl: row.website_url,
      connectionFingerprint: computeConnectionFingerprint(
        row.website_url,
        row.credential_scope,
      ),
      credentials,
    };
  } catch {
    return {
      connected: false,
      websiteName: row.website_name,
      websiteUrl: row.website_url,
      connectionFingerprint: null,
      credentials: null,
    };
  }
}

export async function testHostedWebpushrConnection(
  candidate?: WebpushrCredentials,
): Promise<{ verifiedAt: string }> {
  const credentials = candidate ?? (await readSavedCredentials());
  const client = new WebpushrClient(credentials);
  // Test Connection never mutates active stored configuration.
  return client.verifyAuthentication();
}

export async function saveHostedWebpushrConnection(input: {
  websiteName: string;
  websiteUrl: string;
  credentials: WebpushrCredentials;
  preferences?: WebpushrPreferences;
}): Promise<{ verifiedAt: string }> {
  const { key, version } = requireActiveEncryptionKey();
  const client = new WebpushrClient(input.credentials);
  const { verifiedAt } = await client.verifyAuthentication();

  const scope = webpushrCredentialScope(input.credentials);
  const encrypted = encryptWebpushrCredentials(input.credentials, key, scope, version);

  const db = requireDatabase();
  const patch: Record<string, unknown> = {
    website_name: input.websiteName,
    website_url: input.websiteUrl,
    encrypted_credentials: encrypted,
    encryption_key_version: Number(version),
    credential_scope: scope,
    verified_at: verifiedAt,
  };
  if (input.preferences) {
    patch.timezone = input.preferences.timezone;
    patch.default_delivery_time = input.preferences.defaultDeliveryTime;
    patch.default_audience = input.preferences.defaultAudience;
  }

  const { error } = await db.from(TABLE).update(patch).eq("workspace_id", WORKSPACE_ID);
  if (error) throw storageError();
  return { verifiedAt };
}

export async function replaceHostedWebpushrCredentials(input: {
  websiteName?: string;
  websiteUrl?: string;
  credentials: WebpushrCredentials;
}): Promise<{ verifiedAt: string }> {
  const existing = await readSafeRow();
  const websiteName = input.websiteName ?? existing.website_name;
  const websiteUrl = input.websiteUrl ?? existing.website_url;
  if (!websiteName || !websiteUrl) {
    throw new WebpushrError(
      "Enter both Website Name and Website URL before saving credentials.",
      400,
      "validation_error",
    );
  }
  const { key, version } = requireActiveEncryptionKey();

  // Validate new candidate credentials BEFORE modifying existing DB record.
  const client = new WebpushrClient(input.credentials);
  const { verifiedAt } = await client.verifyAuthentication();

  const scope = webpushrCredentialScope(input.credentials);
  const encrypted = encryptWebpushrCredentials(input.credentials, key, scope, version);
  const db = requireDatabase();
  const { error } = await db
    .from(TABLE)
    .update({
      website_name: websiteName,
      website_url: websiteUrl,
      encrypted_credentials: encrypted,
      encryption_key_version: Number(version),
      credential_scope: scope,
      verified_at: verifiedAt,
    })
    .eq("workspace_id", WORKSPACE_ID);
  if (error) throw storageError();
  return { verifiedAt };
}

export async function updateHostedWebpushrPreferences(input: {
  websiteName?: string;
  websiteUrl?: string;
  timezone: string;
  defaultDeliveryTime: string;
  defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
}): Promise<void> {
  const db = requireDatabase();
  const patch: Record<string, unknown> = {
    timezone: input.timezone,
    default_delivery_time: input.defaultDeliveryTime,
    default_audience: input.defaultAudience,
  };
  if (input.websiteName && input.websiteUrl) {
    patch.website_name = input.websiteName;
    patch.website_url = input.websiteUrl;
  }
  const { error } = await db.from(TABLE).update(patch).eq("workspace_id", WORKSPACE_ID);
  if (error) throw storageError();
}

export async function disconnectHostedWebpushr(): Promise<void> {
  const db = requireDatabase();
  const { error } = await db
    .from(TABLE)
    .update({
      website_name: null,
      website_url: null,
      encrypted_credentials: null,
      encryption_key_version: null,
      credential_scope: null,
      verified_at: null,
    })
    .eq("workspace_id", WORKSPACE_ID);
  if (error) throw storageError();
}
