import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isWebpushrStatusSyncEnabled } from "@/features/webpushr/campaigns/status-sync-model";
import { requireActiveUser } from "@/lib/supabase/server";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { localWebpushrCampaigns } from "@/services/webpushr/local-campaigns";
import { getCampaignDeliveryStatsView } from "@/services/webpushr/status-sync";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

/**
 * Pure read-only endpoint returning cached campaign delivery stats.
 * NEVER calls the Webpushr provider API.
 * Allowed for administrator, project_manager, and management_viewer.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> },
) {
  const isLocal = allowsLocalWebpushr(request.headers);

  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    if (auth.user.status !== "active") {
      return jsonResponse({ error: "An active account is required." }, 403);
    }
  }

  const { campaignId } = await context.params;
  if (!uuidSchema.safeParse(campaignId).success) {
    return jsonResponse({ error: "Invalid campaign ID." }, 400);
  }

  if (isLocal) {
    try {
      const campaign = await localWebpushrCampaigns.get(campaignId);
      return jsonResponse({
        campaignId: campaign.id,
        schedulingStatus: campaign.status,
        providerCampaignId: campaign.providerCampaignId ?? null,
        providerStatus: null,
        normalizedProviderStatus: "unknown",
        syncStatus: "not_eligible",
        syncEnabled: false,
        eligible: false,
        eligibilityReason:
          "Provider status synchronization requires hosted mode with WEBPUSHR_STATUS_SYNC_ENABLED=true.",
        stats: null,
      });
    } catch (error) {
      const safe = publicWebpushrError(error);
      return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
    }
  }

  try {
    const view = await getCampaignDeliveryStatsView(campaignId, {
      syncEnabled: isWebpushrStatusSyncEnabled(),
    });
    return jsonResponse(view);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
