import type { z } from "zod";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import {
  DELIVERY_FAILURE_MESSAGES as messages, isInstantDeliveryEnvironment,
  isWebpushrDeliveryEnabled, maskSubscriberId, scheduleRequestSchema,
  validateCampaignForScheduling, type DeliveryValidationIssue,
} from "@/features/webpushr/campaigns/scheduling-model";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { checkAssetExists, prepareAssetPublication, rollbackAssetPublicationIfUnused } from "./assets/storage";
import { readPublicAssetBaseUrl } from "./assets/validation";
import { getHostedCampaign } from "./campaigns";
import { WebpushrClient, type WebpushrDeliveryOutcome } from "./client";
import { computeCampaignContentFingerprint } from "./content-fingerprint";
import { WebpushrError } from "./errors";
import { resolveOperationalWebpushrConnection } from "./website-isolation";

type Request = Extract<z.infer<typeof scheduleRequestSchema>, { action: "send_now" | "send_test" }>;
type Connection = Awaited<ReturnType<typeof resolveOperationalWebpushrConnection>>;
const uncertain = "Delivery is uncertain. Check Webpushr before sending again.";

export function instantIssues(campaign: PushCampaign, issues: DeliveryValidationIssue[], test: boolean) {
  // Only a single SID can preview an unreviewed draft. Never bypass source rejection.
  return issues.filter(({ field }) => !test || (field !== "imageAssetId" &&
    (field !== "approval" || ["pending", "rejected"].includes(campaign.sourceApprovalStatus ?? ""))));
}

function deny(reason: string): never {
  throw new WebpushrError(messages[reason] ?? reason, 409, "validation_error");
}

async function claim(test: boolean, params: Record<string, unknown>) {
  const db = createSupabaseAdminClient();
  const slot = await db.rpc("claim_webpushr_rate_slot", { p_min_interval_ms: 1100 });
  if (slot.error || slot.data !== true) deny("Delivery is busy. Wait a moment and check again.");
  const { data, error } = await db.rpc(test
    ? "claim_webpushr_test_delivery_v1" : "claim_webpushr_campaign_instant_v1", params);
  if (error || !data) deny("Could not reserve delivery. Refresh the campaign and check its status.");
  if (data.claimed !== true) {
    deny(messages[data.reason] ?? "Request already processed or draft changed. Check the campaign before continuing.");
  }
  const id = test ? data.test_id : data.attempt_id;
  if (typeof id !== "string" || !id) deny("Missing delivery record. Check campaign status.");
  return id;
}

async function finish(test: boolean, id: string, result: WebpushrDeliveryOutcome, published: boolean) {
  const db = createSupabaseAdminClient();
  const accepted = result.outcome === "accepted";
  const providerId = accepted ? result.providerCampaignId : null;
  const code = accepted ? null : result.errorCode;
  const message = accepted ? null : result.message;
  const response = test
    ? await db.from("webpushr_test_deliveries").update({
        status: result.outcome, provider_response_id: providerId, error_code: code,
        error_message: message, finished_at: new Date().toISOString(),
      }).eq("id", id).eq("status", "submitting").select("id").single()
    : await db.rpc("finish_webpushr_instant_v1", {
        p_attempt_id: id, p_outcome: result.outcome, p_provider_id: providerId,
        p_code: code, p_message: message, p_published: published,
      });
  if (response.error || !response.data) throw new Error("Delivery persistence failed");
}

