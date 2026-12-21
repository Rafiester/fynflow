import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import type { ObjectStorageProvider } from "@/features/object-storage/model";

const TRUSTED_PRESET_HOSTS = new Set([
  "u3-asia.altare.global",
  "u3-eu.altare.global",
  "u3-us.altare.global",
  "u3.altare.global",
]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

const BLOCKED_RANGES = new Set([
  "unspecified",
  "broadcast",
  "multicast",
  "linkLocal",
  "loopback",
  "private",
  "uniqueLocal",
  "carrierGradeNat",
  "reserved",
  "benchmarking",
  "ipv4Mapped",
]);

export interface EndpointValidationOptions {
  provider: ObjectStorageProvider;
  isLocal?: boolean;
  /** Skip DNS lookup during pure synchronous/offline unit tests. */
  resolveDns?: boolean;
  /** Explicit server-side allowlist override (comma-separated hosts or origins). */
  allowedEndpointsEnv?: string;
  /** Explicit server-side opt-in for private MinIO endpoints. */
  allowPrivateEndpoints?: boolean;
}

export interface EndpointValidationResult {
  ok: boolean;
  normalizedOrigin: string | null;
  hostname: string | null;
  error: string | null;
  errorCode: string | null;
  networkErrorCode?: string | null;
}

function readAllowedHostnames(envValue?: string): Set<string> {
  const raw = envValue ?? process.env.OBJECT_STORAGE_ALLOWED_ENDPOINTS ?? "";
  const hosts = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim().toLowerCase();
    if (!trimmed) continue;
    try {
      const u = trimmed.includes("://") ? new URL(trimmed) : new URL(`https://${trimmed}`);
      hosts.add(u.hostname.toLowerCase());
    } catch {
      // Ignore malformed env entries safely.
    }
  }
  return hosts;
}

function isAwsRegionalHost(hostname: string): boolean {
  return /^s3[.-][a-z0-9-]+\.amazonaws\.com$/i.test(hostname);
}

function isCloudflareR2Host(hostname: string): boolean {
  return /^[a-f0-9]+\.r2\.cloudflarestorage\.com$/i.test(hostname);
}

function isPrivateOrBlockedIp(address: string): boolean {
  try {
    const parsed = ipaddr.parse(address);
    const normalized =
      parsed.kind() === "ipv6" && (parsed as ipaddr.IPv6).isIPv4MappedAddress()
        ? (parsed as ipaddr.IPv6).toIPv4Address()
        : parsed;
    return BLOCKED_RANGES.has(normalized.range());
  } catch {
    return true;
  }
}

function isLiteralIp(hostname: string): boolean {
  const unwrapped = hostname.replace(/^\[|\]$/g, "");
  return ipaddr.isValid(unwrapped);
}

/**
 * Validates S3-compatible endpoint URLs strictly on the server:
 * - HTTPS required by default.
 * - Rejects embedded credentials, invalid ports, query strings, fragments, and non-root paths.
 * - Rejects loopback, link-local, metadata, and private RFC1918/ULA ranges unless explicitly allowed.
 * - Enforces trusted host allowlist for custom endpoints in hosted mode.
 */
