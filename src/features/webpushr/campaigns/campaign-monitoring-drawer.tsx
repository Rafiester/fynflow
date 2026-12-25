"use client";

import { useState } from "react";
import {
  ArchiveX,
  Check,
  Copy,
  ExternalLink,
  Eye,
  FlaskConical,
  ImageIcon,
  Info,
  RefreshCw,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogDescription,
  DialogTitle,
  SheetContent,
} from "@/components/ui/dialog";
import { SectionMessage } from "@/components/ui/feedback";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import { savedAssetToPreviewTarget } from "./campaign-image-preview";
import { CampaignStatusBadge } from "./campaign-status-badge";
import {
  canManualSyncRow,
  formatCtrPct,
  formatMetricCount,
  SYNC_STATUS_META,
  type MonitoringRow,
} from "./monitoring-model";
import { NotificationPreviewDialog } from "./notification-preview";

function formatRatioPct(
  num: number | null,
  denom: number | null,
  denomLabel: string,
): { pct: number | null; subtitle: string | undefined } {
  if (
    num === null ||
    denom === null ||
    !Number.isFinite(num) ||
    !Number.isFinite(denom) ||
    denom <= 0 ||
    num < 0
  ) {
    return { pct: null, subtitle: undefined };
  }
  const ratio = (num / denom) * 100;
  if (!Number.isFinite(ratio)) return { pct: null, subtitle: undefined };
  return {
    pct: Math.min(100, ratio),
    subtitle: `${ratio.toFixed(1)}% of ${denomLabel}`,
  };
}

