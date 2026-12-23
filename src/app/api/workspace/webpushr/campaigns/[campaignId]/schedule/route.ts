import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { scheduleRequestSchema } from "@/features/webpushr/campaigns/scheduling-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { deliverInstant } from "@/services/webpushr/instant";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import {
  readCampaignSchedulingReadiness,
  reconcileUnknownCampaignSchedule,
  scheduleSingleCampaign,
} from "@/services/webpushr/scheduling";

export const runtime = "nodejs";
export const maxDuration = 40;

const uuidSchema = z.string().uuid();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

async function resolveAccess(request: NextRequest) {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      denied: null,
      isLocal: true,
      role: "administrator" as const,
      userId: "local",
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return { denied: jsonResponse({ error: auth.error }, auth.status) };
  }
  if (auth.user.status !== "active") {
    return { denied: jsonResponse({ error: "An active account is required." }, 403) };
  }
  return {
    denied: null,
    isLocal: false,
    role: auth.user.role,
    userId: auth.user.id,
  };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> },
) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  const { campaignId } = await context.params;
  if (!uuidSchema.safeParse(campaignId).success) {
    return jsonResponse({ error: "Invalid campaign ID." }, 400);
  }

  try {
    const readiness = await readCampaignSchedulingReadiness(campaignId, {
      isLocal: access.isLocal,
    });
    return jsonResponse(readiness);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> },
) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  if (!canEditTimeline(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  const { campaignId } = await context.params;
  if (!uuidSchema.safeParse(campaignId).success) {
    return jsonResponse({ error: "Invalid campaign ID." }, 400);
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = scheduleRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid scheduling request payload.",
        code: "validation_error",
      },
      400,
    );
  }

  // Real provider submission is strictly disabled in local development mode.
  if (access.isLocal) {
    return jsonResponse(
      {
        error:
          "Live delivery is unavailable in local development.",
        code: "configuration_required",
      },
      403,
    );
  }

  try {
    if (parsed.data.action === "reconcile_unknown") {
      const result = await reconcileUnknownCampaignSchedule({
        campaignId,
        resolution: parsed.data.resolution,
        providerCampaignId: parsed.data.providerCampaignId,
        note: parsed.data.note,
        actorUserId: access.userId,
      });
      return jsonResponse(result);
    }

    if (parsed.data.action === "send_test" || parsed.data.action === "send_now") {
      if (request.headers.get("origin") !== getAppOrigin(request)) {
        return jsonResponse({ error: "Website origin could not be verified." }, 403);
      }
      const result = await deliverInstant(campaignId, access.userId, parsed.data);
      return jsonResponse(result, result.outcome === "accepted" ? 200 : result.outcome === "unknown" ? 202 : 422);
    }

    const result = await scheduleSingleCampaign({
      campaignId,
      expectedRevision: parsed.data.expectedRevision,
      operationId: parsed.data.operationId,
      actorUserId: access.userId,
      connectionFingerprint: parsed.data.connectionFingerprint,
    });
    const status =
      result.outcome === "accepted"
        ? 200
        : result.outcome === "duplicate_operation"
          ? 200
          : result.outcome === "unknown"
            ? 202
            : 422;
    return jsonResponse(result, status);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
