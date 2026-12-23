import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import { formatWebpushrSendAt } from "@/features/webpushr/campaigns/calendar-utils";
import {
  DELIVERY_FAILURE_MESSAGES as messages,
  isInstantDeliveryEnvironment,
  findDuplicateCampaignWarnings,
  isWebpushrDeliveryEnabled,
  validateCampaignForScheduling,
  WEBPUSHR_DEFAULT_BUFFER_MINUTES,
  WEBPUSHR_SEND_AT_REGEX,
  type ScheduleAttemptRecord,
  type SchedulingReadinessResponse,
} from "@/features/webpushr/campaigns/scheduling-model";
import type { WebpushrCredentials } from "@/features/webpushr/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import {
  checkAssetExists,
  prepareAssetPublication,
  rollbackAssetPublicationIfUnused,
} from "./assets/storage";
import { readPublicAssetBaseUrl } from "./assets/validation";
import { getHostedCampaign, listHostedCampaigns } from "./campaigns";
import { WebpushrClient, type WebpushrScheduleOutcome, type WebpushrSendAllPayload } from "./client";
import { computeCampaignContentFingerprint } from "./content-fingerprint";
import { instantIssues } from "./instant";
import { WebpushrError } from "./errors";
import { localWebpushrCampaigns } from "./local-campaigns";
import {
  loadLocalWebpushrStatus,
} from "./local-workspace";
import {
  resolveOperationalWebpushrConnection,
} from "./website-isolation";

const WORKSPACE_ID = "default";
const ATTEMPTS_TABLE = "webpushr_campaign_schedule_attempts";
const CAMPAIGNS_TABLE = "webpushr_campaigns";

export const UNCERTAIN_SCHEDULE_MESSAGE =
  "Scheduling status is uncertain. Check Webpushr before submitting again.";

function extractDomain(origin: string | null): string | null {
  if (!origin) return null;
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
}

function mapAttemptRow(row: Record<string, unknown>): ScheduleAttemptRecord {
  return {
    id: String(row.id),
    campaignId: String(row.campaign_id),
    operationId: String(row.operation_id),
    status: row.status as ScheduleAttemptRecord["status"],
    requestedBy: (row.requested_by as string | null) ?? null,
    sendAtFormatted: String(row.send_at_formatted ?? ""),
    plannedAt: String(row.planned_at ?? ""),
    timezone: String(row.timezone ?? "Asia/Jakarta"),
    providerCampaignId: (row.provider_campaign_id as string | null) ?? null,
    errorCode: (row.error_code as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    createdAt: String(row.created_at ?? ""),
    finishedAt: (row.finished_at as string | null) ?? null,
  };
}

async function listHostedAttempts(
  campaignId: string,
): Promise<ScheduleAttemptRecord[]> {
  if (!getSupabaseSecretKey()) return [];
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from(ATTEMPTS_TABLE)
    .select(
      "id,campaign_id,operation_id,status,requested_by,send_at_formatted,planned_at,timezone,provider_campaign_id,error_code,error_message,created_at,finished_at",
    )
    .eq("workspace_id", WORKSPACE_ID)
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error || !data) return [];
  return (data as Record<string, unknown>[]).map(mapAttemptRow);
}

async function writeScheduleAudit(
  action: string,
  campaignId: string,
  actorUserId: string,
  details: Record<string, unknown>,
): Promise<void> {
  if (!getSupabaseSecretKey()) return;
  try {
    const db = createSupabaseAdminClient();
    await db.from("audit_logs").insert({
      actor_user_id: actorUserId,
      action,
      entity_type: "webpushr_campaign",
      entity_id: campaignId,
      metadata: details,
    });
  } catch {
    // Audit write must never trigger re-submission of a scheduled push.
  }
}

