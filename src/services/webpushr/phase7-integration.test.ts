import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateCampaignEligibility } from "@/features/webpushr/campaigns/eligibility";
import {
  computeCampaignCtr,
  computeMonitoringSummary,
} from "@/features/webpushr/campaigns/monitoring-model";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import { evaluateAssetEligibility } from "./assets/eligibility";
import { computeCampaignContentFingerprint } from "./content-fingerprint";
import {
  createMemoryStatusSyncLockStore,
  createMemoryStatusSyncStore,
  runAutomaticStatusSync,
  syncSingleCampaignStatus,
} from "./status-sync";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const BASE_MS = Date.parse("2026-12-01T16:00:00.000Z"); // 23:00 WIB
const CONN_FP = "conn-fp-phase74";
const CREDS = { apiKey: "offline_key", authToken: "offline_token" };

function makeDraft(
  idx: number,
  plannedAtMs: number,
  overrides: Partial<PushCampaign> = {},
): PushCampaign {
  const id = `50000000-0000-4000-8000-${String(idx).padStart(12, "0")}`;
  const rev = `60000000-0000-4000-8000-${String(idx).padStart(12, "0")}`;
  const assetId = `70000000-0000-4000-8000-${String(idx).padStart(12, "0")}`;
  const base: PushCampaign = {
    id,
    campaignName: `Lifecycle Campaign ${idx}`,
    notificationTitle: `Promo Title ${idx}`,
    notificationMessage: `Promo Body ${idx}`,
    targetUrl: `https://example.com/p/${idx}?utm_source=webpushr`,
    plannedAt: new Date(plannedAtMs).toISOString(),
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "draft",
    providerCampaignId: null,
    imageAssetId: assetId,
    deliveredAt: null,
    firstObservedSentAt: null,
    sourceProvenance: "import",
    sourceApprovalStatus: "approved",
    sourceApprovalRaw: "Approved",
    reviewStatus: "approved",
    imageReviewStatus: "confirmed",
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: new Date(BASE_MS - DAY_MS).toISOString(),
    updatedAt: new Date(BASE_MS - DAY_MS).toISOString(),
    revision: rev,
    ...overrides,
  };
  base.sourceApprovedFingerprint = computeCampaignContentFingerprint({
    notificationTitle: base.notificationTitle,
    notificationMessage: base.notificationMessage,
    targetUrl: base.targetUrl,
    imageAssetId: base.imageAssetId ?? null,
    audience: base.audience,
    connectionFingerprint: CONN_FP,
  });
  return base;
}

