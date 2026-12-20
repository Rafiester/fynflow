import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import { computeCampaignContentFingerprint } from "@/services/webpushr/content-fingerprint";
import {
  simulateBulkScheduleBatch,
} from "@/services/webpushr/bulk-scheduling";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { requireActiveUser } from "@/lib/supabase/server";
import { canEditTimeline } from "@/lib/auth/permissions";

export const runtime = "nodejs";

const SIMULATION_SCENARIOS = [
  "all_success",
  "partial_failure",
  "timeout",
  "invalid_campaign",
  "connection_interruption",
  "rate_limited",
] as const;

const simulateSchema = z
  .object({
    scenario: z.enum(SIMULATION_SCENARIOS),
    speed: z.enum(["instant", "fast", "realistic"]).default("instant"),
    campaigns: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            campaignName: z.string().max(120),
            notificationTitle: z.string().max(100).nullable(),
            notificationMessage: z.string().max(255).nullable(),
            targetUrl: z.string().max(255).nullable(),
            plannedAt: z.string().max(64),
            timezone: z.string().max(100),
            revision: z.string().uuid(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

/**
 * Strictly isolated offline simulation endpoint.
 * NEVER reads production credentials, NEVER touches Supabase tables,
 * NEVER publishes images, and NEVER makes external HTTP requests.
 */
export async function POST(request: NextRequest) {
  const isLocal = allowsLocalWebpushr(request.headers);
  const simExplicitlyAllowed = process.env.WEBPUSHR_ALLOW_SIMULATION === "true";

  if (!isLocal && !simExplicitlyAllowed && process.env.NODE_ENV === "production") {
    return jsonResponse(
      { error: "Offline simulation is disabled in this environment." },
      403,
    );
  }

  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    if (!canEditTimeline(auth.user.role)) {
      return jsonResponse({ error: "Insufficient permissions." }, 403);
    }
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = simulateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid simulation payload." },
      400,
    );
  }

  const { scenario, speed, campaigns } = parsed.data;
  const nowMs = Date.now();
  const simConnFp = "sim-connection-fingerprint";

  // Build sanitized read-only copies with deterministic simulation baselines.
  const sanitizedCampaigns: PushCampaign[] = campaigns.map((c, idx) => {
    const isInvalidCase = scenario === "invalid_campaign" && idx === 0;
    const base: PushCampaign = {
      id: c.id,
      campaignName: c.campaignName,
      notificationTitle: isInvalidCase ? "" : c.notificationTitle,
      notificationMessage: c.notificationMessage,
      targetUrl: c.targetUrl,
      plannedAt:
        Date.parse(c.plannedAt) > nowMs + 15 * 60_000
          ? c.plannedAt
          : new Date(nowMs + (idx + 1) * 3_600_000).toISOString(),
      timezone: c.timezone || "Asia/Jakarta",
      audience: "all_subscribers",
      status: "draft",
      providerCampaignId: null,
      imageAssetId: null,
      sourceProvenance: "import",
      sourceApprovalStatus: isInvalidCase ? "pending" : "approved",
      sourceApprovalRaw: isInvalidCase ? "Pending (Simulated)" : "Approved (Simulated)",
      reviewStatus: isInvalidCase ? "blocked" : "approved",
      imageReviewStatus: "no_image",
      createdBy: null,
      createdByName: "Offline Simulator",
      updatedBy: null,
      updatedByName: "Offline Simulator",
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
      revision: c.revision,
    };
    base.sourceApprovedFingerprint = computeCampaignContentFingerprint({
      notificationTitle: base.notificationTitle,
      notificationMessage: base.notificationMessage,
      targetUrl: base.targetUrl,
      imageAssetId: null,
      audience: "all_subscribers",
      connectionFingerprint: simConnFp,
    });
    return base;
  });

  const delayMs = speed === "instant" ? 0 : speed === "fast" ? 30 : 120;
  let seq = 0;

  const result = await simulateBulkScheduleBatch({
    campaigns: sanitizedCampaigns,
    connectionFingerprint: simConnFp,
    websiteUrl: "https://simulation.local",
    nowMs,
    maxItemsPerStep: sanitizedCampaigns.length,
    mockSend: async (campaign) => {
      seq += 1;
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      if (scenario === "partial_failure" && seq % 3 === 0) {
        return {
          outcome: "rejected",
          errorCode: "provider_rejected",
          message: "Simulated definitive provider rejection.",
        };
      }
      if (scenario === "timeout" && seq === 2) {
        return {
          outcome: "unknown",
          errorCode: "timeout",
          message: "Simulated request timeout after submission.",
        };
      }
      if (scenario === "connection_interruption" && seq === 2) {
        return {
          outcome: "unknown",
          errorCode: "network_error",
          message: "Simulated connection interruption during submission.",
        };
      }
      if (scenario === "rate_limited" && seq === 2) {
        return {
          outcome: "rejected",
          errorCode: "rate_limited",
          message: "Simulated provider rate limit (HTTP 429).",
        };
      }
      return {
        outcome: "accepted",
        providerCampaignId: `SIM-${randomUUID().slice(0, 8).toUpperCase()}`,
        message: `Simulated schedule accepted for ${campaign.campaignName}.`,
      };
    },
  });

  return jsonResponse({
    simulation: true,
    scenario,
    banner: "SIMULATION — No notifications will be sent.",
    ...result,
  });
}
