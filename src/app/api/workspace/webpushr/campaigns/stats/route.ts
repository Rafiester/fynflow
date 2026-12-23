import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentPeriodInTimeZone } from "@/features/webpushr/campaigns/calendar-utils";
import {
  campaignPeriodSchema,
  campaignTimezoneSchema,
} from "@/features/webpushr/campaigns/model";
import {
  isWebpushrStatusSyncEnabled,
  mapProviderCampaignStatus,
  type CampaignDeliveryStatsRecord,
  type CampaignStatusSyncView,
} from "@/features/webpushr/campaigns/status-sync-model";
import { DEFAULT_WEBPUSHR_TIMEZONE } from "@/features/webpushr/model";
import { requireActiveUser } from "@/lib/supabase/server";
import { listHostedCampaigns } from "@/services/webpushr/campaigns";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { localWebpushrCampaigns } from "@/services/webpushr/local-campaigns";
import {
  createSupabaseStatusSyncStore,
  evaluateCampaignStatusSyncEligibility,
} from "@/services/webpushr/status-sync";
import { resolveOperationalWebpushrConnection } from "@/services/webpushr/website-isolation";

export const runtime = "nodejs";

const MAX_BULK_STATS_ROWS = 200;

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

/**
 * Strips internal connectionFingerprint before sending stats snapshots to clients.
 */
function sanitizeStatsForClient(
  stats: CampaignDeliveryStatsRecord | null,
): Omit<CampaignDeliveryStatsRecord, "connectionFingerprint"> & {
  connectionFingerprint: "";
} | null {
  if (!stats) return null;
  return {
    ...stats,
    connectionFingerprint: "",
  };
}

/**
 * Cached bulk stats endpoint for the Campaign Monitoring table (eliminates N+1 calls).
 * Reads database snapshots ONLY — NEVER invokes the Webpushr provider API.
 * Allowed for administrator, project_manager, and management_viewer.
 */
export async function GET(request: NextRequest) {
  const isLocal = allowsLocalWebpushr(request.headers);

  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    if (auth.user.status !== "active") {
      return jsonResponse({ error: "An active account is required." }, 403);
    }
  }

  const params = request.nextUrl.searchParams;
  const tzParam = params.get("timezone");
  const parsedTz = tzParam
    ? campaignTimezoneSchema.safeParse(tzParam)
    : { success: true as const, data: DEFAULT_WEBPUSHR_TIMEZONE };
  if (!parsedTz.success) {
    return jsonResponse({ error: "Select a valid IANA timezone." }, 400);
  }
  const timeZone = parsedTz.data;

  const periodParam = params.get("period");
  const parsedPeriod = periodParam
    ? campaignPeriodSchema.safeParse(periodParam)
    : { success: true as const, data: currentPeriodInTimeZone(timeZone) };
  if (!parsedPeriod.success) {
    return jsonResponse({ error: "Choose a valid month (YYYY-MM)." }, 400);
  }
  const period = parsedPeriod.data;

  const connectionIdParam = params.get("connectionId");
  let connectionId: string | undefined;
  if (connectionIdParam !== null && connectionIdParam.trim() !== "") {
    const parsedConn = z.string().uuid().safeParse(connectionIdParam.trim());
    if (!parsedConn.success) {
      return jsonResponse({ error: "Invalid website connectionId." }, 400);
    }
    connectionId = parsedConn.data;
  }

  // Validate optional explicit IDs filter if provided.
  const idsParam = params.get("ids");
  let filterIds: Set<string> | null = null;
  if (idsParam) {
    const rawIds = idsParam.split(",").map((s) => s.trim()).filter(Boolean);
    if (rawIds.length > MAX_BULK_STATS_ROWS) {
      return jsonResponse({ error: `Maximum ${MAX_BULK_STATS_ROWS} campaign IDs.` }, 400);
    }
    for (const id of rawIds) {
      if (!z.string().uuid().safeParse(id).success) {
        return jsonResponse({ error: "Invalid campaign ID filter." }, 400);
      }
    }
    filterIds = new Set(rawIds);
  }

  if (isLocal) {
    try {
      const campaigns = await localWebpushrCampaigns.list({
        period,
        scope: "history",
        timeZone,
        connectionId,
      });
      const eligibleList = filterIds
        ? campaigns.filter((c) => filterIds.has(c.id))
        : campaigns;
      const bounded = eligibleList.slice(0, MAX_BULK_STATS_ROWS);
      const truncated = eligibleList.length > MAX_BULK_STATS_ROWS;

      const items: CampaignStatusSyncView[] = bounded.map((c) => ({
        campaignId: c.id,
        schedulingStatus: c.status,
        providerCampaignId: c.providerCampaignId ?? null,
        providerStatus: null,
        normalizedProviderStatus: "unknown",
        syncStatus: "not_eligible",
        syncEnabled: false,
        eligible: false,
        eligibilityReason:
          "Provider status synchronization requires hosted mode with WEBPUSHR_STATUS_SYNC_ENABLED=true.",
        stats: null,
      }));
      return jsonResponse({
        period,
        timezone: timeZone,
        syncEnabled: false,
        connected: false,
        totalAvailable: eligibleList.length,
        truncated,
        items,
      });
    } catch (error) {
      const safe = publicWebpushrError(error);
      return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
    }
  }

  try {
    const syncEnabled = isWebpushrStatusSyncEnabled();
    const [campaigns, conn] = await Promise.all([
      listHostedCampaigns({ period, scope: "history", timeZone, connectionId }),
      connectionId
        ? resolveOperationalWebpushrConnection(connectionId, { isLocal: false }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const connFp = conn?.connectionFingerprint ?? null;
    const eligibleList = filterIds
      ? campaigns.filter((c) => filterIds.has(c.id))
      : campaigns;
    const bounded = eligibleList.slice(0, MAX_BULK_STATS_ROWS);
    const truncated = eligibleList.length > MAX_BULK_STATS_ROWS;

    let statsMap = new Map<string, CampaignDeliveryStatsRecord>();
    if (bounded.length > 0) {
      const store = createSupabaseStatusSyncStore();
      statsMap = await store
        .listByCampaignIds(bounded.map((c) => c.id))
        .catch(() => new Map<string, CampaignDeliveryStatsRecord>());
    }

    const items: CampaignStatusSyncView[] = bounded.map((c) => {
      const stats = statsMap.get(c.id) ?? null;
      const eligibility = evaluateCampaignStatusSyncEligibility(c, {
        connectionFingerprint: connFp,
        existingStats: stats,
      });
      const syncStatus =
        eligibility.code === "connection_mismatch"
          ? "connection_mismatch"
          : !eligibility.eligible
            ? "not_eligible"
            : !stats
              ? "never_synced"
              : stats.lastSyncErrorCode
                ? "error"
                : stats.lastSuccessfulSyncAt
                  ? "synced"
                  : "never_synced";
      return {
        campaignId: c.id,
        schedulingStatus: c.status,
        providerCampaignId: c.providerCampaignId ?? null,
        providerStatus: stats?.providerStatus ?? null,
        normalizedProviderStatus: stats
          ? mapProviderCampaignStatus(stats.providerStatus)
          : "unknown",
        syncStatus,
        syncEnabled,
        eligible: eligibility.eligible,
        eligibilityReason: eligibility.reason,
        stats: sanitizeStatsForClient(stats),
      };
    });

    return jsonResponse({
      period,
      timezone: timeZone,
      syncEnabled,
      connected: Boolean(connFp),
      totalAvailable: eligibleList.length,
      truncated,
      items,
    });
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
