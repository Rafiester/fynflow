import { createHash } from "node:crypto";
import type { ReportRow } from "@/features/push-notifications/model";
import { periodBoundsInTimeZone } from "@/features/webpushr/campaigns/calendar-utils";
import type { PushCampaign } from "@/features/webpushr/campaigns/model";
import type { CampaignDeliveryStatsRecord } from "@/features/webpushr/campaigns/status-sync-model";
import { buildAutomaticReportProjection } from "@/features/webpushr/reporting/reporting-engine";
import type {
  AutomaticReportResponse,
  ReportReconciliationLink,
  ReportSource,
} from "@/features/webpushr/reporting/reporting-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { loadPushReport } from "@/services/local/push-reports";
import { localWebpushrCampaigns } from "./local-campaigns";
import { listReconciliationLinks } from "./reconciliation";
import { createSupabaseStatusSyncStore } from "./status-sync";

const WORKSPACE_ID = "default";
const DEFAULT_PAGE_SIZE = 200;
const DEFAULT_MAX_PAGES = 25; // Up to 5,000 rows/period without silent truncation.

/**
 * Derives a deterministic, workspace-scoped opaque connection key from an internal
 * connection fingerprint (never sequential "site-1"/"site-2", never exposes raw hash).
 * Stable across periods, query ordering, and server restarts.
 */
