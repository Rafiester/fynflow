import { createHash, randomUUID } from "node:crypto";
import { AwsClient } from "aws4fetch";
import type {
  ObjectStorageCredentials,
  ObjectStorageProvider,
  ObjectStorageStageResult,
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

function mapHttpError(status: number, fallback: string): ObjectStorageError {
  if (status === 401 || status === 403) {
    return new ObjectStorageError(
      "Storage authentication or bucket permission denied.",
      403,
      "access_denied",
    );
  }
  if (status === 404) {
    return new ObjectStorageError("Requested storage object or bucket was not found.", 404, "not_found");
  }
  if (status === 429) {
    return new ObjectStorageError("Storage provider rate limit reached. Try again later.", 429, "rate_limited");
  }
  if (status >= 500) {
    return new ObjectStorageError("Storage provider is temporarily unavailable.", 502, "provider_unavailable");
  }
  return new ObjectStorageError(fallback, 502, "provider_error");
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

  async function ensureEndpointValid() {
    const check = await validateObjectStorageEndpoint(config.endpoint, {
      provider: config.provider,
      isLocal: opts.isLocal,
      resolveDns: opts.resolveDns,
      allowedEndpointsEnv: opts.allowedEndpointsEnv,
      allowPrivateEndpoints: opts.allowPrivateEndpoints,
    });
    if (!check.ok || !check.normalizedOrigin) {
      throw new ObjectStorageError(
        check.error ?? "Invalid Object Storage endpoint.",
        400,
        check.errorCode ?? "invalid_endpoint",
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
    } = {},
  ): Promise<Response> {
    await ensureEndpointValid();
    if (!signer.isAvailable) {
      throw new ObjectStorageError(
        "S3 request signer is unavailable.",
        503,
        "signer_unavailable",
      );
    }

    const { url, origin } = buildObjectUrl(config, key, extra.query);
    const unsignedHeaders: Record<string, string> = {
      ...(extra.headers ?? {}),
    };

    const isReadOnly = method === "GET" || method === "HEAD";
    const maxAttempts = isReadOnly && extra.retryReadOnly !== false ? 1 + MAX_READ_RETRIES : 1;

    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onExternalAbort = () => controller.abort();
      extra.signal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        const signedHeaders = await signer.sign({
          method,
          url,
          headers: unsignedHeaders,
          body: extra.body,
          region: config.region,
          service: "s3",
          credentials: config.credentials,
        });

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
          if (!isRedirectHostApproved(origin, location)) {
            throw new ObjectStorageError(
              "Storage provider attempted an unapproved redirect.",
              502,
              "blocked_redirect",
            );
          }
          throw new ObjectStorageError(
            "Storage provider returned an unexpected redirect response.",
            502,
            "provider_error",
          );
        }

        if (isReadOnly && res.status >= 500 && attempt + 1 < maxAttempts) {
          continue;
        }
        return res;
      } catch (err) {
        if (err instanceof ObjectStorageError) throw err;
        lastErr = err;
        if (!isReadOnly || attempt + 1 >= maxAttempts) {
          if (err instanceof Error && err.name === "AbortError") {
            throw new ObjectStorageError("Storage request timed out.", 504, "timeout");
          }
          throw new ObjectStorageError(
            "Could not reach the storage provider endpoint.",
            502,
            "network_error",
          );
        }
      } finally {
        clearTimeout(timer);
        extra.signal?.removeEventListener("abort", onExternalAbort);
      }
    }
    throw lastErr instanceof Error
      ? new ObjectStorageError(lastErr.message, 502, "network_error")
      : new ObjectStorageError("Storage request failed.", 502, "network_error");
  }

  return {
    async uploadObject(
      key: string,
      bytes: Uint8Array,
      optsPut: { contentType?: string; signal?: AbortSignal } = {},
    ): Promise<{ checksum: string }> {
      const checksum = createHash("sha256").update(bytes).digest("hex");
      const res = await sendSigned("PUT", key, {
        body: bytes,
        signal: optsPut.signal,
        retryReadOnly: false,
        headers: {
          "Content-Type": optsPut.contentType ?? "image/webp",
          "Content-Length": String(bytes.byteLength),
          "x-amz-content-sha256": checksum,
          "x-amz-meta-sha256": checksum,
        },
      });
      if (!res.ok) {
        throw mapHttpError(res.status, "Failed to upload object to storage.");
      }
      return { checksum };
    },

    async downloadObject(key: string, signal?: AbortSignal): Promise<Uint8Array> {
      const res = await sendSigned("GET", key, { signal });
      if (!res.ok) {
        throw mapHttpError(res.status, "Failed to download object from storage.");
      }
      const arr = await res.arrayBuffer();
      return new Uint8Array(arr);
    },

    async headObject(
      key: string,
      signal?: AbortSignal,
    ): Promise<{ exists: boolean; sizeBytes: number; contentType: string | null }> {
      const res = await sendSigned("HEAD", key, { signal });
      if (res.status === 404) {
        return { exists: false, sizeBytes: 0, contentType: null };
      }
      if (!res.ok) {
        throw mapHttpError(res.status, "Failed to inspect storage object.");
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
    async deleteObject(key: string, signal?: AbortSignal): Promise<boolean> {
      const res = await sendSigned("DELETE", key, {
        signal,
        retryReadOnly: false,
      });
      if (res.status === 404) return false;
      if (!res.ok) {
        throw mapHttpError(res.status, "Failed to delete object from storage.");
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
        });
        if (!res.ok) {
          throw mapHttpError(res.status, "Failed to list objects in storage bucket.");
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
    async checkBucketAccess(signal?: AbortSignal): Promise<{ ok: boolean; status: number }> {
      const res = await sendSigned("GET", undefined, {
        query: { "list-type": "2", "max-keys": "1" },
        signal,
      });
      return { ok: res.ok, status: res.status };
    },

    /**
     * Multi-stage Test Connection using a dedicated temporary probe object:
     *   `_health/<random-uuid>.webp`
     * Only deletes the probe created by this exact run.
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
        await ensureEndpointValid();
        stages.connection = true;
      } catch (err) {
        return {
          ok: false,
          status: "verification_failed",
          stages,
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
          message: "S3 request signer is unavailable.",
          errorCode: "signer_unavailable",
          checkedAt,
        };
      }

      // Stage 2 & 3: Authentication & bucket-scoped access (never calls ListAllMyBuckets).
      try {
        const bucketRes = await this.checkBucketAccess(signal);
        if (bucketRes.status === 401 || bucketRes.status === 403) {
          return {
            ok: false,
            status: "verification_failed",
            stages,
            message: "Authentication failed or access key lacks permission for this bucket.",
            errorCode: "access_denied",
            checkedAt,
          };
        }
        if (bucketRes.status === 404) {
          stages.authentication = true;
          return {
            ok: false,
            status: "verification_failed",
            stages,
            message: "Connected, but the specified bucket was not found.",
            errorCode: "bucket_not_found",
            checkedAt,
          };
        }
        if (!bucketRes.ok) {
          return {
            ok: false,
            status: "unavailable",
            stages,
            message: "Storage provider returned an unexpected error during bucket verification.",
            errorCode: "provider_unavailable",
            checkedAt,
          };
        }
        stages.authentication = true;
        stages.bucketAccess = true;
      } catch (err) {
        return {
          ok: false,
          status: err instanceof ObjectStorageError && err.code === "access_denied"
            ? "verification_failed"
            : "unavailable",
          stages,
          message: err instanceof Error ? err.message : "Could not reach storage provider.",
          errorCode: err instanceof ObjectStorageError ? err.code : "network_error",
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
        });
        wroteProbe = true;
        stages.write = true;
      } catch (err) {
        return {
          ok: false,
          status: "verification_failed",
          stages,
          message:
            err instanceof ObjectStorageError && err.code === "access_denied"
              ? "Bucket is reachable, but write permission is missing."
              : err instanceof Error
                ? err.message
                : "Write probe failed.",
          errorCode: err instanceof ObjectStorageError ? err.code : "write_failed",
          checkedAt,
        };
      }

      try {
        const downloaded = await this.downloadObject(probeKey, signal);
        stages.read = downloaded.byteLength > 0;
      } catch (err) {
        // Still attempt cleanup of the probe object we created!
        if (wroteProbe) {
          await this.deleteObject(probeKey, signal).catch(() => undefined);
        }
        return {
          ok: false,
          status: "verification_failed",
          stages,
          message:
            err instanceof ObjectStorageError && err.code === "access_denied"
              ? "Write succeeded, but read permission is missing."
              : "Write succeeded, but read probe failed.",
          errorCode: "read_failed",
          checkedAt,
        };
      }

      try {
        stages.delete = await this.deleteObject(probeKey, signal);
      } catch {
        return {
          ok: false,
          status: "verification_failed",
          stages,
          message: "Write and read succeeded, but delete permission is missing (probe object could not be removed).",
          errorCode: "delete_failed",
          checkedAt,
        };
      }

      return {
        ok: stages.read && stages.write && stages.delete,
        status: stages.read && stages.write && stages.delete ? "connected" : "verification_failed",
        stages,
        message: "Connection, authentication, bucket access, read, write, and delete verified.",
        errorCode: null,
        checkedAt,
      };
    },
  };
}
