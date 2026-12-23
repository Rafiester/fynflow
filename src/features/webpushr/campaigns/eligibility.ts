import { isValidIanaTimeZone } from "@/features/webpushr/model";
import {
  CAMPAIGN_MESSAGE_MAX,
  CAMPAIGN_NAME_MAX,
  CAMPAIGN_TITLE_MAX,
  CAMPAIGN_URL_MAX,
  type PushCampaign,
} from "./model";

export const SOURCE_PROVENANCES = ["manual", "import", "duplicate"] as const;
export type SourceProvenance = (typeof SOURCE_PROVENANCES)[number];

export const REVIEW_STATUSES = [
  "not_required",
  "approved",
  "needs_review",
  "blocked",
  "confirmed",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const IMAGE_REVIEW_STATUSES = [
  "confirmed",
  "needs_review",
  "ambiguous",
  "unmatched",
  "no_image",
] as const;
export type ImageReviewStatus = (typeof IMAGE_REVIEW_STATUSES)[number];

export type ApprovalBadgeState =
  | "approved"
  | "pending_approval"
  | "rejected"
  | "modified_after_approval"
  | "review_required"
  | "image_review_required"
  | "manual_draft";

export type EligibilitySeverity = "info" | "warning" | "blocked";

export interface EligibilityIssue {
  code: string;
  field: string;
  severity: EligibilitySeverity;
  message: string;
}

export interface CampaignEligibilityResult {
  draftValid: boolean;
  importEligible: boolean;
  contentApproved: boolean;
  imageConfirmed: boolean;
  deliveryValid: boolean;
  schedulingEligible: boolean;
  modifiedAfterApproval: boolean;
  approvalBadge: ApprovalBadgeState;
  issues: EligibilityIssue[];
}

export interface EligibilityContext {
  connected?: boolean;
  websiteUrl?: string | null;
  imageAvailable?: boolean;
  publicBaseUrlConfigured?: boolean;
  minBufferMinutes?: number;
  nowMs?: number;
  /**
   * Server-computed SHA-256 content fingerprint of the persisted campaign
   * bound to the current target website connection fingerprint.
   * NEVER accept this value from a client request.
   */
  computedContentFingerprint?: string | null;
  /** Whether to strictly require server-side fingerprint match (default true on server). */
  requireFingerprintMatch?: boolean;
  hasBlockingAttempt?: boolean;
  /**
   * When true (instant delivery / Send Now), the future-delivery-time buffer rule is
   * skipped. All content, approval, image, connection, and status rules still apply.
   */
  skipScheduleTimeCheck?: boolean;
}

export interface ChangedApprovedField {
  field: "notificationTitle" | "notificationMessage" | "targetUrl" | "imageAssetId";
  label: string;
  original: string | null;
  current: string | null;
}

export const APPROVAL_BADGE_META: Record<
  ApprovalBadgeState,
  {
    label: string;
    variant: "success" | "warning" | "error" | "neutral" | "info";
    description: string;
  }
> = {
  approved: {
    label: "Approved",
    variant: "success",
    description: "Content approved or reviewed for delivery.",
  },
  pending_approval: {
    label: "Pending Approval",
    variant: "warning",
    description: "Source approval is pending. Scheduling is blocked.",
  },
  rejected: {
    label: "Rejected",
    variant: "error",
    description: "Source approval was rejected. Scheduling is blocked.",
  },
  modified_after_approval: {
    label: "Modified After Approval",
    variant: "warning",
    description: "Substantive content changed after approval. Re-review required.",
  },
  review_required: {
    label: "Review Required",
    variant: "warning",
    description: "Content requires explicit internal review before scheduling.",
  },
  image_review_required: {
    label: "Image Review Required",
    variant: "warning",
    description: "Confirm or resolve the campaign image before scheduling.",
  },
  manual_draft: {
    label: "Manual Draft",
    variant: "neutral",
    description: "Manual campaign requires internal review confirmation before scheduling.",
  },
};

export function getChangedApprovedFields(
  campaign: Pick<
    PushCampaign,
    | "originalTitle"
    | "originalMessage"
    | "originalTargetUrl"
    | "originalImageAssetId"
    | "notificationTitle"
    | "notificationMessage"
    | "targetUrl"
    | "imageAssetId"
  >,
): ChangedApprovedField[] {
  const changed: ChangedApprovedField[] = [];
  if (
    campaign.originalTitle !== undefined &&
    campaign.originalTitle !== null &&
    (campaign.originalTitle ?? "") !== (campaign.notificationTitle ?? "")
  ) {
    changed.push({
      field: "notificationTitle",
      label: "Notification Title",
      original: campaign.originalTitle,
      current: campaign.notificationTitle ?? null,
    });
  }
  if (
    campaign.originalMessage !== undefined &&
    campaign.originalMessage !== null &&
    (campaign.originalMessage ?? "") !== (campaign.notificationMessage ?? "")
  ) {
    changed.push({
      field: "notificationMessage",
      label: "Notification Message",
      original: campaign.originalMessage,
      current: campaign.notificationMessage ?? null,
    });
  }
  if (
    campaign.originalTargetUrl !== undefined &&
    campaign.originalTargetUrl !== null &&
    (campaign.originalTargetUrl ?? "").trim() !== (campaign.targetUrl ?? "").trim()
  ) {
    changed.push({
      field: "targetUrl",
      label: "Destination URL",
      original: campaign.originalTargetUrl,
      current: campaign.targetUrl ?? null,
    });
  }
  if (
    campaign.originalImageAssetId !== undefined &&
    (campaign.originalImageAssetId ?? null) !== (campaign.imageAssetId ?? null) &&
    !(campaign.originalImageAssetId === null && campaign.imageAssetId == null)
  ) {
    // Only report image change when an original baseline exists or an image is currently set.
    if (campaign.originalImageAssetId !== null || campaign.imageAssetId) {
      changed.push({
        field: "imageAssetId",
        label: "Campaign Image",
        original: campaign.originalImageAssetId ?? null,
        current: campaign.imageAssetId ?? null,
      });
    }
  }
  return changed;
}

function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && !/\s/.test(url);
  } catch {
    return false;
  }
}