function MetricTile({
  label,
  value,
  hint,
  barPct,
  barClass,
}: {
  label: string;
  value: string;
  hint?: string;
  barPct?: number | null;
  barClass?: string;
}) {
  return (
    <div className="rounded-panel border border-border bg-card px-3 py-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
        {value}
      </dd>
      {barPct !== undefined && barPct !== null ? (
        <div
          aria-hidden="true"
          className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className={barClass ?? "h-full bg-status-info-icon"}
            style={{ width: `${Math.max(0, Math.min(100, barPct))}%` }}
          />
        </div>
      ) : null}
      {hint ? (
        <p className="mt-1 text-[10px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function CampaignMonitoringDrawer({
  row,
  websiteName,
  websiteDomain,
  canEdit,
  syncEnabled,
  local,
  demoMode,
  syncing,
  syncFeedback,
  onClose,
  onSyncSingle,
}: {
  row: MonitoringRow | null;
  websiteName?: string | null;
  websiteDomain?: string | null;
  canEdit: boolean;
  syncEnabled: boolean;
  local: boolean;
  demoMode: boolean;
  syncing: boolean;
  syncFeedback?: { tone: "success" | "danger" | "info"; text: string } | null;
  onClose: () => void;
  onSyncSingle: (campaignId: string) => void;
}) {
  const [copiedId, setCopiedId] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  if (!row) return null;

  const { campaign, stats, syncStatus, ctr } = row;
  const parts = utcIsoToLocalParts(campaign.plannedAt, campaign.timezone);
  const syncMeta = SYNC_STATUS_META[syncStatus];
  const allowSync = canManualSyncRow(row, {
    canEdit,
    syncEnabled,
    local,
    demoMode,
  });

  const attempts = stats?.totalAttempts ?? null;
  const sentOk = stats?.successfullySent ?? null;
  const failedSend = stats?.failedToSend ?? null;
  const delivered = stats?.delivered ?? null;
  const clicked = stats?.clicked ?? null;
  const closed = stats?.closed ?? null;

  const hasAnyMetric =
    attempts !== null ||
    sentOk !== null ||
    failedSend !== null ||
    delivered !== null ||
    clicked !== null ||
    closed !== null;

  const sentOkRatio = formatRatioPct(sentOk, attempts, "Total Attempts");
  const failedRatio = formatRatioPct(failedSend, attempts, "Total Attempts");
  const deliveredRatio = formatRatioPct(delivered, sentOk, "Successfully Sent");
  const clickedRatio = formatRatioPct(clicked, delivered, "Delivered");
  const closedRatio = formatRatioPct(closed, delivered, "Delivered");
  const siteLabel = websiteName?.trim() || websiteDomain?.trim() || null;

  const disabledSyncReason = demoMode
    ? "Demo preview data cannot trigger provider sync."
    : local
      ? "Live status sync is disabled in local development mode."
      : !canEdit
        ? "Only Administrators and Project Managers can trigger status sync."
        : !syncEnabled
          ? "Status synchronization is disabled (WEBPUSHR_STATUS_SYNC_ENABLED=false)."
          : !row.eligible
            ? (row.syncView?.eligibilityReason ?? "Campaign is not eligible for status sync.")
            : null;

  async function copyProviderId() {
    if (!campaign.providerCampaignId || typeof navigator === "undefined") return;
    try {
      await navigator.clipboard.writeText(campaign.providerCampaignId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Non-fatal clipboard failure.
    }
  }

  return (
    <>
      <Dialog
        open={Boolean(row)}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <SheetContent className="flex w-full max-w-xl flex-col gap-0 overflow-hidden p-0">
          {/* Sticky Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="truncate text-subsection font-semibold text-foreground">
                  {campaign.campaignName}
                </DialogTitle>
                <CampaignStatusBadge status={campaign.status} />
                {row.isDemo ? (
                  <Badge variant="info">
                    <FlaskConical className="mr-1 size-3" aria-hidden="true" />
                    Demo
                  </Badge>
                ) : null}
              </div>
              <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                {formatPlannedDateLabel(parts.date)}, {parts.time}{" "}
                {timezoneShortLabel(campaign.timezone)} · All Subscribers
              </DialogDescription>
            </div>
            <IconButton label="Close campaign details" onClick={onClose}>
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>

          {/* Scrollable Body */}
          <div
            className="flex-1 space-y-5 overflow-y-auto px-5 py-4 pb-6 text-xs"
            data-lenis-prevent="true"
          >
            {syncFeedback ? (
              <SectionMessage tone={syncFeedback.tone}>
                {syncFeedback.text}
              </SectionMessage>
            ) : null}

            {/* A. Campaign Overview */}
            <section aria-labelledby="drawer-overview-heading" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3
                  id="drawer-overview-heading"
                  className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                >
                  Campaign Overview
                </h3>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setPreviewOpen(true)}
                >
                  <Eye className="size-3.5" aria-hidden="true" />
                  <span>Notification Preview</span>
                </Button>
              </div>
              <div className="rounded-panel border border-border bg-muted/25 p-3 space-y-2.5">
                <div className="flex items-start gap-3">
                  {campaign.imageAsset ? (
                    <div className="h-14 w-20 shrink-0 overflow-hidden rounded-compact border border-border bg-muted/40">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={campaign.imageAsset.previewUrl}
                        alt={campaign.imageAsset.fileName}
                        className="size-full object-cover"
                      />
                    </div>
                  ) : !campaign.imageAssetId && campaign.imageRetentionRemovedAt ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          aria-label="Image removed according to the storage retention policy"
                          className="flex h-14 w-20 shrink-0 items-center justify-center rounded-compact border border-dashed border-border bg-muted/40 text-muted-foreground"
                        >
                          <ArchiveX className="size-4" aria-hidden="true" />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs">
                        Image removed according to the storage retention policy.
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    <span
                      aria-label="No campaign image"
                      className="flex h-14 w-20 shrink-0 items-center justify-center rounded-compact border border-dashed border-border bg-background/60 text-muted-foreground/60"
                    >
                      <ImageIcon className="size-4" aria-hidden="true" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-semibold text-foreground break-words">
                      {campaign.notificationTitle || "No notification title"}
                    </p>
                    <p className="text-xs text-muted-foreground break-words whitespace-pre-wrap">
                      {campaign.notificationMessage || "No notification message."}
                    </p>
                  </div>
                </div>
                <dl className="grid grid-cols-1 gap-2 border-t border-border/70 pt-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Destination URL</dt>
                    <dd className="mt-0.5 truncate">
                      {campaign.targetUrl ? (
                        <a
                          href={campaign.targetUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex max-w-full items-center gap-1 text-link hover:underline"
                          title={campaign.targetUrl}
                        >
                          <span className="truncate">{campaign.targetUrl}</span>
                          <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">
                      {siteLabel ? "Website & Audience" : "Audience"}
                    </dt>
                    <dd className="mt-0.5 text-foreground">
                      {siteLabel ? `${siteLabel} · All Subscribers` : "All Subscribers"}
                    </dd>
                  </div>
                </dl>
              </div>
            </section>

            {/* B. Scheduling Information */}
            <section aria-labelledby="drawer-sched-heading" className="space-y-2.5">
              <h3
                id="drawer-sched-heading"
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                Scheduling Information
              </h3>
              <dl className="grid grid-cols-2 gap-2.5 rounded-panel border border-border bg-card p-3">
                <div>
                  <dt className="text-[11px] text-muted-foreground">Planned Date</dt>
                  <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                    {formatPlannedDateLabel(parts.date)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">Planned Time</dt>
                  <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                    {parts.time} {timezoneShortLabel(campaign.timezone)} ({campaign.timezone})
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">Campaign Status</dt>
                  <dd className="mt-1">
                    <CampaignStatusBadge status={campaign.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">Provider Status</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {stats?.providerStatus ?? "—"}
                  </dd>
                </div>
                <div className="col-span-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Provider Campaign ID</dt>
                    <dd className="mt-0.5 flex items-center gap-2">
                      <span className="font-mono text-xs text-foreground">
                        {campaign.providerCampaignId ?? "—"}
                      </span>
                      {campaign.providerCampaignId ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="h-6 px-1.5"
                          onClick={() => void copyProviderId()}
                        >
                          {copiedId ? (
                            <Check className="size-3 text-status-success-icon" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3" aria-hidden="true" />
                          )}
                          <span>{copiedId ? "Copied" : "Copy"}</span>
                        </Button>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Batch Reference</dt>
                    <dd className="mt-0.5 font-mono text-xs text-muted-foreground">
                      {row.batchId ? `#${row.batchId.slice(0, 12)}` : "—"}
                    </dd>
                  </div>
                </div>
              </dl>
            </section>

            {/* C. Delivery Performance */}
            <section aria-labelledby="drawer-perf-heading" className="space-y-2.5">
              <div className="flex items-center gap-1.5">
                <h3
                  id="drawer-perf-heading"
                  className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                >
                  Delivery Performance
                </h3>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="About delivery performance metrics"
                      className="inline-flex text-muted-foreground/80 hover:text-foreground"
                    >
                      <Info className="size-3.5" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    Metrics are not mutually exclusive. Delivered is a subset of Successfully Sent, and Clicked/Closed reflect subscriber interactions.
                  </TooltipContent>
                </Tooltip>
              </div>
              {campaign.status === "scheduled" && !hasAnyMetric ? (
                <div className="rounded-panel border border-dashed border-border bg-muted/20 px-4 py-5 text-center text-xs text-muted-foreground">
                  Performance metrics will be available after delivery.
                </div>
              ) : (
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <MetricTile
                    label="Total Attempts"
                    value={formatMetricCount(attempts)}
                    barPct={attempts !== null && attempts > 0 ? 100 : null}
                    barClass="h-full bg-muted-foreground/50"
                  />
                  <MetricTile
                    label="Successfully Sent"
                    value={formatMetricCount(sentOk)}
                    barPct={sentOkRatio.pct}
                    barClass="h-full bg-status-info-icon"
                    hint={sentOkRatio.subtitle}
                  />
                  <MetricTile
                    label="Failed to Send"
                    value={formatMetricCount(failedSend)}
                    barPct={failedRatio.pct}
                    barClass="h-full bg-status-danger-icon"
                    hint={failedRatio.subtitle}
                  />
                  <MetricTile
                    label="Delivered"
                    value={formatMetricCount(delivered)}
                    barPct={deliveredRatio.pct}
                    barClass="h-full bg-status-success-icon"
                    hint={deliveredRatio.subtitle}
                  />
                  <MetricTile
                    label="Clicked"
                    value={formatMetricCount(clicked)}
                    barPct={clickedRatio.pct}
                    barClass="h-full bg-status-discovery-icon"
                    hint={clickedRatio.subtitle}
                  />
                  <MetricTile
                    label="Closed"
                    value={formatMetricCount(closed)}
                    barPct={closedRatio.pct}
                    barClass="h-full bg-muted-foreground/60"
                    hint={closedRatio.subtitle}
                  />
                  <div className="col-span-2 flex items-baseline justify-between rounded-panel border border-border bg-muted/25 px-3 py-2 sm:col-span-3">
                    <dt className="text-xs text-muted-foreground">
                      Delivery CTR (Clicked ÷ Delivered × 100)
                    </dt>
                    <dd className="text-sm font-semibold text-foreground tabular-nums">
                      {formatCtrPct(ctr)}
                    </dd>
                  </div>
                </dl>
              )}
            </section>

            {/* D. Synchronization Details */}
            <section aria-labelledby="drawer-sync-heading" className="space-y-2.5">
              <h3
                id="drawer-sync-heading"
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                Synchronization Details
              </h3>
              <dl className="grid grid-cols-2 gap-2.5 rounded-panel border border-border bg-card p-3">
                <div>
                  <dt className="text-[11px] text-muted-foreground">Sync Status</dt>
                  <dd className="mt-1">
                    <Badge variant={syncMeta.variant}>{syncMeta.label}</Badge>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">Consecutive Failures</dt>
                  <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                    {stats ? stats.consecutiveFailures : 0}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">Last Successful Sync</dt>
                  <dd className="mt-0.5 text-foreground tabular-nums" suppressHydrationWarning>
                    {stats?.lastSuccessfulSyncAt
                      ? formatTimestampJakarta(stats.lastSuccessfulSyncAt)
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted-foreground">Last Attempted Sync</dt>
                  <dd className="mt-0.5 text-foreground tabular-nums" suppressHydrationWarning>
                    {stats?.lastAttemptedSyncAt
                      ? formatTimestampJakarta(stats.lastAttemptedSyncAt)
                      : "—"}
                  </dd>
                </div>
                {stats?.lastSyncErrorMessage ? (
                  <div className="col-span-2 rounded-compact border border-status-warning-border bg-status-warning-surface/40 px-2.5 py-2 text-[11px] text-status-warning-foreground">
                    {stats.lastSyncErrorMessage}
                  </div>
                ) : null}
              </dl>
              {disabledSyncReason ? (
                <p className="text-[11px] text-muted-foreground">{disabledSyncReason}</p>
              ) : null}
            </section>
          </div>

          {/* Sticky Footer */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-5 py-3">
            <Button
              variant="outline"
              size="sm"
              disabled={!allowSync || syncing}
              title={disabledSyncReason ?? "Fetch latest status & delivery metrics from Webpushr"}
              onClick={() => onSyncSingle(campaign.id)}
            >
              <RefreshCw
                className={syncing ? "size-3.5 animate-spin" : "size-3.5"}
                aria-hidden="true"
              />
              <span>{syncing ? "Syncing…" : "Sync Now"}</span>
            </Button>
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </SheetContent>
      </Dialog>

      <NotificationPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
        title={campaign.notificationTitle ?? ""}
        message={campaign.notificationMessage ?? ""}
        image={
          campaign.imageAsset
            ? savedAssetToPreviewTarget(campaign.imageAsset)
            : null
        }
      />
    </>
  );
}
