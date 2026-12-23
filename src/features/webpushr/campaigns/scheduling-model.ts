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

export interface DeliveryModeAvailability {
  allowed: boolean;
  /** User-facing, actionable reason when `allowed` is false. */
  reason: string | null;
}

export interface DeliveryModeReadiness extends DeliveryModeAvailability {
  ready: boolean;
  issues: DeliveryValidationIssue[];
}

export interface SchedulingReadinessResponse {
  deliveryEnabled: boolean;
  /** Persisted per-website delivery permission (independent of the global flag). */
  connectionDeliveryEnabled?: boolean;
  connectionId?: string | null;
  environment?: "production" | "staging" | "development" | null;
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
  /** Per-mode availability (Phase 11.11). */
  modes?: {
    schedule: DeliveryModeReadiness;
    now: DeliveryModeReadiness;
    test: DeliveryModeReadiness;
  };
}

/** Environments where Send Now and Send Test are permitted in this phase. */
export const INSTANT_DELIVERY_ENVIRONMENTS = ["staging", "development"] as const;

export function isInstantDeliveryEnvironment(env: string | null | undefined): boolean {
  return env === "staging" || env === "development";
}

/**
 * Webpushr Subscriber IDs are numeric. Kept as digits-only text to avoid precision loss;
 * converted server-side to a safe integer before submission.
 */
export const subscriberIdSchema = z
  .string()
  .trim()
  .regex(/^[1-9]\d{0,14}$/, "Enter a valid numeric Webpushr Subscriber ID.");

export function maskSubscriberId(sid: string): string {
  const trimmed = sid.trim();
  return trimmed.length <= 4 ? "••••" : `••••${trimmed.slice(-4)}`;
}

export const DELIVERY_FAILURE_MESSAGES: Record<string, string> = {
  connection_delivery_disabled:
    "Delivery is disabled for this website.",
  connection_changed: "Website settings changed. Refresh and confirm the website again.",
  connection_unavailable:
    "This website connection is disabled or not connected. Re-test or re-enable it in Integration Center.",
  connection_unverified:
    "This website connection has not been verified. Run Test Connection in Integration Center first.",
  connection_not_found: "The website connection for this campaign no longer exists.",
  ownership_unassigned:
    "This campaign is not assigned to a website. An administrator must assign it before delivery.",
  connection_mismatch: "This campaign belongs to a different website than the one selected.",
  approval_stale_after_credential_rotation:
    "Website credentials changed after this campaign was reviewed. Review the draft again before sending.",
  environment_not_permitted:
    "Send Now and Send Test are available only for Staging and Development websites.",
  global_delivery_disabled:
    "Live delivery is currently turned off for this server. Ask an administrator to enable it before sending.",
};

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
      action: z.literal("send_now"),
      expectedRevision: z.string().uuid("Invalid campaign revision."),
      connectionId: z.string().uuid(),
      connectionFingerprint: z.string().min(8).max(128),
      environment: z.enum(INSTANT_DELIVERY_ENVIRONMENTS),
      audience: z.literal("all_subscribers"),
      operationId: z.string().uuid("Invalid operation identifier."),
      confirmed: z.literal(true, {
        errorMap: () => ({
          message: "Confirm that you want to send this notification now.",
        }),
      }),
    })
    .strict(),
  z
    .object({
      action: z.literal("send_test"),
      connectionId: z.string().uuid(),
      connectionFingerprint: z.string().min(8).max(128),
      environment: z.enum(INSTANT_DELIVERY_ENVIRONMENTS),
      expectedRevision: z.string().uuid(),
      operationId: z.string().uuid("Invalid operation identifier."),
      subscriberId: subscriberIdSchema,
      confirmed: z.literal(true, {
        errorMap: () => ({
          message: "Confirm that you want to send a test notification.",
        }),
      }),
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
  /** Instant delivery only: skip the future-delivery-time buffer rule. */
  skipScheduleTimeCheck?: boolean;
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
    skipScheduleTimeCheck: ctx.skipScheduleTimeCheck,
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
