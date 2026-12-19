import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  webpushrCredentialsSchema,
  type WebpushrCredentials,
} from "@/features/webpushr/model";

const WORKSPACE_SCOPE = "default";

export function webpushrKeyVersion(): string {
  return process.env.WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_VERSION?.trim() || "1";
}

export function webpushrEncryptionKey(version = webpushrKeyVersion()): Buffer | null {
  if (!/^[1-9]\d{0,2}$/.test(version)) return null;
  const envName =
    version === "1"
      ? "WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY"
      : `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_V${version}`;
  const value = process.env[envName]?.trim() ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const key = Buffer.from(value, "base64");
  return key.length === 32 ? key : null;
}

export function webpushrCredentialScope(
  credentials: WebpushrCredentials,
  workspaceId = WORKSPACE_SCOPE,
): string {
  return createHash("sha256")
    .update(`${workspaceId}\0${credentials.apiKey}\0${credentials.authToken}`, "utf8")
    .digest("hex");
}

function buildAad(version: string, workspaceId: string, scope: string): Buffer {
  return Buffer.from(`fynflow:webpushr:v${version}:${workspaceId}:${scope}`, "utf8");
}

export function extractWebpushrEnvelopeVersion(envelope: string): string | null {
  const match = /^v([1-9]\d{0,2})\./.exec(envelope);
  return match?.[1] ?? null;
}

export function encryptWebpushrCredentials(
  credentials: WebpushrCredentials,
  key: Buffer,
  scope: string,
  version = webpushrKeyVersion(),
  workspaceId = WORKSPACE_SCOPE,
): string {
  if (key.length !== 32) {
    throw new Error("Webpushr encryption key must be exactly 32 bytes.");
  }
  if (!/^[1-9]\d{0,2}$/.test(version)) {
    throw new Error("Invalid Webpushr encryption key version.");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildAad(version, workspaceId, scope));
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

export function decryptWebpushrCredentials(
  envelope: string,
  key: Buffer,
  scope: string,
  expectedVersion?: string,
  workspaceId = WORKSPACE_SCOPE,
): WebpushrCredentials {
  try {
    const parts = envelope.split(".");
    if (parts.length !== 4) throw new Error();
    const [versionTag, iv, tag, data] = parts;
    if (!versionTag || !iv || !tag || !data) throw new Error();
    const version = extractWebpushrEnvelopeVersion(envelope);
    if (!version || versionTag !== `v${version}`) throw new Error();
    if (expectedVersion && version !== expectedVersion) throw new Error();
    if (key.length !== 32) throw new Error();

    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url"),
      { authTagLength: 16 },
    );
    decipher.setAAD(buildAad(version, workspaceId, scope));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]);
    return webpushrCredentialsSchema.parse(JSON.parse(plaintext.toString("utf8")));
  } catch {
    throw new Error("Could not decrypt the saved Webpushr credentials.");
  }
}