export async function readCampaignSchedulingReadiness(
  campaignId: string,
  opts: { isLocal: boolean; nowMs?: number },
): Promise<SchedulingReadinessResponse> {
  const deliveryEnabled = opts.isLocal ? false : isWebpushrDeliveryEnabled();
  const publicBaseUrlConfigured = readPublicAssetBaseUrl() !== null;

  const campaign = opts.isLocal
    ? await localWebpushrCampaigns.get(campaignId)
    : await getHostedCampaign(campaignId);

  const others = opts.isLocal
    ? await localWebpushrCampaigns.list({ scope: "all", timeZone: campaign.timezone })
    : await listHostedCampaigns({ scope: "all", timeZone: campaign.timezone });

  let environment: SchedulingReadinessResponse["environment"] = null;
  let connectionDeliveryEnabled = false;
  let connected = false;
  let websiteName: string | null = null;
  let websiteUrl: string | null = null;
  let connectionFingerprint: string | null = null;

  if (opts.isLocal) {
    const status = await loadLocalWebpushrStatus({
      canConfigure: true,
      canTest: true,
      canUpdatePreferences: true,
      canReplaceCredentials: true,
      canDisconnect: true,
    });
    connected = status.connected;
    websiteName = status.websiteName;
    websiteUrl = status.websiteUrl;
  } else {
    const conn = await resolveOperationalWebpushrConnection(campaign.connectionId);
    environment = conn.environment ?? null;
    connectionDeliveryEnabled = !!conn.deliveryEnabled;
    connected = conn.connected;
    websiteName = conn.websiteName;
    websiteUrl = conn.websiteUrl;
    connectionFingerprint = conn.connectionFingerprint;
  }

  let imageAvailable = true;
  if (campaign.imageAssetId) {
    imageAvailable = await checkAssetExists(campaign.imageAssetId, {
      isLocal: opts.isLocal,
    }).catch(() => false);
  }

  const attempts = opts.isLocal ? [] : await listHostedAttempts(campaignId);
  const hasBlockingAttempt = attempts.some(
    (a) => a.status === "pending" || a.status === "submitting" || a.status === "unknown",
  );

  // Server-recomputed content fingerprint (never trusted from client).
  const computedContentFingerprint = computeCampaignContentFingerprint({
    notificationTitle: campaign.notificationTitle,
    notificationMessage: campaign.notificationMessage,
    targetUrl: campaign.targetUrl,
    imageAssetId: campaign.imageAssetId ?? null,
    audience: campaign.audience,
    connectionFingerprint,
  });

  const validation = validateCampaignForScheduling(campaign, {
    connected,
    websiteUrl,
    imageAvailable,
    publicBaseUrlConfigured,
    minBufferMinutes: WEBPUSHR_DEFAULT_BUFFER_MINUTES,
    nowMs: opts.nowMs,
    computedContentFingerprint,
    requireFingerprintMatch: true,
    hasBlockingAttempt,
  });

  const issues = [...validation.issues];
  if (hasBlockingAttempt && !issues.some((i) => i.field === "status")) {
    issues.push({
      field: "status",
      message: UNCERTAIN_SCHEDULE_MESSAGE,
    });
  }

  let sendAtFormatted = "";
  try {
    sendAtFormatted = formatWebpushrSendAt(campaign.plannedAt, campaign.timezone);
  } catch {
    sendAtFormatted = "";
  }

  const reason = !deliveryEnabled ? messages.global_delivery_disabled
    : !connected ? messages.connection_unavailable
    : campaign.connectionOwnershipStatus !== "assigned" ? messages.ownership_unassigned
    : !connectionDeliveryEnabled ? messages.connection_delivery_disabled : null;
  const instantReason = reason ?? (!isInstantDeliveryEnvironment(environment)
    ? messages.environment_not_permitted : null);
  const immediate = validateCampaignForScheduling(campaign, {
    connected, websiteUrl, imageAvailable, publicBaseUrlConfigured, hasBlockingAttempt,
    computedContentFingerprint, requireFingerprintMatch: true, skipScheduleTimeCheck: true,
  });
  const mode = (problems: typeof issues, blocked?: string | null) => ({
    allowed: !blocked, reason: blocked ?? null, ready: !blocked && !problems.length, issues: problems,
  });
  return {
    modes: {
      schedule: mode(issues, reason),
      now: mode(immediate.issues, instantReason),
      test: mode(instantIssues(campaign, immediate.issues, true), instantReason),
    },
    environment, connectionDeliveryEnabled, connectionId: campaign.connectionId,
    deliveryEnabled,
    connected,
    websiteName,
    websiteUrl,
    websiteDomain: extractDomain(websiteUrl),
    connectionFingerprint,
    publicBaseUrlConfigured,
    sendAtFormatted,
    ready: issues.length === 0,
    eligibility: validation.eligibility,
    issues,
    duplicateWarnings: findDuplicateCampaignWarnings(campaign, others.filter((c) => c.connectionId === campaign.connectionId)),
    attempts,
  };
}

