import { describe, expect, it, vi } from "vitest";
import { formatWebpushrSendAt } from "@/features/webpushr/campaigns/calendar-utils";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  findDuplicateCampaignWarnings,
  isWebpushrDeliveryEnabled,
  validateCampaignForScheduling,
} from "@/features/webpushr/campaigns/scheduling-model";
import { canEditTimeline } from "@/lib/auth/permissions";
import { evaluateAssetEligibility } from "./assets/eligibility";
import { WebpushrClient } from "./client";
import { computeCampaignContentFingerprint } from "./content-fingerprint";
import { scheduleSingleCampaign, type SchedulingDependencies } from "./scheduling";

const NOW_ISO = "2027-01-15T03:00:00.000Z"; // 10:00 WIB
const NOW_MS = Date.parse(NOW_ISO);
const FUTURE_ISO = "2027-01-15T04:00:00.000Z"; // 11:00 WIB (+60 min)
const TEST_CONN_FP = "fp-12345678";

function makeDraft(overrides: Partial<PushCampaign> = {}): PushCampaign {
  const base: PushCampaign = {
    id: "11111111-1111-4111-8111-111111111111",
    campaignName: "Fronx Campaign",
    notificationTitle: "Discover Suzuki Fronx",
    notificationMessage: "Explore the latest features.",
    targetUrl: "https://auto.suzuki.co.id/cars/fronx",
    plannedAt: FUTURE_ISO,
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "draft",
    providerCampaignId: null,
    imageAssetId: null,
    sourceProvenance: "import",
    sourceApprovalStatus: "approved",
    sourceApprovalRaw: "Approved",
    reviewStatus: "approved",
    imageReviewStatus: overrides.imageAssetId ? "confirmed" : "no_image",
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    revision: "22222222-2222-4222-8222-222222222222",
    ...overrides,
  };
  if (overrides.sourceApprovedFingerprint === undefined) {
    base.sourceApprovedFingerprint = computeCampaignContentFingerprint({
      notificationTitle: base.notificationTitle,
      notificationMessage: base.notificationMessage,
      targetUrl: base.targetUrl,
      imageAssetId: base.imageAssetId ?? null,
      audience: base.audience,
      connectionFingerprint: TEST_CONN_FP,
    });
  }
  return base;
}

