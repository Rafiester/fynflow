import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  objectStorageCredentialsSchema,
  type ObjectStorageCredentials,
} from "@/features/object-storage/model";

const WORKSPACE_SCOPE = "default";

/**
 * Provider-specific encryption key version.
 * NEVER falls back to Mailjet or Webpushr encryption keys.
 */
export function objectStorageKeyVersion(): string {
  return process.env.OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY_VERSION?.trim() || "1";
}

export function objectStorageEncryptionKey(
  version = objectStorageKeyVersion(),
): Buffer | null {
  if (!/^[1-9]\d{0,2}$/.test(version)) return null;
  const envName =
    version === "1"
      ? "OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY"
      : `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY_V${version}`;
  const value = process.env[envName]?.trim() ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const key = Buffer.from(value, "base64");
  return key.length === 32 ? key : null;
}

export function objectStorageCredentialScope(
  connectionId: string,
  credentials: ObjectStorageCredentials,
  workspaceId = WORKSPACE_SCOPE,
): string {
  return createHash("sha256")
    .update(
      `${workspaceId}\0${connectionId}\0${credentials.accessKeyId}\0${credentials.secretAccessKey}`,
      "utf8",
    )
    .digest("hex");
}

function buildAad(
  version: string,
  workspaceId: string,
  connectionId: string,
  scope: string,
): Buffer {
  return Buffer.from(
    `fynflow:object-storage:v${version}:${workspaceId}:${connectionId}:${scope}`,
    "utf8",
  );
}

export function extractObjectStorageEnvelopeVersion(envelope: string): string | null {
  const match = /^v([1-9]\d{0,2})\./.exec(envelope);
  return match?.[1] ?? null;
}

export function encryptObjectStorageCredentials(
  credentials: ObjectStorageCredentials,
  key: Buffer,
  connectionId: string,
  scope: string,
  version = objectStorageKeyVersion(),
  workspaceId = WORKSPACE_SCOPE,
): string {
  if (key.length !== 32) {
    throw new Error("Object Storage encryption key must be exactly 32 bytes.");
  }
  if (!/^[1-9]\d{0,2}$/.test(version)) {
    throw new Error("Invalid Object Storage encryption key version.");
  }
  if (!connectionId.trim()) {
    throw new Error("Connection ID is required for authenticated encryption.");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildAad(version, workspaceId, connectionId, scope));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(credentials), "utf8"),
    cipher.final(),
  ]);
  return [
    `v${version}`,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(".");
}

export function decryptObjectStorageCredentials(
  envelope: string,
  key: Buffer,
  connectionId: string,
  scope: string,
  expectedVersion?: string,
  workspaceId = WORKSPACE_SCOPE,
): ObjectStorageCredentials {
  try {
    const parts = envelope.split(".");
    if (parts.length !== 4) throw new Error();
    const [versionTag, iv, tag, data] = parts;
    if (!versionTag || !iv || !tag || !data) throw new Error();
    const version = extractObjectStorageEnvelopeVersion(envelope);
    if (!version || versionTag !== `v${version}`) throw new Error();
    if (expectedVersion && version !== expectedVersion) throw new Error();
    if (key.length !== 32) throw new Error();

    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url"),
      { authTagLength: 16 },
    );
    decipher.setAAD(buildAad(version, workspaceId, connectionId, scope));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]);
    return objectStorageCredentialsSchema.parse(
      JSON.parse(plaintext.toString("utf8")),
    );
  } catch {
    throw new Error("Could not decrypt the saved Object Storage credentials.");
  }
}

export function isObjectStorageEncryptionConfigured(): boolean {
  return objectStorageEncryptionKey() !== null;
}
