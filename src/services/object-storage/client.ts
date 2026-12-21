import { createHash, randomUUID } from "node:crypto";
import { AwsClient } from "aws4fetch";
import type {
  ObjectStorageCredentials,
  ObjectStorageErrorCategory,
  ObjectStorageProvider,
  ObjectStorageStageResult,
  ObjectStorageTestDiagnostics,
  ObjectStorageTestResult,
} from "@/features/object-storage/model";
import {
  isRedirectHostApproved,
  validateObjectStorageEndpoint,
} from "./endpoint-security";

export const S3_REQUEST_TIMEOUT_MS = 15_000;
const MAX_READ_RETRIES = 2;

export class ObjectStorageError extends Error {
  constructor(
    message: string,
    readonly status = 500,
    readonly code = "storage_error",
    readonly diagnostics?: ObjectStorageTestDiagnostics | null,
  ) {
    super(message);
    this.name = "ObjectStorageError";
  }
}

export interface S3UnsignedRequest {
  method: "GET" | "HEAD" | "PUT" | "DELETE";
  url: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  region: string;
  service: "s3";
  credentials: ObjectStorageCredentials;
  /** Optional ISO/Amz datetime override for deterministic test vectors only. */
  datetime?: string;
}

/**
 * Pluggable AWS Signature Version 4 request signer interface.
 * Backed in production by `aws4fetch` (`AwsClient.sign()`, signing-only, retries disabled).
 */
export interface S3RequestSigner {
  readonly isAvailable: boolean;
  sign(request: S3UnsignedRequest): Promise<Headers>;
}

/**
 * Production AWS Signature Version 4 signer using `aws4fetch` in signing-only mode.
 * - Explicit service `"s3"` and configured signing region.
 * - `retries: 0` so the library never retries ambiguous mutations.
 * - Never sends network requests itself; transport stays strictly inside `sendSigned()`.
 */
export function createAws4FetchSigner(opts: { datetime?: string } = {}): S3RequestSigner {
  return {
    isAvailable: true,
    async sign(request: S3UnsignedRequest): Promise<Headers> {
      const aws = new AwsClient({
        accessKeyId: request.credentials.accessKeyId,
        secretAccessKey: request.credentials.secretAccessKey,
        service: request.service,
        region: request.region,
        retries: 0,
      });

      const bodyPayload: BodyInit | undefined = request.body
        ? new Uint8Array(request.body)
        : undefined;

      const signedRequest = await aws.sign(request.url, {
        method: request.method,
        headers: request.headers,
        body: bodyPayload,
        aws: {
          service: "s3",
          region: request.region,
          ...(request.datetime ?? opts.datetime
            ? { datetime: request.datetime ?? opts.datetime }
            : {}),
        },
      });

      return new Headers(signedRequest.headers);
    },
  };
}

export const defaultAws4FetchSigner: S3RequestSigner = createAws4FetchSigner();

export interface S3ConnectionConfig {
  provider: ObjectStorageProvider;
  endpoint: string;
  region: string;
  bucket: string;
  forcePathStyle: boolean;
  credentials: ObjectStorageCredentials;
}

export interface S3ObjectEntry {
  key: string;
  sizeBytes: number;
  etag?: string | null;
}

export interface S3CompatibleClientOptions {
  signer?: S3RequestSigner;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  isLocal?: boolean;
  resolveDns?: boolean;
  allowedEndpointsEnv?: string;
  allowPrivateEndpoints?: boolean;
}

function encodeObjectKey(key: string): string {
  return key
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function buildObjectUrl(
  config: S3ConnectionConfig,
  key?: string,
  query?: Record<string, string>,
): { url: string; origin: string } {
  const base = new URL(config.endpoint);
  const encodedKey = key ? encodeObjectKey(key) : "";
  let origin: string;
  let pathname: string;

  if (config.forcePathStyle) {
    origin = base.origin;
    pathname = encodedKey
      ? `/${encodeURIComponent(config.bucket)}/${encodedKey}`
      : `/${encodeURIComponent(config.bucket)}`;
  } else {
    origin = `${base.protocol}//${config.bucket}.${base.host}`;
    pathname = encodedKey ? `/${encodedKey}` : "/";
  }

  const target = new URL(pathname, origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      target.searchParams.set(k, v);
    }
  }
  return { url: target.toString(), origin };
}

