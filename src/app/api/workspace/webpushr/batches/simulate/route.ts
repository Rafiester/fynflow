import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  resolveHistoricalSimulatedNowMs,
  SIMULATION_MODES,
} from "@/features/webpushr/batches/batch-model";
import {
  CAMPAIGN_STATUSES,
  type PushCampaign,
} from "@/features/webpushr/campaigns/model";
import { DEFAULT_WEBPUSHR_AUDIENCE } from "@/features/webpushr/model";
import { simulateBulkScheduleBatch } from "@/services/webpushr/bulk-scheduling";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { resolveOperationalWebpushrConnection } from "@/services/webpushr/website-isolation";
import { getAppOrigin } from "@/lib/auth/app-origin";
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
    mode: z.enum(SIMULATION_MODES).default("actual_schedule"),
    simulatedNowIso: z.string().max(64).optional(),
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
            audience: z.literal(DEFAULT_WEBPUSHR_AUDIENCE).optional(),
            status: z.enum(CAMPAIGN_STATUSES).optional(),
            providerCampaignId: z.string().max(128).nullable().optional(),
            imageAssetId: z.string().uuid().nullable().optional(),
            imageFileName: z.string().max(255).nullable().optional(),
            sourceProvenance: z.enum(["manual", "import", "duplicate"]).nullable().optional(),
            sourceApprovalStatus: z
              .enum(["approved", "pending", "rejected", "unknown", "missing"])
              .nullable()
              .optional(),
            sourceApprovalRaw: z.string().max(120).nullable().optional(),
            sourceApprovedFingerprint: z.string().max(128).nullable().optional(),
            reviewedContentFingerprint: z.string().max(128).nullable().optional(),
            originalTitle: z.string().max(1000).nullable().optional(),
            originalMessage: z.string().max(2000).nullable().optional(),
            originalTargetUrl: z.string().max(2000).nullable().optional(),
            originalImageAssetId: z.string().uuid().nullable().optional(),
            reviewStatus: z
              .enum(["not_required", "approved", "needs_review", "blocked", "confirmed"])
              .nullable()
              .optional(),
            imageReviewStatus: z
              .enum(["confirmed", "needs_review", "ambiguous", "unmatched", "no_image"])
              .nullable()
              .optional(),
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
 * NEVER publishes images, NEVER mutates drafts, and NEVER makes external HTTP requests.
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
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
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

  const { mode, simulatedNowIso, scenario, speed, campaigns } = parsed.data;
  const nowMs = Date.now();

  let parsedSimulatedNowMs: number | undefined;
  if (mode === "historical_simulation") {
    if (simulatedNowIso) {
      const candidateMs = Date.parse(simulatedNowIso);
      if (!Number.isFinite(candidateMs)) {
        return jsonResponse({ error: "Invalid simulated clock timestamp." }, 400);
      }
      parsedSimulatedNowMs = candidateMs;
    } else {
      parsedSimulatedNowMs = resolveHistoricalSimulatedNowMs(campaigns, nowMs);
    }
  }

  // Build read-only snapshot copies preserving ALL original campaign attributes.
  // Never overwrite plannedAt, imageAssetId, approval status, or fingerprints.
  const sanitizedCampaigns: PushCampaign[] = campaigns.map((c, idx) => {
    const isInjectedInvalid = scenario === "invalid_campaign" && idx === 0;
    const nowIso = new Date(nowMs).toISOString();
    return {
      id: c.id,
      campaignName: c.campaignName,
      notificationTitle: isInjectedInvalid ? "" : c.notificationTitle,
      notificationMessage: c.notificationMessage,
      targetUrl: c.targetUrl,
      plannedAt: c.plannedAt,
      timezone: c.timezone || "Asia/Jakarta",
      audience: c.audience ?? DEFAULT_WEBPUSHR_AUDIENCE,
      status: c.status ?? "draft",
      providerCampaignId: c.providerCampaignId ?? null,
      imageAssetId: c.imageAssetId ?? null,
      imageAsset:
        c.imageAssetId && c.imageFileName
          ? {
              id: c.imageAssetId,
              fileName: c.imageFileName,
              mimeType: "image/webp",
              width: 500,
              height: 250,
              sizeBytes: 0,
              visibility: "private",
              previewUrl: `/api/workspace/webpushr/assets/${c.imageAssetId}`,
            }
          : null,
      sourceProvenance: c.sourceProvenance ?? null,
      sourceApprovalStatus: c.sourceApprovalStatus ?? null,
      sourceApprovalRaw: c.sourceApprovalRaw ?? null,
      sourceApprovedFingerprint: c.sourceApprovedFingerprint ?? null,
      reviewedContentFingerprint: c.reviewedContentFingerprint ?? null,
      originalTitle: c.originalTitle ?? null,
      originalMessage: c.originalMessage ?? null,
      originalTargetUrl: c.originalTargetUrl ?? null,
      originalImageAssetId: c.originalImageAssetId ?? null,
      reviewStatus: isInjectedInvalid ? "blocked" : (c.reviewStatus ?? null),
      imageReviewStatus: c.imageReviewStatus ?? null,
      createdBy: null,
      createdByName: "Offline Simulator",
      updatedBy: null,
      updatedByName: "Offline Simulator",
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: c.revision,
    };
  });

  const delayMs = speed === "instant" ? 0 : speed === "fast" ? 30 : 120;
  let seq = 0;

  // Local mode uses `null` (matching local import/confirm_review baselines).
  // Hosted mode resolves the explicit website connection fingerprint server-side
  // (never falls back to the legacy singleton table, never trusts client fingerprints).
  const simConnId = request.nextUrl.searchParams.get("connectionId");
  const connectionFingerprint = isLocal
    ? null
    : simConnId
      ? ((await resolveOperationalWebpushrConnection(simConnId, { isLocal: false }).catch(() => null))
          ?.connectionFingerprint ?? null)
      : null;

  const result = await simulateBulkScheduleBatch({
    campaigns: sanitizedCampaigns,
    connectionFingerprint,
    websiteUrl: "https://simulation.local",
    nowMs,
    mode,
    simulatedNowMs: parsedSimulatedNowMs,
    maxItemsPerStep: sanitizedCampaigns.length,
    mockSend: async (campaign, payload) => {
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
        sendAtFormatted: payload.send_at,
        message: `Simulated schedule accepted for ${campaign.campaignName}.`,
      };
    },
  });

  return jsonResponse({
    ...result,
    scenario,
    banner: "SIMULATION — No notifications will be sent.",
  });
}
