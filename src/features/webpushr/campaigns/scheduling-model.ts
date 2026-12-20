import { z } from "zod";
import {
  evaluateCampaignEligibility,
  type CampaignEligibilityResult,
} from "./eligibility";
import type { PushCampaign } from "./model";

export const WEBPUSHR_MIN_PROVIDER_MINUTES = 5;
export const WEBPUSHR_DEFAULT_BUFFER_MINUTES = 10;

export const SCHEDULE_ATTEMPT_STATUSES = [
  "pending",
  "submitting",
  "accepted",
  "rejected",
  "unknown",
] as const;

export type ScheduleAttemptStatus = (typeof SCHEDULE_ATTEMPT_STATUSES)[number];

export interface ScheduleAttemptRecord {
  id: string;
  campaignId: string;
  operationId: string;
  status: ScheduleAttemptStatus;
  requestedBy: string | null;
  sendAtFormatted: string;
  plannedAt: string;
  timezone: string;
  providerCampaignId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface DeliveryValidationIssue {
  field: string;
  message: string;
}

export interface DuplicateCampaignWarning {
  campaignId: string;
  campaignName: string;
  status: PushCampaign["status"];
  plannedAt: string;
}

export interface SchedulingReadinessResponse {
  deliveryEnabled: boolean;
  connected: boolean;
  websiteName: string | null;
  websiteUrl: string | null;
  websiteDomain: string | null;
  connectionFingerprint: string | null;
  publicBaseUrlConfigured: boolean;
  sendAtFormatted: string;
  ready: boolean;
  eligibility: CampaignEligibilityResult;
  issues: DeliveryValidationIssue[];
  duplicateWarnings: DuplicateCampaignWarning[];
  attempts: ScheduleAttemptRecord[];
}

export const scheduleRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("schedule"),
      expectedRevision: z.string().uuid("Invalid campaign revision."),
      operationId: z.string().uuid("Invalid operation identifier."),
      confirmed: z.literal(true, {
        errorMap: () => ({
          message: "Confirm that you have reviewed the website, audience, content, and schedule.",
        }),
      }),
      connectionFingerprint: z.string().min(8).max(128).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("reconcile_unknown"),
      resolution: z.enum(["confirm_scheduled", "confirm_not_created"]),
      providerCampaignId: z.string().trim().min(1).max(64).optional(),
      note: z.string().trim().max(240).optional(),
    })
    .strict(),
]);

export type ScheduleRequestPayload = z.infer<typeof scheduleRequestSchema>;

export const WEBPUSHR_SEND_AT_REGEX =
  /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]) ([01][0-9]|2[0-3]):[0-5][0-9] [+-](0[0-9]|1[0-4]):[0-5][0-9]$/;

export function isWebpushrDeliveryEnabled(): boolean {
  return process.env.WEBPUSHR_DELIVERY_ENABLED === "true";
}

export interface DeliveryValidationContext {
  connected: boolean;
  websiteUrl: string | null;
  imageAvailable?: boolean;
  publicBaseUrlConfigured?: boolean;
  minBufferMinutes?: number;
  nowMs?: number;
  computedContentFingerprint?: string | null;
  requireFingerprintMatch?: boolean;
  hasBlockingAttempt?: boolean;
}

/**
 * Strict delivery validation backed by the centralized eligibility evaluator.
 */
export function validateCampaignForScheduling(
  campaign: PushCampaign,
  ctx: DeliveryValidationContext,
): {
  ready: boolean;
  issues: DeliveryValidationIssue[];
  eligibility: CampaignEligibilityResult;
} {
  const eligibility = evaluateCampaignEligibility(campaign, {
    connected: ctx.connected,
    websiteUrl: ctx.websiteUrl,
    imageAvailable: ctx.imageAvailable,
    publicBaseUrlConfigured: ctx.publicBaseUrlConfigured,
    minBufferMinutes: ctx.minBufferMinutes ?? WEBPUSHR_DEFAULT_BUFFER_MINUTES,
    nowMs: ctx.nowMs,
    computedContentFingerprint: ctx.computedContentFingerprint,
    requireFingerprintMatch: ctx.requireFingerprintMatch ?? false,
    hasBlockingAttempt: ctx.hasBlockingAttempt,
  });

  return {
    ready: eligibility.schedulingEligible,
    issues: eligibility.issues
      .filter((i) => i.severity === "blocked")
      .map((i) => ({ field: i.field, message: i.message })),
    eligibility,
  };
}

export function findDuplicateCampaignWarnings(
  target: PushCampaign,
  others: readonly PushCampaign[],
): DuplicateCampaignWarning[] {
  const targetTitle = (target.notificationTitle ?? "").trim().toLowerCase();
  const targetUrl = (target.targetUrl ?? "").trim().toLowerCase();
  const targetMs = Date.parse(target.plannedAt);
  if (!targetTitle || !targetUrl || !Number.isFinite(targetMs)) return [];

  return others
    .filter((other) => {
      if (other.id === target.id) return false;
      if (other.status === "cancelled" || other.status === "failed") return false;
      return (
        (other.notificationTitle ?? "").trim().toLowerCase() === targetTitle &&
        (other.targetUrl ?? "").trim().toLowerCase() === targetUrl &&
        Date.parse(other.plannedAt) === targetMs
      );
    })
    .map((other) => ({
      campaignId: other.id,
      campaignName: other.campaignName,
      status: other.status,
      plannedAt: other.plannedAt,
    }));
}
