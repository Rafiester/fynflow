import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canEditTimeline } from "@/lib/auth/permissions";
import { computeCampaignContentFingerprint } from "@/services/webpushr/content-fingerprint";
import { createLocalCampaignsStore } from "@/services/webpushr/local-campaigns";
import {
  scheduleSingleCampaign,
  type SchedulingDependencies,
} from "@/services/webpushr/scheduling";
import {
  evaluateCampaignEligibility,
  getChangedApprovedFields,
} from "./eligibility";
import {
  campaignActionSchema,
  campaignDraftFieldsSchema,
  type PushCampaign,
} from "./model";

const NOW_ISO = "2027-01-15T03:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const FUTURE_ISO = "2027-01-15T04:00:00.000Z";
const CONN_FP = "conn-fp-12345678";

function fpFor(c: Partial<PushCampaign>, connFp: string | null = CONN_FP): string {
  return computeCampaignContentFingerprint({
    notificationTitle: c.notificationTitle ?? "Sample Title",
    notificationMessage: c.notificationMessage ?? "Sample body message.",
    targetUrl: c.targetUrl ?? "https://example.com/offer",
    imageAssetId: c.imageAssetId ?? null,
    audience: c.audience ?? "all_subscribers",
    connectionFingerprint: connFp,
  });
}

function makeCampaign(overrides: Partial<PushCampaign> = {}): PushCampaign {
  const base: PushCampaign = {
    id: "11111111-1111-4111-8111-111111111111",
    campaignName: "Sample Campaign",
    notificationTitle: "Sample Title",
    notificationMessage: "Sample body message.",
    targetUrl: "https://example.com/offer",
    plannedAt: FUTURE_ISO,
    timezone: "Asia/Jakarta",
    audience: "all_subscribers",
    status: "draft",
    providerCampaignId: null,
    imageAssetId: null,
    sourceProvenance: "import",
    sourceApprovalStatus: "approved",
    sourceApprovalRaw: "Approved",
    sourceApprovedFingerprint: null,
    reviewedContentFingerprint: null,
    originalTitle: "Sample Title",
    originalMessage: "Sample body message.",
    originalTargetUrl: "https://example.com/offer",
    originalImageAssetId: null,
    reviewStatus: "approved",
    imageReviewStatus: "no_image",
    createdBy: null,
    createdByName: null,
    updatedBy: null,
    updatedByName: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    revision: "22222222-2222-4222-8222-222222222222",
    ...overrides,
  };
  if (
    overrides.sourceApprovedFingerprint === undefined &&
    base.sourceProvenance === "import" &&
    base.sourceApprovalStatus === "approved"
  ) {
    base.sourceApprovedFingerprint = fpFor(base);
  }
  return base;
}