function extractXmlTagValues(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
  const values: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    values.push(decodeXmlEntities(match[1] ?? ""));
  }
  return values;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

const AUTH_ERROR_CODES = new Set([
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "InvalidToken",
  "ExpiredToken",
  "RequestTimeTooSkewed",
  "AuthorizationHeaderMalformed",
  "InvalidSecurity",
  "InvalidClientTokenId",
  "MissingSecurityHeader",
  "AccessKeyIdMissing",
]);

const UNSUPPORTED_ERROR_CODES = new Set([
  "NotImplemented",
  "MethodNotAllowed",
  "UnsupportedArgument",
]);

function sanitizeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9._-]{2,64}$/.test(trimmed) ? trimmed : null;
}

function safeHostname(urlStr: string): string {
  try {
    return new URL(urlStr).hostname;
  } catch {
    return "invalid-host";
  }
}

function logSanitizedDiagnostic(payload: {
  provider: ObjectStorageProvider;
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  stage: string;
  method?: string;
  httpStatus?: number | null;
  providerErrorCode?: string | null;
  errorCode: string;
  networkErrorCode?: string | null;
  syscall?: string | null;
  category: ObjectStorageErrorCategory;
}) {
  // Strictly emits non-secret diagnostic metadata only. Never logs keys, secrets, headers, or bodies.
  console.warn(
    "[object-storage]",
    JSON.stringify({
      provider: payload.provider,
      endpointHost: safeHostname(payload.endpoint),
      region: payload.region,
      forcePathStyle: payload.forcePathStyle,
      stage: payload.stage,
      method: payload.method ?? null,
      httpStatus: payload.httpStatus ?? null,
      providerErrorCode: sanitizeToken(payload.providerErrorCode),
      errorCode: sanitizeToken(payload.errorCode) ?? "storage_error",
      networkErrorCode: sanitizeToken(payload.networkErrorCode),
      syscall: sanitizeToken(payload.syscall),
      category: payload.category,
    }),
  );
}

async function parseS3ErrorCode(res: Response): Promise<string | null> {
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  if (ct && !ct.includes("xml") && !ct.includes("text")) {
    return null;
  }
  try {
    const text = (await res.clone().text()).slice(0, 8192);
    const match = /<Code>([^<]+)<\/Code>/.exec(text);
    return sanitizeToken(match?.[1]);
  } catch {
    return null;
  }
}

function extractNetworkCause(err: unknown): {
  networkErrorCode: string | null;
  syscall: string | null;
  isAbort: boolean;
} {
  const errObj = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
  const name = typeof errObj?.name === "string" ? errObj.name : "";
  const cause =
    errObj?.cause && typeof errObj.cause === "object"
      ? (errObj.cause as Record<string, unknown>)
      : null;
  const rawCode =
    (typeof cause?.code === "string" ? cause.code : null) ??
    (typeof errObj?.code === "string" ? errObj.code : null);
  const rawSyscall =
    (typeof cause?.syscall === "string" ? cause.syscall : null) ??
    (typeof errObj?.syscall === "string" ? errObj.syscall : null);

  return {
    networkErrorCode: sanitizeToken(rawCode),
    syscall: sanitizeToken(rawSyscall),
    isAbort: name === "AbortError" || name === "TimeoutError",
  };
}

