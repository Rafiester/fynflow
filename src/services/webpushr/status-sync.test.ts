import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  isWebpushrStatusSyncEnabled,
  WEBPUSHR_STATUS_MIN_INTERVAL_MS,
} from "@/features/webpushr/campaigns/status-sync-model";
import {
  parseWebpushrStatusPayload,
  WebpushrStatusClient,
} from "./status-client";
import {
  createMemoryStatusSyncStore,
  getCampaignDeliveryStatsView,
  syncMultipleCampaignStatuses,
  syncSingleCampaignStatus,
} from "./status-sync";

const NOW_ISO = "2026-12-21T05:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const CONN_FP = "conn-fp-status-sync-123";
const CREDS = { apiKey: "test_api_key_secret", authToken: "test_auth_token_secret" };

function makeCampaign(
  idSuffix: string,
  overrides: Partial<PushCampaign> = {},
): PushCampaign {
  return {
    id: `10000000-0000-4000-8000-${idSuffix.padStart(12, "0")}`,
    campaignName: `Campaign ${idSuffix}`,
    notificationTitle: `Title ${idSuffix}`,
    notificationMessage: `Body ${idSuffix}`,
    targetUrl: `https://example.com/p/${idSuffix}`,
    plannedAt: "2026-12-20T04:00:00.000Z", // Already in past
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "scheduled",
    providerCampaignId: "117",
    deliveredAt: null,
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
    revision: `20000000-0000-4000-8000-${idSuffix.padStart(12, "0")}`,
    ...overrides,
  };
}

const OFFICIAL_RESPONSE = {
  campaign_status: "Sent",
  campaign_id: "117",
  count: {
    total_attempts: "11643",
    successfully_sent: "11528",
    failed_to_send: "115",
    delivered: "7672",
    clicked: "95",
    closed: "2051",
  },
};

describe("Webpushr Phase 7.1 status client & parser", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Unexpected outbound network request in offline test.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("parses official Webpushr response and normalizes numeric strings accurately", () => {
    const parsed = parseWebpushrStatusPayload(OFFICIAL_RESPONSE, "117");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data).toEqual({
      providerCampaignId: "117",
      providerStatus: "Sent",
      normalizedProviderStatus: "sent",
      totalAttempts: 11643,
      successfullySent: 11528,
      failedToSend: 115,
      delivered: 7672,
      clicked: 95,
      closed: 2051,
    });
    // Successfully sent and delivered remain strictly distinct.
    expect(parsed.data.successfullySent).not.toBe(parsed.data.delivered);
  });

  it("preserves missing metrics as null instead of coercing to zero", () => {
    const parsed = parseWebpushrStatusPayload(
      {
        campaign_status: "Sent",
        campaign_id: "117",
        count: {
          total_attempts: "0",
          delivered: "",
        },
      },
      "117",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.totalAttempts).toBe(0);
    expect(parsed.data.delivered).toBeNull();
    expect(parsed.data.clicked).toBeNull();
    expect(parsed.data.closed).toBeNull();
    expect(parsed.data.successfullySent).toBeNull();
    expect(parsed.data.failedToSend).toBeNull();
  });

  it("rejects invalid numeric values, typo error payloads, and campaign ID mismatches", () => {
    for (const bad of ["-5", "12.34", "abc", Number.NaN, -1]) {
      const res = parseWebpushrStatusPayload(
        {
          campaign_status: "Sent",
          campaign_id: "117",
          count: { delivered: bad },
        },
        "117",
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errorCode).toBe("invalid_response");
    }

    const typoErr = parseWebpushrStatusPayload(
      { camapign_id: "invalid", camapign_status: "not found" },
      "117",
    );
    expect(typoErr.ok).toBe(false);
    if (!typoErr.ok) expect(typoErr.errorCode).toBe("invalid_campaign_id");

    const mismatch = parseWebpushrStatusPayload(
      { ...OFFICIAL_RESPONSE, campaign_id: "999" },
      "117",
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.errorCode).toBe("campaign_id_mismatch");
  });

  it("handles auth failure without retry, rate limits with Retry-After, timeout, and rejects SIM-*", async () => {
    const sleep = vi.fn(async () => undefined);

    const simClient = new WebpushrStatusClient(CREDS, {
      fetchImpl: vi.fn(),
      sleep,
    });
    const simRes = await simClient.fetchCampaignStatus("SIM-1234ABCD");
    expect(simRes.ok).toBe(false);
    if (!simRes.ok) expect(simRes.errorCode).toBe("invalid_campaign_id");

    const authFetch = vi.fn(
      async () => new Response(JSON.stringify({ status: "failure" }), { status: 401 }),
    );
    const authRes = await new WebpushrStatusClient(CREDS, {
      fetchImpl: authFetch as unknown as typeof fetch,
      sleep,
      maxRetries: 2,
    }).fetchCampaignStatus("117");
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) expect(authRes.errorCode).toBe("auth_failed");
    expect(authFetch).toHaveBeenCalledTimes(1);

    const rateFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("", { status: 429, headers: { "retry-after": "2" } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(OFFICIAL_RESPONSE), { status: 200 }),
      );
    const rateRes = await new WebpushrStatusClient(CREDS, {
      fetchImpl: rateFetch as unknown as typeof fetch,
      sleep,
      maxRetries: 1,
    }).fetchCampaignStatus("117");
    expect(rateRes.ok).toBe(true);
    expect(rateFetch).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2000);

    const timeoutFetch = vi.fn(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    const timeoutRes = await new WebpushrStatusClient(CREDS, {
      fetchImpl: timeoutFetch as unknown as typeof fetch,
      sleep,
      maxRetries: 1,
    }).fetchCampaignStatus("117");
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) expect(timeoutRes.errorCode).toBe("timeout");
    expect(timeoutFetch).toHaveBeenCalledTimes(2);
  });
});

