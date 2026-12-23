import { z } from "zod";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  isValidIanaTimeZone,
} from "@/features/webpushr/model";

export const CAMPAIGN_STATUSES = [
  "draft",
  "scheduling",
  "schedule_unknown",
  "scheduled",
  "sent",
  "failed",
  "cancelled",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_TITLE_MAX = 100;
export const CAMPAIGN_MESSAGE_MAX = 255;
export const CAMPAIGN_URL_MAX = 255;
export const CAMPAIGN_NAME_MAX = 120;

export const campaignPeriodSchema = z
  .string()
  .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "Choose a valid month (YYYY-MM).");

export const campaignDateSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Choose a valid date (YYYY-MM-DD).")
  .refine((value) => {
    const [y, m, d] = value.split("-").map(Number);
    if (!y || !m || !d) return false;
    const probe = new Date(Date.UTC(y, m - 1, d));
    return (
      probe.getUTCFullYear() === y &&
      probe.getUTCMonth() === m - 1 &&
      probe.getUTCDate() === d
    );
  }, "Choose a valid calendar date.");

export const campaignTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM format (e.g. 11:00).");

export const campaignTimezoneSchema = z
  .string()
  .trim()
  .min(1, "Timezone is required.")
  .max(100)
  .refine(isValidIanaTimeZone, "Select a valid IANA timezone.");

export const optionalTargetUrlSchema = z
  .string()
  .max(CAMPAIGN_URL_MAX, `Destination URL must be ${CAMPAIGN_URL_MAX} characters or fewer.`)
  .optional()
  .nullable()
  .transform((val) => {
    const trimmed = val?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((val) => {
    if (val === null) return true;
    try {
      const parsed = new URL(val);
      return (parsed.protocol === "http:" || parsed.protocol === "https:") && !/\s/.test(val);
    } catch {
      return false;
    }
  }, "Destination URL must be a valid HTTP or HTTPS URL.");

const optionalText = (max: number, label: string) =>
  z
    .string()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .optional()
    .nullable()
    .transform((val) => {
      if (val === undefined || val === null) return null;
      return val.length > 0 ? val : null;
    });

export interface CampaignImageAssetSummary {
  id: string;
  fileName: string;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
  visibility: "private" | "published";
  previewUrl: string;
  missingFile?: boolean;
}

// Intentionally preserves original copywriting (no auto-rewriting or trimming of body text).
export const campaignDraftFieldsSchema = z
  .object({
    campaignName: z
      .string()
      .max(CAMPAIGN_NAME_MAX, `Campaign name must be ${CAMPAIGN_NAME_MAX} characters or fewer.`)
      .refine((v) => v.trim().length > 0, "Campaign name is required."),
    notificationTitle: optionalText(CAMPAIGN_TITLE_MAX, "Notification title"),
    notificationMessage: optionalText(CAMPAIGN_MESSAGE_MAX, "Notification message"),
    targetUrl: optionalTargetUrlSchema,
    plannedDate: campaignDateSchema,
    plannedTime: campaignTimeSchema,
    timezone: campaignTimezoneSchema.default(DEFAULT_WEBPUSHR_TIMEZONE),
    audience: z.literal(DEFAULT_WEBPUSHR_AUDIENCE).default(DEFAULT_WEBPUSHR_AUDIENCE),
    /**
     * Asset reference update semantics:
     * - undefined: preserve existing image reference unchanged
     * - null: explicitly remove image reference
     * - uuid: attach/replace with an already-uploaded verified asset
     */
    imageAssetId: z.string().uuid().nullable().optional(),
  })
  .strict();

export type CampaignDraftFields = z.infer<typeof campaignDraftFieldsSchema>;

export const campaignActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create_draft"),
      connectionId: z.string().uuid().optional(),
      draft: campaignDraftFieldsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("update_draft"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      draft: campaignDraftFieldsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("duplicate_draft"),
      id: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("delete_draft"),
      id: z.string().uuid(),
      revision: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("bulk_delete_drafts"),
      items: z
        .array(
          z
            .object({
              id: z.string().uuid(),
              revision: z.string().uuid().optional(),
            })
            .strict(),
        )
        .min(1, "Select at least one draft to delete.")
        .max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal("attach_draft_images"),
      items: z
        .array(
          z
            .object({
              id: z.string().uuid(),
              revision: z.string().uuid(),
              imageAssetId: z.string().uuid(),
              replaceExisting: z.boolean().default(false),
            })
            .strict(),
        )
        .min(1, "Select at least one draft to update.")
        .max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal("bulk_update_drafts"),
      items: z
        .array(
          z
            .object({
              id: z.string().uuid(),
              revision: z.string().uuid(),
              draft: campaignDraftFieldsSchema,
              remarks: z.string().max(1000).nullable().optional(),
            })
            .strict(),
        )
        .min(1, "No changed drafts to save.")
        .max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_review"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      confirmed: z.literal(true, {
        errorMap: () => ({
          message:
            "Confirm that the revised content has been reviewed and approved for delivery.",
        }),
      }),
      reason: z.string().trim().max(300).optional(),
      confirmImage: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_image"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      resolution: z.enum(["confirm_current", "confirm_no_image"]),
    })
    .strict(),
]);