export async function deliverInstant(
  campaignId: string, actorUserId: string, request: Request,
  deps: {
    enabled?: boolean;
    load?: (id: string) => Promise<PushCampaign>;
    connection?: (id: string) => Promise<Connection>;
    claim?: typeof claim;
    finish?: typeof finish;
    transport?: typeof fetch;
    imageReady?: (id: string) => Promise<boolean>;
    publish?: (id: string) => Promise<{ publicUrl: string | null }>;
    rollback?: (id: string, campaignId: string) => Promise<unknown>;
  } = {},
) {
  if (!(deps.enabled ?? isWebpushrDeliveryEnabled())) deny("global_delivery_disabled");
  const input = scheduleRequestSchema.parse(request);
  if (input.action !== "send_test" && input.action !== "send_now") deny("Invalid action.");
  const test = input.action === "send_test";
  const campaign = await (deps.load ?? getHostedCampaign)(campaignId);
  if (campaign.connectionOwnershipStatus !== "assigned" || campaign.connectionId !== input.connectionId)
    deny("connection_mismatch");
  if (campaign.revision !== input.expectedRevision) deny("Draft changed. Refresh and confirm again.");
  const conn = await (deps.connection ?? resolveOperationalWebpushrConnection)(input.connectionId);
  if (!conn.connected || !conn.credentials || !conn.updatedAt) deny("connection_unavailable");
  if (!isInstantDeliveryEnvironment(conn.environment)) deny("environment_not_permitted");
  if (conn.environment !== input.environment || conn.connectionId !== input.connectionId ||
      conn.connectionFingerprint !== input.connectionFingerprint) deny("connection_changed");
  if (!conn.deliveryEnabled) deny("connection_delivery_disabled");

  const imageId = test ? null : campaign.imageAssetId;
  const imageReady = deps.imageReady ?? (async (id) =>
    !!readPublicAssetBaseUrl() && await checkAssetExists(id, { isLocal: false }));
  const fingerprint = computeCampaignContentFingerprint({
    ...campaign, connectionFingerprint: conn.connectionFingerprint,
  });
  const validation = validateCampaignForScheduling(campaign, {
    connected: true, websiteUrl: conn.websiteUrl, skipScheduleTimeCheck: true,
    computedContentFingerprint: fingerprint, requireFingerprintMatch: true,
    imageAvailable: !imageId || await imageReady(imageId), publicBaseUrlConfigured: true,
  });
  const issues = instantIssues(campaign, validation.issues, test);
  if (issues.length || (!test && !validation.ready)) deny(issues[0]?.message ?? "Review the draft first.");

  const id = await (deps.claim ?? claim)(test, {
    p_connection_id: input.connectionId, p_connection_updated_at: conn.updatedAt,
    p_campaign_id: campaignId, p_expected_revision: campaign.revision,
    p_operation_id: input.operationId, p_requested_by: actorUserId,
    ...(test ? {
      p_subscriber_mask: maskSubscriberId(input.subscriberId),
      p_notification_title: campaign.notificationTitle, p_image_ignored: !!campaign.imageAssetId,
    } : {
      p_connection_fingerprint: conn.connectionFingerprint, p_content_fingerprint: fingerprint,
      p_image_asset_id: imageId ?? null,
    }),
  });
  const client = new WebpushrClient(conn.credentials, deps.transport);
  const content = {
    title: campaign.notificationTitle ?? "", message: campaign.notificationMessage ?? "",
    target_url: campaign.targetUrl ?? "",
  };
  let image: string | undefined;
  let result: WebpushrDeliveryOutcome;
  try {
    if (imageId) {
      const publish = deps.publish ?? ((assetId) => prepareAssetPublication(assetId, { isLocal: false }));
      const { publicUrl } = await publish(imageId);
      if (!publicUrl || new URL(publicUrl).protocol !== "https:") throw new Error("Image unavailable");
      image = publicUrl;
    }
    result = test
      ? await client.sendPushToSubscriber({ ...content, sid: Number(input.subscriberId) })
      : await client.sendInstantPushToAll({ ...content, name: campaign.campaignName, image });
  } catch {
    result = imageId && !image
      ? { outcome: "rejected", errorCode: "image_publication_failed", message: "Check the campaign image before sending." }
      : { outcome: "unknown", errorCode: "transport_error", message: uncertain };
  }
  if (imageId && image && result.outcome === "rejected") {
    const rollback = deps.rollback ?? ((assetId, exclude) =>
      rollbackAssetPublicationIfUnused(assetId, exclude, { isLocal: false }));
    await rollback(imageId, campaignId).catch(() => undefined);
  }
  try {
    await (deps.finish ?? finish)(test, id, result, !!image);
  } catch {
    // A lost commit response may mean the result was saved. Never resubmit.
    result = { outcome: "unknown", errorCode: "persistence_error", message: uncertain };
    await (deps.finish ?? finish)(test, id, result, !!image).catch(() => undefined);
  }
  return {
    ...result, message: result.outcome === "accepted"
      ? "Webpushr accepted the request. Delivery has not been confirmed." : result.message,
  };
}
