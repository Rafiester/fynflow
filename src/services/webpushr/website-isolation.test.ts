import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetWebpushrRateLimitForTests } from "./client";
import {
  createWebsiteConnection,
  replaceWebsiteConnectionCredentials,
  updateWebsiteConnection,
} from "./connections-store";
import {
  assertBatchBindingUnchanged,
  assertExplicitConnectionId,
  assertReconciliationSameWebsite,
  assignLegacyCampaignsToConnection,
  buildScopedProviderIdentityKey,
  isApprovalStaleForConnection,
  resolveScopedConnectionForDelivery,
  scopeCampaignsByConnection,
  scopeStatsByConnection,
  validateSingleWebsiteBatch,
  type ScopedCampaignOwnership,
} from "./website-isolation";

const TEST_KEY = randomBytes(32);
const okAuthFetch: typeof fetch = async () =>
  new Response(
    JSON.stringify({ status: "success", description: "You are authorized" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );

describe("Webpushr backend website isolation & delivery safety (offline)", () => {
  let tmpRoot = "";

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-wp-iso-"));
    resetWebpushrRateLimitForTests();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true });
  });

  it("rejects missing or invalid explicit connectionId without default fallback", () => {
    expect(() => assertExplicitConnectionId(undefined)).toThrow(/explicit/i);
    expect(() => assertExplicitConnectionId("")).toThrow(/explicit/i);
    expect(() => assertExplicitConnectionId("not-a-uuid")).toThrow(/explicit/i);
    const id = randomUUID();
    expect(assertExplicitConnectionId(id)).toBe(id);
  });

  it("enforces global flags AND per-connection deliveryEnabled independently", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: okAuthFetch,
    };
    const staging = await createWebsiteConnection(
      {
        websiteName: "Staging Site",
        websiteUrl: "https://staging.example.com",
        environment: "staging",
        credentials: { apiKey: "stag_key_12345678", authToken: "stag_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );
    const campaign: ScopedCampaignOwnership = {
      id: randomUUID(),
      connectionId: staging.id,
      connectionOwnershipStatus: "assigned",
      reviewedAt: new Date().toISOString(),
    };

    // 1. Global disabled blocks even if staging.
    await expect(
      resolveScopedConnectionForDelivery(staging.id, campaign, {
        ...opts,
        globalDeliveryEnabled: false,
      }),
    ).rejects.toThrow(/globally/i);

    // 2. Global enabled + per-connection deliveryEnabled=false still blocks.
    await expect(
      resolveScopedConnectionForDelivery(staging.id, campaign, {
        ...opts,
        globalDeliveryEnabled: true,
      }),
    ).rejects.toThrow(/disabled for website connection/i);

    // 3. Bulk requires WEBPUSHR_BULK_DELIVERY_ENABLED too.
    await updateWebsiteConnection(
      staging.id,
      staging.revision,
      { deliveryEnabled: true, actorUserId: null },
      opts,
    );
    await expect(
      resolveScopedConnectionForDelivery(staging.id, campaign, {
        ...opts,
        bulk: true,
        globalDeliveryEnabled: true,
        globalBulkEnabled: false,
      }),
    ).rejects.toThrow(/bulk campaign delivery is disabled/i);

    // 4. All enabled + assigned + fresh approval succeeds.
    const ok = await resolveScopedConnectionForDelivery(staging.id, campaign, {
      ...opts,
      bulk: true,
      globalDeliveryEnabled: true,
      globalBulkEnabled: true,
    });
    expect(ok.record.id).toBe(staging.id);
  });

  it("blocks cross-website delivery and stale approvals after credential rotation", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: okAuthFetch,
    };
    const prod = await createWebsiteConnection(
      {
        websiteName: "Prod Site",
        websiteUrl: "https://prod.example.com",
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
        websiteName: "Staging Site",
        websiteUrl: "https://staging.example.com",
        environment: "staging",
        credentials: { apiKey: "stag_key_12345678", authToken: "stag_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );

    const oldApprovalAt = new Date(Date.now() - 60_000).toISOString();
    const prodCampaign: ScopedCampaignOwnership = {
      id: randomUUID(),
      connectionId: prod.id,
      connectionOwnershipStatus: "assigned",
      reviewedAt: oldApprovalAt,
    };

    // Attempting to deliver a prod campaign using staging connection fails immediately.
    await expect(
      resolveScopedConnectionForDelivery(staging.id, prodCampaign, {
        ...opts,
        globalDeliveryEnabled: true,
      }),
    ).rejects.toThrow(/different website connection/i);

    // Rotate credentials on prod -> delivery disabled & approval becomes stale.
    resetWebpushrRateLimitForTests();
    const rotated = await replaceWebsiteConnectionCredentials(
      prod.id,
      prod.revision,
      {
        credentials: { apiKey: "prod_new_87654321", authToken: "prod_new_87654321" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );
    expect(isApprovalStaleForConnection(prodCampaign, rotated.record)).toBe(true);

    const reEnabled = await updateWebsiteConnection(
      rotated.record.id,
      rotated.record.revision,
      { deliveryEnabled: true, actorUserId: null },
      opts,
    );
    await expect(
      resolveScopedConnectionForDelivery(reEnabled.id, prodCampaign, {
        ...opts,
        globalDeliveryEnabled: true,
      }),
    ).rejects.toThrow(/stale/i);

    // Reapproved after rotation passes.
    const freshApprovalCampaign: ScopedCampaignOwnership = {
      ...prodCampaign,
      reviewedAt: new Date(Date.now() + 5_000).toISOString(),
    };
    const resolved = await resolveScopedConnectionForDelivery(reEnabled.id, freshApprovalCampaign, {
      ...opts,
      globalDeliveryEnabled: true,
    });
    expect(resolved.record.id).toBe(prod.id);
  });

  it("rejects mixed-website batches and unassigned/ambiguous ownership", () => {
    const prodId = randomUUID();
    const stagingId = randomUUID();
    const prodCamp: ScopedCampaignOwnership = {
      id: "c-1",
      connectionId: prodId,
      connectionOwnershipStatus: "assigned",
    };
    const stagingCamp: ScopedCampaignOwnership = {
      id: "c-2",
      connectionId: stagingId,
      connectionOwnershipStatus: "assigned",
    };
    const unassignedCamp: ScopedCampaignOwnership = {
      id: "c-3",
      connectionId: null,
      connectionOwnershipStatus: "legacy_unassigned",
    };

    expect(validateSingleWebsiteBatch(prodId, [prodCamp])).toEqual({ connectionId: prodId });
    expect(() => validateSingleWebsiteBatch(prodId, [prodCamp, stagingCamp])).toThrow(
      /mixed-website/i,
    );
    expect(() => validateSingleWebsiteBatch(prodId, [prodCamp, unassignedCamp])).toThrow(
      /unassigned/i,
    );
  });

  it("prevents in-flight batch redirection during website switching", () => {
    const origConn = randomUUID();
    const switchedConn = randomUUID();
    expect(() =>
      assertBatchBindingUnchanged(
        { id: "b-1", connectionId: origConn, status: "running" },
        switchedConn,
      ),
    ).toThrow(/permanently bound/i);
    expect(() =>
      assertBatchBindingUnchanged(
        { id: "b-2", connectionId: null, status: "running" },
        origConn,
      ),
    ).toThrow(/legacy batch/i);
  });

  it("isolates identical provider_campaign_id, historical stats, and report reconciliation", () => {
    const prodId = randomUUID();
    const stagingId = randomUUID();
    expect(buildScopedProviderIdentityKey(prodId, "117")).not.toBe(
      buildScopedProviderIdentityKey(stagingId, "117"),
    );

    const campaigns: ScopedCampaignOwnership[] = [
      { id: "p1", connectionId: prodId, connectionOwnershipStatus: "assigned", providerCampaignId: "117" },
      { id: "s1", connectionId: stagingId, connectionOwnershipStatus: "assigned", providerCampaignId: "117" },
      { id: "u1", connectionId: null, connectionOwnershipStatus: "legacy_unassigned" },
    ];
    expect(scopeCampaignsByConnection(campaigns, prodId).map((c) => c.id)).toEqual(["p1"]);
    expect(scopeCampaignsByConnection(campaigns, stagingId).map((c) => c.id)).toEqual(["s1"]);

    const stats = [
      { campaignId: "p1", connectionId: prodId, providerCampaignId: "117" },
      { campaignId: "s1", connectionId: stagingId, providerCampaignId: "117" },
    ];
    expect(scopeStatsByConnection(stats, stagingId).map((s) => s.campaignId)).toEqual(["s1"]);

    expect(() => assertReconciliationSameWebsite(campaigns[1]!, prodId)).toThrow(/different/i);
    expect(() => assertReconciliationSameWebsite(campaigns[2]!, prodId)).toThrow(/unassigned/i);
    expect(() => assertReconciliationSameWebsite(campaigns[0]!, prodId)).not.toThrow();
  });

  it("assigns legacy campaigns explicitly and forces reapproval before delivery", async () => {
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl: okAuthFetch,
    };
    const prod = await createWebsiteConnection(
      {
        websiteName: "Legacy Target",
        websiteUrl: "https://legacy.example.com",
        environment: "production",
        credentials: { apiKey: "leg_key_12345678", authToken: "leg_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );

    const capturedUpdates: Record<string, unknown>[] = [];
    const mockDb = {
      from: () => ({
        update: (payload: Record<string, unknown>) => {
          capturedUpdates.push(payload);
          const chain = {
            eq: () => chain,
            in: () => chain,
            select: () => chain,
            maybeSingle: async () => ({ data: { id: "legacy-c1" }, error: null }),
          };
          return chain;
        },
      }),
    } as unknown as SupabaseClient;

    const res = await assignLegacyCampaignsToConnection(
      {
        connectionId: prod.id,
        campaignIds: ["legacy-c1"],
        actorUserId: "admin-uuid",
        confirmOwnership: true,
      },
      { ...opts, supabaseClientOverride: mockDb },
    );

    expect(res).toEqual({ assignedCount: 1, skippedIds: [], reapprovalRequired: true });
    expect(capturedUpdates[0]).toMatchObject({
      connection_id: prod.id,
      connection_ownership_status: "assigned",
      review_status: "needs_review",
      reviewed_by: "admin-uuid",
      updated_by: "admin-uuid",
    });
  });
});
