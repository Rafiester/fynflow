import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isWebpushrBulkDeliveryEnabled,
  WEBPUSHR_MIN_RATE_INTERVAL_MS,
} from "@/features/webpushr/batches/batch-model";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  confirmScheduleBatch,
  createMemoryBulkScheduleStore,
  createScheduleBatch,
  getScheduleBatchDetail,
  pauseScheduleBatch,
  processScheduleBatchStep,
  resumeScheduleBatch,
  retryFailedBatchItems,
  runBulkPreflight,
  simulateBulkScheduleBatch,
  stopScheduleBatch,
  type BulkSchedulingDeps,
} from "./bulk-scheduling";
import { computeCampaignContentFingerprint } from "./content-fingerprint";

const NOW_ISO = "2027-01-15T03:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const CONN_FP = "conn-fp-bulk-test";

function makeEligibleCampaign(
  index: number,
  overrides: Partial<PushCampaign> = {},
): PushCampaign {
  const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const rev = `20000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const plannedAt = new Date(NOW_MS + (index + 1) * 3_600_000).toISOString();
  const base: PushCampaign = {
    id,
    campaignName: `Synthetic Campaign ${index}`,
    notificationTitle: `Sample Title ${index}`,
    notificationMessage: `Sample message body ${index}.`,
    targetUrl: `https://example.com/item-${index}`,
    plannedAt,
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "draft",
    providerCampaignId: null,
    imageAssetId: null,
    sourceProvenance: "import",
    sourceApprovalStatus: "approved",
    sourceApprovalRaw: "Approved",
    reviewStatus: "approved",
    imageReviewStatus: "no_image",
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    revision: rev,
    ...overrides,
  };
  if (
    overrides.sourceApprovedFingerprint === undefined &&
    base.sourceProvenance === "import" &&
    base.sourceApprovalStatus === "approved"
  ) {
    base.sourceApprovedFingerprint = computeCampaignContentFingerprint({
      notificationTitle: base.notificationTitle,
      notificationMessage: base.notificationMessage,
      targetUrl: base.targetUrl,
      imageAssetId: base.imageAssetId ?? null,
      audience: base.audience,
      connectionFingerprint: CONN_FP,
    });
  }
  return base;
}

function makeDeps(
  campaigns: PushCampaign[],
  overrides: Partial<BulkSchedulingDeps> = {},
) {
  const store = overrides.store ?? createMemoryBulkScheduleStore();
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  const scheduleSingle =
    overrides.scheduleSingle ??
    vi.fn(async (args) => {
      const target = byId.get(args.campaignId);
      if (target) target.status = "scheduled";
      return {
        outcome: "accepted" as const,
        providerCampaignId: `wp-${args.campaignId.slice(-4)}`,
        attemptId: randomUUID(),
        message: "Scheduled",
      };
    });

  const deps: BulkSchedulingDeps = {
    store,
    nowMs: () => NOW_MS,
    deliveryEnabled: true,
    bulkDeliveryEnabled: true,
    publicBaseUrlConfigured: true,
    loadCampaign: async (id) => byId.get(id) ?? null,
    listAllCampaigns: async () => [...byId.values()],
    loadConnection: async () => ({
      connected: true,
      websiteName: "Demo Site",
      websiteUrl: "https://example.com",
      connectionFingerprint: CONN_FP,
      credentials: { apiKey: "k_dummy", authToken: "t_dummy" },
    }),
    checkImageExists: async () => true,
    hasActiveAttempt: async () => false,
    claimRateSlot: vi.fn(async () => true),
    sleep: vi.fn(async () => undefined),
    scheduleSingle,
    writeAudit: vi.fn(async () => undefined),
    ...overrides,
  };
  return { deps, store, byId, scheduleSingle };
}

