import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  classifyLegacyCampaignOwnership,
  createWebpushrConnectionSchema,
} from "@/features/webpushr/connections-model";
import { resetWebpushrRateLimitForTests } from "./client";
import {
  computeWebsiteConnectionFingerprint,
  createWebsiteConnection,
  decryptStoredWebsiteCredentials,
  getRawWebsiteConnectionById,
  listWebsiteConnectionSummaries,
  removeWebsiteConnection,
  replaceWebsiteConnectionCredentials,
  requireWebsiteConnectionForOperation,
  testWebsiteConnection,
  toSafeWebsiteConnectionSummary,
  updateWebsiteConnection,
} from "./connections-store";
import {
  decryptWebpushrConnectionCredentials,
  encryptWebpushrConnectionCredentials,
  encryptWebpushrCredentials,
  webpushrCredentialScope,
} from "./credentials";

const TEST_KEY = randomBytes(32);

function mockAuthFetch(status: "success" | "failure", httpStatus = 200): typeof fetch {
  return async () =>
    new Response(
      JSON.stringify(
        status === "success"
          ? { status: "success", description: "You are authorized" }
          : { status: "failure", type: "authentication_failure", description: "Not authorized" },
      ),
      { status: httpStatus, headers: { "Content-Type": "application/json" } },
    );
}