export function deriveStableConnectionKey(
  connectionFingerprint: string,
  workspaceId = WORKSPACE_ID,
): string {
  const digest = createHash("sha256")
    .update(`fynflow:report-conn:${workspaceId}:${connectionFingerprint}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  return `conn_${digest}`;
}

function buildOpaqueConnectionKeyMap(
  statsMap: ReadonlyMap<string, CampaignDeliveryStatsRecord>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const stat of statsMap.values()) {
    const fp = stat.connectionFingerprint;
    if (fp && !map.has(fp)) {
      map.set(fp, deriveStableConnectionKey(fp));
    }
  }
  return map;
}

export interface HostedPeriodPageLoader {
  fetchCampaignPage(offset: number, limit: number): Promise<PushCampaign[]>;
  fetchStatsChunk(
    campaignIds: readonly string[],
  ): Promise<Map<string, CampaignDeliveryStatsRecord>>;
  fetchManualRows(): Promise<ReportRow[]>;
  fetchReconciliationLinks?(): Promise<ReportReconciliationLink[]>;
}

/**
 * Generic bounded pagination loader guaranteeing:
 * - Zero silent truncation (sets `complete: false` + warning on error or cap)
 * - Zero duplicate rows across pages
 * - Deterministic ordering (`planned_at ASC, id ASC`)
 * - Zero per-row N+1 calls and zero provider API requests
 */
export async function loadCompleteMonthlyReport(
  input: {
    period: string;
    timezone: string;
    source: ReportSource;
    pageSize?: number;
    maxPages?: number;
  },
  loader: HostedPeriodPageLoader,
): Promise<AutomaticReportResponse> {
  const pageSize = Math.min(200, Math.max(1, input.pageSize ?? DEFAULT_PAGE_SIZE));
  const maxPages = Math.min(50, Math.max(1, input.maxPages ?? DEFAULT_MAX_PAGES));
  const warnings: string[] = [];
  let complete = true;
  let pagesLoaded = 0;

  let manualRows: ReportRow[] = [];
  if (input.source === "manual" || input.source === "combined") {
    try {
      manualRows = await loader.fetchManualRows();
    } catch {
      complete = false;
      warnings.push("Could not load saved manual report rows for this period.");
    }
  }

  const uniqueCampaigns = new Map<string, PushCampaign>();
  const statsByCampaignId = new Map<string, CampaignDeliveryStatsRecord>();

  if (input.source === "webpushr" || input.source === "combined") {
    for (let page = 0; page < maxPages; page += 1) {
      let rows: PushCampaign[];
      try {
        rows = await loader.fetchCampaignPage(page * pageSize, pageSize);
      } catch {
        complete = false;
        warnings.push(
          `Partial load failure on campaign page ${page + 1}. Report is incomplete.`,
        );
        break;
      }
      pagesLoaded += 1;
      for (const c of rows) {
        if (!uniqueCampaigns.has(c.id)) uniqueCampaigns.set(c.id, c);
      }
      if (rows.length < pageSize) break;
      if (page === maxPages - 1) {
        complete = false;
        warnings.push(
          `Campaign count exceeded maximum paginated limit (${pageSize * maxPages}). Report is truncated.`,
        );
      }
    }

    const campaignIds = Array.from(uniqueCampaigns.keys());
    for (let i = 0; i < campaignIds.length; i += pageSize) {
      const chunk = campaignIds.slice(i, i + pageSize);
      try {
        const chunkMap = await loader.fetchStatsChunk(chunk);
        for (const [k, v] of chunkMap) statsByCampaignId.set(k, v);
      } catch {
        complete = false;
        warnings.push(
          "Could not load a chunk of cached delivery statistics. Report may be incomplete.",
        );
      }
    }
  }

  const connectionKeyByFingerprint = buildOpaqueConnectionKeyMap(statsByCampaignId);
  const links =
    input.source === "combined" && loader.fetchReconciliationLinks
      ? await loader.fetchReconciliationLinks().catch(() => [])
      : [];

  return buildAutomaticReportProjection({
    period: input.period,
    timezone: input.timezone,
    source: input.source,
    campaigns: Array.from(uniqueCampaigns.values()),
    statsByCampaignId,
    connectionKeyByFingerprint,
    manualRows,
    links,
    complete,
    warnings,
    pagesLoaded: Math.max(1, pagesLoaded),
  });
}

/**
 * Production hosted Supabase loader (read-only cached DB projection).
 */
export async function loadHostedAutomaticReport(input: {
  period: string;
  timezone: string;
  source: ReportSource;
  connectionId?: string;
}): Promise<AutomaticReportResponse> {
  if (!getSupabaseSecretKey()) {
    throw new Error("Supabase configuration is required for hosted reports.");
  }
  const db = createSupabaseAdminClient();
  const statsStore = createSupabaseStatusSyncStore();
  // Expand query bounds by +-1 day so UTC/WIB timezone edges and delivered_at overrides never slip out.
  const bounds = periodBoundsInTimeZone(input.period, input.timezone);
  const startIso = new Date(Date.parse(bounds.startUtcIso) - 24 * 3_600_000).toISOString();
  const endIso = new Date(Date.parse(bounds.endUtcIso) + 24 * 3_600_000).toISOString();

  return loadCompleteMonthlyReport(input, {
    async fetchCampaignPage(offset, limit) {
      let query = db
        .from("webpushr_campaigns")
        .select(
          "id,connection_id,connection_ownership_status,campaign_name,notification_title,notification_message,target_url,planned_at,timezone,audience,status,provider_campaign_id,delivered_at,first_observed_sent_at,image_asset_id,image_retention_removed_at,created_by,updated_by,created_at,updated_at,revision",
        )
        .eq("workspace_id", WORKSPACE_ID)
        .eq("status", "sent")
        .not("provider_campaign_id", "is", null)
        .or(
          `and(planned_at.gte.${startIso},planned_at.lt.${endIso}),and(delivered_at.gte.${startIso},delivered_at.lt.${endIso})`,
        );
      if (input.connectionId) {
        query = query.eq("connection_id", input.connectionId);
      }
      const { data, error } = await query
        .order("planned_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) throw error;
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        connectionId: (r.connection_id as string | null) ?? null,
        connectionOwnershipStatus:
          (r.connection_ownership_status as "assigned" | "legacy_unassigned" | "ambiguous" | null) ??
          null,
        campaignName: String(r.campaign_name),
        notificationTitle: (r.notification_title as string | null) ?? null,
        notificationMessage: (r.notification_message as string | null) ?? null,
        targetUrl: (r.target_url as string | null) ?? null,
        plannedAt: String(r.planned_at),
        timezone: String(r.timezone ?? input.timezone),
        audience: "all_subscribers" as const,
        status: "sent" as const,
        providerCampaignId: (r.provider_campaign_id as string | null) ?? null,
        deliveredAt: (r.delivered_at as string | null) ?? null,
        firstObservedSentAt: (r.first_observed_sent_at as string | null) ?? null,
        imageAssetId: (r.image_asset_id as string | null) ?? null,
        imageRetentionRemovedAt: (r.image_retention_removed_at as string | null) ?? null,
        createdBy: (r.created_by as string | null) ?? null,
        createdByName: null,
        updatedBy: (r.updated_by as string | null) ?? null,
        updatedByName: null,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        revision: String(r.revision),
      }));
    },
    fetchStatsChunk: (ids) => statsStore.listByCampaignIds(ids),
    async fetchManualRows() {
      const { data, error } = await db
        .from("push_notification_reports")
        .select("rows")
        .eq("workspace_id", WORKSPACE_ID)
        .eq("period", input.period)
        .maybeSingle();
      if (error) throw error;
      return ((data as { rows?: ReportRow[] } | null)?.rows ?? []);
    },
    fetchReconciliationLinks: () =>
      listReconciliationLinks(input.period, { isLocal: false }),
  });
}

/**
 * Local loopback workspace loader (works without Supabase or Webpushr connection).
 */
export async function loadLocalAutomaticReport(input: {
  period: string;
  timezone: string;
  source: ReportSource;
  connectionId?: string;
}): Promise<AutomaticReportResponse> {
  return loadCompleteMonthlyReport(input, {
    async fetchCampaignPage(offset) {
      if (offset > 0) return [];
      const all = await localWebpushrCampaigns.list({
        scope: "history",
        timeZone: input.timezone,
        connectionId: input.connectionId,
      });
      return all.filter((c) => c.status === "sent");
    },
    async fetchStatsChunk() {
      return new Map();
    },
    async fetchManualRows() {
      const report = await loadPushReport(input.period);
      return report.rows;
    },
    fetchReconciliationLinks: () =>
      listReconciliationLinks(input.period, { isLocal: true }),
  });
}
