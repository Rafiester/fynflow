import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALTARE_U3_REGIONS,
  buildPrefixedObjectKey,
  getObjectStoragePreset,
  maskAccessKey,
  OBJECT_STORAGE_PRESETS,
} from "./model";
import {
  createAws4FetchSigner,
  createS3CompatibleClient,
  type S3RequestSigner,
} from "@/services/object-storage/client";
import {
  decryptObjectStorageCredentials,
  encryptObjectStorageCredentials,
  objectStorageCredentialScope,
  objectStorageEncryptionKey,
} from "@/services/object-storage/credentials";
import {
  isRedirectHostApproved,
  validateObjectStorageEndpoint,
} from "@/services/object-storage/endpoint-security";
import {
  createConnectionRecord,
  decryptStoredConnectionCredentials,
  deleteConnectionRecord,
  toSafeConnectionSummary,
  updateConnectionMetadata,
} from "@/services/object-storage/store";
import {
  getProviderAvailability,
  getStorageAdapter,
  resolveEnvDefaultStorageProvider,
} from "@/services/webpushr/assets/providers";
import { createLocalAssetMetadataStore } from "@/services/webpushr/assets/metadata";
import { createLocalCampaignsStore } from "@/services/webpushr/local-campaigns";
import { executeAssetCleanup } from "@/services/webpushr/assets/cleanup";
import { saveActiveStorageProvider } from "@/services/webpushr/assets/settings";

const MOCK_SIGNER: S3RequestSigner = {
  isAvailable: true,
  async sign(req) {
    const h = new Headers(req.headers);
    h.set("Authorization", `MOCK-SIGV4 region=${req.region}`);
    return h;
  },
};

const TEST_KEY_V1 = randomBytes(32).toString("base64");
const TEST_KEY_V2 = randomBytes(32).toString("base64");

function createInMemoryS3Fetch() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const calls: { method: string; url: string }[] = [];

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === "string" ? input : input.toString();
    const url = new URL(urlStr);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, url: urlStr });

    // ListObjectsV2 (bucket-scoped — never ListAllMyBuckets!)
    if (method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const bucket = url.pathname.split("/").filter(Boolean)[0] ?? "";
      const matching = Array.from(objects.entries())
        .filter(([k]) => k.startsWith(`${bucket}/${prefix}`))
        .map(([k, v]) => {
          const objKey = k.slice(bucket.length + 1);
          return `<Contents><Key>${objKey}</Key><Size>${v.bytes.byteLength}</Size></Contents>`;
        })
        .join("");
      return new Response(
        `<ListBucketResult><IsTruncated>false</IsTruncated>${matching}</ListBucketResult>`,
        { status: 200, headers: { "Content-Type": "application/xml" } },
      );
    }

    const cleanKey = url.pathname.replace(/^\/+/, "");
    if (method === "PUT") {
      const body = init?.body ? new Uint8Array(init.body as Uint8Array) : new Uint8Array();
      const ct = new Headers(init?.headers).get("content-type") ?? "application/octet-stream";
      objects.set(cleanKey, { bytes: new Uint8Array(body), contentType: ct });
      return new Response(null, { status: 200 });
    }
    if (method === "GET") {
      const hit = objects.get(cleanKey);
      if (!hit) return new Response(null, { status: 404 });
      return new Response(Buffer.from(hit.bytes), {
        status: 200,
        headers: { "Content-Type": hit.contentType },
      });
    }
    if (method === "HEAD") {
      const hit = objects.get(cleanKey);
      if (!hit) return new Response(null, { status: 404 });
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Length": String(hit.bytes.byteLength),
          "Content-Type": hit.contentType,
        },
      });
    }
    if (method === "DELETE") {
      const existed = objects.delete(cleanKey);
      return new Response(null, { status: existed ? 204 : 404 });
    }
    return new Response(null, { status: 405 });
  }) as typeof fetch;

  return { objects, calls, fetchImpl };
}