export interface SchedulingDependencies {
  deliveryEnabled?: boolean;
  nowMs?: number;
  loadCampaign?: (id: string) => Promise<PushCampaign>;
  loadConnection?: () => Promise<{
    connected: boolean;
    websiteName: string | null;
    websiteUrl: string | null;
    connectionFingerprint: string | null;
    credentials: WebpushrCredentials | null;
  }>;
  checkImageExists?: (assetId: string) => Promise<boolean>;
  publishImage?: (assetId: string) => Promise<{ publicUrl: string | null }>;
  rollbackImage?: (assetId: string, excludeCampaignId: string) => Promise<boolean>;
  publicBaseUrlConfigured?: boolean;
  claimRateSlot?: () => Promise<boolean>;
  claimSchedule?: (args: {
    campaignId: string;
    expectedRevision: string;
    operationId: string;
    requestedBy: string;
    connectionFingerprint: string | null;
    sendAtFormatted: string;
    plannedAt: string;
    timezone: string;
    imageAssetId: string | null;
  }) => Promise<
    | { claimed: true; attemptId: string }
    | {
        claimed: false;
        reason: string;
        status?: string;
        attemptId?: string;
        attemptStatus?: string;
        providerCampaignId?: string | null;
      }
  >;
  sendPush?: (
    credentials: WebpushrCredentials,
    payload: {
      name: string;
      title: string;
      message: string;
      target_url: string;
      image?: string;
      send_at: string;
    },
  ) => Promise<WebpushrScheduleOutcome>;
  markAccepted?: (args: {
    campaignId: string;
    attemptId: string;
    providerCampaignId: string;
    actorUserId: string;
    imageWasPublished: boolean;
  }) => Promise<void>;
  markRejected?: (args: {
    campaignId: string;
    attemptId: string;
    errorCode: string;
    errorMessage: string;
  }) => Promise<void>;
  markUnknown?: (args: {
    campaignId: string;
    attemptId: string;
    errorCode: string;
    errorMessage: string;
    imageWasPublished: boolean;
  }) => Promise<void>;
  writeAudit?: (
    action: string,
    campaignId: string,
    actorUserId: string,
    details: Record<string, unknown>,
  ) => Promise<void>;
}

/**
 * Shared production scheduling payload builder used by both live scheduling
 * and isolated offline simulation. Enforces strict `send_at` formatting so
 * immediate delivery is impossible and preserves original content & query params.
 */
export function buildWebpushrSendAllPayload(
  campaign: Pick<
    PushCampaign,
    | "campaignName"
    | "notificationTitle"
    | "notificationMessage"
    | "targetUrl"
    | "plannedAt"
    | "timezone"
  >,
  opts: { imageUrl?: string } = {},
): WebpushrSendAllPayload {
  const sendAtFormatted = formatWebpushrSendAt(campaign.plannedAt, campaign.timezone);
  if (!sendAtFormatted || !WEBPUSHR_SEND_AT_REGEX.test(sendAtFormatted)) {
    throw new WebpushrError(
      "Could not format a valid scheduled delivery time. Instant delivery is disabled.",
      400,
      "validation_error",
    );
  }
  const payload: WebpushrSendAllPayload = {
    name: campaign.campaignName,
    title: campaign.notificationTitle ?? "",
    message: campaign.notificationMessage ?? "",
    target_url: campaign.targetUrl ?? "",
    send_at: sendAtFormatted,
  };
  if (opts.imageUrl) {
    payload.image = opts.imageUrl;
  }
  return payload;
}