describe("Webpushr multi-website connections store & v2 AAD (offline)", () => {
  let tmpRoot = "";

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-wp-conn-"));
    resetWebpushrRateLimitForTests();
  });

  afterEach(async () => {
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true });
  });

  it("creates multiple independent connections with deliveryEnabled defaulting to false", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: mockAuthFetch("success"),
    };

    const prod = await createWebsiteConnection(
      {
        websiteName: "Main Production Site",
        websiteUrl: "https://example.com",
        environment: "production",
        credentials: { apiKey: "prod_key_12345678", authToken: "prod_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );
    resetWebpushrRateLimitForTests();

    const staging = await createWebsiteConnection(
      {
        websiteName: "Staging Test Site",
        websiteUrl: "https://staging.example.com",
        environment: "staging",
        credentials: { apiKey: "stag_key_87654321", authToken: "stag_tok_87654321" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );

    expect(prod.id).not.toBe(staging.id);
    expect(prod.aadVersion).toBe(2);
    expect(prod.deliveryEnabled).toBe(false);
    expect(staging.deliveryEnabled).toBe(false);

    const summaries = await listWebsiteConnectionSummaries(opts);
    expect(summaries).toHaveLength(2);
    expect(JSON.stringify(summaries)).not.toContain("prod_tok_12345678");
    expect(JSON.stringify(summaries)).not.toContain("stag_key_87654321");
    expect(summaries.find((s) => s.id === prod.id)?.apiKeyMask).toMatch(/^pro•+678$/);
  });

  it("requires explicit website identity acknowledgement on create", () => {
    const parsed = createWebpushrConnectionSchema.safeParse({
      websiteName: "Site",
      websiteUrl: "https://site.example.com",
      environment: "staging",
      credentials: { apiKey: "key_12345678", authToken: "tok_12345678" },
    });
    expect(parsed.success).toBe(false);
  });

  it("prevents cross-connection v2 AAD credential transplant", () => {
    const creds = { apiKey: "secret_key_12345", authToken: "secret_tok_12345" };
    const scope = webpushrCredentialScope(creds);
    const connA = randomUUID();
    const connB = randomUUID();

    const envelope = encryptWebpushrConnectionCredentials(creds, TEST_KEY, connA, scope, "1");
    expect(
      decryptWebpushrConnectionCredentials(envelope, TEST_KEY, {
        connectionId: connA,
        scope,
        aadVersion: 2,
      }),
    ).toEqual(creds);

    expect(() =>
      decryptWebpushrConnectionCredentials(envelope, TEST_KEY, {
        connectionId: connB,
        scope,
        aadVersion: 2,
      }),
    ).toThrow(/decrypt/i);
  });

  it("preserves decryption compatibility for legacy v1 encrypted credentials", () => {
    const creds = { apiKey: "legacy_key_99999", authToken: "legacy_tok_99999" };
    const scope = webpushrCredentialScope(creds);
    const legacyEnvelope = encryptWebpushrCredentials(creds, TEST_KEY, scope, "1");

    const decrypted = decryptWebpushrConnectionCredentials(legacyEnvelope, TEST_KEY, {
      connectionId: randomUUID(),
      scope,
      aadVersion: 1,
    });
    expect(decrypted).toEqual(creds);
  });

  it("preserves existing credentials on failed rotation and disables delivery on success", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: mockAuthFetch("success"),
    };

    const created = await createWebsiteConnection(
      {
        websiteName: "Rotate Site",
        websiteUrl: "https://rotate.example.com",
        environment: "staging",
        credentials: { apiKey: "orig_key_12345678", authToken: "orig_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );
    const enabled = await updateWebsiteConnection(
      created.id,
      created.revision,
      { deliveryEnabled: true, actorUserId: null },
      opts,
    );
    expect(enabled.deliveryEnabled).toBe(true);

    // Failed validation keeps old credentials & state intact.
    resetWebpushrRateLimitForTests();
    await expect(
      replaceWebsiteConnectionCredentials(
        enabled.id,
        enabled.revision,
        {
          credentials: { apiKey: "bad_key_00000000", authToken: "bad_tok_00000000" },
          acknowledgeWebsiteIdentity: true,
          actorUserId: null,
        },
        { ...opts, fetchImpl: mockAuthFetch("failure", 401) },
      ),
    ).rejects.toThrow();

    const afterFail = await getRawWebsiteConnectionById(enabled.id, opts);
    expect(decryptStoredWebsiteCredentials(afterFail!, opts).apiKey).toBe("orig_key_12345678");
    expect(afterFail?.deliveryEnabled).toBe(true);

    // Successful rotation upgrades credentials, disables delivery, and flags approval reverification.
    resetWebpushrRateLimitForTests();
    const rotated = await replaceWebsiteConnectionCredentials(
      enabled.id,
      enabled.revision,
      {
        credentials: { apiKey: "new_key_99999999", authToken: "new_tok_99999999" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );
    expect(rotated.credentialsRotated).toBe(true);
    expect(rotated.approvalReverificationRequired).toBe(true);
    expect(rotated.record.deliveryEnabled).toBe(false);
    expect(rotated.record.aadVersion).toBe(2);
    expect(decryptStoredWebsiteCredentials(rotated.record, opts).apiKey).toBe("new_key_99999999");
  });

  it("never claims website identity verification after auth test success", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: mockAuthFetch("success"),
    };
    const created = await createWebsiteConnection(
      {
        websiteName: "Manual Name",
        websiteUrl: "https://manual.example.com",
        environment: "development",
        credentials: { apiKey: "dev_key_12345678", authToken: "dev_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );
    resetWebpushrRateLimitForTests();
    const result = await testWebsiteConnection(created.id, opts);
    expect(result.websiteIdentityVerified).toBe(false);
    const after = await getRawWebsiteConnectionById(created.id, opts);
    expect(after?.websiteName).toBe("Manual Name");
    expect(after?.websiteUrl).toBe("https://manual.example.com");
  });

  it("classifies legacy campaign ownership without guessing missing or ambiguous fingerprints", () => {
    const fpA = computeWebsiteConnectionFingerprint("https://a.example.com", "a".repeat(64));
    const known = [
      { id: "conn-1", fingerprint: fpA },
      { id: "conn-2", fingerprint: "b".repeat(32) },
    ];

    expect(classifyLegacyCampaignOwnership(null, known)).toEqual({
      connectionId: null,
      ownershipStatus: "legacy_unassigned",
    });
    expect(classifyLegacyCampaignOwnership("unknown-fp", known)).toEqual({
      connectionId: null,
      ownershipStatus: "legacy_unassigned",
    });
    expect(classifyLegacyCampaignOwnership(fpA, known)).toEqual({
      connectionId: "conn-1",
      ownershipStatus: "assigned",
    });
    expect(
      classifyLegacyCampaignOwnership(fpA, [
        { id: "conn-1", fingerprint: fpA },
        { id: "conn-3", fingerprint: fpA },
      ]),
    ).toEqual({
      connectionId: null,
      ownershipStatus: "ambiguous",
    });
  });

  it("enforces optimistic concurrency, disabled guards, and guarded deletion", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: mockAuthFetch("success"),
    };
    const created = await createWebsiteConnection(
      {
        websiteName: "Guarded Site",
        websiteUrl: "https://guarded.example.com",
        environment: "staging",
        credentials: { apiKey: "grd_key_12345678", authToken: "grd_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );

    // Delivery disabled by default.
    await expect(
      requireWebsiteConnectionForOperation(created.id, opts, { requireDeliveryEnabled: true }),
    ).rejects.toThrow(/delivery is disabled/i);

    // Stale revision fails cleanly.
    const updated = await updateWebsiteConnection(
      created.id,
      created.revision,
      { enabled: false, actorUserId: null },
      opts,
    );
    await expect(
      updateWebsiteConnection(created.id, created.revision, { enabled: true, actorUserId: null }, opts),
    ).rejects.toThrow(/modified in another session/i);

    // Disabled connection cannot be used for operations.
    await expect(
      requireWebsiteConnectionForOperation(updated.id, opts),
    ).rejects.toThrow(/disabled/i);

    // Guarded deletion blocks when referenced.
    const refOpts = {
      ...opts,
      usageResolver: async () => ({
        campaignCount: 3,
        attemptCount: 1,
        batchCount: 0,
        batchItemCount: 0,
        statsCount: 2,
      }),
    };
    const summary = toSafeWebsiteConnectionSummary(updated, await refOpts.usageResolver());
    expect(summary.canDelete).toBe(false);
    await expect(removeWebsiteConnection(updated.id, updated.revision, refOpts)).rejects.toThrow(
      /cannot remove connection/i,
    );

    // Allowed when unreferenced.
    await expect(removeWebsiteConnection(updated.id, updated.revision, opts)).resolves.toEqual({
      deleted: true,
    });
  });

  it("distinguishes identical provider_campaign_id values across different connections", () => {
    const campaignA = { connectionId: "conn-prod", providerCampaignId: "117" };
    const campaignB = { connectionId: "conn-staging", providerCampaignId: "117" };
    const key = (c: { connectionId: string; providerCampaignId: string }) =>
      `${c.connectionId}:${c.providerCampaignId}`;
    expect(key(campaignA)).not.toBe(key(campaignB));
  });
});