function classifyNetworkError(
  err: unknown,
  endpointHost: string,
  stage: string,
): { error: ObjectStorageError; networkErrorCode: string | null; syscall: string | null } {
  const { networkErrorCode, syscall, isAbort } = extractNetworkCause(err);

  if (
    isAbort ||
    networkErrorCode === "ETIMEDOUT" ||
    networkErrorCode === "UND_ERR_CONNECT_TIMEOUT" ||
    networkErrorCode === "UND_ERR_HEADERS_TIMEOUT" ||
    networkErrorCode === "UND_ERR_BODY_TIMEOUT"
  ) {
    const detail = networkErrorCode ? ` (${networkErrorCode})` : "";
    return {
      error: new ObjectStorageError(
        `Storage request to "${endpointHost}" timed out${detail}.`,
        504,
        "timeout",
        { category: "timeout", stage, networkErrorCode },
      ),
      networkErrorCode,
      syscall,
    };
  }

  if (
    networkErrorCode === "ENOTFOUND" ||
    networkErrorCode === "EAI_AGAIN" ||
    networkErrorCode === "EAI_FAIL" ||
    networkErrorCode === "SERVFAIL"
  ) {
    return {
      error: new ObjectStorageError(
        `Could not resolve DNS for endpoint host "${endpointHost}" (${networkErrorCode}). Verify the endpoint hostname and DNS status with your provider.`,
        502,
        "dns_error",
        { category: "network", stage, networkErrorCode },
      ),
      networkErrorCode,
      syscall,
    };
  }

  if (networkErrorCode === "ECONNREFUSED") {
    return {
      error: new ObjectStorageError(
        `Connection refused by endpoint host "${endpointHost}" (${networkErrorCode}).`,
        502,
        "connection_refused",
        { category: "network", stage, networkErrorCode },
      ),
      networkErrorCode,
      syscall,
    };
  }

  if (
    networkErrorCode === "ECONNRESET" ||
    networkErrorCode === "EPIPE" ||
    networkErrorCode === "UND_ERR_SOCKET"
  ) {
    return {
      error: new ObjectStorageError(
        `Connection to endpoint host "${endpointHost}" was interrupted (${networkErrorCode}).`,
        502,
        "connection_reset",
        { category: "network", stage, networkErrorCode },
      ),
      networkErrorCode,
      syscall,
    };
  }

  if (
    networkErrorCode &&
    (networkErrorCode.includes("CERT") ||
      networkErrorCode.includes("TLS") ||
      networkErrorCode.includes("SSL") ||
      networkErrorCode === "UNABLE_TO_VERIFY_LEAF_SIGNATURE")
  ) {
    return {
      error: new ObjectStorageError(
        `TLS handshake failed for endpoint host "${endpointHost}" (${networkErrorCode}).`,
        502,
        "tls_error",
        { category: "network", stage, networkErrorCode },
      ),
      networkErrorCode,
      syscall,
    };
  }

  const suffix = networkErrorCode ? ` (${networkErrorCode})` : "";
  return {
    error: new ObjectStorageError(
      `Could not reach storage provider endpoint "${endpointHost}"${suffix}.`,
      502,
      "network_error",
      { category: "network", stage, networkErrorCode },
    ),
    networkErrorCode,
    syscall,
  };
}

function mapHttpError(
  status: number,
  providerErrorCode: string | null,
  fallback: string,
  stage: string,
  optsMap: { bucketLevel?: boolean } = {},
): ObjectStorageError {
  if (
    status === 401 ||
    (providerErrorCode !== null && AUTH_ERROR_CODES.has(providerErrorCode))
  ) {
    const codeDetail = providerErrorCode ? ` (${providerErrorCode})` : "";
    return new ObjectStorageError(
      `Authentication failed${codeDetail}. Check Access Key ID, Secret Access Key, and signing region.`,
      status === 401 ? 401 : 403,
      "authentication_failed",
      { category: "authentication", stage, httpStatus: status, providerErrorCode },
    );
  }
  if (status === 403) {
    const codeDetail = providerErrorCode ? ` (${providerErrorCode})` : "";
    return new ObjectStorageError(
      `Access denied by storage provider${codeDetail}. Verify bucket permissions, access key scope, and signing region.`,
      403,
      "permission_denied",
      { category: "permission_denied", stage, httpStatus: status, providerErrorCode },
    );
  }
  if (status === 404) {
    if (providerErrorCode === "NoSuchBucket" || optsMap.bucketLevel) {
      const codeDetail = providerErrorCode ? ` (${providerErrorCode})` : "";
      return new ObjectStorageError(
        `Storage bucket was not found${codeDetail}. Verify the bucket name and endpoint location.`,
        404,
        "bucket_not_found",
        { category: "bucket_not_found", stage, httpStatus: status, providerErrorCode },
      );
    }
    return new ObjectStorageError(
      "Requested storage object or bucket was not found.",
      404,
      "not_found",
      { category: "bucket_not_found", stage, httpStatus: status, providerErrorCode },
    );
  }
  if (
    status === 405 ||
    status === 501 ||
    (providerErrorCode !== null && UNSUPPORTED_ERROR_CODES.has(providerErrorCode))
  ) {
    const codeDetail = providerErrorCode ? ` (${providerErrorCode})` : "";
    return new ObjectStorageError(
      `This S3 operation is not supported by the storage provider${codeDetail}.`,
      502,
      "unsupported_operation",
      { category: "unsupported_operation", stage, httpStatus: status, providerErrorCode },
    );
  }
  if (status === 429 || providerErrorCode === "SlowDown") {
    return new ObjectStorageError(
      "Storage provider rate limit reached. Try again later.",
      429,
      "rate_limited",
      { category: "rate_limited", stage, httpStatus: status, providerErrorCode },
    );
  }
  if (status >= 500) {
    return new ObjectStorageError(
      "Storage provider is temporarily unavailable.",
      502,
      "provider_unavailable",
      { category: "provider_error", stage, httpStatus: status, providerErrorCode },
    );
  }
  return new ObjectStorageError(fallback, 502, "provider_error", {
    category: "provider_error",
    stage,
    httpStatus: status,
    providerErrorCode,
  });
}

