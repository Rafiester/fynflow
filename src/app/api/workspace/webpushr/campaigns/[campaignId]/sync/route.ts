import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  isWebpushrStatusSyncEnabled,
  singleStatusSyncSchema,
} from "@/features/webpushr/campaigns/status-sync-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { syncSingleCampaignStatus } from "@/services/webpushr/status-sync";

export const runtime = "nodejs";
export const maxDuration = 30;

const uuidSchema = z.string().uuid();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

/**
 * Manual single-campaign read-only status sync against Webpushr.
 * Provider campaign ID and credentials are ALWAYS read server-side.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> },
) {
  const isLocal = allowsLocalWebpushr(request.headers);

  if (isLocal) {
    return jsonResponse(
      {
        error:
          "Live status synchronization is disabled in local development mode.",
        code: "configuration_required",
      },
      403,
    );
  }

  const auth = await requireActiveUser();
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (auth.user.status !== "active") {
    return jsonResponse({ error: "An active account is required." }, 403);
  }
  if (!canEditTimeline(auth.user.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  const origin = request.headers.get("origin");
  if (origin && origin !== getAppOrigin(request)) {
    return jsonResponse({ error: "Cross-origin request rejected." }, 403);
  }

  const { campaignId } = await context.params;
  if (!uuidSchema.safeParse(campaignId).success) {
    return jsonResponse({ error: "Invalid campaign ID." }, 400);
  }

  const contentType =
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (contentType && contentType !== "application/json") {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const rawBody = await request.text().catch(() => "");
  if (rawBody.trim().length > 0) {
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload." }, 400);
    }
    const parsed = singleStatusSyncSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return jsonResponse(
        { error: "Unexpected parameters in status sync request." },
        400,
      );
    }
  }

  if (!isWebpushrStatusSyncEnabled()) {
    return jsonResponse(
      {
        error:
          "Campaign status synchronization is disabled (WEBPUSHR_STATUS_SYNC_ENABLED=false).",
        code: "configuration_required",
      },
      403,
    );
  }

  try {
    const result = await syncSingleCampaignStatus(campaignId, {
      syncEnabled: true,
    });
    const status =
      result.outcome === "failed"
        ? result.errorCode === "rate_limited"
          ? 429
          : 502
        : 200;
    return jsonResponse(result, status);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
