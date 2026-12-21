import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  evaluateAutoSyncEligibility,
  WEBPUSHR_STATUS_MIN_INTERVAL_MS,
} from "@/features/webpushr/campaigns/status-sync-model";
import { evaluateAssetEligibility } from "./assets/eligibility";
import {
  createMemoryStatusSyncLockStore,
  createMemoryStatusSyncStore,
  runAutomaticStatusSync,
  syncSingleCampaignStatus,
} from "./status-sync";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const NOW_ISO = "2026-12-21T16:00:00.000Z"; // 23:00 WIB
const NOW_MS = Date.parse(NOW_ISO);
const CONN_FP = "conn-fp-auto-sync";
const CREDS = { apiKey: "dummy_key", authToken: "dummy_token" };

function makeCampaign(
  suffix: string,
  overrides: Partial<PushCampaign> = {},
): PushCampaign {
  return {
    id: `30000000-0000-4000-8000-${suffix.padStart(12, "0")}`,
    campaignName: `Auto ${suffix}`,
    notificationTitle: `Auto Title ${suffix}`,
    notificationMessage: `Auto Body ${suffix}`,
    targetUrl: `https://example.com/${suffix}`,
    plannedAt: new Date(NOW_MS - 2 * DAY_MS).toISOString(),
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "scheduled",
    providerCampaignId: `500${suffix}`,
    deliveredAt: null,
    firstObservedSentAt: null,
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: new Date(NOW_MS - 3 * DAY_MS).toISOString(),
    updatedAt: new Date(NOW_MS - 3 * DAY_MS).toISOString(),
    revision: `40000000-0000-4000-8000-${suffix.padStart(12, "0")}`,
    ...overrides,
  };
}