/**
 * Reusable server-side S3-compatible client supporting Altare U3, AWS S3,
 * Cloudflare R2, MinIO, and custom HTTPS S3-compatible endpoints.
 * NEVER requires ListAllMyBuckets permission.
 */
export function createS3CompatibleClient(
  config: S3ConnectionConfig,
  opts: S3CompatibleClientOptions = {},
) {
  const signer = opts.signer ?? defaultAws4FetchSigner;
  const fetchFn = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? S3_REQUEST_TIMEOUT_MS;

  async function ensureEndpointValid(stage = "endpoint_validation") {
    const check = await validateObjectStorageEndpoint(config.endpoint, {
      provider: config.provider,
      isLocal: opts.isLocal,
      resolveDns: opts.resolveDns,
      allowedEndpointsEnv: opts.allowedEndpointsEnv,
      allowPrivateEndpoints: opts.allowPrivateEndpoints,
    });
    if (!check.ok || !check.normalizedOrigin) {
      const errorCode = check.errorCode ?? "invalid_endpoint";
      const category: ObjectStorageErrorCategory =
        errorCode === "dns_error" ? "network" : "endpoint_config";
      const diag: ObjectStorageTestDiagnostics = {
        category,
        stage,
        networkErrorCode: check.networkErrorCode ?? null,
      };
      logSanitizedDiagnostic({
        provider: config.provider,
        endpoint: config.endpoint,
        region: config.region,
        forcePathStyle: config.forcePathStyle,
        stage,
        errorCode,
        networkErrorCode: check.networkErrorCode ?? null,
        category,
      });
      throw new ObjectStorageError(
        check.error ?? "Invalid Object Storage endpoint.",
        errorCode === "dns_error" ? 502 : 400,
        errorCode,
        diag,
      );
    }
    return check.normalizedOrigin;
  }

  async function sendSigned(
    method: "GET" | "HEAD" | "PUT" | "DELETE",
    key: string | undefined,
    extra: {
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: Uint8Array;
      signal?: AbortSignal;
      retryReadOnly?: boolean;
      stage?: string;
    } = {},
  ): Promise<Response> {
    const stage = extra.stage ?? method.toLowerCase();
    await ensureEndpointValid(stage);
    if (!signer.isAvailable) {
      throw new ObjectStorageError(
        "S3 request signer is unavailable.",
        503,
        "signer_unavailable",
        { category: "authentication", stage: "signing" },
      );
    }

    const { url, origin } = buildObjectUrl(config, key, extra.query);
    const endpointHost = safeHostname(origin);
    const unsignedHeaders: Record<string, string> = {
      ...(extra.headers ?? {}),
    };

    const isReadOnly = method === "GET" || method === "HEAD";
    const maxAttempts = isReadOnly && extra.retryReadOnly !== false ? 1 + MAX_READ_RETRIES : 1;

    let lastError: ObjectStorageError | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onExternalAbort = () => controller.abort();
      extra.signal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        let signedHeaders: Headers;
        try {
          signedHeaders = await signer.sign({
            method,
            url,
            headers: unsignedHeaders,
            body: extra.body,
            region: config.region,
            service: "s3",
            credentials: config.credentials,
          });
        } catch {
          const signErr = new ObjectStorageError(
            "Failed to sign storage request. Verify credentials and signing region format.",
            500,
            "signing_error",
            { category: "authentication", stage: "signing" },
          );
          logSanitizedDiagnostic({
            provider: config.provider,
            endpoint: origin,
            region: config.region,
            forcePathStyle: config.forcePathStyle,
            stage: "signing",
            method,
            errorCode: signErr.code,
            category: "authentication",
          });
          throw signErr;
        }

        const res = await fetchFn(url, {
          method,
          headers: signedHeaders,
          body: extra.body ? Buffer.from(extra.body) : undefined,
          redirect: "manual",
          signal: controller.signal,
        });

        // Never forward signed headers to unapproved redirect hosts.
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          const approved = isRedirectHostApproved(origin, location);
          const errCode = approved ? "provider_error" : "blocked_redirect";
          const category: ObjectStorageErrorCategory = approved ? "provider_error" : "endpoint_config";
          logSanitizedDiagnostic({
            provider: config.provider,
            endpoint: origin,
            region: config.region,
            forcePathStyle: config.forcePathStyle,
            stage,
            method,
            httpStatus: res.status,
            errorCode: errCode,
            category,
          });
          if (!approved) {
            throw new ObjectStorageError(
              "Storage provider attempted an unapproved redirect.",
              502,
              "blocked_redirect",
              { category: "endpoint_config", stage, httpStatus: res.status },
            );
          }
          throw new ObjectStorageError(
            "Storage provider returned an unexpected redirect response.",
            502,
            "provider_error",
            { category: "provider_error", stage, httpStatus: res.status },
          );
        }

        if (isReadOnly && res.status >= 500 && attempt + 1 < maxAttempts) {
          continue;
        }
        return res;
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        const classified = classifyNetworkError(err, endpointHost, stage);
        lastError = classified.error;
        if (!isReadOnly || attempt + 1 >= maxAttempts) {
          logSanitizedDiagnostic({
            provider: config.provider,
            endpoint: origin,
            region: config.region,
            forcePathStyle: config.forcePathStyle,
            stage,
            method,
            errorCode: classified.error.code,
            networkErrorCode: classified.networkErrorCode,
            syscall: classified.syscall,
            category: classified.error.diagnostics?.category ?? "network",
          });
          throw classified.error;
        }
      } finally {
        clearTimeout(timer);
        extra.signal?.removeEventListener("abort", onExternalAbort);
      }
    }
    throw (
      lastError ??
      new ObjectStorageError("Storage request failed.", 502, "network_error", {
        category: "network",
        stage,
      })
    );
  }

  async function throwMappedHttpError(
    res: Response,
    method: "GET" | "HEAD" | "PUT" | "DELETE",
    fallback: string,
    stage: string,
    optsErr: { bucketLevel?: boolean } = {},
  ): Promise<never> {
    const providerErrorCode = await parseS3ErrorCode(res);
    const err = mapHttpError(res.status, providerErrorCode, fallback, stage, optsErr);
    logSanitizedDiagnostic({
      provider: config.provider,
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      stage,
      method,
      httpStatus: res.status,
      providerErrorCode,
      errorCode: err.code,
      category: err.diagnostics?.category ?? "provider_error",
    });
    throw err;
  }

  return {
    async uploadObject(
      key: string,
      bytes: Uint8Array,
      optsPut: { contentType?: string; signal?: AbortSignal; stage?: string } = {},
    ): Promise<{ checksum: string }> {
      const stage = optsPut.stage ?? "upload";
      const checksum = createHash("sha256").update(bytes).digest("hex");
      const res = await sendSigned("PUT", key, {
        body: bytes,
        signal: optsPut.signal,
        retryReadOnly: false,
        stage,
        headers: {
          "Content-Type": optsPut.contentType ?? "image/webp",
          "Content-Length": String(bytes.byteLength),
          "x-amz-content-sha256": checksum,
          "x-amz-meta-sha256": checksum,
        },
      });
      if (!res.ok) {
        await throwMappedHttpError(res, "PUT", "Failed to upload object to storage.", stage);
      }
      return { checksum };
    },

    async downloadObject(
      key: string,
      signal?: AbortSignal,
      stage = "download",
    ): Promise<Uint8Array> {
      const res = await sendSigned("GET", key, { signal, stage });
      if (!res.ok) {
        await throwMappedHttpError(res, "GET", "Failed to download object from storage.", stage);
      }
      const arr = await res.arrayBuffer();
      return new Uint8Array(arr);
    },

    async headObject(
      key: string,
      signal?: AbortSignal,
    ): Promise<{ exists: boolean; sizeBytes: number; contentType: string | null }> {
      const res = await sendSigned("HEAD", key, { signal, stage: "head" });
      if (res.status === 404) {
        return { exists: false, sizeBytes: 0, contentType: null };
      }
      if (!res.ok) {
        await throwMappedHttpError(res, "HEAD", "Failed to inspect storage object.", "head");
      }
      const len = Number(res.headers.get("content-length") ?? 0);
      return {
        exists: true,
        sizeBytes: Number.isFinite(len) && len >= 0 ? len : 0,
        contentType: res.headers.get("content-type"),
      };
    },

    /**
     * Deletes an object. Returns true if deleted, false if already absent.
     * Throws on real provider failure so metadata is NEVER falsely marked deleted.
     */
    async deleteObject(
      key: string,
      signal?: AbortSignal,
      stage = "delete",
    ): Promise<boolean> {
      const res = await sendSigned("DELETE", key, {
        signal,
        retryReadOnly: false,
        stage,
      });
      if (res.status === 404) return false;
      if (!res.ok) {
        await throwMappedHttpError(res, "DELETE", "Failed to delete object from storage.", stage);
      }
      return true;
    },

    /**
     * Lists objects inside the configured bucket using ListObjectsV2 pagination.
     * Does NOT require ListAllMyBuckets permission.
     */
    async listObjects(
      prefix = "",
      optsList: { maxPages?: number; signal?: AbortSignal } = {},
    ): Promise<S3ObjectEntry[]> {
      const maxPages = optsList.maxPages ?? 20;
      const entries: S3ObjectEntry[] = [];
      let continuationToken: string | null = null;

      for (let page = 0; page < maxPages; page += 1) {
        const query: Record<string, string> = {
          "list-type": "2",
          "max-keys": "1000",
        };
        if (prefix) query.prefix = prefix;
        if (continuationToken) query["continuation-token"] = continuationToken;

        const res = await sendSigned("GET", undefined, {
          query,
          signal: optsList.signal,
          stage: "list",
        });
        if (!res.ok) {
          await throwMappedHttpError(
            res,
            "GET",
            "Failed to list objects in storage bucket.",
            "list",
            { bucketLevel: true },
          );
        }
        const xml = await res.text();
        const contentsBlocks = xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? [];
        for (const block of contentsBlocks) {
          const key = extractXmlTagValues(block, "Key")[0];
          const sizeStr = extractXmlTagValues(block, "Size")[0];
          const etag = extractXmlTagValues(block, "ETag")[0] ?? null;
          if (!key) continue;
          entries.push({
            key,
            sizeBytes: Number(sizeStr ?? 0) || 0,
            etag,
          });
        }
        const truncated = extractXmlTagValues(xml, "IsTruncated")[0] === "true";
        const nextToken = extractXmlTagValues(xml, "NextContinuationToken")[0] ?? null;
        if (!truncated || !nextToken) break;
        continuationToken = nextToken;
      }

      return entries;
    },

    /**
     * Checks bucket-scoped access without requiring ListAllMyBuckets permission.
     */
    async checkBucketAccess(
      signal?: AbortSignal,
    ): Promise<{ ok: boolean; status: number; providerErrorCode: string | null }> {
      const res = await sendSigned("GET", undefined, {
        query: { "list-type": "2", "max-keys": "1" },
        signal,
        stage: "bucket_access",
      });
      const providerErrorCode = res.ok ? null : await parseS3ErrorCode(res);
      return { ok: res.ok, status: res.status, providerErrorCode };
    },

    /**
     * Multi-stage Test Connection using a dedicated temporary probe object:
     *   `_health/<random-uuid>.webp`
     * Only deletes the probe created by this exact run.
     * `stages.connection` is ONLY marked true once an HTTP response is actually received
     * from the provider (never after syntax-only URL validation).
     */
    async testConnection(signal?: AbortSignal): Promise<ObjectStorageTestResult> {
      const checkedAt = new Date().toISOString();
      const stages: ObjectStorageStageResult = {
        connection: false,
        authentication: false,
        bucketAccess: false,
        read: false,
        write: false,
        delete: false,
      };

      try {
        await ensureEndpointValid("endpoint_validation");
      } catch (err) {
        const isDns = err instanceof ObjectStorageError && err.code === "dns_error";
        return {
          ok: false,
          status: isDns ? "unavailable" : "verification_failed",
          stages,
          failedStage: "connection",
          diagnostics:
            err instanceof ObjectStorageError
              ? (err.diagnostics ?? {
                  category: isDns ? "network" : "endpoint_config",
                  stage: "endpoint_validation",
                })
              : { category: "endpoint_config", stage: "endpoint_validation" },
          message: err instanceof Error ? err.message : "Endpoint validation failed.",
          errorCode: err instanceof ObjectStorageError ? err.code : "invalid_endpoint",
          checkedAt,
        };
      }

      if (!signer.isAvailable) {
        return {
          ok: false,
          status: "unavailable",
          stages,
          failedStage: "authentication",
          diagnostics: { category: "authentication", stage: "signing" },
          message: "S3 request signer is unavailable.",
          errorCode: "signer_unavailable",
          checkedAt,
        };
      }

      // Stage 1, 2 & 3: Real outbound request proves Connection (DNS + TCP + TLS + HTTP),
      // Authentication, and bucket-scoped access (never calls ListAllMyBuckets).
      try {
        const bucketRes = await this.checkBucketAccess(signal);
        stages.connection = true;

        if (!bucketRes.ok) {
          const mapped = mapHttpError(
            bucketRes.status,
            bucketRes.providerErrorCode,
            "Storage provider returned an unexpected error during bucket verification.",
            "bucket_access",
            { bucketLevel: true },
          );
          logSanitizedDiagnostic({
            provider: config.provider,
            endpoint: config.endpoint,
            region: config.region,
            forcePathStyle: config.forcePathStyle,
            stage: "bucket_access",
            method: "GET",
            httpStatus: bucketRes.status,
            providerErrorCode: bucketRes.providerErrorCode,
            errorCode: mapped.code,
            category: mapped.diagnostics?.category ?? "provider_error",
          });

          if (mapped.code === "bucket_not_found") {
            stages.authentication = true;
            return {
              ok: false,
              status: "verification_failed",
              stages,
              failedStage: "bucketAccess",
              diagnostics: mapped.diagnostics ?? null,
              message: mapped.message,
              errorCode: mapped.code,
              checkedAt,
            };
          }
          if (
            mapped.code === "authentication_failed" ||
            mapped.code === "permission_denied"
          ) {
            return {
              ok: false,
              status: "verification_failed",
              stages,
              failedStage: "authentication",
              diagnostics: mapped.diagnostics ?? null,
              message: mapped.message,
              errorCode: mapped.code,
              checkedAt,
            };
          }
          if (mapped.code === "unsupported_operation") {
            stages.authentication = true;
            return {
              ok: false,
              status: "verification_failed",
              stages,
              failedStage: "bucketAccess",
              diagnostics: mapped.diagnostics ?? null,
              message: mapped.message,
              errorCode: mapped.code,
              checkedAt,
            };
          }
          return {
            ok: false,
            status: "unavailable",
            stages,
            failedStage: "bucketAccess",
            diagnostics: mapped.diagnostics ?? null,
            message: mapped.message,
            errorCode: mapped.code,
            checkedAt,
          };
        }

        stages.authentication = true;
        stages.bucketAccess = true;
      } catch (err) {
        const storageErr = err instanceof ObjectStorageError ? err : null;
        const code = storageErr?.code ?? "network_error";
        const isAuth = code === "authentication_failed" || code === "signing_error";
        return {
          ok: false,
          status: isAuth ? "verification_failed" : "unavailable",
          stages,
          failedStage: isAuth ? "authentication" : "connection",
          diagnostics: storageErr?.diagnostics ?? {
            category: isAuth ? "authentication" : "network",
            stage: "bucket_access",
          },
          message:
            err instanceof Error
              ? err.message
              : "Could not reach the storage provider endpoint.",
          errorCode: code,
          checkedAt,
        };
      }

      // Stage 4, 5 & 6: Dedicated probe object write → read → delete cleanup.
      const probeKey = `_health/${randomUUID()}.webp`;
      const probeBytes = Buffer.from("RIFF\x14\x00\x00\x00WEBPVP8 \x08\x00\x00\x00\x00\x00\x00\x00");
      let wroteProbe = false;

      try {
        await this.uploadObject(probeKey, probeBytes, {
          contentType: "image/webp",
          signal,
          stage: "write_probe",
        });
        wroteProbe = true;
        stages.write = true;
      } catch (err) {
        const storageErr = err instanceof ObjectStorageError ? err : null;
        const code = storageErr?.code ?? "write_failed";
        return {
          ok: false,
          status:
            code === "network_error" || code === "dns_error" || code === "timeout"
              ? "unavailable"
              : "verification_failed",
          stages,
          failedStage: "write",
          diagnostics: storageErr?.diagnostics ?? {
            category: "provider_error",
            stage: "write_probe",
          },
          message:
            code === "permission_denied"
              ? "Bucket is reachable, but write permission is missing."
              : err instanceof Error
                ? err.message
                : "Write probe failed.",
          errorCode: code,
          checkedAt,
        };
      }

      try {
        const downloaded = await this.downloadObject(probeKey, signal, "read_probe");
        stages.read = downloaded.byteLength > 0;
        if (!stages.read) {
          if (wroteProbe) {
            await this.deleteObject(probeKey, signal, "delete_probe_cleanup").catch(() => undefined);
          }
          return {
            ok: false,
            status: "verification_failed",
            stages,
            failedStage: "read",
            diagnostics: { category: "provider_error", stage: "read_probe" },
            message: "Write succeeded, but read probe returned empty data.",
            errorCode: "read_failed",
            checkedAt,
          };
        }
      } catch (err) {
        // Still attempt cleanup of the probe object we created!
        if (wroteProbe) {
          await this.deleteObject(probeKey, signal, "delete_probe_cleanup").catch(() => undefined);
        }
        const storageErr = err instanceof ObjectStorageError ? err : null;
        const code = storageErr?.code ?? "read_failed";
        return {
          ok: false,
          status:
            code === "network_error" || code === "dns_error" || code === "timeout"
              ? "unavailable"
              : "verification_failed",
          stages,
          failedStage: "read",
          diagnostics: storageErr?.diagnostics ?? {
            category: "provider_error",
            stage: "read_probe",
          },
          message:
            code === "permission_denied"
              ? "Write succeeded, but read permission is missing."
              : err instanceof Error
                ? err.message
                : "Write succeeded, but read probe failed.",
          errorCode: code,
          checkedAt,
        };
      }

      try {
        stages.delete = await this.deleteObject(probeKey, signal, "delete_probe");
      } catch (err) {
        const storageErr = err instanceof ObjectStorageError ? err : null;
        const code = storageErr?.code ?? "delete_failed";
        return {
          ok: false,
          status:
            code === "network_error" || code === "dns_error" || code === "timeout"
              ? "unavailable"
              : "verification_failed",
          stages,
          failedStage: "delete",
          diagnostics: storageErr?.diagnostics ?? {
            category: "provider_error",
            stage: "delete_probe",
          },
          message:
            code === "permission_denied"
              ? "Write and read succeeded, but delete permission is missing (probe object could not be removed)."
              : err instanceof Error
                ? err.message
                : "Write and read succeeded, but delete probe failed.",
          errorCode: code,
          checkedAt,
        };
      }

      return {
        ok: stages.read && stages.write && stages.delete,
        status: stages.read && stages.write && stages.delete ? "connected" : "verification_failed",
        stages,
        failedStage: stages.read && stages.write && stages.delete ? null : "delete",
        diagnostics: null,
        message: "Connection, authentication, bucket access, read, write, and delete verified.",
        errorCode: null,
        checkedAt,
      };
    },
  };
}
