import { NextResponse, type NextRequest } from "next/server";
import {
  bulkStatusSyncSchema,
  isWebpushrStatusSyncEnabled,
} from "@/features/webpushr/campaigns/status-sync-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { syncMultipleCampaignStatuses } from "@/services/webpushr/status-sync";

export const runtime = "nodejs";
export const maxDuration = 40;

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

/**
 * Manual bounded multi-campaign read-only status sync against Webpushr.
 * Uses server-side rate limiting, bounded time budgets, and connection guards.
 */
export async function POST(request: NextRequest) {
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

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = bulkStatusSyncSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid bulk status sync payload.",
        code: "validation_error",
      },
      400,
    );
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
    const result = await syncMultipleCampaignStatuses(parsed.data, {
      syncEnabled: true,
    });
    return jsonResponse(result, 200);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