export interface ScheduleSingleCampaignResult {
  outcome: "accepted" | "rejected" | "unknown" | "duplicate_operation";
  providerCampaignId?: string | null;
  message: string;
  errorCode?: string;
  attemptId?: string;
  sendAtFormatted?: string;
}

/**
 * Reusable single-campaign scheduling orchestrator (designed so Phase 6 bulk
 * scheduling can invoke it per campaign sequentially with shared rate limiting).
 */
export async function scheduleSingleCampaign(
  input: {
    campaignId: string;
    expectedRevision: string;
    operationId: string;
    actorUserId: string;
    connectionFingerprint?: string;
  },
  deps: SchedulingDependencies = {},
): Promise<ScheduleSingleCampaignResult> {
  // Ordered fail-closed checks: load persisted campaign & connection -> revision ->
  // connection fingerprint -> recompute content fingerprint -> approval eligibility ->
  // image confirmation -> planned delivery timestamp -> delivery flag -> atomic claim.
  const nowMs = deps.nowMs ?? Date.now();
  const loadCampaign = deps.loadCampaign ?? getHostedCampaign;
  const checkImage =
    deps.checkImageExists ??
    ((assetId: string) => checkAssetExists(assetId, { isLocal: false }));
  const publishImage =
    deps.publishImage ??
    ((assetId: string) => prepareAssetPublication(assetId, { isLocal: false }));
  const rollbackImage =
    deps.rollbackImage ??
    ((assetId: string, excludeId: string) =>
      rollbackAssetPublicationIfUnused(assetId, excludeId, { isLocal: false }));
  const publicBaseUrlReady =
    deps.publicBaseUrlConfigured ?? readPublicAssetBaseUrl() !== null;
  const writeAudit = deps.writeAudit ?? writeScheduleAudit;

  const campaign = await loadCampaign(input.campaignId);
  const conn = deps.loadConnection
    ? await deps.loadConnection()
    : await resolveOperationalWebpushrConnection(campaign.connectionId ?? null, {
        isLocal: false,
        requireExplicit: true,
      });

  if (campaign.revision !== input.expectedRevision) {
    throw new WebpushrError(
      "This draft changed in another session. Reload before scheduling.",
      409,
      "validation_error",
    );
  }

  if (
    input.connectionFingerprint &&
    conn.connectionFingerprint &&
    input.connectionFingerprint !== conn.connectionFingerprint
  ) {
    throw new WebpushrError(
      "Webpushr connection settings changed after preview. Refresh and confirm again.",
      409,
      "validation_error",
    );
  }

  const imageAvailable = campaign.imageAssetId
    ? await checkImage(campaign.imageAssetId).catch(() => false)
    : true;

  // Always recompute content fingerprint server-side from persisted campaign + live connection.
  const computedContentFingerprint = computeCampaignContentFingerprint({
    notificationTitle: campaign.notificationTitle,
    notificationMessage: campaign.notificationMessage,
    targetUrl: campaign.targetUrl,
    imageAssetId: campaign.imageAssetId ?? null,
    audience: campaign.audience,
    connectionFingerprint: conn.connectionFingerprint,
  });

  const validation = validateCampaignForScheduling(campaign, {
    connected: conn.connected && Boolean(conn.credentials),
    websiteUrl: conn.websiteUrl,
    imageAvailable,
    publicBaseUrlConfigured: publicBaseUrlReady,
    minBufferMinutes: WEBPUSHR_DEFAULT_BUFFER_MINUTES,
    nowMs,
    computedContentFingerprint,
    requireFingerprintMatch: true,
  });
  if (!validation.ready || !conn.credentials) {
    throw new WebpushrError(
      validation.issues[0]?.message ?? "Campaign is not ready for scheduling.",
      400,
      "validation_error",
    );
  }

  const deliveryEnabled = deps.deliveryEnabled ?? isWebpushrDeliveryEnabled();
  if (!deliveryEnabled) {
    throw new WebpushrError(
      "Live campaign scheduling is currently disabled on this server.",
      403,
      "configuration_required",
    );
  }

  const sendAtFormatted = formatWebpushrSendAt(campaign.plannedAt, campaign.timezone);
  if (!sendAtFormatted || !WEBPUSHR_SEND_AT_REGEX.test(sendAtFormatted)) {
    throw new WebpushrError(
      "Could not format a valid scheduled delivery time. Instant delivery is disabled.",
      400,
      "validation_error",
    );
  }

  // Distributed DB rate-limit slot (1 request per second across serverless instances).
  const claimRate =
    deps.claimRateSlot ??
    (async () => {
      const db = createSupabaseAdminClient();
      const { data, error } = await db.rpc("claim_webpushr_rate_slot", {
        p_min_interval_ms: 1100,
      });
      if (error) return true; // Fail open only if optional rate-limit helper RPC not migrated yet; client still enforces local 1 req/s.
      return Boolean(data);
    });

  if (!(await claimRate())) {
    throw new WebpushrError(
      "Webpushr allows one API request per second. Wait a moment and try again.",
      429,
      "rate_limited",
    );
  }

  // Atomic campaign-level claim BEFORE publishing image or calling Webpushr API.
  const claimFn: NonNullable<SchedulingDependencies["claimSchedule"]> =
    deps.claimSchedule ??
    (async (args) => {
      const db = createSupabaseAdminClient();
      const targetConnId = (conn as { connectionId?: string | null }).connectionId ?? null;
      if (!targetConnId) {
        throw new WebpushrError(
          "An explicit website connection is required before scheduling (claim_webpushr_campaign_schedule_v2).",
          409,
          "configuration_required",
        );
      }
      const { data, error } = await db.rpc("claim_webpushr_campaign_schedule_v2", {
        p_connection_id: targetConnId,
        p_campaign_id: args.campaignId,
        p_expected_revision: args.expectedRevision,
        p_operation_id: args.operationId,
        p_requested_by: args.requestedBy,
        p_connection_fingerprint: args.connectionFingerprint,
        p_send_at_formatted: args.sendAtFormatted,
        p_planned_at: args.plannedAt,
        p_timezone: args.timezone,
        p_image_asset_id: args.imageAssetId,
      });
      if (error || !data) {
        throw new WebpushrError(
          "Could not start scheduling. Verify the Phase 4 database migration and try again.",
          503,
          "storage_error",
        );
      }
      if (data.claimed === true && typeof data.attempt_id === "string") {
        return { claimed: true, attemptId: data.attempt_id };
      }
      return { claimed: false, reason: String(data.reason ?? "invalid_claim") };
    });

  const claim = await claimFn({
    campaignId: campaign.id,
    expectedRevision: input.expectedRevision,
    operationId: input.operationId,
    requestedBy: input.actorUserId,
    connectionFingerprint: conn.connectionFingerprint,
    sendAtFormatted,
    plannedAt: campaign.plannedAt,
    timezone: campaign.timezone,
    imageAssetId: campaign.imageAssetId ?? null,
  });

  if (!claim.claimed) {
    if (claim.reason === "duplicate_operation") {
      return {
        outcome: "duplicate_operation",
        attemptId: claim.attemptId,
        providerCampaignId: claim.providerCampaignId ?? null,
        message: "This scheduling request was already processed.",
      };
    }
    if (claim.reason === "revision_conflict") {
      throw new WebpushrError(
        "This draft changed in another session. Reload before scheduling.",
        409,
        "validation_error",
      );
    }
    if (claim.reason === "active_attempt_exists") {
      throw new WebpushrError(UNCERTAIN_SCHEDULE_MESSAGE, 409, "validation_error");
    }
    if (claim.reason === "approval_blocked") {
      throw new WebpushrError(
        "Source approval is pending or rejected. Scheduling is blocked.",
        400,
        "validation_error",
      );
    }
    if (claim.reason === "review_required") {
      throw new WebpushrError(
        "Content review confirmation is required before scheduling.",
        400,
        "validation_error",
      );
    }
    if (claim.reason === "image_review_required") {
      throw new WebpushrError(
        "Confirm or resolve the campaign image before scheduling.",
        400,
        "validation_error",
      );
    }
    throw new WebpushrError(
      messages[claim.reason] ?? "This campaign cannot be scheduled in its current state.",
      409,
      "validation_error",
    );
  }

  const attemptId = claim.attemptId;
  const markAccepted =
    deps.markAccepted ??
    (async (args) => {
      const db = createSupabaseAdminClient();
      const nowIso = new Date().toISOString();
      const { error: campErr } = await db
        .from(CAMPAIGNS_TABLE)
        .update({
          status: "scheduled",
          provider_campaign_id: args.providerCampaignId,
          scheduled_at: nowIso,
          scheduled_by: args.actorUserId,
          last_schedule_error_code: null,
          last_schedule_error: null,
        })
        .eq("id", args.campaignId)
        .eq("workspace_id", WORKSPACE_ID);
      if (campErr) throw new Error("campaign_update_failed");
      const { error: attErr } = await db
        .from(ATTEMPTS_TABLE)
        .update({
          status: "accepted",
          provider_campaign_id: args.providerCampaignId,
          image_was_published: args.imageWasPublished,
          finished_at: nowIso,
        })
        .eq("id", args.attemptId);
      if (attErr) throw new Error("attempt_update_failed");
    });

  const markRejected =
    deps.markRejected ??
    (async (args) => {
      const db = createSupabaseAdminClient();
      const nowIso = new Date().toISOString();
      await db
        .from(CAMPAIGNS_TABLE)
        .update({
          status: "draft",
          last_schedule_error_code: args.errorCode,
          last_schedule_error: args.errorMessage.slice(0, 240),
        })
        .eq("id", args.campaignId)
        .eq("workspace_id", WORKSPACE_ID);
      await db
        .from(ATTEMPTS_TABLE)
        .update({
          status: "rejected",
          error_code: args.errorCode,
          error_message: args.errorMessage.slice(0, 240),
          finished_at: nowIso,
        })
        .eq("id", args.attemptId);
    });

  const markUnknown =
    deps.markUnknown ??
    (async (args) => {
      const db = createSupabaseAdminClient();
      const nowIso = new Date().toISOString();
      await db
        .from(CAMPAIGNS_TABLE)
        .update({
          status: "schedule_unknown",
          last_schedule_error_code: args.errorCode,
          last_schedule_error: args.errorMessage.slice(0, 240),
        })
        .eq("id", args.campaignId)
        .eq("workspace_id", WORKSPACE_ID);
      await db
        .from(ATTEMPTS_TABLE)
        .update({
          status: "unknown",
          error_code: args.errorCode,
          error_message: args.errorMessage.slice(0, 240),
          image_was_published: args.imageWasPublished,
          finished_at: nowIso,
        })
        .eq("id", args.attemptId);
    });

  // Publish image BEFORE sending payload (block if campaign has an image that cannot be published).
  let imageUrl: string | undefined;
  let imageWasPublished = false;
  if (campaign.imageAssetId) {
    try {
      const pub = await publishImage(campaign.imageAssetId);
      if (!pub.publicUrl || !pub.publicUrl.startsWith("https://")) {
        throw new WebpushrError(
          "Could not generate a public HTTPS image URL for scheduling.",
          400,
          "validation_error",
        );
      }
      imageUrl = pub.publicUrl;
      imageWasPublished = true;
    } catch (err) {
      const msg =
        err instanceof WebpushrError
          ? err.message
          : "Campaign image could not be published for delivery.";
      await markRejected({
        campaignId: campaign.id,
        attemptId,
        errorCode: "image_publication_failed",
        errorMessage: msg,
      });
      await writeAudit("webpushr_campaign_schedule_rejected", campaign.id, input.actorUserId, {
        attemptId,
        errorCode: "image_publication_failed",
      });
      return {
        outcome: "rejected",
        attemptId,
        sendAtFormatted,
        errorCode: "image_publication_failed",
        message: msg,
      };
    }
  }

  // Call Webpushr API (NO automatic blind retries!).
  const sendPush =
    deps.sendPush ??
    ((credentials, payload) => new WebpushrClient(credentials).sendScheduledPushToAll(payload));

  const providerPayload = buildWebpushrSendAllPayload(campaign, { imageUrl });
  const providerResult = await sendPush(conn.credentials, providerPayload);

  if (providerResult.outcome === "accepted") {
    try {
      await markAccepted({
        campaignId: campaign.id,
        attemptId,
        providerCampaignId: providerResult.providerCampaignId,
        actorUserId: input.actorUserId,
        imageWasPublished,
      });
    } catch {
      // CRITICAL: Provider already accepted the campaign! Mark unknown to prevent re-sending.
      await markUnknown({
        campaignId: campaign.id,
        attemptId,
        errorCode: "db_persist_after_accept",
        errorMessage: UNCERTAIN_SCHEDULE_MESSAGE,
        imageWasPublished,
      }).catch(() => undefined);
      await writeAudit("webpushr_campaign_schedule_unknown", campaign.id, input.actorUserId, {
        attemptId,
        errorCode: "db_persist_after_accept",
      });
      return {
        outcome: "unknown",
        attemptId,
        sendAtFormatted,
        errorCode: "db_persist_after_accept",
        message: UNCERTAIN_SCHEDULE_MESSAGE,
      };
    }

    await writeAudit("webpushr_campaign_scheduled", campaign.id, input.actorUserId, {
      attemptId,
      providerCampaignId: providerResult.providerCampaignId,
      sendAtFormatted,
      websiteUrl: conn.websiteUrl,
    });
    return {
      outcome: "accepted",
      attemptId,
      providerCampaignId: providerResult.providerCampaignId,
      sendAtFormatted,
      message: "Campaign scheduled with Webpushr.",
    };
  }

  if (providerResult.outcome === "rejected") {
    if (campaign.imageAssetId && imageWasPublished) {
      await rollbackImage(campaign.imageAssetId, campaign.id).catch(() => undefined);
    }
    await markRejected({
      campaignId: campaign.id,
      attemptId,
      errorCode: providerResult.errorCode,
      errorMessage: providerResult.message,
    });
    await writeAudit("webpushr_campaign_schedule_rejected", campaign.id, input.actorUserId, {
      attemptId,
      errorCode: providerResult.errorCode,
    });
    return {
      outcome: "rejected",
      attemptId,
      sendAtFormatted,
      errorCode: providerResult.errorCode,
      message: providerResult.message,
    };
  }

  // Unknown outcome: keep image published & protected until manually reconciled!
  await markUnknown({
    campaignId: campaign.id,
    attemptId,
    errorCode: providerResult.errorCode,
    errorMessage: UNCERTAIN_SCHEDULE_MESSAGE,
    imageWasPublished,
  });
  await writeAudit("webpushr_campaign_schedule_unknown", campaign.id, input.actorUserId, {
    attemptId,
    errorCode: providerResult.errorCode,
  });
  return {
    outcome: "unknown",
    attemptId,
    sendAtFormatted,
    errorCode: providerResult.errorCode,
    message: UNCERTAIN_SCHEDULE_MESSAGE,
  };
}

