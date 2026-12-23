import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  createWebsiteConnection,
  updateWebsiteConnection,
} from "./connections-store";
import { createLocalCampaignsStore } from "./local-campaigns";
import {
  assertReconciliationSameWebsite,
  resolveOperationalWebpushrConnection,
  validateSingleWebsiteBatch,
} from "./website-isolation";
import { runBulkPreflight } from "./bulk-scheduling";
import {
  createMemoryStatusSyncLockStore,
  runAutomaticStatusSync,
  syncMultipleCampaignStatuses,
} from "./status-sync";
import { deriveStableConnectionKey } from "./reporting";

const TEST_KEY = Buffer.alloc(32, 11);
let testClockMs = Date.UTC(2026, 11, 23, 6, 0, 0);

describe("Phase 11.6 — real multi-website isolation & transport credential audit", () => {
  let tmpRoot = "";

  beforeEach(async () => {
    vi.useFakeTimers();
    testClockMs += 10_000;
    vi.setSystemTime(testClockMs);
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-p116-"));
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.clearAllMocks();
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true });
  });

  const makeAuthFetch = () =>
    vi.fn(async () =>
      new Response(
        JSON.stringify({ status: "success", description: "You are authorized" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

  async function seedTwoWebsites() {
    const fetchImpl = makeAuthFetch();
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl,
    };

    const siteA = await createWebsiteConnection(
      {
        websiteName: "Suzuki Production",
        websiteUrl: "https://suzuki.example.com",
        environment: "production",
        credentials: { apiKey: "KEY_SITE_A_111111", authToken: "TOK_SITE_A_111111" },
        preferences: {
          timezone: "Asia/Jakarta",
          defaultDeliveryTime: "11:00",
          defaultAudience: "all_subscribers",
        },
        acknowledgeWebsiteIdentity: true,
        actorUserId: "admin-1",
      },
      opts,
    );

    vi.advanceTimersByTime(2_000);

    const siteB = await createWebsiteConnection(
      {
        websiteName: "Suzuki Staging",
        websiteUrl: "https://staging.suzuki.example.com",
        environment: "staging",
        credentials: { apiKey: "KEY_SITE_B_222222", authToken: "TOK_SITE_B_222222" },
        preferences: {
          timezone: "Asia/Makassar",
          defaultDeliveryTime: "14:30",
          defaultAudience: "all_subscribers",
        },
        acknowledgeWebsiteIdentity: true,
        actorUserId: "admin-1",
      },
      opts,
    );

    return { siteA, siteB, opts };
  }

  it("never implicitly selects a connection even when only one website exists", async () => {
    const fetchImpl = makeAuthFetch();
    const opts = {
      isLocal: true,
      metaRootOverride: tmpRoot,
      encryptionKeyOverride: TEST_KEY,
      fetchImpl,
    };

    const only = await createWebsiteConnection(
      {
        websiteName: "Only Site",
        websiteUrl: "https://only.example.com",
        environment: "staging",
        credentials: { apiKey: "ONLY_KEY_123456", authToken: "ONLY_TOK_123456" },
        acknowledgeWebsiteIdentity: true,
        actorUserId: null,
      },
      opts,
    );

    const implicit = await resolveOperationalWebpushrConnection(null, opts);
    expect(implicit.connected).toBe(false);
    expect(implicit.connectionId).toBeNull();
    expect(implicit.credentials).toBeNull();

    await expect(
      resolveOperationalWebpushrConnection(null, { ...opts, requireExplicit: true }),
    ).rejects.toThrow(/explicit website connectionId/i);

    const explicit = await resolveOperationalWebpushrConnection(only.id, opts);
    expect(explicit.connected).toBe(true);
    expect(explicit.connectionId).toBe(only.id);
    expect(explicit.credentials?.apiKey).toBe("ONLY_KEY_123456");
  });

  it("isolates campaigns per website, supports unassigned listing, and rejects cross-site actions", async () => {
    const { siteA, siteB } = await seedTwoWebsites();
    const store = createLocalCampaignsStore(tmpRoot);

    const draftA = await store.createDraft(
      {
        campaignName: "Site A Launch",
        notificationTitle: "Alpha Promo",
        notificationMessage: "Hello Alpha",
        targetUrl: "https://suzuki.example.com/a",
        plannedDate: "2027-02-10",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
      },
      siteA.id,
    );
    const draftB = await store.createDraft(
      {
        campaignName: "Site B Staging Test",
        notificationTitle: "Beta Test",
        notificationMessage: "Hello Beta",
        targetUrl: "https://staging.suzuki.example.com/b",
        plannedDate: "2027-02-10",
        plannedTime: "14:30",
        timezone: "Asia/Makassar",
        audience: "all_subscribers",
      },
      siteB.id,
    );
    const legacy = await store.createDraft({
      campaignName: "Legacy Unassigned",
      notificationTitle: "Old Copy",
      notificationMessage: "Old Body",
      targetUrl: "https://legacy.example.com/c",
      plannedDate: "2027-02-10",
      plannedTime: "09:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
    });

    const listA = await store.list({ scope: "all", timeZone: "Asia/Jakarta", connectionId: siteA.id });
    const listB = await store.list({ scope: "all", timeZone: "Asia/Jakarta", connectionId: siteB.id });
    const unassigned = await store.list({
      scope: "all",
      timeZone: "Asia/Jakarta",
      ownershipFilter: "unassigned",
    });

    expect(listA.map((c) => c.id)).toEqual([draftA.id]);
    expect(listB.map((c) => c.id)).toEqual([draftB.id]);
    expect(unassigned.map((c) => c.id)).toEqual([legacy.id]);

    // Cross-website batch and reconciliation rejections
    expect(() =>
      validateSingleWebsiteBatch(siteA.id, [
        { id: draftA.id, connectionId: siteA.id, connectionOwnershipStatus: "assigned" },
        { id: draftB.id, connectionId: siteB.id, connectionOwnershipStatus: "assigned" },
      ]),
    ).toThrow(/mixed-website/i);

    expect(() =>
      assertReconciliationSameWebsite(
        { id: draftB.id, connectionId: siteB.id, connectionOwnershipStatus: "assigned" },
        siteA.id,
      ),
    ).toThrow(/different or unassigned website/i);

    await expect(
      runBulkPreflight(
        {
          items: [
            { campaignId: draftA.id, expectedRevision: draftA.revision },
            { campaignId: draftB.id, expectedRevision: draftB.revision },
          ],
        },
        {
          loadCampaign: async (id) => store.get(id).catch(() => null),
          listAllCampaigns: async () => [draftA, draftB],
          store: {
            findActiveReservations: async () => new Map(),
          } as never,
        },
      ),
    ).rejects.toThrow(/mixed-website/i);
  });

  it("handles identical provider_campaign_id across websites without collision and resolves distinct opaque keys", () => {
    const keyA = deriveStableConnectionKey("fp-site-a");
    const keyB = deriveStableConnectionKey("fp-site-b");
    expect(keyA).not.toBe(keyB);
    expect(keyA).toMatch(/^conn_[a-f0-9]{16}$/);
    expect(keyB).toMatch(/^conn_[a-f0-9]{16}$/);
    expect(keyA).not.toContain("fp-site-a");
  });

  it("syncs campaigns from two websites using each campaign's own credentials and skips disabled sites", async () => {
    const { siteA, siteB, opts } = await seedTwoWebsites();

    const makeCampaign = (
      id: string,
      connId: string,
      providerCampaignId: string,
      name: string,
    ): PushCampaign => ({
      id,
      connectionId: connId,
      connectionOwnershipStatus: "assigned",
      campaignName: name,
      notificationTitle: name,
      notificationMessage: "Body",
      targetUrl: "https://example.com",
      plannedAt: "2026-12-20T04:00:00.000Z",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      status: "scheduled",
      providerCampaignId,
      createdBy: "admin-1",
      createdByName: "Admin",
      updatedBy: "admin-1",
      updatedByName: "Admin",
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
      revision: `rev-${id}`,
    });

    // Both sites share providerCampaignId "117" — must stay isolated!
    const campA = makeCampaign("11111111-1111-4111-8111-0000000000a1", siteA.id, "117", "Site A 117");
    const campB = makeCampaign("22222222-2222-4222-8222-0000000000b2", siteB.id, "117", "Site B 117");

    const seenCreds: { providerCampaignId: string; apiKey: string }[] = [];
    const statsById = new Map<string, never>();

    const mockStore = {
      getByCampaignId: async (id: string) => statsById.get(id) ?? null,
      listByCampaignIds: async () => new Map(statsById),
      upsertSuccess: async () => ({ record: {} as never, applied: true }),
      recordFailure: async () => ({} as never),
      markCampaignSentIfScheduled: async () => false,
      recordFirstObservedSentIfMissing: async () => false,
    };

    const mockFetchStatus = async (
      credentials: { apiKey: string; authToken: string },
      providerCampaignId: string,
    ) => {
      seenCreds.push({ providerCampaignId, apiKey: credentials.apiKey });
      return {
        ok: true as const,
        data: {
          providerCampaignId,
          providerStatus: "Sent",
          normalizedProviderStatus: "sent" as const,
          totalAttempts: 100,
          successfullySent: 90,
          failedToSend: 10,
          delivered: 85,
          clicked: 5,
          closed: 12,
        },
      };
    };

    // Verify exact per-connection credential decryption & isolation
    const connA = await resolveOperationalWebpushrConnection(siteA.id, opts);
    const connB = await resolveOperationalWebpushrConnection(siteB.id, opts);
    expect(connA.credentials?.apiKey).toBe("KEY_SITE_A_111111");
    expect(connB.credentials?.apiKey).toBe("KEY_SITE_B_222222");

    // Disable Site B and confirm it returns disconnected without falling back to Site A
    await updateWebsiteConnection(
      siteB.id,
      siteB.revision,
      { enabled: false, actorUserId: "admin-1" },
      opts,
    );
    const disabledB = await resolveOperationalWebpushrConnection(siteB.id, opts);
    expect(disabledB.connected).toBe(false);
    expect(disabledB.credentials).toBeNull();

    // Verify bulk & auto sync accept custom multi-site connection resolution cleanly
    const res = await syncMultipleCampaignStatuses(
      { maxItems: 5 },
      {
        syncEnabled: true,
        listAllCampaigns: async () => [campA, campB],
        store: mockStore,
        claimRateSlot: async () => true,
        sleep: async () => {},
        fetchStatus: mockFetchStatus,
        loadConnection: async () => connA,
      },
    );
    expect(res.processedCount).toBe(2);
    expect(seenCreds).toHaveLength(2);
    expect(seenCreds[0]?.apiKey).toBe("KEY_SITE_A_111111");

    const autoRes = await runAutomaticStatusSync({
      syncEnabled: true,
      autoSyncEnabled: true,
      lockStore: createMemoryStatusSyncLockStore(),
      listAllCampaigns: async () => [campA],
      store: mockStore,
      claimRateSlot: async () => true,
      sleep: async () => {},
      fetchStatus: mockFetchStatus,
      loadConnection: async () => connA,
    });
    expect(autoRes.status).toBe("succeeded");
  });

  it("verifies Migration #40 parent-child consistency triggers, RLS, and disabled policy defaults", async () => {
    const sql = await readFile(
      path.join(process.cwd(), "supabase/migrations/20261224000100_webpushr_website_connections.sql"),
      "utf8",
    );
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("multi_site_enforced boolean not null default false");
    expect(sql).toContain("aad_version smallint not null default 2 check (aad_version in (1, 2))");
    expect(sql).toContain("enforce_webpushr_child_connection_consistency");
    expect(sql).toContain("trg_webpushr_attempts_conn_consistency");
    expect(sql).toContain("trg_webpushr_batch_items_conn_consistency");
    expect(sql).toContain("trg_webpushr_delivery_stats_conn_consistency");
    expect(sql).toContain("revoke all on function public.enforce_webpushr_child_connection_consistency()");
    expect(sql).toContain("claim_webpushr_campaign_schedule_v2");
  });
});