describe("Phase 6.2 bulk scheduling engine & persistent queue (strict offline)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("External network requests are forbidden in offline tests.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    delete process.env.WEBPUSHR_DELIVERY_ENABLED;
    delete process.env.WEBPUSHR_BULK_DELIVERY_ENABLED;
  });

  it("processes 16 eligible campaigns sequentially in plannedAt ASC order", async () => {
    const campaigns = Array.from({ length: 16 }, (_, i) => makeEligibleCampaign(i + 1));
    const shuffled = [...campaigns].reverse();
    const callOrder: string[] = [];
    const { deps, scheduleSingle } = makeDeps(campaigns, {
      scheduleSingle: vi.fn(async (args) => {
        callOrder.push(args.campaignId);
        return {
          outcome: "accepted" as const,
          providerCampaignId: `prov-${callOrder.length}`,
          message: "OK",
        };
      }),
    });

    const created = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: shuffled.map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    expect(created.batch.status).toBe("pending_confirmation");
    expect(created.batch.eligibleCount).toBe(16);

    await confirmScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
      deps,
    );

    const step1 = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1", maxItems: 10 },
      deps,
    );
    expect(step1.processedCount).toBe(10);
    expect(step1.hasMore).toBe(true);
    expect(step1.stoppedReason).toBe("max_items_reached");

    // Browser refresh recovery: read persisted state directly
    const refreshed = await getScheduleBatchDetail(created.batch.id, deps);
    expect(refreshed.batch.scheduledCount).toBe(10);
    expect(refreshed.hasMore).toBe(true);

    const step2 = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1", maxItems: 10 },
      deps,
    );
    expect(step2.processedCount).toBe(6);
    expect(step2.batch.status).toBe("completed");
    expect(step2.batch.scheduledCount).toBe(16);
    expect(scheduleSingle).toHaveBeenCalledTimes(16);
    expect(callOrder).toEqual(campaigns.map((c) => c.id));
  });

  it("processes 31 eligible campaigns across bounded serverless steps", async () => {
    const campaigns = Array.from({ length: 31 }, (_, i) => makeEligibleCampaign(i + 1));
    const { deps } = makeDeps(campaigns);
    const created = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: campaigns.map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "admin-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    await confirmScheduleBatch(
      { batchId: created.batch.id, actorUserId: "admin-1", connectionFingerprint: CONN_FP },
      deps,
    );

    let steps = 0;
    let hasMore = true;
    while (hasMore && steps < 10) {
      const res = await processScheduleBatchStep(
        { batchId: created.batch.id, actorUserId: "admin-1", maxItems: 10 },
        deps,
      );
      hasMore = res.hasMore;
      steps += 1;
    }
    expect(steps).toBe(4);
    const final = await getScheduleBatchDetail(created.batch.id, deps);
    expect(final.batch.status).toBe("completed");
    expect(final.batch.scheduledCount).toBe(31);
  });

  it("separates mixed approval statuses, blocks ineligible items, and deduplicates selection", async () => {
    const ok = makeEligibleCampaign(1);
    const pending = makeEligibleCampaign(2, {
      sourceApprovalStatus: "pending",
      reviewStatus: "blocked",
    });
    const rejected = makeEligibleCampaign(3, {
      sourceApprovalStatus: "rejected",
      reviewStatus: "blocked",
    });
    const modified = makeEligibleCampaign(4, {
      notificationTitle: "Edited After Approval",
      sourceApprovedFingerprint: makeEligibleCampaign(4).sourceApprovedFingerprint,
    });
    const manual = makeEligibleCampaign(5, {
      sourceProvenance: "manual",
      sourceApprovalStatus: null,
      sourceApprovedFingerprint: null,
      reviewStatus: "needs_review",
    });
    const badImg = makeEligibleCampaign(6, {
      imageAssetId: "66666666-6666-4666-8666-666666666666",
      imageReviewStatus: "ambiguous",
    });

    const { deps } = makeDeps([ok, pending, rejected, modified, manual, badImg]);
    const preflight = await runBulkPreflight(
      {
        items: [
          { campaignId: ok.id, expectedRevision: ok.revision },
          { campaignId: ok.id, expectedRevision: ok.revision }, // duplicate selection
          { campaignId: pending.id, expectedRevision: pending.revision },
          { campaignId: rejected.id, expectedRevision: rejected.revision },
          { campaignId: modified.id, expectedRevision: modified.revision },
          { campaignId: manual.id, expectedRevision: manual.revision },
          { campaignId: badImg.id, expectedRevision: badImg.revision },
        ],
        connectionFingerprint: CONN_FP,
      },
      deps,
    );

    expect(preflight.summary.totalSelected).toBe(7);
    expect(preflight.summary.duplicateSelectionsRemoved).toBe(1);
    expect(preflight.summary.eligible).toBe(1);
    expect(preflight.summary.blocked).toBe(2);
    expect(preflight.summary.needsReview).toBe(3);
  });

  it("prevents double batch creation via stable operationId and blocks duplicate reservations", async () => {
    const campaigns = [makeEligibleCampaign(1), makeEligibleCampaign(2)];
    const { deps } = makeDeps(campaigns);
    const opId = randomUUID();

    const first = await createScheduleBatch(
      {
        operationId: opId,
        items: campaigns.map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    const second = await createScheduleBatch(
      {
        operationId: opId,
        items: campaigns.map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    expect(second.batch.id).toBe(first.batch.id);

    await confirmScheduleBatch(
      { batchId: first.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
      deps,
    );

    const conflictingBatch = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [{ campaignId: campaigns[0]!.id, expectedRevision: campaigns[0]!.revision }],
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    expect(conflictingBatch.batch.eligibleCount).toBe(0);
    expect(conflictingBatch.batch.blockedCount).toBe(1);
  });

  it("enforces concurrent worker claim safety and expired lease recovery rules", async () => {
    const c1 = makeEligibleCampaign(1);
    const c2 = makeEligibleCampaign(2);
    const { deps, store } = makeDeps([c1, c2]);

    const created = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [c1, c2].map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "admin-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    await confirmScheduleBatch(
      { batchId: created.batch.id, actorUserId: "admin-1", connectionFingerprint: CONN_FP },
      deps,
    );

    // Worker 1 & 2 claim concurrently — each gets a distinct item!
    const [claim1, claim2] = await Promise.all([
      store.claimNextItem(created.batch.id, "w1", 60, NOW_MS),
      store.claimNextItem(created.batch.id, "w2", 60, NOW_MS),
    ]);
    expect(claim1).not.toBeNull();
    expect(claim2).not.toBeNull();
    expect(claim1!.id).not.toBe(claim2!.id);

    // Simulate claim1 expired BEFORE submissionStarted -> safely returns to pending!
    // Simulate claim2 expired AFTER submissionStarted -> MUST become unknown!
    await store.updateItem(claim2!.id, { submissionStarted: true });
    const afterExpiry = NOW_MS + 120_000;
    const recovered = await store.claimNextItem(created.batch.id, "w3", 60, afterExpiry);
    expect(recovered?.id).toBe(claim1!.id);

    const itemsAfter = await store.listBatchItems(created.batch.id);
    const item2After = itemsAfter.find((i) => i.id === claim2!.id);
    expect(item2After?.status).toBe("unknown");
  });

  it("supports pause, resume, stop remaining items, and retry only definitive failures", async () => {
    const c1 = makeEligibleCampaign(1);
    const c2 = makeEligibleCampaign(2);
    const c3 = makeEligibleCampaign(3);
    let failC2Once = true;

    const { deps } = makeDeps([c1, c2, c3], {
      scheduleSingle: vi.fn(async (args) => {
        if (args.campaignId === c2.id && failC2Once) {
          failC2Once = false;
          return {
            outcome: "rejected" as const,
            errorCode: "provider_rejected",
            message: "Temporary rejection",
          };
        }
        return {
          outcome: "accepted" as const,
          providerCampaignId: `id-${args.campaignId.slice(-2)}`,
          message: "OK",
        };
      }),
    });

    const created = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [c1, c2, c3].map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    await confirmScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
      deps,
    );

    const step1 = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1", maxItems: 1 },
      deps,
    );
    expect(step1.batch.scheduledCount).toBe(1);

    const paused = await pauseScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1", reason: "Operator check" },
      deps,
    );
    expect(paused.batch.status).toBe("paused");

    const resumed = await resumeScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1" },
      deps,
    );
    expect(resumed.batch.status).toBe("queued");

    const step2 = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1", maxItems: 1 },
      deps,
    );
    expect(step2.batch.failedCount).toBe(1);

    const stopped = await stopScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1" },
      deps,
    );
    expect(stopped.batch.scheduledCount).toBe(1);
    expect(stopped.batch.failedCount).toBe(1);
    expect(stopped.batch.cancelledCount).toBe(1);
    expect(stopped.batch.status).toBe("partial");

    // Retry only failed item (c2) — c1 remains scheduled, c3 remains cancelled!
    const retried = await retryFailedBatchItems(
      { batchId: created.batch.id, actorUserId: "pm-1" },
      deps,
    );
    expect(retried.retriedCount).toBe(1);

    const final = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1", maxItems: 5 },
      deps,
    );
    expect(final.batch.scheduledCount).toBe(2);
    expect(final.batch.failedCount).toBe(0);
    expect(final.batch.cancelledCount).toBe(1);
  });

  it("blocks campaigns modified after confirmation and pauses on connection change", async () => {
    const c1 = makeEligibleCampaign(1);
    const { deps, byId, scheduleSingle } = makeDeps([c1]);
    const created = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [{ campaignId: c1.id, expectedRevision: c1.revision }],
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    await confirmScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
      deps,
    );

    // Mutate campaign revision after confirmation
    byId.set(c1.id, { ...c1, revision: randomUUID(), notificationTitle: "Sneaky Edit" });

    const res = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1" },
      deps,
    );
    expect(res.batch.blockedCount).toBe(1);
    expect(scheduleSingle).not.toHaveBeenCalled();

    // Connection fingerprint drift pauses batch immediately
    const c2 = makeEligibleCampaign(2);
    const drift = makeDeps([c2], {
      loadConnection: async () => ({
        connected: true,
        websiteName: "Other Site",
        websiteUrl: "https://other.example.com",
        connectionFingerprint: "different-conn-fp",
        credentials: { apiKey: "k2", authToken: "t2" },
      }),
    });
    const b2 = await drift.store.createBatchWithItems({
      operationId: randomUUID(),
      createdBy: "pm-1",
      connectionFingerprint: CONN_FP,
      eligibleCount: 1,
      items: [
        {
          campaignId: c2.id,
          campaignRevision: c2.revision,
          position: 0,
          plannedAt: c2.plannedAt,
          status: "pending",
        },
      ],
    });
    await drift.store.updateBatch(b2.batch.id, { status: "queued" });
    const paused = await processScheduleBatchStep(
      { batchId: b2.batch.id, actorUserId: "pm-1" },
      drift.deps,
    );
    expect(paused.batch.status).toBe("paused");
    expect(paused.stoppedReason).toBe("systemic_error");
  });

  it("requires BOTH WEBPUSHR_DELIVERY_ENABLED and WEBPUSHR_BULK_DELIVERY_ENABLED", async () => {
    delete process.env.WEBPUSHR_DELIVERY_ENABLED;
    delete process.env.WEBPUSHR_BULK_DELIVERY_ENABLED;
    expect(isWebpushrBulkDeliveryEnabled()).toBe(false);

    process.env.WEBPUSHR_DELIVERY_ENABLED = "true";
    expect(isWebpushrBulkDeliveryEnabled()).toBe(false);

    process.env.WEBPUSHR_BULK_DELIVERY_ENABLED = "true";
    expect(isWebpushrBulkDeliveryEnabled()).toBe(true);

    const c = makeEligibleCampaign(1);
    const singleOff = makeDeps([c], { deliveryEnabled: false, bulkDeliveryEnabled: true });
    const b1 = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [{ campaignId: c.id, expectedRevision: c.revision }],
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      singleOff.deps,
    );
    await expect(
      confirmScheduleBatch(
        { batchId: b1.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
        singleOff.deps,
      ),
    ).rejects.toThrow(/WEBPUSHR_DELIVERY_ENABLED/i);

    const bulkOff = makeDeps([c], { deliveryEnabled: true, bulkDeliveryEnabled: false });
    const b2 = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [{ campaignId: c.id, expectedRevision: c.revision }],
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      bulkOff.deps,
    );
    await expect(
      confirmScheduleBatch(
        { batchId: b2.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
        bulkOff.deps,
      ),
    ).rejects.toThrow(/WEBPUSHR_BULK_DELIVERY_ENABLED/i);
  });

  it("coordinates with shared distributed rate limiter and protects unknown outcomes", async () => {
    vi.useFakeTimers();
    const c1 = makeEligibleCampaign(1);
    const c2 = makeEligibleCampaign(2);
    const claimRateSlot = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const sleep = vi.fn(async () => undefined);

    const { deps } = makeDeps([c1, c2], {
      claimRateSlot,
      sleep,
      scheduleSingle: vi.fn(async (args) => {
        if (args.campaignId === c2.id) {
          return {
            outcome: "unknown" as const,
            errorCode: "timeout",
            message: "Timed out",
          };
        }
        return { outcome: "accepted" as const, providerCampaignId: "ok-1", message: "OK" };
      }),
    });

    const created = await createScheduleBatch(
      {
        operationId: randomUUID(),
        items: [c1, c2].map((c) => ({ campaignId: c.id, expectedRevision: c.revision })),
        actorUserId: "pm-1",
        connectionFingerprint: CONN_FP,
      },
      deps,
    );
    await confirmScheduleBatch(
      { batchId: created.batch.id, actorUserId: "pm-1", connectionFingerprint: CONN_FP },
      deps,
    );

    const result = await processScheduleBatchStep(
      { batchId: created.batch.id, actorUserId: "pm-1" },
      deps,
    );
    expect(sleep).toHaveBeenCalledWith(WEBPUSHR_MIN_RATE_INTERVAL_MS);
    expect(result.batch.scheduledCount).toBe(1);
    expect(result.batch.unknownCount).toBe(1);
    expect(result.batch.status).toBe("partial");

    // Unknown items MUST NOT be retried automatically or via retryFailedBatchItems
    const retried = await retryFailedBatchItems(
      { batchId: created.batch.id, actorUserId: "pm-1" },
      deps,
    );
    expect(retried.retriedCount).toBe(0);
  });

  it("supports isolated offline simulation without touching production stores", async () => {
    const campaigns = [makeEligibleCampaign(1), makeEligibleCampaign(2)];
    const sim = await simulateBulkScheduleBatch({
      campaigns,
      connectionFingerprint: CONN_FP,
      websiteUrl: "https://example.com",
      nowMs: NOW_MS,
      mockSend: async (c) => ({
        outcome: "accepted",
        providerCampaignId: `sim-${c.id.slice(-4)}`,
        message: "Simulated",
      }),
    });
    expect(sim.batch.status).toBe("completed");
    expect(sim.batch.scheduledCount).toBe(2);
    expect(sim.items.every((i) => i.providerCampaignId?.startsWith("sim-"))).toBe(true);
  });

  it("preserves original timestamps, image references, query params, and immutability during simulation", async () => {
    const assetId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const originalPlannedAt = "2026-11-13T04:00:00.000Z"; // 13 Nov 2026, 11:00 WIB
    const targetUrl =
      "https://example.com/promo?utm_source=webpushr&utm_medium=push&id=42";
    const draft = makeEligibleCampaign(10, {
      plannedAt: originalPlannedAt,
      targetUrl,
      imageAssetId: assetId,
      imageReviewStatus: "confirmed",
    });
    const beforeSnapshot = structuredClone(draft);
    const capturedPayloads: unknown[] = [];

    // Actual clock after plannedAt MUST block without rewriting plannedAt.
    const actualSim = await simulateBulkScheduleBatch({
      campaigns: [draft],
      connectionFingerprint: CONN_FP,
      websiteUrl: "https://example.com",
      nowMs: Date.parse("2026-12-21T04:30:00.000Z"),
      mode: "actual_schedule",
      mockSend: async () => ({
        outcome: "accepted",
        providerCampaignId: "SIM-SHOULD-NOT-RUN",
        message: "Should not run",
      }),
    });
    expect(actualSim.batch.blockedCount).toBe(1);
    expect(actualSim.batch.scheduledCount).toBe(0);
    expect(actualSim.items[0]?.plannedAt).toBe(originalPlannedAt);

    // Historical simulation uses virtual clock (12 Nov 2026, 11:00 WIB) & preserves image + query params.
    const histSim = await simulateBulkScheduleBatch({
      campaigns: [draft],
      connectionFingerprint: CONN_FP,
      websiteUrl: "https://example.com",
      nowMs: Date.parse("2026-12-21T04:30:00.000Z"),
      mode: "historical_simulation",
      mockSend: async (c, payload) => {
        capturedPayloads.push(payload);
        return {
          outcome: "accepted",
          providerCampaignId: `SIM-${c.id.slice(-4)}`,
          sendAtFormatted: payload.send_at,
          message: "Simulated",
        };
      },
    });
    expect(histSim.batch.status).toBe("completed");
    expect(histSim.simulatedClockIso).toBe("2026-11-12T04:00:00.000Z");
    expect(histSim.items[0]?.plannedAt).toBe(originalPlannedAt);
    expect(histSim.payloadPreviews[0]?.imageAssetId).toBe(assetId);
    expect(histSim.payloadPreviews[0]?.payload).toEqual({
      name: draft.campaignName,
      title: draft.notificationTitle,
      message: draft.notificationMessage,
      target_url: targetUrl,
      image: `https://simulation.local/api/webpushr/images/SIM-${assetId}`,
      send_at: "2026-11-13 11:00 +07:00",
    });
    expect(capturedPayloads).toHaveLength(1);
    // Original draft object MUST remain strictly unmutated.
    expect(draft).toEqual(beforeSnapshot);
  });

  it("blocks simulation when an attached image asset is unavailable", async () => {
    const missingAssetId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const draft = makeEligibleCampaign(11, {
      plannedAt: "2026-11-14T04:00:00.000Z",
      imageAssetId: missingAssetId,
      imageReviewStatus: "confirmed",
    });
    const sim = await simulateBulkScheduleBatch({
      campaigns: [draft],
      connectionFingerprint: CONN_FP,
      websiteUrl: "https://example.com",
      mode: "historical_simulation",
      imageExists: async () => false,
      mockSend: async () => ({
        outcome: "accepted",
        providerCampaignId: "SIM-NOPE",
        message: "Should not run",
      }),
    });
    expect(sim.batch.blockedCount).toBe(1);
    expect(sim.batch.scheduledCount).toBe(0);
    expect(sim.items[0]?.errorCode).toBe("image_asset_missing");
  });

  it("runs a representative 16-campaign offline batch without duplicate calls on timeout", async () => {
    // Representative Dec 16-31 2026 schedule (incl. dates 20 & 22) at 11:00 WIB.
    const campaigns = Array.from({ length: 16 }, (_, idx) => {
      const day = 16 + idx;
      return makeEligibleCampaign(100 + idx, {
        campaignName: `Dec Campaign ${day}`,
        notificationTitle: `Dec Promo ${day}`,
        notificationMessage: `Delivery body for ${day} Dec 2026.`,
        targetUrl: `https://example.com/dec-${day}?utm_source=webpushr&day=${day}`,
        plannedAt: `2026-12-${String(day).padStart(2, "0")}T04:00:00.000Z`,
      });
    });
    const callsById = new Map<string, number>();
    const sim = await simulateBulkScheduleBatch({
      campaigns,
      connectionFingerprint: CONN_FP,
      websiteUrl: "https://example.com",
      mode: "historical_simulation",
      mockSend: async (c, payload) => {
        callsById.set(c.id, (callsById.get(c.id) ?? 0) + 1);
        if (c.campaignName === "Dec Campaign 20") {
          return {
            outcome: "unknown",
            errorCode: "timeout",
            message: "Simulated timeout",
          };
        }
        return {
          outcome: "accepted",
          providerCampaignId: `SIM-${payload.send_at.slice(8, 10)}`,
          sendAtFormatted: payload.send_at,
          message: "Simulated",
        };
      },
    });
    expect(sim.batch.totalCount).toBe(16);
    expect(sim.batch.scheduledCount).toBe(15);
    expect(sim.batch.unknownCount).toBe(1);
    expect(sim.batch.status).toBe("partial");
    expect(sim.simulatedClockIso).toBe("2026-12-15T04:00:00.000Z");
    // Every campaign sent at most once (zero duplicate submission on timeout).
    for (const count of callsById.values()) {
      expect(count).toBe(1);
    }
    // Hidden-row equivalent dates (20 & 22) preserved intact.
    expect(sim.items.some((i) => i.plannedAt === "2026-12-20T04:00:00.000Z")).toBe(true);
    expect(sim.items.some((i) => i.plannedAt === "2026-12-22T04:00:00.000Z")).toBe(true);
    expect(sim.payloadPreviews).toHaveLength(16);
    expect(sim.payloadPreviews.every((p) => p.payload?.send_at.endsWith("11:00 +07:00"))).toBe(true);
  });
});