/**
 * Manual reconciliation workflow for ambiguous (`schedule_unknown`) campaigns.
 * Operator must verify status in the Webpushr dashboard first.
 */
export async function reconcileUnknownCampaignSchedule(input: {
  campaignId: string;
  resolution: "confirm_scheduled" | "confirm_not_created";
  providerCampaignId?: string;
  note?: string;
  actorUserId: string;
}): Promise<{ status: "scheduled" | "draft"; message: string }> {
  const campaign = await getHostedCampaign(input.campaignId);
  if (campaign.status !== "schedule_unknown") {
    throw new WebpushrError(
      "Only campaigns with uncertain scheduling status can be reconciled.",
      409,
      "validation_error",
    );
  }
  const db = createSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  if (input.resolution === "confirm_scheduled") {
    if (!input.providerCampaignId?.trim()) {
      throw new WebpushrError(
        "Enter the Webpushr Campaign ID from your dashboard to confirm scheduling.",
        400,
        "validation_error",
      );
    }
    const providerId = input.providerCampaignId.trim();
    await db
      .from(CAMPAIGNS_TABLE)
      .update({
        status: "scheduled",
        provider_campaign_id: providerId,
        scheduled_at: nowIso,
        scheduled_by: input.actorUserId,
        last_schedule_error_code: null,
        last_schedule_error: null,
      })
      .eq("id", campaign.id)
      .eq("workspace_id", WORKSPACE_ID);

    await db
      .from(ATTEMPTS_TABLE)
      .update({
        status: "accepted",
        provider_campaign_id: providerId,
        error_message: input.note ? `Reconciled: ${input.note}`.slice(0, 240) : null,
        finished_at: nowIso,
      })
      .eq("campaign_id", campaign.id)
      .eq("status", "unknown");

    await writeScheduleAudit(
      "webpushr_campaign_schedule_reconciled_scheduled",
      campaign.id,
      input.actorUserId,
      { providerCampaignId: providerId, note: input.note ?? null },
    );
    await syncReconciledCampaignToBatchItems(
      campaign.id,
      "confirm_scheduled",
      providerId,
    ).catch(() => undefined);
    return {
      status: "scheduled",
      message: "Campaign marked as scheduled with verified Webpushr Campaign ID.",
    };
  }

  if (campaign.imageAssetId) {
    await rollbackAssetPublicationIfUnused(campaign.imageAssetId, campaign.id, {
      isLocal: false,
    }).catch(() => undefined);
  }
  await db
    .from(CAMPAIGNS_TABLE)
    .update({
      status: "draft",
      last_schedule_error_code: null,
      last_schedule_error: null,
    })
    .eq("id", campaign.id)
    .eq("workspace_id", WORKSPACE_ID);

  await db
    .from(ATTEMPTS_TABLE)
    .update({
      status: "rejected",
      error_code: "reconciled_not_created",
      error_message: (input.note || "Operator confirmed campaign was not created in Webpushr.").slice(0, 240),
      finished_at: nowIso,
    })
    .eq("campaign_id", campaign.id)
    .eq("status", "unknown");

  await writeScheduleAudit(
    "webpushr_campaign_schedule_reconciled_draft",
    campaign.id,
    input.actorUserId,
    { note: input.note ?? null },
  );
  await syncReconciledCampaignToBatchItems(campaign.id, "confirm_not_created", null).catch(
    () => undefined,
  );
  return {
    status: "draft",
    message: "Campaign returned to draft after confirming it was not created in Webpushr.",
  };
}

