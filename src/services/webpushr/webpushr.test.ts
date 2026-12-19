import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  normalizeWebsiteOrigin,
  webpushrWebsiteUrlSchema,
} from "@/features/webpushr/model";
import {
  resetWebpushrRateLimitForTests,
  WebpushrClient,
} from "./client";
import {
  decryptWebpushrCredentials,
  encryptWebpushrCredentials,
  webpushrCredentialScope,
  webpushrEncryptionKey,
} from "./credentials";
import { createLocalWebpushrStore } from "./local-credentials";

const dummyCreds = {
  apiKey: "dummy-webpushr-key-12345",
  authToken: "dummy-webpushr-token-67890",
};

beforeEach(() => {
  resetWebpushrRateLimitForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("WebpushrClient", () => {
  it("verifies authentication against the official endpoint with exact headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: "success", description: "You are authorized" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const client = new WebpushrClient(dummyCreds, fetchMock);
    const result = await client.verifyAuthentication();

    expect(result.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.webpushr.com/v1/authentication");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      webpushrKey: dummyCreds.apiKey,
      webpushrAuthToken: dummyCreds.authToken,
      "Content-Type": "application/json",
    });
  });

  it("handles authentication failure without leaking raw provider error details", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "failure",
          type: "authentication_failure",
          description: "Sensitive raw token echo should not appear",
        }),
        { status: 401, headers: { "content-type": "application/json" } },
      ),
    );

    const client = new WebpushrClient(dummyCreds, fetchMock);
    await expect(client.verifyAuthentication()).rejects.toMatchObject({
      status: 422,
      code: "invalid_credentials",
      message: "Invalid Webpushr REST API Key or Authentication Token.",
    });
  });

  it("handles failure body returned with HTTP 200 as invalid credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "failure",
          type: "authentication_failure",
          description: "You are not authorized",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const client = new WebpushrClient(dummyCreds, fetchMock);
    await expect(client.verifyAuthentication()).rejects.toMatchObject({
      status: 422,
      code: "invalid_credentials",
    });
  });

  it("handles malformed response, rate limit (429), and enforces 1 req/sec guard", async () => {
    const malformedFetch = vi.fn().mockResolvedValue(
      new Response("not-json", { status: 200 }),
    );
    await expect(new WebpushrClient(dummyCreds, malformedFetch).verifyAuthentication()).rejects.toMatchObject({
      status: 502,
      code: "provider_unavailable",
    });

    // Immediate second call hits 1 req/sec local guard without touching fetch
    await expect(new WebpushrClient(dummyCreds, malformedFetch).verifyAuthentication()).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
    });
    expect(malformedFetch).toHaveBeenCalledTimes(1);

    resetWebpushrRateLimitForTests();
    const rateLimitFetch = vi.fn().mockResolvedValue(new Response("", { status: 429 }));
    await expect(new WebpushrClient(dummyCreds, rateLimitFetch).verifyAuthentication()).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
    });
  });

  it("maps timeout and network failures to safe errors", async () => {
    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    await expect(
      new WebpushrClient(dummyCreds, vi.fn().mockRejectedValue(abortErr)).verifyAuthentication(),
    ).rejects.toMatchObject({ status: 504, code: "provider_unavailable" });

    resetWebpushrRateLimitForTests();
    await expect(
      new WebpushrClient(dummyCreds, vi.fn().mockRejectedValue(new TypeError("network down"))).verifyAuthentication(),
    ).rejects.toMatchObject({ status: 502, code: "provider_unavailable" });
  });
});

describe("Webpushr credential encryption", () => {
  it("encrypts and decrypts versioned envelopes and rejects tampered AAD/scope", () => {
    const keyV1 = Buffer.alloc(32, 7);
    const keyV2 = Buffer.alloc(32, 9);
    const scope = webpushrCredentialScope(dummyCreds);

    const envelopeV1 = encryptWebpushrCredentials(dummyCreds, keyV1, scope, "1");
    expect(envelopeV1.startsWith("v1.")).toBe(true);
    expect(decryptWebpushrCredentials(envelopeV1, keyV1, scope, "1")).toEqual(dummyCreds);

    const envelopeV2 = encryptWebpushrCredentials(dummyCreds, keyV2, scope, "2");
    expect(envelopeV2.startsWith("v2.")).toBe(true);
    expect(decryptWebpushrCredentials(envelopeV2, keyV2, scope, "2")).toEqual(dummyCreds);

    // Wrong scope / key / version must fail
    expect(() => decryptWebpushrCredentials(envelopeV1, keyV1, "a".repeat(64), "1")).toThrow();
    expect(() => decryptWebpushrCredentials(envelopeV1, keyV2, scope, "1")).toThrow();
    expect(() => decryptWebpushrCredentials(envelopeV1, keyV1, scope, "2")).toThrow();
  });

  it("validates encryption key strictly and never falls back to Mailjet key", () => {
    vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
    vi.stubEnv("WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY", "");
    expect(webpushrEncryptionKey("1")).toBeNull();

    vi.stubEnv("WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY", "not-a-valid-key");
    expect(webpushrEncryptionKey("1")).toBeNull();

    const validKey = Buffer.alloc(32, 11).toString("base64");
    vi.stubEnv("WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY", validKey);
    expect(webpushrEncryptionKey("1")?.length).toBe(32);
  });

  it("normalizes valid HTTPS website URLs and rejects HTTP or embedded credentials", () => {
    expect(normalizeWebsiteOrigin("https://example.co.id/path?x=1")).toBe("https://example.co.id");
    expect(webpushrWebsiteUrlSchema.safeParse("https://example.co.id/").success).toBe(true);
    expect(webpushrWebsiteUrlSchema.safeParse("http://example.co.id").success).toBe(false);
    expect(webpushrWebsiteUrlSchema.safeParse("https://user:pass@example.co.id").success).toBe(false);
  });

  it("persists local encrypted credentials atomically and disconnects cleanly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fynflow-webpushr-test-"));
    try {
      const store = createLocalWebpushrStore(dir);
      await store.saveConnection({
        websiteName: "Example Site",
        websiteUrl: "https://example.co.id",
        credentials: dummyCreds,
        verifiedAt: "2026-12-20T03:00:00.000Z",
        timezone: "Asia/Jakarta",
        defaultDeliveryTime: "11:00",
        defaultAudience: "all_subscribers",
      });
      const loaded = await store.loadCredentials();
      expect(loaded?.credentials).toEqual(dummyCreds);
      expect(loaded?.record.websiteUrl).toBe("https://example.co.id");

      await store.updatePreferences({
        timezone: "Asia/Singapore",
        defaultDeliveryTime: "09:30",
        defaultAudience: "all_subscribers",
      });
      const updated = await store.readRecord();
      expect(updated?.state).toBe("connected");
      expect(updated?.timezone).toBe("Asia/Singapore");
      expect(updated?.defaultDeliveryTime).toBe("09:30");

      await store.disconnect();
      const afterDisconnect = await store.readRecord();
      expect(afterDisconnect?.state).toBe("disconnected");
      expect(await store.loadCredentials()).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