describe("Webpushr Phase 7.1 synchronization engine", () => {
  const prevFlag = process.env.WEBPUSHR_STATUS_SYNC_ENABLED;

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.WEBPUSHR_STATUS_SYNC_ENABLED;
    else process.env.WEBPUSHR_STATUS_SYNC_ENABLED = prevFlag;
  });

  it("fails closed when WEBPUSHR_STATUS_SYNC_ENABLED is not true", async () => {
    delete process.env.WEBPUSHR_STATUS_SYNC_ENABLED;
    expect(isWebpushrStatusSyncEnabled()).toBe(false);

    await expect(
      syncSingleCampaignStatus("10000000-0000-4000-8000-000000000001"),
    ).rejects.toMatchObject({ status: 403, code: "configuration_required" });
  });

  it("reconciles Scheduled -> Sent only on verified Sent, never invents deliveredAt, and preserves unknown statuses", async () => {
    const camp = makeCampaign("1", { status: "scheduled", providerCampaignId: "117" });
    const campUnknown = makeCampaign("2", { status: "scheduled", providerCampaignId: "118" });
    const byId = new Map([
      [camp.id, camp],
      [campUnknown.id, campUnknown],
    ]);
    const store = createMemoryStatusSyncStore(byId);

    // Unknown status leaves campaign Scheduled.
    const unknownRes = await syncSingleCampaignStatus(campUnknown.id, {
      store,
      syncEnabled: true,
      nowMs: () => NOW_MS,
      loadCampaign: async (id) => byId.get(id) ?? null,
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
      claimRateSlot: async () => true,
      fetchStatus: async () => ({
        ok: true,
        data: {
          providerCampaignId: "118",
          providerStatus: "UndocumentedStatus",
          normalizedProviderStatus: "unknown",
          totalAttempts: null,
          successfullySent: null,
          failedToSend: null,
          delivered: null,
          clicked: null,
          closed: null,
        },
      }),
    });
    expect(unknownRes.outcome).toBe("synced");
    expect(unknownRes.statusTransitionedToSent).toBe(false);
    expect(campUnknown.status).toBe("scheduled");

    // Verified "Sent" transitions Scheduled -> Sent without inventing deliveredAt.
    const sentRes = await syncSingleCampaignStatus(camp.id, {
      store,
      syncEnabled: true,
      nowMs: () => NOW_MS,
      loadCampaign: async (id) => byId.get(id) ?? null,
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
      claimRateSlot: async () => true,
      fetchStatus: async () => {
        const parsed = parseWebpushrStatusPayload(OFFICIAL_RESPONSE, "117");
        if (!parsed.ok) throw new Error("unexpected");
        return parsed;
      },
    });
    expect(sentRes.outcome).toBe("synced");
    expect(sentRes.statusTransitionedToSent).toBe(true);
    expect(camp.status).toBe("sent");
    expect(camp.deliveredAt).toBeNull();
    expect(sentRes.view.stats?.delivered).toBe(7672);
  });

  it("preserves last known good metrics on failure, ignores stale responses, and enforces idempotency", async () => {
    const camp = makeCampaign("3", { status: "sent", providerCampaignId: "117" });
    const byId = new Map([[camp.id, camp]]);
    const store = createMemoryStatusSyncStore(byId);
    const baseDeps = {
      store,
      syncEnabled: true,
      loadCampaign: async (id: string) => byId.get(id) ?? null,
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
      claimRateSlot: async () => true,
    };

    // Initial successful sync at T0
    await syncSingleCampaignStatus(camp.id, {
      ...baseDeps,
      nowMs: () => NOW_MS,
      fetchStatus: async () => {
        const p = parseWebpushrStatusPayload(OFFICIAL_RESPONSE, "117");
        if (!p.ok) throw new Error("unexpected");
        return p;
      },
    });

    // Stale response from T0 - 60s must be ignored
    const stale = await syncSingleCampaignStatus(camp.id, {
      ...baseDeps,
      nowMs: () => NOW_MS - 60_000,
      fetchStatus: async () => ({
        ok: true,
        data: {
          providerCampaignId: "117",
          providerStatus: "Sent",
          normalizedProviderStatus: "sent",
          totalAttempts: 1,
          successfullySent: 1,
          failedToSend: 0,
          delivered: 1,
          clicked: 0,
          closed: 0,
        },
      }),
    });
    expect(stale.outcome).toBe("stale_ignored");
    expect(stale.view.stats?.delivered).toBe(7672);

    // Subsequent failure MUST preserve last known good metrics & campaign status
    const fail = await syncSingleCampaignStatus(camp.id, {
      ...baseDeps,
      nowMs: () => NOW_MS + 60_000,
      fetchStatus: async () => ({
        ok: false,
        errorCode: "provider_unavailable",
        message: "Temporary outage",
        retryable: true,
      }),
    });
    expect(fail.outcome).toBe("failed");
    expect(camp.status).toBe("sent");
    expect(fail.view.stats?.delivered).toBe(7672);
    expect(fail.view.stats?.consecutiveFailures).toBe(1);
    expect(fail.view.stats?.lastSyncErrorCode).toBe("provider_unavailable");

    // Duplicate sync at T0 + 120s resets failure count cleanly
    const dup = await syncSingleCampaignStatus(camp.id, {
      ...baseDeps,
      nowMs: () => NOW_MS + 120_000,
      fetchStatus: async () => {
        const p = parseWebpushrStatusPayload(OFFICIAL_RESPONSE, "117");
        if (!p.ok) throw new Error("unexpected");
        return p;
      },
    });
    expect(dup.outcome).toBe("synced");
    expect(dup.view.stats?.consecutiveFailures).toBe(0);
    expect(dup.view.stats?.lastSyncErrorCode).toBeNull();
  });

  it("blocks connection fingerprint mismatches and excludes draft, SIM-*, and schedule_unknown", async () => {
    const mismatchCamp = makeCampaign("4", { status: "sent", providerCampaignId: "117" });
    const draftCamp = makeCampaign("5", { status: "draft", providerCampaignId: null });
    const simCamp = makeCampaign("6", { status: "scheduled", providerCampaignId: "SIM-ABCD1234" });
    const unknownCamp = makeCampaign("7", { status: "schedule_unknown", providerCampaignId: null });
    const all = [mismatchCamp, draftCamp, simCamp, unknownCamp];
    const byId = new Map(all.map((c) => [c.id, c]));
    const store = createMemoryStatusSyncStore(byId);

    // Seed existing stats under a different connection fingerprint
    await store.upsertSuccess({
      campaignId: mismatchCamp.id,
      providerCampaignId: "117",
      connectionFingerprint: "other-website-fp",
      metrics: {
        providerCampaignId: "117",
        providerStatus: "Sent",
        normalizedProviderStatus: "sent",
        totalAttempts: 10,
        successfullySent: 10,
        failedToSend: 0,
        delivered: 8,
        clicked: 1,
        closed: 0,
      },
      attemptedAtIso: NOW_ISO,
    });

    const view = await getCampaignDeliveryStatsView(mismatchCamp.id, {
      store,
      syncEnabled: true,
      loadCampaign: async (id) => byId.get(id) ?? null,
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
    });
    expect(view.syncStatus).toBe("connection_mismatch");
    expect(view.eligible).toBe(false);

    const bulk = await syncMultipleCampaignStatuses(
      {},
      {
        store,
        syncEnabled: true,
        listAllCampaigns: async () => all,
        loadConnection: async () => ({
          connected: true,
          connectionFingerprint: CONN_FP,
          credentials: CREDS,
        }),
        fetchStatus: vi.fn(),
      },
    );
    expect(bulk.totalEligible).toBe(0);
    expect(bulk.processedCount).toBe(0);
  });

  it("supports bounded bulk partial success with rate spacing and systemic error stop", async () => {
    const c1 = makeCampaign("10", { status: "scheduled", providerCampaignId: "201" });
    const c2 = makeCampaign("11", { status: "sent", providerCampaignId: "202" });
    const c3 = makeCampaign("12", { status: "scheduled", providerCampaignId: "203" });
    const byId = new Map([c1, c2, c3].map((c) => [c.id, c]));
    const store = createMemoryStatusSyncStore(byId);
    const sleep = vi.fn(async () => undefined);

    const bulk = await syncMultipleCampaignStatuses(
      { maxItems: 3 },
      {
        store,
        syncEnabled: true,
        nowMs: () => NOW_MS,
        sleep,
        listAllCampaigns: async () => [c1, c2, c3],
        loadConnection: async () => ({
          connected: true,
          connectionFingerprint: CONN_FP,
          credentials: CREDS,
        }),
        claimRateSlot: async () => true,
        fetchStatus: async (_creds, id) => {
          if (id === "201") {
            return {
              ok: true,
              data: {
                providerCampaignId: "201",
                providerStatus: "Sent",
                normalizedProviderStatus: "sent",
                totalAttempts: 100,
                successfullySent: 95,
                failedToSend: 5,
                delivered: 80,
                clicked: 10,
                closed: 2,
              },
            };
          }
          if (id === "202") {
            return {
              ok: false,
              errorCode: "auth_failed",
              message: "Invalid credentials",
              retryable: false,
            };
          }
          throw new Error("Should not be called after systemic auth failure");
        },
      },
    );

    expect(sleep).toHaveBeenCalledWith(WEBPUSHR_STATUS_MIN_INTERVAL_MS);
    expect(bulk.syncedCount).toBe(1);
    expect(bulk.failedCount).toBe(1);
    expect(bulk.transitionedToSentCount).toBe(1);
    expect(bulk.stoppedReason).toBe("systemic_error");
    expect(bulk.hasMore).toBe(false);
    expect(c1.status).toBe("sent");
    expect(c3.status).toBe("scheduled");
  });
});