/**
 * Keeps persistent bulk scheduling batch items & counters consistent when an operator
 * manually reconciles a `schedule_unknown` campaign.
 */
async function syncReconciledCampaignToBatchItems(
  campaignId: string,
  resolution: "confirm_scheduled" | "confirm_not_created",
  providerCampaignId: string | null,
): Promise<void> {
  if (!getSupabaseSecretKey()) return;
  const db = createSupabaseAdminClient();
  const { data: rows } = await db
    .from("webpushr_schedule_batch_items")
    .select("id,batch_id")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("campaign_id", campaignId)
    .eq("status", "unknown");

  if (!rows || rows.length === 0) return;

  const nowIso = new Date().toISOString();
  const nextStatus = resolution === "confirm_scheduled" ? "scheduled" : "failed";
  const nextIds = (rows as { id: string; batch_id: string }[]).map((r) => r.id);
  const batchIds = Array.from(
    new Set((rows as { id: string; batch_id: string }[]).map((r) => r.batch_id)),
  );

  await db
    .from("webpushr_schedule_batch_items")
    .update({
      status: nextStatus,
      provider_campaign_id: providerCampaignId,
      error_code: resolution === "confirm_not_created" ? "reconciled_not_created" : null,
      error_message:
        resolution === "confirm_not_created"
          ? "Operator confirmed campaign was not created in Webpushr."
          : null,
      finished_at: nowIso,
    })
    .in("id", nextIds);

  for (const batchId of batchIds) {
    await db.rpc("recompute_webpushr_batch_counters", { p_batch_id: batchId });
  }
}