function makeScheduleDeps(
  campaign: PushCampaign,
  overrides: Partial<SchedulingDependencies> = {},
): SchedulingDependencies {
  return {
    deliveryEnabled: true,
    nowMs: NOW_MS,
    loadCampaign: vi.fn(async () => campaign),
    loadConnection: vi.fn(async () => ({
      connected: true,
      websiteName: "Demo Site",
      websiteUrl: "https://example.com",
      connectionFingerprint: CONN_FP,
      credentials: { apiKey: "k_test", authToken: "t_test" },
    })),
    checkImageExists: vi.fn(async () => true),
    publishImage: vi.fn(async () => ({
      publicUrl: "https://cdn.example.com/api/webpushr/images/tok",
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
      providerCampaignId: "55555",
    })),
    markAccepted: vi.fn(async () => undefined),
    markRejected: vi.fn(async () => undefined),
    markUnknown: vi.fn(async () => undefined),
    writeAudit: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("Phase 6.1 strict-offline approval protection & eligibility", () => {
  const originalFetch = globalThis.fetch;
  let tempDir: string | null = null;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("External network requests are forbidden in offline tests.");
    }) as unknown as typeof fetch;
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("allows intact approved imported campaign with matching server fingerprint", () => {
    const campaign = makeCampaign();
    const result = evaluateCampaignEligibility(campaign, {
      connected: true,
      websiteUrl: "https://example.com",
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(campaign),
      requireFingerprintMatch: true,
    });
    expect(result.contentApproved).toBe(true);
    expect(result.imageConfirmed).toBe(true);
    expect(result.schedulingEligible).toBe(true);
    expect(result.approvalBadge).toBe("approved");
  });

  it("blocks pending and rejected source approvals even if reviewed fields are forged", () => {
    for (const status of ["pending", "rejected"] as const) {
      const c = makeCampaign({
        sourceApprovalStatus: status,
        sourceApprovalRaw: status === "pending" ? "Waiting" : "Rejected",
        reviewStatus: "confirmed",
        reviewedContentFingerprint: fpFor({}),
      });
      const res = evaluateCampaignEligibility(c, {
        connected: true,
        websiteUrl: "https://example.com",
        nowMs: NOW_MS,
        computedContentFingerprint: fpFor(c),
        requireFingerprintMatch: true,
      });
      expect(res.contentApproved).toBe(false);
      expect(res.schedulingEligible).toBe(false);
      expect(res.approvalBadge).toBe(status === "pending" ? "pending_approval" : "rejected");
    }
  });

  it("blocks missing/unknown imported approval and manual drafts until explicitly confirmed", () => {
    const missing = makeCampaign({
      sourceApprovalStatus: "missing",
      sourceApprovedFingerprint: null,
      reviewStatus: "needs_review",
    });
    const resMissing = evaluateCampaignEligibility(missing, {
      connected: true,
      websiteUrl: "https://example.com",
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(missing),
      requireFingerprintMatch: true,
    });
    expect(resMissing.schedulingEligible).toBe(false);
    expect(resMissing.approvalBadge).toBe("review_required");

    const manual = makeCampaign({
      sourceProvenance: "manual",
      sourceApprovalStatus: null,
      sourceApprovedFingerprint: null,
      reviewStatus: "needs_review",
    });
    const resManual = evaluateCampaignEligibility(manual, {
      connected: true,
      websiteUrl: "https://example.com",
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(manual),
      requireFingerprintMatch: true,
    });
    expect(resManual.schedulingEligible).toBe(false);
    expect(resManual.approvalBadge).toBe("manual_draft");
  });

  it("detects substantive modification (title/message/URL/connection/image) and exposes exact diff", () => {
    const original = makeCampaign();
    const modified = makeCampaign({
      notificationTitle: "Edited Headline",
      sourceApprovedFingerprint: original.sourceApprovedFingerprint,
    });
    const res = evaluateCampaignEligibility(modified, {
      connected: true,
      websiteUrl: "https://example.com",
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(modified),
      requireFingerprintMatch: true,
    });
    expect(res.modifiedAfterApproval).toBe(true);
    expect(res.schedulingEligible).toBe(false);
    expect(res.approvalBadge).toBe("modified_after_approval");
    expect(getChangedApprovedFields(modified)).toEqual([
      {
        field: "notificationTitle",
        label: "Notification Title",
        original: "Sample Title",
        current: "Edited Headline",
      },
    ]);

    // Connection / target website change invalidates approval fingerprint too!
    const otherConn = evaluateCampaignEligibility(original, {
      connected: true,
      websiteUrl: "https://other.example.com",
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(original, "other-conn-fp"),
      requireFingerprintMatch: true,
    });
    expect(otherConn.modifiedAfterApproval).toBe(true);
    expect(otherConn.schedulingEligible).toBe(false);
  });

  it("does NOT approve legacy drafts missing a verifiable fingerprint baseline", () => {
    const legacy = makeCampaign({
      sourceProvenance: null,
      sourceApprovalStatus: "approved",
      sourceApprovedFingerprint: null,
      reviewedContentFingerprint: null,
      reviewStatus: null,
    });
    const res = evaluateCampaignEligibility(legacy, {
      connected: true,
      websiteUrl: "https://example.com",
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(legacy),
      requireFingerprintMatch: true,
    });
    expect(res.schedulingEligible).toBe(false);
    expect(res.approvalBadge).toBe("review_required");
  });

  it("blocks unconfirmed, ambiguous, unmatched, and missing image assets", () => {
    for (const imgStatus of ["needs_review", "ambiguous", "unmatched"] as const) {
      const c = makeCampaign({
        imageAssetId: imgStatus === "unmatched" ? null : "66666666-6666-4666-8666-666666666666",
        imageReviewStatus: imgStatus,
      });
      const res = evaluateCampaignEligibility(c, {
        connected: true,
        websiteUrl: "https://example.com",
        imageAvailable: true,
        publicBaseUrlConfigured: true,
        nowMs: NOW_MS,
        computedContentFingerprint: fpFor(c),
        requireFingerprintMatch: true,
      });
      expect(res.imageConfirmed).toBe(false);
      expect(res.schedulingEligible).toBe(false);
      expect(res.approvalBadge).toBe("image_review_required");
    }

    const missingFile = makeCampaign({
      imageAssetId: "66666666-6666-4666-8666-666666666666",
      imageReviewStatus: "confirmed",
    });
    const resMissing = evaluateCampaignEligibility(missingFile, {
      connected: true,
      websiteUrl: "https://example.com",
      imageAvailable: false,
      publicBaseUrlConfigured: true,
      nowMs: NOW_MS,
      computedContentFingerprint: fpFor(missingFile),
      requireFingerprintMatch: true,
    });
    expect(resMissing.imageConfirmed).toBe(false);
    expect(resMissing.schedulingEligible).toBe(false);
  });

  it("rejects arbitrary client attempts to mutate sourceApprovalStatus or fingerprints", () => {
    const forgedDraft = campaignDraftFieldsSchema.safeParse({
      campaignName: "Test",
      notificationTitle: "T",
      notificationMessage: "M",
      targetUrl: "https://example.com",
      plannedDate: "2027-01-20",
      plannedTime: "11:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      sourceApprovalStatus: "approved",
    });
    expect(forgedDraft.success).toBe(false);

    const forgedReview = campaignActionSchema.safeParse({
      action: "confirm_review",
      id: "11111111-1111-4111-8111-111111111111",
      revision: "22222222-2222-4222-8222-222222222222",
      confirmed: false,
    });
    expect(forgedReview.success).toBe(false);
    expect(canEditTimeline("management_viewer")).toBe(false);
    expect(canEditTimeline("project_manager")).toBe(true);
    expect(canEditTimeline("administrator")).toBe(true);
  });

  it("never calls provider, rate-slot, claim, or image publisher when approval fails", async () => {
    const pending = makeCampaign({ sourceApprovalStatus: "pending", reviewStatus: "blocked" });
    const deps = makeScheduleDeps(pending);
    await expect(
      scheduleSingleCampaign(
        {
          campaignId: pending.id,
          expectedRevision: pending.revision,
          operationId: "44444444-4444-4444-8444-444444444444",
          actorUserId: "55555555-5555-4555-8555-555555555555",
          connectionFingerprint: CONN_FP,
        },
        deps,
      ),
    ).rejects.toThrow(/pending/i);
    expect(deps.publishImage).not.toHaveBeenCalled();
    expect(deps.claimRateSlot).not.toHaveBeenCalled();
    expect(deps.claimSchedule).not.toHaveBeenCalled();
    expect(deps.sendPush).not.toHaveBeenCalled();
  });

  it("persists review confirmation, invalidates on substantive edit, preserves on date-only edit, and protects duplicate bypass (local store)", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-p61-"));
    const store = createLocalCampaignsStore(tempDir);

    const created = await store.createDraft({
      campaignName: "Manual Launch",
      notificationTitle: "Hello World",
      notificationMessage: "Body text here.",
      targetUrl: "https://example.com/a",
      plannedDate: "2027-01-20",
      plannedTime: "11:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
    });
    expect(created.sourceProvenance).toBe("manual");
    expect(created.reviewStatus).toBe("needs_review");

    // Explicit review confirmation
    const reviewed = await store.confirmReview({
      id: created.id,
      expectedRevision: created.revision,
      connectionFingerprint: null,
      reason: "Checked by PM",
    });
    expect(reviewed.reviewStatus).toBe("confirmed");
    expect(reviewed.reviewedContentFingerprint).toBeTruthy();

    // Non-substantive date/time/name edit preserves review confirmation!
    const dateEdited = await store.updateDraft(reviewed.id, reviewed.revision, {
      campaignName: "Manual Launch Renamed",
      notificationTitle: "Hello World",
      notificationMessage: "Body text here.",
      targetUrl: "https://example.com/a",
      plannedDate: "2027-01-22",
      plannedTime: "14:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
    });
    expect(dateEdited.reviewStatus).toBe("confirmed");
    expect(dateEdited.reviewedContentFingerprint).toBe(reviewed.reviewedContentFingerprint);

    // Reload from disk confirms persistence
    const reloaded = await createLocalCampaignsStore(tempDir).get(dateEdited.id);
    expect(reloaded.reviewStatus).toBe("confirmed");

    // Duplicate draft clears review confirmation & scheduling authorization
    const dup = await store.duplicateDraft(reloaded.id);
    expect(dup.sourceProvenance).toBe("duplicate");
    expect(dup.reviewStatus).toBe("needs_review");
    expect(dup.reviewedContentFingerprint).toBeNull();
    expect(dup.providerCampaignId).toBeNull();

    // Substantive title edit invalidates prior confirmation
    const copyEdited = await store.updateDraft(reloaded.id, reloaded.revision, {
      campaignName: "Manual Launch Renamed",
      notificationTitle: "Changed Headline",
      notificationMessage: "Body text here.",
      targetUrl: "https://example.com/a",
      plannedDate: "2027-01-22",
      plannedTime: "14:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
    });
    expect(copyEdited.reviewStatus).toBe("needs_review");
    expect(copyEdited.reviewedContentFingerprint).toBeNull();
  });
});