export type CampaignAction = z.infer<typeof campaignActionSchema>;

export interface PushCampaign {
  id: string;
  connectionId?: string | null;
  connectionOwnershipStatus?: "assigned" | "legacy_unassigned" | "ambiguous" | null;
  campaignName: string;
  notificationTitle: string | null;
  notificationMessage: string | null;
  targetUrl: string | null;
  plannedAt: string;
  timezone: string;
  audience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
  status: CampaignStatus;
  providerCampaignId: string | null;
  scheduledAt?: string | null;
  scheduledBy?: string | null;
  scheduledByName?: string | null;
  lastScheduleErrorCode?: string | null;
  lastScheduleError?: string | null;
  deliveredAt?: string | null;
  firstObservedSentAt?: string | null;
  imageRetentionRemovedAt?: string | null;
  imageAssetId?: string | null;
  imageAsset?: CampaignImageAssetSummary | null;
  sourceWorksheet?: string | null;
  sourceRowNumber?: number | null;
  sourceProvenance?: "manual" | "import" | "duplicate" | null;
  sourceApprovalStatus?: "approved" | "pending" | "rejected" | "unknown" | "missing" | null;
  sourceApprovalRaw?: string | null;
  sourceApprovedFingerprint?: string | null;
  reviewedContentFingerprint?: string | null;
  originalTitle?: string | null;
  originalMessage?: string | null;
  originalTargetUrl?: string | null;
  originalImageAssetId?: string | null;
  reviewStatus?: "not_required" | "approved" | "needs_review" | "blocked" | "confirmed" | null;
  reviewedBy?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewReason?: string | null;
  imageReviewStatus?: "confirmed" | "needs_review" | "ambiguous" | "unmatched" | "no_image" | null;
  remarks?: string | null;
  imageReference?: {
    raw: string | null;
    type:
      | "google_drive_folder"
      | "google_drive_file"
      | "direct_image_url"
      | "article_url"
      | "filename"
      | "plain_text"
      | "missing"
      | "unknown";
    label: string | null;
    url: string | null;
    filename: string | null;
  } | null;
  createdBy: string | null;
  createdByName: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  revision: string;
}

export interface CampaignListResponse {
  campaigns: PushCampaign[];
  period: string;
  timezone: string;
  summary: CampaignSummary;
}

export interface CampaignSummary {
  total: number;
  draft: number;
  scheduling: number;
  schedule_unknown: number;
  scheduled: number;
  sent: number;
  failed: number;
  cancelled: number;
}

export function computeCampaignSummary(campaigns: readonly PushCampaign[]): CampaignSummary {
  const summary: CampaignSummary = {
    total: campaigns.length,
    draft: 0,
    scheduling: 0,
    schedule_unknown: 0,
    scheduled: 0,
    sent: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const c of campaigns) {
    summary[c.status] += 1;
  }
  return summary;
}

export interface DraftWarning {
  code: "missing_title" | "missing_message" | "missing_url" | "past_date";
  label: string;
}

// Non-blocking completeness checks for draft planning (separate from future delivery validation).
export function getDraftCompletenessWarnings(
  draft: {
    notificationTitle: string | null;
    notificationMessage: string | null;
    targetUrl: string | null;
    plannedAt: string;
  },
  nowMs = Date.now(),
): DraftWarning[] {
  const warnings: DraftWarning[] = [];
  if (!draft.notificationTitle?.trim()) {
    warnings.push({ code: "missing_title", label: "Missing notification title." });
  }
  if (!draft.notificationMessage?.trim()) {
    warnings.push({ code: "missing_message", label: "Missing notification message." });
  }
  if (!draft.targetUrl?.trim()) {
    warnings.push({ code: "missing_url", label: "Missing destination URL." });
  }
  const plannedMs = Date.parse(draft.plannedAt);
  if (Number.isFinite(plannedMs) && plannedMs < nowMs) {
    warnings.push({ code: "past_date", label: "Planned date and time have already passed." });
  }
  return warnings;
}

export function buildDuplicateCampaignName(name: string): string {
  const suffix = " (Copy)";
  const trimmed = name.trim() || "Untitled Campaign";
  if (trimmed.length + suffix.length <= CAMPAIGN_NAME_MAX) {
    return `${trimmed}${suffix}`;
  }
  return `${trimmed.slice(0, CAMPAIGN_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
}

export const CAMPAIGN_DEFAULTS = {
  timezone: DEFAULT_WEBPUSHR_TIMEZONE,
  deliveryTime: DEFAULT_WEBPUSHR_DELIVERY_TIME,
  audience: DEFAULT_WEBPUSHR_AUDIENCE,
} as const;