describe("Phase 7.3 automatic status sync policy, lock, and TD-33 retention", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Unexpected outbound network request.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("enforces daily eligibility matrix and Sent age boundaries (7, 8, 30, 31 days)", () => {
    const opts = { connectionFingerprint: CONN_FP, nowMs: NOW_MS };

    // Non-eligible lifecycle statuses
    for (const status of ["draft", "failed", "cancelled", "schedule_unknown"] as const) {
      expect(
        evaluateAutoSyncEligibility(makeCampaign("1", { status }), null, opts).eligible,
      ).toBe(false);
    }

    // Simulation ID excluded
    expect(
      evaluateAutoSyncEligibility(
        makeCampaign("2", { providerCampaignId: "SIM-1234" }),
        null,
        opts,
      ).eligible,
    ).toBe(false);

    // Scheduled before vs after planned time
    expect(
      evaluateAutoSyncEligibility(
        makeCampaign("3", { plannedAt: new Date(NOW_MS + HOUR_MS).toISOString() }),
        null,
        opts,
      ).eligible,
    ).toBe(false);
    expect(
      evaluateAutoSyncEligibility(
        makeCampaign("4", { plannedAt: new Date(NOW_MS - HOUR_MS).toISOString() }),
        null,
        opts,
      ).eligible,
    ).toBe(true);

    // Sent age 7 days: daily (synced 1d ago -> eligible)
    const sent7 = makeCampaign("7", {
      status: "sent",
      firstObservedSentAt: new Date(NOW_MS - 7 * DAY_MS).toISOString(),
    });
    const stats1d = {
      connectionFingerprint: CONN_FP,
      lastSuccessfulSyncAt: new Date(NOW_MS - 24 * HOUR_MS).toISOString(),
      lastAttemptedSyncAt: new Date(NOW_MS - 24 * HOUR_MS).toISOString(),
      consecutiveFailures: 0,
    };
    expect(evaluateAutoSyncEligibility(sent7, stats1d, opts).eligible).toBe(true);

    // Sent age 8 days: every 3 days (synced 1d ago -> skip; synced 3d ago -> eligible)
    const sent8 = makeCampaign("8", {
      status: "sent",
      firstObservedSentAt: new Date(NOW_MS - 8 * DAY_MS).toISOString(),
    });
    expect(evaluateAutoSyncEligibility(sent8, stats1d, opts).eligible).toBe(false);
    const stats3d = {
      ...stats1d,
      lastSuccessfulSyncAt: new Date(NOW_MS - 72 * HOUR_MS).toISOString(),
      lastAttemptedSyncAt: new Date(NOW_MS - 72 * HOUR_MS).toISOString(),
    };
    expect(evaluateAutoSyncEligibility(sent8, stats3d, opts).eligible).toBe(true);

    // Sent age 30 days: still eligible every 3 days
    const sent30 = makeCampaign("30", {
      status: "sent",
      firstObservedSentAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    });
    expect(evaluateAutoSyncEligibility(sent30, stats3d, opts).eligible).toBe(true);

    // Sent age 31 days: manual only
    const sent31 = makeCampaign("31", {
      status: "sent",
      firstObservedSentAt: new Date(NOW_MS - 31 * DAY_MS).toISOString(),
    });
    expect(evaluateAutoSyncEligibility(sent31, null, opts).eligible).toBe(false);

    // Connection mismatch skipped & flagged manual review
    const mismatch = evaluateAutoSyncEligibility(
      sent7,
      { ...stats3d, connectionFingerprint: "different-fp" },
      opts,
    );
    expect(mismatch.eligible).toBe(false);
    expect(mismatch.needsManualReview).toBe(true);
  });

  it("prevents overlapping executions via lease lock and recovers expired leases", async () => {
    const lock = createMemoryStatusSyncLockStore();
    expect(await lock.claim("worker-a", 60, NOW_MS)).toBe(true);
    expect(await lock.claim("worker-b", 60, NOW_MS + 10_000)).toBe(false);
    // After 61s, expired lease is automatically recovered.
    expect(await lock.claim("worker-b", 60, NOW_MS + 61_000)).toBe(true);
    await lock.release("worker-b", {
      status: "succeeded",
      processedCount: 1,
      remainingCount: 0,
      nowIso: NOW_ISO,
    });
    expect(await lock.claim("worker-c", 60, NOW_MS + 62_000)).toBe(true);
  });

  it("runs bounded auto-sync with fair rotation, maxItems cap, and reports remaining backlog", async () => {
    const campaigns = [
      makeCampaign("1", { status: "scheduled" }),
      makeCampaign("2", { status: "scheduled" }),
      makeCampaign("3", { status: "scheduled" }),
    ];
    const byId = new Map(campaigns.map((c) => [c.id, c]));
    const store = createMemoryStatusSyncStore(byId);
    const lockStore = createMemoryStatusSyncLockStore();
    const sleep = vi.fn(async () => undefined);

    const summary = await runAutomaticStatusSync({
      syncEnabled: true,
      autoSyncEnabled: true,
      lockStore,
      store,
      nowMs: () => NOW_MS,
      sleep,
      maxItems: 2,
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
          totalAttempts: 100,
          successfullySent: 99,
          failedToSend: 1,
          delivered: 80,
          clicked: 5,
          closed: 10,
        },
      }),
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.eligibleCount).toBe(3);
    expect(summary.processedCount).toBe(2);
    expect(summary.remainingCount).toBe(1);
    expect(summary.transitionedToSentCount).toBe(2);
    expect(summary.stoppedReason).toBe("max_items");
    expect(sleep).toHaveBeenCalledWith(WEBPUSHR_STATUS_MIN_INTERVAL_MS);
  });

  it("sets firstObservedSentAt immutably on valid Sent without inventing deliveredAt", async () => {
    const camp = makeCampaign("99", { status: "scheduled", deliveredAt: null, firstObservedSentAt: null });
    const byId = new Map([[camp.id, camp]]);
    const store = createMemoryStatusSyncStore(byId);
    const base = {
      store,
      syncEnabled: true,
      loadCampaign: async (id: string) => byId.get(id) ?? null,
      loadConnection: async () => ({
        connected: true,
        connectionFingerprint: CONN_FP,
        credentials: CREDS,
      }),
      claimRateSlot: async () => true,
      fetchStatus: async () => ({
        ok: true as const,
        data: {
          providerCampaignId: camp.providerCampaignId!,
          providerStatus: "Sent",
          normalizedProviderStatus: "sent" as const,
          totalAttempts: 50,
          successfullySent: 50,
          failedToSend: 0,
          delivered: 40,
          clicked: 2,
          closed: 5,
        },
      }),
    };

    await syncSingleCampaignStatus(camp.id, { ...base, nowMs: () => NOW_MS });
    expect(camp.status).toBe("sent");
    expect(camp.deliveredAt).toBeNull();
    expect(camp.firstObservedSentAt).toBe(NOW_ISO);

    // Subsequent sync 2 days later must NOT overwrite firstObservedSentAt
    await syncSingleCampaignStatus(camp.id, {
      ...base,
      nowMs: () => NOW_MS + 2 * DAY_MS,
    });
    expect(camp.firstObservedSentAt).toBe(NOW_ISO);
  });

  it("evaluates TD-33 retention anchor (deliveredAt > firstObservedSentAt), 30d boundary, shared, and 7d orphan", () => {
    const settings = { imageRetentionDays: 30 as const, orphanRetentionDays: 7, nowMs: NOW_MS };

    // Missing both anchors -> protected
    const noAnchor = evaluateAssetEligibility(
      {
        id: "a1",
        sizeBytes: 1000,
        orphanedAt: null,
        deletionState: "active",
        references: [{ campaignId: "c1", campaignName: "C1", status: "sent", deliveredAt: null, firstObservedSentAt: null }],
      },
      settings,
    );
    expect(noAnchor.eligibleForCleanup).toBe(false);

    // firstObservedSentAt at 29.5 days -> protected; at 30.5 days -> expired
    const before30 = evaluateAssetEligibility(
      {
        id: "a2",
        sizeBytes: 1000,
        orphanedAt: null,
        deletionState: "active",
        references: [
          {
            campaignId: "c2",
            campaignName: "C2",
            status: "sent",
            deliveredAt: null,
            firstObservedSentAt: new Date(NOW_MS - 29.5 * DAY_MS).toISOString(),
          },
        ],
      },
      settings,
    );
    expect(before30.eligibleForCleanup).toBe(false);

    const after30 = evaluateAssetEligibility(
      {
        id: "a3",
        sizeBytes: 1000,
        orphanedAt: null,
        deletionState: "active",
        references: [
          {
            campaignId: "c3",
            campaignName: "C3",
            status: "sent",
            deliveredAt: null,
            firstObservedSentAt: new Date(NOW_MS - 30.5 * DAY_MS).toISOString(),
          },
        ],
      },
      settings,
    );
    expect(after30.eligibleForCleanup).toBe(true);
    expect(after30.cleanupCategory).toBe("expired");

    // Actual deliveredAt strictly takes precedence over older firstObservedSentAt
    const precedence = evaluateAssetEligibility(
      {
        id: "a4",
        sizeBytes: 1000,
        orphanedAt: null,
        deletionState: "active",
        references: [
          {
            campaignId: "c4",
            campaignName: "C4",
            status: "sent",
            deliveredAt: new Date(NOW_MS - 10 * DAY_MS).toISOString(),
            firstObservedSentAt: new Date(NOW_MS - 45 * DAY_MS).toISOString(),
          },
        ],
      },
      settings,
    );
    expect(precedence.eligibleForCleanup).toBe(false);

    // Shared with protected draft -> protected even if sent ref is expired
    const shared = evaluateAssetEligibility(
      {
        id: "a5",
        sizeBytes: 1000,
        orphanedAt: null,
        deletionState: "active",
        references: [
          { campaignId: "c5a", campaignName: "Sent", status: "sent", deliveredAt: null, firstObservedSentAt: new Date(NOW_MS - 45 * DAY_MS).toISOString() },
          { campaignId: "c5b", campaignName: "Draft", status: "draft", deliveredAt: null, firstObservedSentAt: null },
        ],
      },
      settings,
    );
    expect(shared.eligibleForCleanup).toBe(false);

    // Orphan grace period 7 days
    const orphanBefore = evaluateAssetEligibility(
      { id: "o1", sizeBytes: 1000, orphanedAt: new Date(NOW_MS - 6.5 * DAY_MS).toISOString(), deletionState: "active", references: [] },
      settings,
    );
    expect(orphanBefore.eligibleForCleanup).toBe(false);
    const orphanAfter = evaluateAssetEligibility(
      { id: "o2", sizeBytes: 1000, orphanedAt: new Date(NOW_MS - 7.5 * DAY_MS).toISOString(), deletionState: "active", references: [] },
      settings,
    );
    expect(orphanAfter.eligibleForCleanup).toBe(true);
    expect(orphanAfter.cleanupCategory).toBe("orphan");
  });
});