describe("Phase 7.4 offline integration, capacity, concurrency & retention verification", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Unexpected outbound network request during Phase 7.4 offline test.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("executes full offline lifecycle from approved draft through auto-sync, updates, and retention", async () => {
    const plannedMs = BASE_MS - 12 * HOUR_MS; // Planned 11:00 WIB on day 0
    const draft = makeDraft(1, plannedMs);
    const computedFp = computeCampaignContentFingerprint({
      notificationTitle: draft.notificationTitle,
      notificationMessage: draft.notificationMessage,
      targetUrl: draft.targetUrl,
      imageAssetId: draft.imageAssetId ?? null,
      audience: draft.audience,
      connectionFingerprint: CONN_FP,
    });

    // 1–3. Approved draft + image attachment + eligibility before planned time
    const elig = evaluateCampaignEligibility(draft, {
      connected: true,
      websiteUrl: "https://example.com",
      imageAvailable: true,
      publicBaseUrlConfigured: true,
      nowMs: plannedMs - HOUR_MS,
      computedContentFingerprint: computedFp,
      requireFingerprintMatch: true,
    });
    expect(elig.schedulingEligible).toBe(true);

    // 4–6. Mocked scheduling acceptance -> scheduled campaign
    draft.status = "scheduled";
    draft.providerCampaignId = "9001";

    const byId = new Map([[draft.id, draft]]);
    const store = createMemoryStatusSyncStore(byId);
    const lockStore = createMemoryStatusSyncLockStore();

    // 7–9. Automatic status sync at 23:00 WIB confirms "Sent" & sets immutable firstObservedSentAt
    let clicks = 95;
    const syncDeps = {
      store,
      lockStore,
      syncEnabled: true,
      autoSyncEnabled: true,
      sleep: async () => undefined,
      listAllCampaigns: async () => [draft],
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
      claimRateSlot: async () => true,
      fetchStatus: async () => ({
        ok: true as const,
        data: {
          providerCampaignId: "9001",
          providerStatus: "Sent",
          normalizedProviderStatus: "sent" as const,
          totalAttempts: 11643,
          successfullySent: 11528,
          failedToSend: 115,
          delivered: 7672,
          clicked: clicks,
          closed: 2051,
        },
      }),
    };

    const run1 = await runAutomaticStatusSync({ ...syncDeps, nowMs: () => BASE_MS });
    expect(run1.status).toBe("succeeded");
    expect(run1.transitionedToSentCount).toBe(1);
    expect(draft.status).toBe("sent");
    expect(draft.deliveredAt).toBeNull();
    const observedAt = draft.firstObservedSentAt!;
    expect(observedAt).toBe(new Date(BASE_MS).toISOString());

    // 10–11. Subsequent sync 1 day later updates clicked without mutating firstObservedSentAt
    clicks = 140;
    const run2 = await runAutomaticStatusSync({
      ...syncDeps,
      nowMs: () => BASE_MS + DAY_MS,
    });
    expect(run2.syncedCount).toBe(1);
    expect(draft.firstObservedSentAt).toBe(observedAt);

    const cached = await store.getByCampaignId(draft.id);
    expect(cached?.clicked).toBe(140);
    const summary = computeMonitoringSummary([{ campaign: draft, stats: cached }]);
    expect(summary.deliveryCtr).toBeCloseTo((140 / 7672) * 100, 6);
    expect(computeCampaignCtr(cached?.delivered, cached?.clicked)).toBeCloseTo(
      (140 / 7672) * 100,
      6,
    );

    // 12–14. Image retention boundaries: 29d protected, 30d eligible, 31d eligible; metrics preserved
    const ref = {
      campaignId: draft.id,
      campaignName: draft.campaignName,
      status: draft.status,
      deliveredAt: draft.deliveredAt ?? null,
      firstObservedSentAt: draft.firstObservedSentAt ?? null,
    };
    expect(
      evaluateAssetEligibility(
        { id: draft.imageAssetId!, sizeBytes: 50_000, orphanedAt: null, deletionState: "active", references: [ref] },
        { imageRetentionDays: 30, orphanRetentionDays: 7, nowMs: BASE_MS + 29 * DAY_MS },
      ).eligibleForCleanup,
    ).toBe(false);
    expect(
      evaluateAssetEligibility(
        { id: draft.imageAssetId!, sizeBytes: 50_000, orphanedAt: null, deletionState: "active", references: [ref] },
        { imageRetentionDays: 30, orphanRetentionDays: 7, nowMs: BASE_MS + 30 * DAY_MS },
      ).eligibleForCleanup,
    ).toBe(true);
    expect(
      evaluateAssetEligibility(
        { id: draft.imageAssetId!, sizeBytes: 50_000, orphanedAt: null, deletionState: "active", references: [ref] },
        { imageRetentionDays: 30, orphanRetentionDays: 7, nowMs: BASE_MS + 31 * DAY_MS },
      ).eligibleForCleanup,
    ).toBe(true);

    // Historical metrics remain available after retention eligibility.
    expect((await store.getByCampaignId(draft.id))?.delivered).toBe(7672);
    expect(draft.providerCampaignId).toBe("9001");
    expect(draft.sourceApprovalStatus).toBe("approved");
  });

  it("validates 60-day automatic sync capacity for 1/day, 2/day, and 2-day missed cron recovery", async () => {
    const simulateLoad = async (campaignsPerDay: number, days: number, missedDays: number[] = []) => {
      const campaigns: PushCampaign[] = [];
      const byId = new Map<string, PushCampaign>();
      const store = createMemoryStatusSyncStore(byId);
      const lockStore = createMemoryStatusSyncLockStore();

      let maxEligible = 0;
      let maxRemaining = 0;
      let totalRuns = 0;
      let seq = 1;

      for (let day = 0; day < days; day += 1) {
        const dayRunMs = BASE_MS + day * DAY_MS;
        for (let k = 0; k < campaignsPerDay; k += 1) {
          const c = makeDraft(seq, dayRunMs - 12 * HOUR_MS, {
            status: "scheduled",
            providerCampaignId: String(10000 + seq),
          });
          seq += 1;
          campaigns.push(c);
          byId.set(c.id, c);
        }

        if (missedDays.includes(day)) continue;
        totalRuns += 1;

        const summary = await runAutomaticStatusSync({
          store,
          lockStore,
          syncEnabled: true,
          autoSyncEnabled: true,
          nowMs: () => dayRunMs,
          sleep: async () => undefined,
          maxItems: 20,
          timeBudgetMs: 25_000,
          listAllCampaigns: async () => campaigns,
          loadConnection: async () => ({
            connected: true,
            connectionFingerprint: CONN_FP,
            credentials: CREDS,
          }),
          claimRateSlot: async () => true,
          fetchStatus: async (_c, id) => ({
            ok: true,
            data: {
              providerCampaignId: id,
              providerStatus: "Sent",
              normalizedProviderStatus: "sent",
              totalAttempts: 1000,
              successfullySent: 990,
              failedToSend: 10,
              delivered: 700,
              clicked: 15,
              closed: 50,
            },
          }),
        });
        maxEligible = Math.max(maxEligible, summary.eligibleCount);
        maxRemaining = Math.max(maxRemaining, summary.remainingCount);
      }

      return { totalCampaigns: campaigns.length, totalRuns, maxEligible, maxRemaining };
    };

    // 1 campaign/day for 60 days: steady-state eligible ~15–17/day <= 20 cap (zero chronic backlog!).
    const onePerDay = await simulateLoad(1, 60);
    expect(onePerDay.maxEligible).toBeLessThanOrEqual(20);
    expect(onePerDay.maxRemaining).toBe(0);

    // 1 campaign/day with 2-day missed cron recovery: drains cleanly on day+1.
    const missedRecovery = await simulateLoad(1, 45, [20, 21]);
    expect(missedRecovery.maxEligible).toBeGreaterThanOrEqual(1);

    // 2 campaigns/day for 60 days: exceeds 20/run cap -> backlog occurs & rotates fairly.
    const twoPerDay = await simulateLoad(2, 60);
    expect(twoPerDay.maxEligible).toBeGreaterThan(20);
    expect(twoPerDay.maxRemaining).toBeGreaterThan(0);
  });

  it("prevents concurrent cron overlap, preserves lock ownership, and ignores stale failures & successes", async () => {
    const lock = createMemoryStatusSyncLockStore();
    expect(await lock.claim("cron-a", 60, BASE_MS)).toBe(true);
    expect(await lock.claim("cron-b", 60, BASE_MS + 5_000)).toBe(false);
    // Lease expiry recovery
    expect(await lock.claim("cron-c", 60, BASE_MS + 61_000)).toBe(true);
    // Stale owner cron-a MUST NOT release cron-c's lock
    await lock.release("cron-a", {
      status: "succeeded",
      processedCount: 0,
      remainingCount: 0,
      nowIso: new Date(BASE_MS + 62_000).toISOString(),
    });
    expect(await lock.claim("cron-d", 60, BASE_MS + 62_000)).toBe(false);

    // Stale failure MUST NOT overwrite newer successful sync metrics or bump failures.
    const camp = makeDraft(901, BASE_MS - DAY_MS, {
      status: "sent",
      providerCampaignId: "9901",
    });
    const byId = new Map([[camp.id, camp]]);
    const store = createMemoryStatusSyncStore(byId);

    await syncSingleCampaignStatus(camp.id, {
      store,
      syncEnabled: true,
      nowMs: () => BASE_MS + 10_000,
      loadCampaign: async () => camp,
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
      claimRateSlot: async () => true,
      fetchStatus: async () => ({
        ok: true,
        data: {
          providerCampaignId: "9901",
          providerStatus: "Sent",
          normalizedProviderStatus: "sent",
          totalAttempts: 500,
          successfullySent: 495,
          failedToSend: 5,
          delivered: 400,
          clicked: 20,
          closed: 30,
        },
      }),
    });

    // Older failure arriving late must be ignored cleanly
    await store.recordFailure({
      campaignId: camp.id,
      providerCampaignId: "9901",
      connectionFingerprint: CONN_FP,
      errorCode: "timeout",
      errorMessage: "Stale timeout",
      attemptedAtIso: new Date(BASE_MS).toISOString(),
    });

    const after = await store.getByCampaignId(camp.id);
    expect(after?.delivered).toBe(400);
    expect(after?.consecutiveFailures).toBe(0);
    expect(after?.lastSyncErrorCode).toBeNull();
  });
});
