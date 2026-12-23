"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import {
  AlertTriangle,
  ArchiveX,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Eye,
  FlaskConical,
  History,
  ImageIcon,
  ImageOff,
  Info,
  RefreshCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { NativeSelect, SearchInput } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import {
  ReportEmptyState,
  ReportMonthPicker,
} from "@/components/shared/reporting-tools";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { BatchHistoryView } from "../batches/batch-history-view";
import {
  currentPeriodInTimeZone,
  formatPlannedDateLabel,
  shiftPeriod,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import { CampaignMonitoringDrawer } from "./campaign-monitoring-drawer";
import { CampaignStatusBadge } from "./campaign-status-badge";
import { buildDemoMonitoringRows } from "./monitoring-demo";
import {
  canManualSyncRow,
  computeCampaignCtr,
  computeMonitoringSummary,
  formatCtrPct,
  formatMetricCount,
  OPTIONAL_MONITORING_COLUMNS,
  SYNC_STATUS_META,
  type MonitoringRow,
} from "./monitoring-model";
import type { CampaignStatus } from "./model";
import type {
  CampaignStatusSyncView,
  SyncState,
} from "./status-sync-model";
import { useWebpushrCampaigns } from "./use-campaigns";

interface BulkStatsResponse {
  period: string;
  timezone: string;
  syncEnabled: boolean;
  connected: boolean;
  totalAvailable?: number;
  truncated?: boolean;
  items: CampaignStatusSyncView[];
}

interface SyncRunSummary {
  totalTarget: number;
  processed: number;
  synced: number;
  failed: number;
  skipped: number;
  remaining: number;
  running: boolean;
  stoppedReason?: string | null;
}

const DEFAULT_COLUMN_VISIBILITY: VisibilityState = {
  providerCampaignId: false,
  providerStatus: false,
  totalAttempts: false,
  successfullySent: false,
  failedToSend: false,
  closed: false,
  syncStatus: false,
};

const isDevBuild = process.env.NODE_ENV !== "production";

export function CampaignHistory({
  period,
  onSelectPeriod,
  defaultTimezone,
  connectionId = null,
  websiteName,
  websiteDomain,
  canEdit,
  local,
  onGuardChange,
}: {
  period: string;
  onSelectPeriod: (next: string) => void;
  defaultTimezone: string;
  defaultDeliveryTime?: string;
  connectionId?: string | null;
  websiteName?: string | null;
  websiteDomain?: string | null;
  canEdit: boolean;
  local: boolean;
  onGuardChange?: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const { query, available } = useWebpushrCampaigns({
    period,
    scope: "history",
    timeZone: defaultTimezone,
    connectionId,
    local,
  });

  // Single cached bulk read per period (eliminates N+1 requests, aborts stale period changes).
  const statsQuery = useQuery<BulkStatsResponse, Error>({
    queryKey: [
      "webpushr-campaign-stats",
      local ? "local" : "hosted",
      connectionId ?? "none",
      period,
      defaultTimezone,
    ],
    enabled: available,
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({ period, timezone: defaultTimezone });
      if (connectionId) qs.set("connectionId", connectionId);
      const res = await fetch(`/api/workspace/webpushr/campaigns/stats?${qs.toString()}`, {
        cache: "no-store",
        signal,
      });
      const body = (await res.json().catch(() => null)) as
        | (BulkStatsResponse & { error?: string })
        | null;
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Could not load cached delivery stats.");
      }
      return body;
    },
  });

  const [historySection, setHistorySection] = useState<"campaigns" | "batches">("campaigns");
  const [demoMode, setDemoMode] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | CampaignStatus>("all");
  const [syncFilter, setSyncFilter] = useState<"all" | SyncState>("all");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "plannedAt", desc: true },
  ]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
    DEFAULT_COLUMN_VISIBILITY,
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [failedImageIds, setFailedImageIds] = useState<Set<string>>(() => new Set());
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [confirmSyncTargets, setConfirmSyncTargets] = useState<MonitoringRow[] | null>(null);
  const [syncRun, setSyncRun] = useState<SyncRunSummary | null>(null);
  const [syncingSingleId, setSyncingSingleId] = useState<string | null>(null);
  const [drawerFeedback, setDrawerFeedback] = useState<{
    tone: "success" | "danger" | "info";
    text: string;
  } | null>(null);
  const syncInFlightRef = useRef(false);
  const hasBlockingSync = Boolean(syncRun?.running || syncingSingleId !== null);

  useEffect(() => {
    onGuardChange?.({ dirty: false, busy: hasBlockingSync });
  }, [hasBlockingSync, onGuardChange]);

  useEffect(
    () => () => {
      onGuardChange?.({ dirty: false, busy: false });
    },
    [onGuardChange],
  );

  const syncEnabled = !demoMode && !local && Boolean(statsQuery.data?.syncEnabled);
  const connected = demoMode || Boolean(statsQuery.data?.connected);

  const allRows = useMemo<MonitoringRow[]>(() => {
    if (demoMode && isDevBuild) {
      return buildDemoMonitoringRows(period);
    }
    const campaigns = query.data?.campaigns ?? [];
    const byId = new Map((statsQuery.data?.items ?? []).map((i) => [i.campaignId, i]));
    return campaigns.map((campaign) => {
      const syncView = byId.get(campaign.id) ?? null;
      const stats = syncView?.stats ?? null;
      return {
        campaign,
        syncView,
        stats,
        syncStatus: syncView?.syncStatus ?? "not_eligible",
        eligible: Boolean(syncView?.eligible),
        ctr: computeCampaignCtr(stats?.delivered, stats?.clicked),
        isDemo: false,
      };
    });
  }, [demoMode, period, query.data?.campaigns, statsQuery.data?.items]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (statusFilter !== "all" && row.campaign.status !== statusFilter) return false;
      if (syncFilter !== "all" && row.syncStatus !== syncFilter) return false;
      if (!q) return true;
      return (
        row.campaign.campaignName.toLowerCase().includes(q) ||
        (row.campaign.notificationTitle?.toLowerCase().includes(q) ?? false) ||
        (row.campaign.providerCampaignId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allRows, search, statusFilter, syncFilter]);

  const summary = useMemo(
    () => computeMonitoringSummary(filteredRows),
    [filteredRows],
  );

  const viewingRow = useMemo(
    () => (viewingId ? (allRows.find((r) => r.campaign.id === viewingId) ?? null) : null),
    [allRows, viewingId],
  );

  const eligibleRows = useMemo(
    () =>
      filteredRows.filter((r) =>
        canManualSyncRow(r, { canEdit, syncEnabled, local, demoMode }),
      ),
    [filteredRows, canEdit, syncEnabled, local, demoMode],
  );

  const selectedEligibleRows = useMemo(
    () =>
      filteredRows.filter(
        (r) =>
          selectedIds.has(r.campaign.id) &&
          canManualSyncRow(r, { canEdit, syncEnabled, local, demoMode }),
      ),
    [filteredRows, selectedIds, canEdit, syncEnabled, local, demoMode],
  );

  const syncTargets =
    selectedEligibleRows.length > 0 ? selectedEligibleRows : eligibleRows;
  const syncButtonDisabled =
    !canEdit ||
    !syncEnabled ||
    local ||
    demoMode ||
    syncTargets.length === 0 ||
    Boolean(syncRun?.running);

  const syncDisabledReason = demoMode
    ? "Demo preview data cannot trigger provider synchronization."
    : local
      ? "Status sync requires hosted mode with WEBPUSHR_STATUS_SYNC_ENABLED=true."
      : !canEdit
        ? "Only Administrators and Project Managers can trigger status sync."
        : !syncEnabled
          ? "Status synchronization is disabled (WEBPUSHR_STATUS_SYNC_ENABLED=false)."
          : !connected
            ? "Webpushr is not connected."
            : syncTargets.length === 0
              ? "No eligible campaigns in the current view."
              : null;

  async function refreshCachedData() {
    await Promise.all([query.refetch(), statsQuery.refetch()]);
  }

  async function handleSyncSingle(campaignId: string) {
    if (syncInFlightRef.current || demoMode || local || !syncEnabled || !canEdit) return;
    syncInFlightRef.current = true;
    setSyncingSingleId(campaignId);
    setDrawerFeedback(null);
    try {
      const res = await fetch(`/api/workspace/webpushr/campaigns/${campaignId}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => null)) as
        | { outcome?: string; errorMessage?: string; error?: string }
        | null;
      if (!res.ok) {
        setDrawerFeedback({
          tone: "danger",
          text: body?.error ?? body?.errorMessage ?? "Could not sync campaign status.",
        });
        return;
      }
      if (body?.outcome === "synced") {
        setDrawerFeedback({
          tone: "success",
          text: "Campaign status and delivery metrics updated.",
        });
      } else if (body?.outcome === "stale_ignored") {
        setDrawerFeedback({
          tone: "info",
          text: "Newer metrics are already cached; older response ignored.",
        });
      } else {
        setDrawerFeedback({
          tone: "danger",
          text: body?.errorMessage ?? "Sync skipped or failed. Last known metrics preserved.",
        });
      }
      await refreshCachedData();
    } catch {
      setDrawerFeedback({
        tone: "danger",
        text: "Network error while syncing status. Last known metrics preserved.",
      });
    } finally {
      setSyncingSingleId(null);
      syncInFlightRef.current = false;
    }
  }

  async function handleConfirmBulkSync(targets: MonitoringRow[]) {
    setConfirmSyncTargets(null);
    if (syncInFlightRef.current || targets.length === 0 || demoMode || local || !syncEnabled) {
      return;
    }
    syncInFlightRef.current = true;
    const targetIds = targets.map((t) => t.campaign.id);
    const totalTarget = targetIds.length;
    const processedIds = new Set<string>();
    let synced = 0;
    let failed = 0;
    let skipped = 0;
    let stoppedReason: string | null = null;

    setSyncRun({
      totalTarget,
      processed: 0,
      synced: 0,
      failed: 0,
      skipped: 0,
      remaining: totalTarget,
      running: true,
    });

    try {
      // Controlled sequential chunking (max 20 per backend call) without repeating IDs.
      while (processedIds.size < totalTarget) {
        const chunk = targetIds.filter((id) => !processedIds.has(id)).slice(0, 20);
        if (chunk.length === 0) break;

        const res = await fetch("/api/workspace/webpushr/campaigns/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ campaignIds: chunk, maxItems: chunk.length }),
        });
        const body = (await res.json().catch(() => null)) as
          | {
              syncedCount?: number;
              failedCount?: number;
              skippedCount?: number;
              stoppedReason?: string;
              results?: { campaignId: string }[];
              error?: string;
            }
          | null;

        if (!res.ok || !body) {
          stoppedReason = body?.error ?? "Sync request failed.";
          break;
        }

        for (const item of body.results ?? []) {
          processedIds.add(item.campaignId);
        }
        // Prevent infinite loop if backend returns zero new IDs.
        if ((body.results?.length ?? 0) === 0) {
          for (const id of chunk) processedIds.add(id);
        }

        synced += body.syncedCount ?? 0;
        failed += body.failedCount ?? 0;
        skipped += body.skippedCount ?? 0;
        stoppedReason = body.stoppedReason ?? null;

        setSyncRun({
          totalTarget,
          processed: processedIds.size,
          synced,
          failed,
          skipped,
          remaining: Math.max(0, totalTarget - processedIds.size),
          running: true,
          stoppedReason,
        });

        if (stoppedReason === "systemic_error") break;
      }
      await refreshCachedData();
    } catch {
      stoppedReason = "Network error interrupted synchronization.";
    } finally {
      setSyncRun({
        totalTarget,
        processed: processedIds.size,
        synced,
        failed,
        skipped,
        remaining: Math.max(0, totalTarget - processedIds.size),
        running: false,
        stoppedReason,
      });
      setSelectedIds(new Set());
      syncInFlightRef.current = false;
    }
  }

  const columns = useMemo<ColumnDef<MonitoringRow>[]>(
    () => [
      {
        id: "select",
        enableSorting: false,
        header: () => {
          const selectableIds = filteredRows
            .filter((r) =>
              canManualSyncRow(r, { canEdit, syncEnabled, local, demoMode }),
            )
            .map((r) => r.campaign.id);
          const selectedCount = selectableIds.filter((id) => selectedIds.has(id)).length;
          return (
            <input
              type="checkbox"
              aria-label="Select all eligible campaigns"
              disabled={selectableIds.length === 0}
              checked={selectableIds.length > 0 && selectedCount === selectableIds.length}
              ref={(el) => {
                if (el) el.indeterminate = selectedCount > 0 && selectedCount < selectableIds.length;
              }}
              onChange={(e) => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  for (const id of selectableIds) {
                    if (e.target.checked) next.add(id);
                    else next.delete(id);
                  }
                  return next;
                });
              }}
              className="size-3.5 cursor-pointer rounded border-border accent-primary disabled:cursor-not-allowed disabled:opacity-40"
            />
          );
        },
        cell: ({ row }) => {
          const allow = canManualSyncRow(row.original, {
            canEdit,
            syncEnabled,
            local,
            demoMode,
          });
          return (
            <input
              type="checkbox"
              aria-label={`Select ${row.original.campaign.campaignName}`}
              disabled={!allow}
              checked={selectedIds.has(row.original.campaign.id)}
              onChange={() => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(row.original.campaign.id)) next.delete(row.original.campaign.id);
                  else next.add(row.original.campaign.id);
                  return next;
                });
              }}
              className="size-3.5 cursor-pointer rounded border-border accent-primary disabled:cursor-not-allowed disabled:opacity-40"
            />
          );
        },
        size: 36,
      },
      {
        id: "image",
        enableSorting: false,
        header: "Image",
        cell: ({ row }) => {
          const c = row.original.campaign;
          const asset = c.imageAsset;
          if (c.imageAssetId && (!asset || asset.missingFile)) {
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    aria-label="Asset unavailable"
                    className="flex h-9 w-14 items-center justify-center rounded-compact border border-dashed border-status-warning-border bg-status-warning-surface/40 text-status-warning-foreground"
                  >
                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>Asset unavailable</TooltipContent>
              </Tooltip>
            );
          }
          if (asset && failedImageIds.has(asset.id)) {
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    aria-label="Image failed to load"
                    className="flex h-9 w-14 items-center justify-center rounded-compact border border-dashed border-status-danger-border bg-status-danger-surface/40 text-status-danger-foreground"
                  >
                    <ImageOff className="size-3.5" aria-hidden="true" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>Image failed to load</TooltipContent>
              </Tooltip>
            );
          }
          if (!asset && !c.imageAssetId && c.imageRetentionRemovedAt) {
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    aria-label="Image removed according to the storage retention policy"
                    className="flex h-9 w-14 items-center justify-center rounded-compact border border-dashed border-border bg-muted/40 text-muted-foreground"
                  >
                    <ArchiveX className="size-3.5" aria-hidden="true" />
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  Image removed according to the storage retention policy.
                </TooltipContent>
              </Tooltip>
            );
          }
          if (!asset) {
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    aria-label="No image assigned"
                    className="flex h-9 w-14 items-center justify-center rounded-compact border border-dashed border-border/80 bg-muted/30 text-muted-foreground/60"
                  >
                    <ImageIcon className="size-3.5" aria-hidden="true" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>No image assigned</TooltipContent>
              </Tooltip>
            );
          }
          return (
            <div className="h-9 w-14 shrink-0 overflow-hidden rounded-compact border border-border bg-muted/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={asset.previewUrl}
                alt={asset.fileName}
                loading="lazy"
                onError={() =>
                  setFailedImageIds((prev) => new Set(prev).add(asset.id))
                }
                className="size-full object-cover"
              />
            </div>
          );
        },
        size: 68,
      },
      {
        id: "campaign",
        enableSorting: false,
        header: "Campaign",
        cell: ({ row }) => {
          const c = row.original.campaign;
          const nameTrim = c.campaignName.trim();
          const titleTrim = (c.notificationTitle ?? "").trim();
          const showSecondary = titleTrim.length > 0 && titleTrim !== nameTrim;
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerFeedback(null);
                    setViewingId(c.id);
                  }}
                  className="block max-w-[220px] cursor-pointer text-left focus-visible:outline-none focus-visible:underline"
                >
                  <div className="line-clamp-2 text-table font-medium leading-snug text-foreground">
                    {c.campaignName}
                  </div>
                  {showSecondary ? (
                    <div className="truncate text-[11px] text-muted-foreground">
                      {titleTrim}
                    </div>
                  ) : null}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs whitespace-pre-wrap break-words">
                <div className="font-medium">{c.campaignName}</div>
                {showSecondary ? (
                  <div className="mt-0.5 text-[11px] opacity-80">{titleTrim}</div>
                ) : null}
              </TooltipContent>
            </Tooltip>
          );
        },
      },
      {
        id: "plannedAt",
        accessorFn: (r) => Date.parse(r.campaign.plannedAt),
        header: ({ column }) => (
          <button
            type="button"
            className="inline-flex items-center gap-1 uppercase hover:text-foreground"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            <span>Planned Date & Time</span>
            <ArrowUpDown className="size-3" aria-hidden="true" />
          </button>
        ),
        cell: ({ row }) => {
          const c = row.original.campaign;
          const parts = utcIsoToLocalParts(c.plannedAt, c.timezone);
          return (
            <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
              {formatPlannedDateLabel(parts.date)}, {parts.time}{" "}
              {timezoneShortLabel(c.timezone)}
            </span>
          );
        },
      },
      {
        id: "campaignStatus",
        enableSorting: false,
        header: "Campaign Status",
        cell: ({ row }) => <CampaignStatusBadge status={row.original.campaign.status} />,
      },
      {
        id: "providerCampaignId",
        enableSorting: false,
        header: "Provider ID",
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground">
            {row.original.campaign.providerCampaignId ?? "—"}
          </span>
        ),
      },
      {
        id: "providerStatus",
        enableSorting: false,
        header: "Provider Status",
        cell: ({ row }) => (
          <span className="text-xs text-foreground">
            {row.original.stats?.providerStatus ?? "—"}
          </span>
        ),
      },
      {
        id: "totalAttempts",
        accessorFn: (r) => r.stats?.totalAttempts ?? -1,
        header: "Attempts",
        cell: ({ row }) => (
          <span className="block text-right text-xs tabular-nums text-muted-foreground">
            {formatMetricCount(row.original.stats?.totalAttempts)}
          </span>
        ),
      },
      {
        id: "successfullySent",
        accessorFn: (r) => r.stats?.successfullySent ?? -1,
        header: "Sent OK",
        cell: ({ row }) => (
          <span className="block text-right text-xs tabular-nums text-muted-foreground">
            {formatMetricCount(row.original.stats?.successfullySent)}
          </span>
        ),
      },
      {
        id: "failedToSend",
        accessorFn: (r) => r.stats?.failedToSend ?? -1,
        header: "Failed Send",
        cell: ({ row }) => (
          <span className="block text-right text-xs tabular-nums text-muted-foreground">
            {formatMetricCount(row.original.stats?.failedToSend)}
          </span>
        ),
      },
      {
        id: "delivered",
        accessorFn: (r) => r.stats?.delivered ?? -1,
        header: ({ column }) => (
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 uppercase hover:text-foreground"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            <span>Delivered</span>
            <ArrowUpDown className="size-3" aria-hidden="true" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="block text-right text-xs font-medium tabular-nums text-foreground">
            {formatMetricCount(row.original.stats?.delivered)}
          </span>
        ),
      },
      {
        id: "clicked",
        accessorFn: (r) => r.stats?.clicked ?? -1,
        header: ({ column }) => (
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 uppercase hover:text-foreground"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            <span>Clicked</span>
            <ArrowUpDown className="size-3" aria-hidden="true" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="block text-right text-xs font-medium tabular-nums text-foreground">
            {formatMetricCount(row.original.stats?.clicked)}
          </span>
        ),
      },
      {
        id: "closed",
        accessorFn: (r) => r.stats?.closed ?? -1,
        header: "Closed",
        cell: ({ row }) => (
          <span className="block text-right text-xs tabular-nums text-muted-foreground">
            {formatMetricCount(row.original.stats?.closed)}
          </span>
        ),
      },
      {
        id: "ctr",
        accessorFn: (r) => r.ctr ?? -1,
        header: ({ column }) => (
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 uppercase hover:text-foreground"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            <span>CTR</span>
            <ArrowUpDown className="size-3" aria-hidden="true" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="block text-right text-xs font-medium tabular-nums text-foreground">
            {formatCtrPct(row.original.ctr)}
          </span>
        ),
      },
      {
        id: "syncStatus",
        enableSorting: false,
        header: "Sync Status",
        cell: ({ row }) => {
          const meta = SYNC_STATUS_META[row.original.syncStatus];
          return <Badge variant={meta.variant}>{meta.label}</Badge>;
        },
      },
      {
        id: "lastSync",
        accessorFn: (r) =>
          r.stats?.lastSuccessfulSyncAt ? Date.parse(r.stats.lastSuccessfulSyncAt) : -1,
        header: ({ column }) => (
          <button
            type="button"
            className="inline-flex items-center gap-1 uppercase hover:text-foreground"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            <span>Last Sync</span>
            <ArrowUpDown className="size-3" aria-hidden="true" />
          </button>
        ),
        cell: ({ row }) => {
          const { stats, syncStatus } = row.original;
          const meta = SYNC_STATUS_META[syncStatus];
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                  {syncStatus === "error" || syncStatus === "connection_mismatch" ? (
                    <AlertTriangle
                      className="size-3.5 shrink-0 text-status-warning-icon"
                      aria-label={meta.label}
                    />
                  ) : null}
                  <span suppressHydrationWarning>
                    {stats?.lastSuccessfulSyncAt
                      ? formatTimestampJakarta(stats.lastSuccessfulSyncAt)
                      : "—"}
                  </span>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                <div className="font-medium">{meta.label}</div>
                <div className="mt-0.5 text-[11px] opacity-85">
                  {stats?.lastSyncErrorMessage ?? meta.description}
                </div>
              </TooltipContent>
            </Tooltip>
          );
        },
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="xs"
              aria-label={`View details for ${row.original.campaign.campaignName}`}
              onClick={() => {
                setDrawerFeedback(null);
                setViewingId(row.original.campaign.id);
              }}
            >
              <Eye className="size-3.5" aria-hidden="true" />
              <span>View</span>
            </Button>
          </div>
        ),
        size: 76,
      },
    ],
    [canEdit, demoMode, failedImageIds, filteredRows, local, selectedIds, syncEnabled],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: filteredRows,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const isLoading = !demoMode && available && (query.isPending || statsQuery.isPending);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="History view selector"
          className="inline-flex h-9 items-center rounded-control border border-border bg-muted/40 p-0.5"
        >
          <Button
            variant={historySection === "campaigns" ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={historySection === "campaigns"}
            onClick={() => setHistorySection("campaigns")}
            className="h-7"
          >
            Campaigns
          </Button>
          <Button
            variant={historySection === "batches" ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={historySection === "batches"}
            onClick={() => setHistorySection("batches")}
            className="h-7"
          >
            Scheduling Batches
          </Button>
        </div>

        {historySection === "campaigns" && demoMode && isDevBuild ? (
          <div className="flex items-center gap-2 rounded-panel border border-status-info-border bg-status-info-surface px-3 py-1.5 text-xs font-medium text-status-info-foreground">
            <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
            <span>DEMO DATA — No live campaigns or notifications.</span>
            <Button
              variant="outline"
              size="xs"
              className="h-6 bg-background"
              onClick={() => {
                setDemoMode(false);
                setViewingId(null);
                setSelectedIds(new Set());
              }}
            >
              Exit Demo
            </Button>
          </div>
        ) : null}
      </div>

      {historySection === "batches" ? (
        <BatchHistoryView
          websiteName={websiteName}
          websiteDomain={websiteDomain}
          local={local}
          canManage={canEdit}
        />
      ) : (
        <>
          {/* Compact Monitoring Summary Metrics */}
          <dl
            aria-label="Campaign monitoring summary for selected period and filters"
            className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
          >
            <div className="flex flex-col rounded-panel border border-border bg-card px-3 py-2">
              <dt className="text-[11px] text-muted-foreground">Total Campaigns</dt>
              <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                {formatMetricCount(summary.totalCampaigns)}
              </dd>
            </div>
            <div className="flex flex-col rounded-panel border border-border bg-card px-3 py-2">
              <dt className="text-[11px] text-muted-foreground">Scheduled</dt>
              <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                {formatMetricCount(summary.scheduledCount)}
              </dd>
            </div>
            <div className="flex flex-col rounded-panel border border-border bg-card px-3 py-2">
              <dt className="text-[11px] text-muted-foreground">Sent</dt>
              <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                {formatMetricCount(summary.sentCount)}
              </dd>
            </div>
            <div className="flex flex-col rounded-panel border border-border bg-card px-3 py-2">
              <dt className="text-[11px] text-muted-foreground">Total Delivered</dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5 text-sm font-semibold text-foreground tabular-nums">
                <span>{formatMetricCount(summary.totalDelivered)}</span>
                {summary.partialDelivered ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="cursor-help text-[10px] font-normal text-muted-foreground">
                        ({summary.deliveredCampaignCount}/{summary.totalCampaigns})
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">
                      Aggregate includes only the {summary.deliveredCampaignCount} of {summary.totalCampaigns} campaigns with available Delivered metrics.
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </dd>
            </div>
            <div className="flex flex-col rounded-panel border border-border bg-card px-3 py-2">
              <dt className="text-[11px] text-muted-foreground">Total Clicked</dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5 text-sm font-semibold text-foreground tabular-nums">
                <span>{formatMetricCount(summary.totalClicked)}</span>
                {summary.partialClicked ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="cursor-help text-[10px] font-normal text-muted-foreground">
                        ({summary.clickedCampaignCount}/{summary.totalCampaigns})
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">
                      Aggregate includes only the {summary.clickedCampaignCount} of {summary.totalCampaigns} campaigns with available Clicked metrics.
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </dd>
            </div>
            <div className="flex flex-col rounded-panel border border-border bg-card px-3 py-2">
              <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <span>Delivery CTR</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Delivery CTR definition"
                      className="inline-flex text-muted-foreground/80 hover:text-foreground"
                    >
                      <Info className="size-3" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    SUM(clicked) ÷ SUM(delivered) × 100 across campaigns with both valid metrics (never averaged). Separate from Workbook CTR in Performance Report.
                  </TooltipContent>
                </Tooltip>
              </dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5 text-sm font-semibold text-foreground tabular-nums">
                <span>{formatCtrPct(summary.deliveryCtr)}</span>
                {summary.partialCtr ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="cursor-help text-[10px] font-normal text-muted-foreground">
                        ({summary.ctrCampaignCount}/{summary.totalCampaigns})
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">
                      CTR aggregate includes only the {summary.ctrCampaignCount} of {summary.totalCampaigns} campaigns with both Delivered and Clicked metrics available.
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </dd>
            </div>
          </dl>

          {!demoMode && statsQuery.data?.truncated ? (
            <SectionMessage tone="warning" role="status">
              Showing cached delivery stats for the first {statsQuery.data.items.length} of{" "}
              {statsQuery.data.totalAvailable ?? "200+"} campaigns in this period. Narrow your filters before interpreting totals.
            </SectionMessage>
          ) : null}

          {!demoMode && (query.isError || statsQuery.isError) ? (
            <SectionMessage tone="danger" role="alert">
              <div className="flex flex-wrap items-center gap-2">
                <span>{query.error?.message ?? statsQuery.error?.message}</span>
                <Button variant="outline" size="xs" onClick={() => void refreshCachedData()}>
                  Retry
                </Button>
              </div>
            </SectionMessage>
          ) : null}

          {syncRun ? (
            <SectionMessage
              tone={
                syncRun.running
                  ? "info"
                  : syncRun.failed > 0 || syncRun.remaining > 0
                    ? "warning"
                    : "success"
              }
              role="status"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  {syncRun.running
                    ? `Syncing status: ${syncRun.processed}/${syncRun.totalTarget} processed…`
                    : `Sync finished: ${syncRun.synced} synced · ${syncRun.failed} failed · ${syncRun.skipped} skipped · ${syncRun.remaining} remaining.`}
                  {syncRun.stoppedReason && !syncRun.running && syncRun.stoppedReason !== "completed"
                    ? ` (${syncRun.stoppedReason})`
                    : ""}
                </span>
                {!syncRun.running ? (
                  <Button variant="ghost" size="xs" onClick={() => setSyncRun(null)}>
                    Dismiss
                  </Button>
                ) : null}
              </div>
            </SectionMessage>
          ) : null}

          <Card className="w-full min-w-0 overflow-hidden">
            {/* Responsive Monitoring Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <IconButton
                  label="Previous month"
                  onClick={() => onSelectPeriod(shiftPeriod(period, -1))}
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </IconButton>
                <ReportMonthPicker
                  period={period}
                  onSelectPeriod={onSelectPeriod}
                  ariaLabel="Select monitoring month"
                />
                <IconButton
                  label="Next month"
                  onClick={() => onSelectPeriod(shiftPeriod(period, 1))}
                >
                  <ChevronRight className="size-4" aria-hidden="true" />
                </IconButton>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onSelectPeriod(currentPeriodInTimeZone(defaultTimezone))}
                >
                  Today
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                  aria-label="Search campaign monitoring"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search campaigns…"
                  className="w-48"
                />
                <NativeSelect
                  aria-label="Filter by campaign status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as "all" | CampaignStatus)
                  }
                  className="w-36"
                >
                  <option value="all">All Statuses</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="schedule_unknown">Uncertain</option>
                  <option value="scheduling">Scheduling</option>
                  <option value="sent">Sent</option>
                  <option value="failed">Failed</option>
                  <option value="cancelled">Cancelled</option>
                </NativeSelect>
                <NativeSelect
                  aria-label="Filter by sync status"
                  value={syncFilter}
                  onChange={(e) => setSyncFilter(e.target.value as "all" | SyncState)}
                  className="w-40"
                >
                  <option value="all">All Sync States</option>
                  <option value="never_synced">Never Synced</option>
                  <option value="synced">Synced</option>
                  <option value="error">Sync Failed</option>
                  <option value="connection_mismatch">Connection Changed</option>
                  <option value="not_eligible">Not Eligible</option>
                </NativeSelect>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Columns3 className="size-3.5" aria-hidden="true" />
                      <span>Columns</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuLabel>Optional Columns</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {OPTIONAL_MONITORING_COLUMNS.map((col) => {
                      const visible = Boolean(columnVisibility[col.id]);
                      return (
                        <DropdownMenuItem
                          key={col.id}
                          onSelect={(e) => {
                            e.preventDefault();
                            setColumnVisibility((prev) => ({
                              ...prev,
                              [col.id]: !prev[col.id],
                            }));
                          }}
                          className="flex cursor-pointer items-center gap-2"
                        >
                          <input
                            type="checkbox"
                            readOnly
                            checked={visible}
                            tabIndex={-1}
                            aria-hidden="true"
                            className="size-3.5 accent-primary pointer-events-none"
                          />
                          <span>{col.label}</span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={syncButtonDisabled}
                        onClick={() => setConfirmSyncTargets(syncTargets)}
                      >
                        <RefreshCw
                          className={cn(
                            "size-3.5",
                            syncRun?.running && "animate-spin",
                          )}
                          aria-hidden="true"
                        />
                        <span>
                          {selectedEligibleRows.length > 0
                            ? `Sync Selected (${selectedEligibleRows.length})`
                            : "Sync Eligible"}
                        </span>
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    {syncDisabledReason ??
                      `Fetch latest status and metrics for ${syncTargets.length} eligible campaign${syncTargets.length === 1 ? "" : "s"}.`}
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>

            {/* Compact status sync disabled inline notice */}
            {!demoMode && !syncEnabled ? (
              <div className="border-b border-border bg-muted/25 px-3.5 py-1.5 text-[11px] text-muted-foreground">
                {local
                  ? "Local development mode: provider status sync is disabled. Cached metrics are shown when available."
                  : "Provider status sync is disabled (WEBPUSHR_STATUS_SYNC_ENABLED=false). Showing cached metrics only."}
              </div>
            ) : null}

            {isLoading ? (
              <div className="space-y-2 p-4" role="status">
                <span className="sr-only">Loading campaign monitoring data…</span>
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            ) : filteredRows.length === 0 ? (
              <ReportEmptyState
                icon={History}
                title={
                  allRows.length === 0
                    ? "No campaign history yet."
                    : "No matching campaigns."
                }
                description={
                  allRows.length === 0
                    ? "Scheduled, sent, failed, and cancelled campaigns will appear here."
                    : "Adjust your search or status filters to see more campaigns."
                }
                action={
                  allRows.length === 0 && isDevBuild && !demoMode ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDemoMode(true);
                        setSearch("");
                        setStatusFilter("all");
                        setSyncFilter("all");
                      }}
                    >
                      <FlaskConical className="size-3.5" aria-hidden="true" />
                      <span>Preview Demo Data</span>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <TableViewport label="Campaign delivery monitoring table">
                <table className="w-full min-w-[880px] border-collapse text-left">
                  <caption className="sr-only">Campaign delivery monitoring</caption>
                  <thead className="sticky top-0 z-10 border-b border-border bg-surface">
                    {table.getHeaderGroups().map((hg) => (
                      <tr key={hg.id}>
                        {hg.headers.map((header) => {
                          const isNumeric = [
                            "totalAttempts",
                            "successfullySent",
                            "failedToSend",
                            "delivered",
                            "clicked",
                            "closed",
                            "ctr",
                          ].includes(header.id);
                          return (
                            <th
                              key={header.id}
                              scope="col"
                              className={cn(
                                "whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground",
                                isNumeric && "text-right",
                                header.id === "actions" && "text-right",
                              )}
                              style={
                                header.column.columnDef.size
                                  ? { width: header.column.columnDef.size }
                                  : undefined
                              }
                            >
                              {header.isPlaceholder
                                ? null
                                : flexRender(
                                    header.column.columnDef.header,
                                    header.getContext(),
                                  )}
                            </th>
                          );
                        })}
                      </tr>
                    ))}
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {table.getRowModel().rows.map((row) => (
                      <tr
                        key={row.id}
                        className={cn(
                          "transition-colors hover:bg-muted/40",
                          selectedIds.has(row.original.campaign.id) &&
                            "bg-status-info-surface/30",
                        )}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id} className="px-3 py-2 align-middle">
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableViewport>
            )}
          </Card>

          <CampaignMonitoringDrawer
            row={viewingRow}
            websiteName={websiteName}
            websiteDomain={websiteDomain}
            canEdit={canEdit}
            syncEnabled={syncEnabled}
            local={local}
            demoMode={demoMode}
            syncing={viewingRow ? syncingSingleId === viewingRow.campaign.id : false}
            syncFeedback={drawerFeedback}
            onClose={() => {
              setViewingId(null);
              setDrawerFeedback(null);
            }}
            onSyncSingle={(id) => void handleSyncSingle(id)}
          />

          {/* Confirm Manual Bulk Sync Dialog */}
          <Dialog
            open={confirmSyncTargets !== null}
            onOpenChange={(open) => {
              if (!open) setConfirmSyncTargets(null);
            }}
          >
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle>Sync campaign status?</DialogTitle>
                <DialogDescription>
                  Sync status and delivery metrics for{" "}
                  {confirmSyncTargets?.length ?? 0} eligible campaign
                  {(confirmSyncTargets?.length ?? 0) === 1 ? "" : "s"}. This only reads status from Webpushr and never sends or reschedules notifications.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmSyncTargets(null)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    confirmSyncTargets && void handleConfirmBulkSync(confirmSyncTargets)
                  }
                >
                  Start Sync
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