/**
 * Centralized scheduling eligibility evaluator shared by single scheduling,
 * future bulk scheduling, campaign detail, table badges, and review views.
 */
export function evaluateCampaignEligibility(
  campaign: PushCampaign,
  ctx: EligibilityContext = {},
): CampaignEligibilityResult {
  const issues: EligibilityIssue[] = [];
  const nowMs = ctx.nowMs ?? Date.now();
  const bufferMinutes = ctx.minBufferMinutes ?? 10;
  const requireFp = ctx.requireFingerprintMatch ?? true;

  // --- 1. Draft validity ---
  let draftValid = true;
  if (!campaign.campaignName.trim() || campaign.campaignName.length > CAMPAIGN_NAME_MAX) {
    draftValid = false;
    issues.push({
      code: "invalid_campaign_name",
      field: "campaignName",
      severity: "blocked",
      message: !campaign.campaignName.trim()
        ? "Campaign name is required."
        : `Campaign name must be ${CAMPAIGN_NAME_MAX} characters or fewer.`,
    });
  }

  if (!isValidIanaTimeZone(campaign.timezone)) {
    draftValid = false;
    issues.push({
      code: "invalid_timezone",
      field: "timezone",
      severity: "blocked",
      message: "Select a valid IANA timezone.",
    });
  }

  const plannedMs = Date.parse(campaign.plannedAt);
  if (!Number.isFinite(plannedMs)) {
    draftValid = false;
    issues.push({
      code: "invalid_planned_at",
      field: "plannedAt",
      severity: "blocked",
      message: "A valid delivery date and time are required.",
    });
  }

  const rawUrl = campaign.targetUrl?.trim() ?? "";
  if (rawUrl && (rawUrl.length > CAMPAIGN_URL_MAX || !isValidHttpUrl(rawUrl))) {
    draftValid = false;
    issues.push({
      code: "invalid_url",
      field: "targetUrl",
      severity: "blocked",
      message:
        rawUrl.length > CAMPAIGN_URL_MAX
          ? `Destination URL must be ${CAMPAIGN_URL_MAX} characters or fewer.`
          : "Destination URL must be a valid HTTP or HTTPS URL.",
    });
  }

  // --- 2. Content completeness (import & delivery) ---
  let importEligible = draftValid;
  let deliveryValid = draftValid;

  const title = campaign.notificationTitle?.trim() ?? "";
  if (!title) {
    importEligible = false;
    deliveryValid = false;
    issues.push({
      code: "missing_title",
      field: "notificationTitle",
      severity: "blocked",
      message: "Notification title is required.",
    });
  } else if ((campaign.notificationTitle?.length ?? 0) > CAMPAIGN_TITLE_MAX) {
    importEligible = false;
    deliveryValid = false;
    issues.push({
      code: "title_too_long",
      field: "notificationTitle",
      severity: "blocked",
      message: `Notification title must be ${CAMPAIGN_TITLE_MAX} characters or fewer.`,
    });
  }

  const message = campaign.notificationMessage?.trim() ?? "";
  if (!message) {
    importEligible = false;
    deliveryValid = false;
    issues.push({
      code: "missing_message",
      field: "notificationMessage",
      severity: "blocked",
      message: "Notification message is required.",
    });
  } else if ((campaign.notificationMessage?.length ?? 0) > CAMPAIGN_MESSAGE_MAX) {
    importEligible = false;
    deliveryValid = false;
    issues.push({
      code: "message_too_long",
      field: "notificationMessage",
      severity: "blocked",
      message: `Notification message must be ${CAMPAIGN_MESSAGE_MAX} characters or fewer.`,
    });
  }

  if (!rawUrl) {
    importEligible = false;
    deliveryValid = false;
    issues.push({
      code: "missing_url",
      field: "targetUrl",
      severity: "blocked",
      message: "Destination URL is missing.",
    });
  }

  if (ctx.connected === false || (ctx.connected !== undefined && !ctx.websiteUrl)) {
    deliveryValid = false;
    issues.push({
      code: "not_connected",
      field: "connection",
      severity: "blocked",
      message: "Webpushr is not connected.",
    });
  }

  if (
    !ctx.skipScheduleTimeCheck &&
    Number.isFinite(plannedMs) &&
    plannedMs < nowMs + bufferMinutes * 60 * 1000
  ) {
    deliveryValid = false;
    issues.push({
      code: "delivery_time_too_soon",
      field: "plannedAt",
      severity: "blocked",
      message: `Select a delivery time at least ${bufferMinutes} minutes from now.`,
    });
  }

  if (campaign.status !== "draft") {
    deliveryValid = false;
    issues.push({
      code: "invalid_status",
      field: "status",
      severity: "blocked",
      message:
        campaign.status === "schedule_unknown"
          ? "Scheduling status is uncertain. Check Webpushr before submitting again."
          : `Only draft campaigns can be scheduled (current status: ${campaign.status}).`,
    });
  }

  if (campaign.providerCampaignId) {
    deliveryValid = false;
    issues.push({
      code: "already_scheduled",
      field: "providerCampaignId",
      severity: "blocked",
      message: "This campaign already has a Webpushr campaign ID.",
    });
  }

  if (ctx.hasBlockingAttempt && !issues.some((i) => i.code === "invalid_status")) {
    deliveryValid = false;
    issues.push({
      code: "active_attempt_exists",
      field: "status",
      severity: "blocked",
      message: "Scheduling status is uncertain. Check Webpushr before submitting again.",
    });
  }

  // --- 3. Approval & modification detection ---
  const provenance: SourceProvenance | null = campaign.sourceProvenance ?? null;
  const sourceApproval = campaign.sourceApprovalStatus ?? null;
  const reviewStatus: ReviewStatus | null = campaign.reviewStatus ?? null;
  const sourceFp = campaign.sourceApprovedFingerprint ?? null;
  const reviewedFp = campaign.reviewedContentFingerprint ?? null;
  const currentFp = ctx.computedContentFingerprint ?? null;

  const sourceFpMismatch =
    Boolean(sourceFp) && Boolean(currentFp) && sourceFp !== currentFp;
  const reviewedFpMismatch =
    Boolean(reviewedFp) && Boolean(currentFp) && reviewedFp !== currentFp;

  const confirmedMatches =
    reviewStatus === "confirmed" &&
    Boolean(reviewedFp) &&
    (requireFp ? Boolean(currentFp) && reviewedFp === currentFp : !reviewedFpMismatch);

  const importApprovalIntact =
    provenance === "import" &&
    sourceApproval === "approved" &&
    reviewStatus !== "needs_review" &&
    reviewStatus !== "blocked" &&
    Boolean(sourceFp) &&
    (requireFp ? Boolean(currentFp) && sourceFp === currentFp : !sourceFpMismatch);

  let contentApproved = false;
  let modifiedAfterApproval = false;
  let approvalBadge: ApprovalBadgeState = "review_required";

  if (sourceApproval === "rejected") {
    contentApproved = false;
    approvalBadge = "rejected";
    issues.push({
      code: "approval_rejected",
      field: "approval",
      severity: "blocked",
      message: `Source approval is Rejected${campaign.sourceApprovalRaw ? ` ("${campaign.sourceApprovalRaw}")` : ""}. Scheduling is blocked.`,
    });
  } else if (sourceApproval === "pending") {
    contentApproved = false;
    approvalBadge = "pending_approval";
    issues.push({
      code: "approval_pending",
      field: "approval",
      severity: "blocked",
      message: "Source approval is Pending. Scheduling is blocked until approved.",
    });
  } else if (confirmedMatches) {
    contentApproved = true;
    approvalBadge = "approved";
  } else if (importApprovalIntact) {
    contentApproved = true;
    approvalBadge = "approved";
  } else if (
    sourceApproval === "approved" &&
    (sourceFpMismatch || reviewedFpMismatch || reviewStatus === "needs_review")
  ) {
    contentApproved = false;
    modifiedAfterApproval = true;
    approvalBadge = "modified_after_approval";
    issues.push({
      code: "modified_after_approval",
      field: "approval",
      severity: "blocked",
      message: "Substantive content or target changed after approval. Re-review required before scheduling.",
    });
  } else if (provenance === "duplicate") {
    contentApproved = false;
    modifiedAfterApproval = sourceApproval === "approved" && sourceFpMismatch;
    approvalBadge = modifiedAfterApproval ? "modified_after_approval" : "review_required";
    issues.push({
      code: "duplicate_review_required",
      field: "approval",
      severity: "blocked",
      message: "Duplicated drafts do not inherit approval. Review and confirm content before scheduling.",
    });
  } else if (sourceApproval === "missing" || sourceApproval === "unknown") {
    contentApproved = false;
    approvalBadge = "review_required";
    issues.push({
      code: "approval_missing",
      field: "approval",
      severity: "blocked",
      message: "Imported campaign has no verified approval status. Internal review confirmation is required before scheduling.",
    });
  } else if (provenance === "manual") {
    contentApproved = false;
    approvalBadge = "manual_draft";
    issues.push({
      code: "manual_review_required",
      field: "approval",
      severity: "blocked",
      message: "Review and confirm this manual draft before scheduling.",
    });
  } else {
    contentApproved = false;
    approvalBadge = "review_required";
    issues.push({
      code: "review_required",
      field: "approval",
      severity: "blocked",
      message: "No verified approval baseline found. Review and confirm content before scheduling.",
    });
  }

  // --- 4. Image approval & availability ---
  const imageReview: ImageReviewStatus | null = campaign.imageReviewStatus ?? null;
  let imageConfirmed = true;

  if (imageReview === "needs_review" || imageReview === "ambiguous") {
    imageConfirmed = false;
    issues.push({
      code: "image_review_required",
      field: "imageAssetId",
      severity: "blocked",
      message:
        imageReview === "ambiguous"
          ? "Image match is ambiguous. Confirm the selected image before scheduling."
          : "Selected image requires confirmation before scheduling.",
    });
  } else if (imageReview === "unmatched") {
    imageConfirmed = false;
    issues.push({
      code: "image_unmatched_decision_required",
      field: "imageAssetId",
      severity: "blocked",
      message: "Campaign expects an image but none is matched. Assign an image or explicitly confirm text-only delivery.",
    });
  } else if (campaign.imageAssetId && imageReview !== "confirmed") {
    imageConfirmed = false;
    issues.push({
      code: "image_review_required",
      field: "imageAssetId",
      severity: "blocked",
      message: "Confirm the campaign image before scheduling.",
    });
  }

  if (campaign.imageAssetId) {
    if (ctx.imageAvailable === false) {
      imageConfirmed = false;
      deliveryValid = false;
      issues.push({
        code: "image_asset_missing",
        field: "imageAssetId",
        severity: "blocked",
        message: "Campaign image file is missing or unavailable.",
      });
    }
    if (ctx.publicBaseUrlConfigured === false) {
      deliveryValid = false;
      issues.push({
        code: "public_base_url_missing",
        field: "imageAssetId",
        severity: "blocked",
        message:
          "Configure WEBPUSHR_ASSET_PUBLIC_BASE_URL (HTTPS) before scheduling campaigns with images.",
      });
    }
  }

  if (
    contentApproved &&
    !imageConfirmed &&
    approvalBadge === "approved"
  ) {
    approvalBadge = "image_review_required";
  }

  const schedulingEligible =
    draftValid && contentApproved && imageConfirmed && deliveryValid;

  return {
    draftValid,
    importEligible,
    contentApproved,
    imageConfirmed,
    deliveryValid,
    schedulingEligible,
    modifiedAfterApproval,
    approvalBadge,
    issues,
  };
}