function makeDeps(overrides: Partial<SchedulingDependencies> = {}): SchedulingDependencies {
  return {
    deliveryEnabled: true,
    nowMs: NOW_MS,
    loadCampaign: vi.fn(async () => makeDraft()),
    loadConnection: vi.fn(async () => ({
      connected: true,
      websiteName: "Suzuki Indonesia",
      websiteUrl: "https://suzuki.co.id",
      connectionFingerprint: "fp-12345678",
      credentials: { apiKey: "k_test", authToken: "t_test" },
    })),
    checkImageExists: vi.fn(async () => true),
    publishImage: vi.fn(async () => ({
      publicUrl: "https://fynflow.example.com/api/webpushr/images/tok_abc",
    })),
    rollbackImage: vi.fn(async () => true),
    publicBaseUrlConfigured: true,
    claimRateSlot: vi.fn(async () => true),
    claimSchedule: vi.fn(async () => ({
      claimed: true as const,
      attemptId: "33333333-3333-4333-8333-333333333333",
    })),
    sendPush: vi.fn(async () => ({
      outcome: "accepted" as const,
      providerCampaignId: "12345",
    })),
    markAccepted: vi.fn(async () => undefined),
    markRejected: vi.fn(async () => undefined),
    markUnknown: vi.fn(async () => undefined),
    writeAudit: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("webpushr send_at formatting & delivery validation", () => {
  it("converts UTC to Webpushr send_at format independent of browser/server timezone", () => {
    expect(formatWebpushrSendAt("2027-01-15T04:00:00.000Z", "Asia/Jakarta")).toBe(
      "2027-01-15 11:00 +07:00",
    );
    // Year boundary crossing UTC -> WIB
    expect(formatWebpushrSendAt("2026-12-31T20:30:00.000Z", "Asia/Jakarta")).toBe(
      "2027-01-01 03:30 +07:00",
    );
    expect(formatWebpushrSendAt("2027-01-15T04:00:00.000Z", "Asia/Makassar")).toBe(
      "2027-01-15 12:00 +08:00",
    );
  });

  it("enforces minimum 10-minute buffer, required fields, connection, and viewer RBAC", () => {
    expect(canEditTimeline("management_viewer")).toBe(false);
    expect(canEditTimeline("project_manager")).toBe(true);
    expect(canEditTimeline("administrator")).toBe(true);

    // Too soon (5 min < 10 min buffer)
    const tooSoon = validateCampaignForScheduling(
      makeDraft({ plannedAt: new Date(NOW_MS + 5 * 60 * 1000).toISOString() }),
      { connected: true, websiteUrl: "https://suzuki.co.id", nowMs: NOW_MS },
    );
    expect(tooSoon.ready).toBe(false);
    expect(tooSoon.issues.some((i) => i.message.includes("10 minutes"))).toBe(true);

    // Missing title / URL / connection
    const missing = validateCampaignForScheduling(
      makeDraft({ notificationTitle: null, targetUrl: null }),
      { connected: false, websiteUrl: null, nowMs: NOW_MS },
    );
    expect(missing.ready).toBe(false);
    expect(missing.issues.length).toBeGreaterThanOrEqual(3);

    // Feature flag defaults to false (fail-closed)
    delete process.env.WEBPUSHR_DELIVERY_ENABLED;
    expect(isWebpushrDeliveryEnabled()).toBe(false);
  });

  it("protects scheduling and schedule_unknown campaign assets from cleanup", () => {
    for (const status of ["scheduling", "schedule_unknown", "scheduled"] as const) {
      const res = evaluateAssetEligibility(
        {
          id: "asset-1",
          sizeBytes: 1024,
          orphanedAt: null,
          deletionState: "active",
          references: [{ campaignId: "c1", campaignName: "Test", status, deliveredAt: null }],
        },
        { imageRetentionDays: 30, orphanRetentionDays: 7, nowMs: NOW_MS },
      );
      expect(res.eligibleForCleanup).toBe(false);
      expect(res.lifecycleStatus).toBe("protected");
    }
  });

  it("detects local duplicate campaigns", () => {
    const target = makeDraft();
    const other = makeDraft({
      id: "99999999-9999-4999-8999-999999999999",
      campaignName: "Existing Scheduled",
      status: "scheduled",
    });
    const warnings = findDuplicateCampaignWarnings(target, [target, other]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.campaignId).toBe(other.id);
  });
});

describe("WebpushrClient.sendScheduledPushToAll safeguards", () => {
  it("refuses missing/invalid send_at without calling fetch (no instant fallback)", async () => {
    const mockFetch = vi.fn();
    const client = new WebpushrClient(
      { apiKey: "k", authToken: "t" },
      mockFetch as unknown as typeof fetch,
    );
    const res = await client.sendScheduledPushToAll({
      name: "Test",
      title: "Title",
      message: "Msg",
      target_url: "https://example.com",
      send_at: "",
    });
    expect(res.outcome).toBe("rejected");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("classifies accepted, rejected, missing ID, timeout, and 5xx outcomes accurately", async () => {
    const payload = {
      name: "Fronx",
      title: "Title",
      message: "Msg",
      target_url: "https://example.com",
      send_at: "2027-01-15 11:00 +07:00",
    };

    const okClient = new WebpushrClient(
      { apiKey: "k", authToken: "t" },
      (async () =>
        new Response(JSON.stringify({ status: "success", ID: 98765 }), {
          status: 200,
        })) as unknown as typeof fetch,
    );
    expect(await okClient.sendScheduledPushToAll(payload)).toEqual({
      outcome: "accepted",
      providerCampaignId: "98765",
    });

    const noIdClient = new WebpushrClient(
      { apiKey: "k", authToken: "t" },
      (async () =>
        new Response(JSON.stringify({ status: "success" }), { status: 200 })) as unknown as typeof fetch,
    );
    expect((await noIdClient.sendScheduledPushToAll(payload)).outcome).toBe("unknown");

    const failClient = new WebpushrClient(
      { apiKey: "k", authToken: "t" },
      (async () =>
        new Response(JSON.stringify({ status: "failure", description: "bad" }), {
          status: 400,
        })) as unknown as typeof fetch,
    );
    expect((await failClient.sendScheduledPushToAll(payload)).outcome).toBe("rejected");

    const timeoutClient = new WebpushrClient(
      { apiKey: "k", authToken: "t" },
      (async () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }) as unknown as typeof fetch,
    );
    expect((await timeoutClient.sendScheduledPushToAll(payload)).outcome).toBe("unknown");

    const serverErrClient = new WebpushrClient(
      { apiKey: "k", authToken: "t" },
      (async () => new Response("err", { status: 503 })) as unknown as typeof fetch,
    );
    expect((await serverErrClient.sendScheduledPushToAll(payload)).outcome).toBe("unknown");
  });
});

describe("scheduleSingleCampaign orchestration & safety", () => {
  const input = {
    campaignId: "11111111-1111-4111-8111-111111111111",
    expectedRevision: "22222222-2222-4222-8222-222222222222",
    operationId: "44444444-4444-4444-8444-444444444444",
    actorUserId: "55555555-5555-4555-8555-555555555555",
    connectionFingerprint: "fp-12345678",
  };

  it("blocks scheduling when WEBPUSHR_DELIVERY_ENABLED is false", async () => {
    const deps = makeDeps({ deliveryEnabled: false });
    await expect(scheduleSingleCampaign(input, deps)).rejects.toThrow(/disabled/i);
    expect(deps.sendPush).not.toHaveBeenCalled();
  });

  it("publishes image, sends scheduled push, and records accepted ID", async () => {
    const deps = makeDeps({
      loadCampaign: vi.fn(async () =>
        makeDraft({ imageAssetId: "66666666-6666-4666-8666-666666666666" }),
      ),
    });
    const res = await scheduleSingleCampaign(input, deps);
    expect(res.outcome).toBe("accepted");
    expect(res.providerCampaignId).toBe("12345");
    expect(deps.publishImage).toHaveBeenCalledOnce();
    expect(deps.markAccepted).toHaveBeenCalledOnce();
    expect(deps.sendPush).toHaveBeenCalledWith(
      { apiKey: "k_test", authToken: "t_test" },
      expect.objectContaining({
        send_at: "2027-01-15 11:00 +07:00",
        image: "https://fynflow.example.com/api/webpushr/images/tok_abc",
      }),
    );
  });

  it("prevents duplicate operations, revision conflicts, and concurrent attempts", async () => {
    const dupDeps = makeDeps({
      claimSchedule: vi.fn(async () => ({
        claimed: false as const,
        reason: "duplicate_operation",
        attemptId: "att-1",
        providerCampaignId: "12345",
      })),
    });
    const dup = await scheduleSingleCampaign(input, dupDeps);
    expect(dup.outcome).toBe("duplicate_operation");
    expect(dupDeps.sendPush).not.toHaveBeenCalled();

    const revDeps = makeDeps({
      claimSchedule: vi.fn(async () => ({
        claimed: false as const,
        reason: "revision_conflict",
      })),
    });
    await expect(scheduleSingleCampaign(input, revDeps)).rejects.toThrow(/another session/i);
    expect(revDeps.sendPush).not.toHaveBeenCalled();

    const activeDeps = makeDeps({
      claimSchedule: vi.fn(async () => ({
        claimed: false as const,
        reason: "active_attempt_exists",
      })),
    });
    await expect(scheduleSingleCampaign(input, activeDeps)).rejects.toThrow(/uncertain/i);
    expect(activeDeps.sendPush).not.toHaveBeenCalled();
  });

  it("rolls back unused image publication on definitive rejection", async () => {
    const deps = makeDeps({
      loadCampaign: vi.fn(async () =>
        makeDraft({ imageAssetId: "66666666-6666-4666-8666-666666666666" }),
      ),
      sendPush: vi.fn(async () => ({
        outcome: "rejected" as const,
        errorCode: "provider_rejected",
        message: "Rejected",
      })),
    });
    const res = await scheduleSingleCampaign(input, deps);
    expect(res.outcome).toBe("rejected");
    expect(deps.rollbackImage).toHaveBeenCalledOnce();
    expect(deps.markRejected).toHaveBeenCalledOnce();
  });

  it("keeps image published and marks unknown on timeout or DB failure after accept", async () => {
    const timeoutDeps = makeDeps({
      loadCampaign: vi.fn(async () =>
        makeDraft({ imageAssetId: "66666666-6666-4666-8666-666666666666" }),
      ),
      sendPush: vi.fn(async () => ({
        outcome: "unknown" as const,
        errorCode: "timeout",
        message: "uncertain",
      })),
    });
    const res1 = await scheduleSingleCampaign(input, timeoutDeps);
    expect(res1.outcome).toBe("unknown");
    expect(timeoutDeps.rollbackImage).not.toHaveBeenCalled();
    expect(timeoutDeps.markUnknown).toHaveBeenCalledOnce();

    const dbFailDeps = makeDeps({
      loadCampaign: vi.fn(async () =>
        makeDraft({ imageAssetId: "66666666-6666-4666-8666-666666666666" }),
      ),
      markAccepted: vi.fn(async () => {
        throw new Error("DB down");
      }),
    });
    const res2 = await scheduleSingleCampaign(input, dbFailDeps);
    expect(res2.outcome).toBe("unknown");
    expect(dbFailDeps.rollbackImage).not.toHaveBeenCalled();
    expect(dbFailDeps.markUnknown).toHaveBeenCalledOnce();
  });
});