export async function validateObjectStorageEndpoint(
  rawUrl: string,
  opts: EndpointValidationOptions,
): Promise<EndpointValidationResult> {
  const fail = (
    error: string,
    errorCode: string,
    networkErrorCode: string | null = null,
  ): EndpointValidationResult => ({
    ok: false,
    normalizedOrigin: null,
    hostname: null,
    error,
    errorCode,
    networkErrorCode,
  });

  const allowPrivate =
    opts.allowPrivateEndpoints ??
    process.env.OBJECT_STORAGE_ALLOW_PRIVATE_ENDPOINTS === "true";

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return fail("Enter a valid endpoint URL (for example https://u3-asia.altare.global).", "invalid_endpoint");
  }

  if (parsed.username || parsed.password) {
    return fail("Endpoint URL must not contain embedded credentials.", "invalid_endpoint");
  }

  if (parsed.search || parsed.hash) {
    return fail("Endpoint URL must not include query parameters or fragments.", "invalid_endpoint");
  }

  if (parsed.pathname && parsed.pathname !== "/") {
    return fail("Endpoint URL must be an origin without a bucket or object path.", "invalid_endpoint");
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "https:") {
    const canAllowHttp =
      protocol === "http:" && opts.provider === "minio" && allowPrivate;
    if (!canAllowHttp) {
      return fail("Endpoint URL must use HTTPS.", "insecure_endpoint");
    }
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return fail("Endpoint URL contains an invalid port.", "invalid_endpoint");
    }
    if (!allowPrivate && portNum !== 443 && portNum !== 80) {
      return fail("Non-standard ports are not allowed for this endpoint.", "invalid_endpoint");
    }
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    return fail("Endpoint hostname is required.", "invalid_endpoint");
  }

  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost") || hostname.endsWith(".internal")) {
    if (!(opts.provider === "minio" && allowPrivate && hostname === "localhost")) {
      return fail("Loopback and internal metadata hosts are not allowed.", "blocked_endpoint");
    }
  }

  if (isLiteralIp(hostname) && isPrivateOrBlockedIp(hostname)) {
    if (!(opts.provider === "minio" && allowPrivate)) {
      return fail("Private, loopback, and link-local IP addresses are not allowed.", "blocked_endpoint");
    }
  }

  // Enforce trusted endpoint policy by provider in hosted mode.
  const allowlist = readAllowedHostnames(opts.allowedEndpointsEnv);
  if (opts.provider === "altare_u3") {
    if (!TRUSTED_PRESET_HOSTS.has(hostname) && !allowlist.has(hostname)) {
      return fail(
        "Altare U3 endpoint must match an official host (u3-asia, u3-eu, u3-us, or u3.altare.global).",
        "untrusted_endpoint",
      );
    }
  } else if (opts.provider === "aws_s3") {
    if (!isAwsRegionalHost(hostname) && !allowlist.has(hostname)) {
      return fail("AWS S3 endpoint must use a valid regional amazonaws.com hostname.", "untrusted_endpoint");
    }
  } else if (opts.provider === "cloudflare_r2") {
    if (!isCloudflareR2Host(hostname) && !allowlist.has(hostname)) {
      return fail("Cloudflare R2 endpoint must match <account-id>.r2.cloudflarestorage.com.", "untrusted_endpoint");
    }
  } else if (!opts.isLocal) {
    // Hosted MinIO / Custom S3 require explicit server allowlist approval.
    if (!allowlist.has(hostname)) {
      return fail(
        "Custom endpoints must be explicitly approved via OBJECT_STORAGE_ALLOWED_ENDPOINTS.",
        "untrusted_endpoint",
      );
    }
  }

  // Optional DNS resolution check to prevent DNS rebinding to private/metadata IPs.
  if (opts.resolveDns && !isLiteralIp(hostname) && !(opts.provider === "minio" && allowPrivate)) {
    try {
      const records = await lookup(hostname, { all: true, verbatim: true });
      if (records.length === 0) {
        return fail("Endpoint hostname could not be resolved.", "dns_error");
      }
      for (const rec of records) {
        if (isPrivateOrBlockedIp(rec.address)) {
          return fail("Endpoint resolves to a blocked private or metadata address.", "blocked_endpoint");
        }
      }
    } catch (err) {
      const rawCode =
        err && typeof err === "object" && "code" in err && typeof err.code === "string"
          ? err.code
          : null;
      const netCode = rawCode && /^[A-Z0-9_]{2,40}$/.test(rawCode) ? rawCode : null;
      const detail = netCode ? ` (${netCode})` : "";
      return fail(
        `Could not resolve DNS for endpoint host "${hostname}"${detail}. Check the endpoint hostname and DNS availability with your provider.`,
        "dns_error",
        netCode,
      );
    }
  }

  return {
    ok: true,
    normalizedOrigin: parsed.origin,
    hostname,
    error: null,
    errorCode: null,
  };
}

/**
 * Ensures an outbound request never follows redirects to an unapproved host
 * (preventing accidental leakage of signed Authorization headers).
 */
export function isRedirectHostApproved(
  expectedOrigin: string,
  redirectLocation: string | null,
): boolean {
  if (!redirectLocation) return false;
  try {
    const expected = new URL(expectedOrigin);
    const target = new URL(redirectLocation, expectedOrigin);
    return target.origin === expected.origin;
  } catch {
    return false;
  }
}