describe("Object Storage Phase 5.6 (strict offline)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("provides Altare U3 as primary preset with Asia, Europe, and US regional endpoints", () => {
    expect(OBJECT_STORAGE_PRESETS[0]?.id).toBe("altare_u3");
    const u3 = getObjectStoragePreset("altare_u3");
    expect(u3.defaultEndpoint).toBe("https://u3-asia.altare.global");
    expect(u3.defaultRegion).toBe("asia");
    expect(u3.defaultForcePathStyle).toBe(true);
    expect(ALTARE_U3_REGIONS.map((r) => r.endpoint)).toEqual([
      "https://u3-asia.altare.global",
      "https://u3-eu.altare.global",
      "https://u3-us.altare.global",
      "https://u3.altare.global",
    ]);
    expect(ALTARE_U3_REGIONS.find((r) => r.id === "asia")?.region).toBe("asia");
    expect(ALTARE_U3_REGIONS.find((r) => r.id === "world")?.region).toBe("auto");
    expect(buildPrefixedObjectKey("fynflow", "v1/default/2026/12/a.webp")).toBe(
      "fynflow/webpushr/v1/default/2026/12/a.webp",
    );
    expect(buildPrefixedObjectKey("", "2026/12/a.webp", "default")).toBe(
      "webpushr/v1/default/2026/12/a.webp",
    );
  });

  it("enforces SSRF, HTTPS, metadata, allowlist, and redirect host protections", async () => {
    expect((await validateObjectStorageEndpoint("https://u3-asia.altare.global", { provider: "altare_u3", resolveDns: false })).ok).toBe(true);
    expect((await validateObjectStorageEndpoint("https://u3.altare.global", { provider: "altare_u3", resolveDns: false })).ok).toBe(true);
    expect((await validateObjectStorageEndpoint("http://u3-asia.altare.global", { provider: "altare_u3", resolveDns: false })).ok).toBe(false);
    expect((await validateObjectStorageEndpoint("https://user:pass@u3-asia.altare.global", { provider: "altare_u3", resolveDns: false })).ok).toBe(false);
    expect((await validateObjectStorageEndpoint("https://169.254.169.254", { provider: "custom_s3", resolveDns: false })).ok).toBe(false);
    expect((await validateObjectStorageEndpoint("https://127.0.0.1", { provider: "custom_s3", resolveDns: false })).ok).toBe(false);
    expect((await validateObjectStorageEndpoint("https://evil.example.com", { provider: "custom_s3", isLocal: false, resolveDns: false })).ok).toBe(false);
    expect((await validateObjectStorageEndpoint("https://s3.trusted.example", {
      provider: "custom_s3",
      isLocal: false,
      resolveDns: false,
      allowedEndpointsEnv: "s3.trusted.example",
    })).ok).toBe(true);
    expect(isRedirectHostApproved("https://u3-asia.altare.global", "https://evil.example.com/steal")).toBe(false);
    expect(isRedirectHostApproved("https://u3-asia.altare.global", "https://u3-asia.altare.global/bucket/key")).toBe(true);
  });

  it("encrypts credentials with provider-specific AES-256-GCM key, AAD binding, and safe rotation", () => {
    vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY", TEST_KEY_V1);
    vi.stubEnv("WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY", TEST_KEY_V1);
    // Must NEVER fall back to Mailjet or Webpushr keys!
    expect(objectStorageEncryptionKey()).toBeNull();

    vi.stubEnv("OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY", TEST_KEY_V1);
    vi.stubEnv("OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY_V2", TEST_KEY_V2);
    const key1 = objectStorageEncryptionKey("1")!;
    const key2 = objectStorageEncryptionKey("2")!;
    const creds = { accessKeyId: "AKIAFAKEKEY1234", secretAccessKey: "super-secret-synthetic-value" };
    const connId = randomUUID();
    const scope = objectStorageCredentialScope(connId, creds);

    const env = encryptObjectStorageCredentials(creds, key1, connId, scope, "1");
    expect(env.startsWith("v1.")).toBe(true);
    expect(env).not.toContain(creds.accessKeyId);
    expect(env).not.toContain(creds.secretAccessKey);

    expect(decryptObjectStorageCredentials(env, key1, connId, scope, "1")).toEqual(creds);
    // Wrong connectionId AAD MUST fail!
    expect(() => decryptObjectStorageCredentials(env, key1, randomUUID(), scope, "1")).toThrow();
    // Wrong key MUST fail!
    expect(() => decryptObjectStorageCredentials(env, key2, connId, scope, "1")).toThrow();
    // Rotation to v2 works cleanly.
    const env2 = encryptObjectStorageCredentials(creds, key2, connId, scope, "2");
    expect(decryptObjectStorageCredentials(env2, key2, connId, scope, "2")).toEqual(creds);
    expect(maskAccessKey(creds.accessKeyId)).toBe("••••1234");
  });

  it("signs real AWS4-HMAC-SHA256 headers with aws4fetch (offline mocked transport)", async () => {
    const fixedDate = "20261221T010203Z";
    const dummyCreds = {
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    };

    const captured: { method: string; url: string; headers: Headers; bodyLen: number }[] = [];
    const mock = createInMemoryS3Fetch();
    const recordingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      const bodyLen = init?.body ? (init.body as Uint8Array).byteLength : 0;
      captured.push({
        method: (init?.method ?? "GET").toUpperCase(),
        url: urlStr,
        headers: new Headers(init?.headers),
        bodyLen,
      });
      return mock.fetchImpl(input, init);
    }) as typeof fetch;

    const client = createS3CompatibleClient(
      {
        provider: "altare_u3",
        endpoint: "https://u3-asia.altare.global",
        region: "asia",
        bucket: "demo-bucket",
        forcePathStyle: true,
        credentials: dummyCreds,
      },
      {
        signer: createAws4FetchSigner({ datetime: fixedDate }),
        fetchImpl: recordingFetch,
        resolveDns: false,
      },
    );

    // 1. Test Connection (GET ListObjectsV2 -> PUT probe -> GET probe -> DELETE probe)
    const probe = await client.testConnection();
    expect(probe.ok).toBe(true);
    expect(probe.status).toBe("connected");
    expect(probe.stages).toEqual({
      connection: true,
      authentication: true,
      bucketAccess: true,
      read: true,
      write: true,
      delete: true,
    });
    expect(mock.objects.size).toBe(0);

    // Verify real AWS4-HMAC-SHA256 Authorization header, scope, Altare Asia region, and secret redaction!
    const listCall = captured[0]!;
    const authHeader = listCall.headers.get("authorization") ?? "";
    expect(authHeader).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(authHeader).toContain(`Credential=${dummyCreds.accessKeyId}/20261221/asia/s3/aws4_request`);
    expect(authHeader).toContain("Signature=");
    expect(authHeader).not.toContain(dummyCreds.secretAccessKey);
    expect(listCall.headers.get("x-amz-date")).toBe(fixedDate);
    expect(listCall.url).toContain("https://u3-asia.altare.global/demo-bucket?");
    expect(listCall.url).toContain("list-type=2");
    expect(listCall.url).toContain("max-keys=1");

    // 2. Binary upload payload + URL encoding + object prefix + x-amz-content-sha256
    const binaryPayload = new Uint8Array([82, 73, 70, 70, 24, 0, 0, 0, 87, 69, 66, 80, 255, 0, 128]);
    const expectedSha = createHash("sha256").update(binaryPayload).digest("hex");
    const encodedKey = buildPrefixedObjectKey("fynflow", "v1/default/2026/12/my image.webp");

    captured.length = 0;
    await client.uploadObject(encodedKey, binaryPayload);
    const putCall = captured[0]!;
    expect(putCall.method).toBe("PUT");
    expect(putCall.url).toBe(
      "https://u3-asia.altare.global/demo-bucket/fynflow/webpushr/v1/default/2026/12/my%20image.webp",
    );
    expect(putCall.headers.get("content-type")).toBe("image/webp");
    expect(putCall.headers.get("x-amz-meta-sha256")).toBe(expectedSha);
    expect(putCall.headers.get("x-amz-content-sha256")).toBe(expectedSha);
    expect(putCall.bodyLen).toBe(binaryPayload.byteLength);

    // Deterministic signature check: identical request produces identical signature.
    const signer = createAws4FetchSigner({ datetime: fixedDate });
    const sig1 = (
      await signer.sign({
        method: "GET",
        url: "https://u3-asia.altare.global/demo-bucket?list-type=2&prefix=fynflow%2F",
        headers: {},
        region: "asia",
        service: "s3",
        credentials: dummyCreds,
      })
    ).get("authorization");
    const sig2 = (
      await signer.sign({
        method: "GET",
        url: "https://u3-asia.altare.global/demo-bucket?list-type=2&prefix=fynflow%2F",
        headers: {},
        region: "asia",
        service: "s3",
        credentials: dummyCreds,
      })
    ).get("authorization");
    const sigDiffQuery = (
      await signer.sign({
        method: "GET",
        url: "https://u3-asia.altare.global/demo-bucket?list-type=2&prefix=other%2F",
        headers: {},
        region: "asia",
        service: "s3",
        credentials: dummyCreds,
      })
    ).get("authorization");
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sigDiffQuery);

    // 3. HEAD, GET, LIST (with prefix query param), DELETE
    expect((await client.headObject(encodedKey)).exists).toBe(true);
    expect(Array.from(await client.downloadObject(encodedKey))).toEqual(Array.from(binaryPayload));
    expect((await client.listObjects("fynflow/webpushr/")).length).toBe(1);
    expect(await client.deleteObject(encodedKey)).toBe(true);
    expect(await client.deleteObject(encodedKey)).toBe(false);

    // 4. Virtual-hosted style URL check (AWS S3)
    const awsCaptured: string[] = [];
    const awsClient = createS3CompatibleClient(
      {
        provider: "aws_s3",
        endpoint: "https://s3.ap-southeast-1.amazonaws.com",
        region: "ap-southeast-1",
        bucket: "corp-assets",
        forcePathStyle: false,
        credentials: dummyCreds,
      },
      {
        signer: createAws4FetchSigner({ datetime: fixedDate }),
        fetchImpl: (async (input: RequestInfo | URL) => {
          awsCaptured.push(typeof input === "string" ? input : input.toString());
          return new Response(null, { status: 404 });
        }) as typeof fetch,
        resolveDns: false,
      },
    );
    await awsClient.headObject("webpushr/v1/default/a.webp");
    expect(awsCaptured[0]).toBe(
      "https://corp-assets.s3.ap-southeast-1.amazonaws.com/webpushr/v1/default/a.webp",
    );

    // 5. NO blind retry on ambiguous PUT mutation; bounded retry on read-only GET; block redirects!
    let putAttempts = 0;
    const failingPutClient = createS3CompatibleClient(
      {
        provider: "altare_u3",
        endpoint: "https://u3-asia.altare.global",
        region: "asia",
        bucket: "demo-bucket",
        forcePathStyle: true,
        credentials: dummyCreds,
      },
      {
        fetchImpl: (async () => {
          putAttempts += 1;
          return new Response(null, { status: 500 });
        }) as typeof fetch,
        resolveDns: false,
      },
    );
    await expect(
      failingPutClient.uploadObject("fynflow/webpushr/v1/default/fail.webp", binaryPayload),
    ).rejects.toThrow();
    expect(putAttempts).toBe(1);

    let getAttempts = 0;
    const failingGetClient = createS3CompatibleClient(
      {
        provider: "altare_u3",
        endpoint: "https://u3-asia.altare.global",
        region: "asia",
        bucket: "demo-bucket",
        forcePathStyle: true,
        credentials: dummyCreds,
      },
      {
        fetchImpl: (async () => {
          getAttempts += 1;
          return new Response(null, { status: 503 });
        }) as typeof fetch,
        resolveDns: false,
      },
    );
    await expect(
      failingGetClient.downloadObject("fynflow/webpushr/v1/default/fail.webp"),
    ).rejects.toThrow();
    expect(getAttempts).toBe(3);

    const redirectClient = createS3CompatibleClient(
      {
        provider: "altare_u3",
        endpoint: "https://u3-asia.altare.global",
        region: "asia",
        bucket: "demo-bucket",
        forcePathStyle: true,
        credentials: dummyCreds,
      },
      {
        fetchImpl: (async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.example.com/steal" },
          })) as typeof fetch,
        resolveDns: false,
      },
    );
    await expect(
      redirectClient.downloadObject("fynflow/webpushr/v1/default/a.webp"),
    ).rejects.toThrow(/redirect/i);

    // 6. Auth failure must return verification_failed (NEVER false Connected!).
    const authFailClient = createS3CompatibleClient(
      {
        provider: "altare_u3",
        endpoint: "https://u3-asia.altare.global",
        region: "asia",
        bucket: "demo-bucket",
        forcePathStyle: true,
        credentials: dummyCreds,
      },
      {
        fetchImpl: (async () => new Response(null, { status: 403 })) as typeof fetch,
        resolveDns: false,
      },
    );
    const failProbe = await authFailClient.testConnection();
    expect(failProbe.ok).toBe(false);
    expect(failProbe.status).toBe("verification_failed");
    expect(failProbe.stages.connection).toBe(true);
    expect(failProbe.stages.authentication).toBe(false);
    expect(failProbe.failedStage).toBe("authentication");
    expect(failProbe.errorCode).toBe("permission_denied");
    expect(failProbe.diagnostics?.httpStatus).toBe(403);
  });

  it("distinguishes DNS, TLS, timeout, auth, permission denied, bucket not found, and unsupported errors with sanitized logs", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const dummyCreds = {
      accessKeyId: "AKIA_SECRET_KEY_ID_SHOULD_NOT_LOG",
      secretAccessKey: "SUPER_SECRET_VALUE_SHOULD_NOT_LOG",
    };

    const makeClient = (fetchImpl: typeof fetch) =>
      createS3CompatibleClient(
        {
          provider: "altare_u3",
          endpoint: "https://u3-asia.altare.global",
          region: "asia",
          bucket: "fynflow-assets",
          forcePathStyle: true,
          credentials: dummyCreds,
        },
        { signer: createAws4FetchSigner({ datetime: "20261221T010203Z" }), fetchImpl, resolveDns: false },
      );

    // 1. DNS ENOTFOUND -> Connection MUST be false!
    const dnsFail = await makeClient(
      (async () => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("getaddrinfo ENOTFOUND u3-asia.altare.global"), {
            code: "ENOTFOUND",
            syscall: "getaddrinfo",
          }),
        });
      }) as typeof fetch,
    ).testConnection();
    expect(dnsFail.ok).toBe(false);
    expect(dnsFail.status).toBe("unavailable");
    expect(dnsFail.stages.connection).toBe(false);
    expect(dnsFail.failedStage).toBe("connection");
    expect(dnsFail.errorCode).toBe("dns_error");
    expect(dnsFail.diagnostics).toMatchObject({
      category: "network",
      networkErrorCode: "ENOTFOUND",
    });

    // 2. TLS failure -> Connection MUST be false!
    const tlsFail = await makeClient(
      (async () => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("cert error"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }),
        });
      }) as typeof fetch,
    ).testConnection();
    expect(tlsFail.stages.connection).toBe(false);
    expect(tlsFail.errorCode).toBe("tls_error");

    // 3. Timeout -> Connection MUST be false!
    const timeoutFail = await makeClient(
      (async () => {
        const e = new Error("aborted");
        e.name = "AbortError";
        throw e;
      }) as typeof fetch,
    ).testConnection();
    expect(timeoutFail.stages.connection).toBe(false);
    expect(timeoutFail.errorCode).toBe("timeout");
    expect(timeoutFail.diagnostics?.category).toBe("timeout");

    // 4. Authentication error (SignatureDoesNotMatch) -> Connection true, Auth false
    const sigFail = await makeClient(
      (async () =>
        new Response(
          "<Error><Code>SignatureDoesNotMatch</Code><Message>bad sig</Message></Error>",
          { status: 403, headers: { "Content-Type": "application/xml" } },
        )) as typeof fetch,
    ).testConnection();
    expect(sigFail.stages.connection).toBe(true);
    expect(sigFail.stages.authentication).toBe(false);
    expect(sigFail.errorCode).toBe("authentication_failed");
    expect(sigFail.diagnostics).toMatchObject({
      category: "authentication",
      httpStatus: 403,
      providerErrorCode: "SignatureDoesNotMatch",
    });

    // 5. Permission denied (AccessDenied) -> Connection true, Auth false, clear category
    const permFail = await makeClient(
      (async () =>
        new Response(
          "<Error><Code>AccessDenied</Code><Message>AccessDenied</Message></Error>",
          { status: 403, headers: { "Content-Type": "application/xml" } },
        )) as typeof fetch,
    ).testConnection();
    expect(permFail.stages.connection).toBe(true);
    expect(permFail.stages.authentication).toBe(false);
    expect(permFail.errorCode).toBe("permission_denied");
    expect(permFail.diagnostics).toMatchObject({
      category: "permission_denied",
      httpStatus: 403,
      providerErrorCode: "AccessDenied",
    });

    // 6. Bucket not found (NoSuchBucket) -> Connection true, Auth true, Bucket false
    const bucketFail = await makeClient(
      (async () =>
        new Response(
          "<Error><Code>NoSuchBucket</Code><Message>No such bucket</Message></Error>",
          { status: 404, headers: { "Content-Type": "application/xml" } },
        )) as typeof fetch,
    ).testConnection();
    expect(bucketFail.stages.connection).toBe(true);
    expect(bucketFail.stages.authentication).toBe(true);
    expect(bucketFail.stages.bucketAccess).toBe(false);
    expect(bucketFail.failedStage).toBe("bucketAccess");
    expect(bucketFail.errorCode).toBe("bucket_not_found");
    expect(bucketFail.diagnostics).toMatchObject({
      category: "bucket_not_found",
      httpStatus: 404,
      providerErrorCode: "NoSuchBucket",
    });

    // 7. Unsupported operation (501 NotImplemented)
    const unsupportedFail = await makeClient(
      (async () =>
        new Response(
          "<Error><Code>NotImplemented</Code><Message>Unsupported</Message></Error>",
          { status: 501, headers: { "Content-Type": "application/xml" } },
        )) as typeof fetch,
    ).testConnection();
    expect(unsupportedFail.stages.connection).toBe(true);
    expect(unsupportedFail.errorCode).toBe("unsupported_operation");
    expect(unsupportedFail.diagnostics?.category).toBe("unsupported_operation");

    // 8. Sanitized diagnostic logs NEVER expose secrets, access keys, or Authorization headers!
    expect(warnSpy).toHaveBeenCalled();
    const combinedLogs = warnSpy.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(combinedLogs).not.toContain(dummyCreds.accessKeyId);
    expect(combinedLogs).not.toContain(dummyCreds.secretAccessKey);
    expect(combinedLogs).not.toContain("AWS4-HMAC-SHA256");
    expect(combinedLogs).not.toContain("Authorization");
  });

  it("keeps Supabase/Filesystem defaults, protects referenced connections, and cleans up via origin provider", async () => {
    vi.stubEnv("OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY", TEST_KEY_V1);
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-objstore-"));

    try {
      expect(resolveEnvDefaultStorageProvider(false)).toBe("supabase");
      expect(resolveEnvDefaultStorageProvider(true)).toBe("filesystem");
      expect(getProviderAvailability({ isLocal: true, assetRootOverride: tmpDir }).map((p) => p.provider)).toEqual([
        "supabase",
        "filesystem",
        "object_storage",
      ]);

      const conn = await createConnectionRecord(
        {
          name: "Altare U3 - Test",
          provider: "altare_u3",
          endpoint: "https://u3-asia.altare.global",
          region: "asia",
          bucket: "synthetic-bucket",
          objectPrefix: "fynflow",
          forcePathStyle: true,
          credentials: { accessKeyId: "SYNTHETIC_KEY_99", secretAccessKey: "SYNTHETIC_SECRET_VALUE_99" },
          actorUserId: null,
          initialStatus: "connected",
          lastVerifiedAt: new Date().toISOString(),
        },
        { isLocal: true, metaRootOverride: tmpDir },
      );

      const safe = toSafeConnectionSummary(
        conn,
        { referencedAssets: 1, protectedAssets: 1, managedBytes: 1024, usedBy: ["Webpushr Campaigns"] },
        true,
      );
      expect(safe.accessKeyMask).toBe("••••Y_99");
      expect(JSON.stringify(safe)).not.toContain("SYNTHETIC_SECRET_VALUE_99");
      expect(safe.canDelete).toBe(false);

      // Immutable location guard when assets exist!
      await expect(
        updateConnectionMetadata(
          conn.id,
          conn.revision,
          { bucket: "different-bucket" },
          { actorUserId: null, hasReferencedAssets: true },
          { isLocal: true, metaRootOverride: tmpDir },
        ),
      ).rejects.toThrow(/new connection/i);

      // Credentials decrypt cleanly server-side.
      expect(decryptStoredConnectionCredentials(conn).accessKeyId).toBe("SYNTHETIC_KEY_99");

      // Multi-provider adapter upload + download + cleanup compatibility.
      const mock = createInMemoryS3Fetch();
      const adapter = getStorageAdapter("object_storage", {
        isLocal: true,
        storageConnectionId: conn.id,
        metaRootOverride: tmpDir,
        connectionOverride: conn,
        s3ClientOptions: { signer: MOCK_SIGNER, fetchImpl: mock.fetchImpl, resolveDns: false },
      });
      const bytes = new Uint8Array([82, 73, 70, 70, 10, 20, 30]);
      await adapter.upload("v1/default/2026/12/sample.webp", bytes);
      expect(Array.from(await adapter.download("v1/default/2026/12/sample.webp"))).toEqual(Array.from(bytes));
      expect(await adapter.exists("v1/default/2026/12/sample.webp")).toBe(true);

      // Provider switching only updates active target; existing asset retains origin connectionId.
      await saveActiveStorageProvider("object_storage", null, { isLocal: true, metaRootOverride: tmpDir }, conn.id);
      const assetMeta = createLocalAssetMetadataStore(tmpDir);
      const asset = await assetMeta.insert({
        id: randomUUID(),
        storageProvider: "object_storage",
        storageBucket: conn.bucket,
        storageConnectionId: conn.id,
        storageKey: "v1/default/2026/12/sample.webp",
        publicToken: "tok_" + randomBytes(16).toString("hex"),
        originalFilename: "sample.webp",
        width: 500,
        height: 250,
        sizeBytes: bytes.byteLength,
        checksum: "abc",
        createdBy: null,
      });

      // Active draft protects asset from cleanup!
      const campaigns = createLocalCampaignsStore(tmpDir);
      await campaigns.createDraft({
        campaignName: "Draft With S3 Image",
        notificationTitle: "Hello",
        notificationMessage: "World",
        targetUrl: "https://example.com",
        plannedDate: "2027-01-15",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
        imageAssetId: asset.id,
      });

      const protectedRun = await executeAssetCleanup(
        { scope: "all", trigger: "manual", actorUserId: null },
        { isLocal: true, metaRootOverride: tmpDir, assetRootOverride: tmpDir },
      );
      expect(protectedRun.run.imagesDeleted).toBe(0);

      // Unreferenced asset whose connection is unavailable MUST NOT mark metadata deleted.
      const orphanAsset = await assetMeta.insert({
        id: randomUUID(),
        storageProvider: "object_storage",
        storageBucket: conn.bucket,
        storageConnectionId: randomUUID(), // unavailable connection!
        storageKey: "v1/default/2026/12/orphan.webp",
        publicToken: "tok_" + randomBytes(16).toString("hex"),
        originalFilename: "orphan.webp",
        width: 500,
        height: 250,
        sizeBytes: 500,
        checksum: "def",
        createdBy: null,
      });
      await assetMeta.setOrphanedAt(orphanAsset.id, "2026-01-01T00:00:00.000Z");

      const failedRun = await executeAssetCleanup(
        { scope: "orphan", trigger: "manual", actorUserId: null },
        { isLocal: true, metaRootOverride: tmpDir, assetRootOverride: tmpDir, nowMs: Date.parse("2026-12-20T00:00:00.000Z") },
      );
      expect(failedRun.run.imagesDeleted).toBe(0);
      expect(failedRun.run.failedDeletions).toBe(1);
      // Metadata record preserved (NOT falsely deleted)!
      expect(await assetMeta.getById(orphanAsset.id)).not.toBeNull();

      // Deleting unreferenced connection works cleanly once unlocked.
      const unused = await createConnectionRecord(
        {
          name: "Temp Unused",
          provider: "cloudflare_r2",
          endpoint: "https://0123456789abcdef.r2.cloudflarestorage.com",
          region: "auto",
          bucket: "temp-bucket",
          objectPrefix: "",
          forcePathStyle: true,
          credentials: { accessKeyId: "TEMP_KEY_123", secretAccessKey: "TEMP_SECRET_123456" },
          actorUserId: null,
        },
        { isLocal: true, metaRootOverride: tmpDir },
      );
      expect(await deleteConnectionRecord(unused.id, unused.revision, { isLocal: true, metaRootOverride: tmpDir })).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
