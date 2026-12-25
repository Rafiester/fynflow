"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage } from "@/components/ui/feedback";
import { TableViewport } from "@/components/ui/table";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "../campaigns/calendar-utils";
import type { BatchDetailResponse } from "./batch-model";
import { isActiveBatchStatus, isTerminalBatchStatus } from "./batch-controller";
import {
  BatchItemStatusBadge,
  BatchStatusBadge,
  formatDurationCompact,
} from "./batch-status-badge";

export function BatchProgressDialog({
  open,
  onOpenChange,
  detail,
  campaignNamesById,
  campaignTimezonesById,
  canManage,
  isSimulation = false,
  readOnly = false,
  busy = false,
  error = null,
  onMinimize,
  onPause,
  onResume,
  onStopRemaining,
  onRetryFailed,
  onViewHistory,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: BatchDetailResponse | null;
  campaignNamesById?: ReadonlyMap<string, string>;
  campaignTimezonesById?: ReadonlyMap<string, string>;
  canManage: boolean;
  isSimulation?: boolean;
  readOnly?: boolean;
  busy?: boolean;
  error?: string | null;
  onMinimize?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onStopRemaining?: () => void;
  onRetryFailed?: () => void;
  onViewHistory?: () => void;
  onDone?: () => void;
}) {
  const [confirmStop, setConfirmStop] = useState(false);
  const [showPayloads, setShowPayloads] = useState(false);

  if (!detail) return null;

  const { batch, items } = detail;
  const terminal = isTerminalBatchStatus(batch.status);
  const active = isActiveBatchStatus(batch.status);
  const pendingCount = items.filter((i) => i.status === "pending").length;
  const processingCount = items.filter((i) => i.status === "processing").length;
  const finishedCount =
    batch.scheduledCount +
    batch.failedCount +
    batch.blockedCount +
    batch.unknownCount +
    batch.cancelledCount;
  const total = Math.max(batch.totalCount, items.length);
  const percent = total > 0 ? Math.min(100, Math.round((finishedCount / total) * 100)) : 0;
  const currentItem = items.find((i) => i.status === "processing") ?? null;

  const startedMs = batch.startedAt ? Date.parse(batch.startedAt) : NaN;
  const endMs = batch.finishedAt ? Date.parse(batch.finishedAt) : NaN;
  const elapsedMs =
    Number.isFinite(startedMs) && Number.isFinite(endMs)
      ? Math.max(0, endMs - startedMs)
      : Number.isFinite(startedMs)
        ? Math.max(0, Date.parse(batch.updatedAt) - startedMs)
        : 0;
  const etaMs =
    !terminal && finishedCount > 0 && elapsedMs > 0
      ? Math.round((elapsedMs / finishedCount) * (pendingCount + processingCount))
      : pendingCount * 1500;

  const headingTitle = readOnly
    ? "Batch Details"
    : isSimulation
      ? batch.status === "completed"
        ? "Simulation Complete"
        : batch.status === "partial"
          ? "Simulation Partially Completed"
          : batch.status === "failed"
            ? "Simulation Failed"
            : "Simulation in Progress"
      : batch.status === "completed"
        ? "Scheduling Complete"
        : batch.status === "partial"
          ? "Scheduling Partially Completed"
          : batch.status === "failed"
            ? "Scheduling Failed"
            : "Scheduling Campaigns";

  const progressBarColor =
    batch.status === "completed"
      ? "bg-status-success-icon"
      : batch.status === "partial"
        ? "bg-status-warning-icon"
        : batch.status === "failed"
          ? "bg-status-danger-icon"
          : batch.status === "paused"
            ? "bg-status-warning-icon"
            : "bg-status-info-icon";

  const previewByCampaignId = new Map(
    (detail.payloadPreviews ?? []).map((p) => [p.campaignId, p]),
  );

  const simulatedClockLabel = detail.simulatedClockIso
    ? (() => {
        const tz = detail.payloadPreviews?.[0]?.timezone ?? "Asia/Jakarta";
        const parts = utcIsoToLocalParts(detail.simulatedClockIso, tz);
        return `${formatPlannedDateLabel(parts.date)}, ${parts.time} ${timezoneShortLabel(tz)}`;
      })()
    : null;

  const canRetry = !readOnly && !isSimulation && canManage && batch.failedCount > 0;
  const canPause = !readOnly && !isSimulation && canManage && active;
  const canResume = !readOnly && !isSimulation && canManage && batch.status === "paused" && pendingCount > 0;
  const canStop =
    !readOnly &&
    !isSimulation &&
    canManage &&
    (active || batch.status === "paused") &&
    pendingCount > 0;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && onMinimize && !terminal && !readOnly) {
            onMinimize();
            return;
          }
          onOpenChange(next);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[90vh] w-[95vw] max-w-4xl flex-col gap-0 overflow-hidden p-0"
        >
          {/* Sticky Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="flex items-center gap-2 text-subsection font-semibold text-foreground">
                  {terminal && batch.status === "completed" ? (
                    <CheckCircle2 className="size-4 text-status-success-icon" aria-hidden="true" />
                  ) : terminal && (batch.status === "partial" || batch.status === "failed") ? (
                    <AlertTriangle className="size-4 text-status-warning-icon" aria-hidden="true" />
                  ) : null}
                  <span>{headingTitle}</span>
                </DialogTitle>
                <BatchStatusBadge status={batch.status} isSimulation={isSimulation} />
                <span className="font-mono text-[11px] text-muted-foreground">
                  #{batch.id.slice(0, 8)}
                </span>
              </div>
              <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                {isSimulation
                  ? detail.simulationMode === "historical_simulation" && simulatedClockLabel
                    ? `Historical simulation · Simulated date: ${simulatedClockLabel}`
                    : "Actual schedule validation · Evaluated using current time with mocked transport."
                  : active
                    ? "Keep this workspace open until scheduling completes. Progress is saved if you leave."
                    : terminal
                      ? "Completed requests are accepted by Webpushr as Scheduled, not yet delivered to subscribers."
                      : "Progress is saved in the database."}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onMinimize && !terminal && !readOnly ? (
                <IconButton label="Minimize progress dialog" onClick={onMinimize}>
                  <Minimize2 className="size-4" aria-hidden="true" />
                </IconButton>
              ) : null}
              <IconButton
                label="Close dialog"
                onClick={() => (onMinimize && !terminal && !readOnly ? onMinimize() : onOpenChange(false))}
              >
                <X className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4" data-lenis-prevent="true">
            {isSimulation ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-panel border border-status-info-border bg-status-info-surface px-3 py-2 text-xs font-medium text-status-info-foreground"
              >
                <FlaskConical className="size-4 shrink-0" aria-hidden="true" />
                <span>SIMULATION — No notifications will be sent.</span>
              </div>
            ) : null}

            {batch.pauseReason ? (
              <SectionMessage tone="warning">{batch.pauseReason}</SectionMessage>
            ) : null}

            {error ? <SectionMessage tone="danger">{error}</SectionMessage> : null}

            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground tabular-nums">
                  {finishedCount} of {total} processed ({percent}%)
                </span>
                <span className="text-muted-foreground tabular-nums">
                  Elapsed {formatDurationCompact(elapsedMs)}
                  {!terminal && etaMs > 0 ? ` · Est. remaining ~${formatDurationCompact(etaMs)}` : ""}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={isSimulation ? "Simulation progress" : "Bulk scheduling progress"}
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn("h-full transition-[width] duration-200", progressBarColor)}
                  style={{ width: `${percent}%` }}
                />
              </div>
              {currentItem ? (
                <p className="truncate text-[11px] text-muted-foreground">
                  Processing: {campaignNamesById?.get(currentItem.campaignId) ?? currentItem.campaignId.slice(0, 8)}
                </p>
              ) : null}
            </div>

            {/* Compact Summary Strip */}
            <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {[
                { label: isSimulation ? "Simulated" : "Scheduled", value: batch.scheduledCount },
                { label: "Processing", value: processingCount },
                { label: "Pending", value: pendingCount },
                { label: "Failed", value: batch.failedCount },
                { label: "Blocked", value: batch.blockedCount },
                { label: "Uncertain", value: batch.unknownCount },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="flex flex-col rounded-panel border border-border bg-card px-2.5 py-2"
                >
                  <dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                    {stat.value}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Individual Campaign Progress Table */}
            <div className="overflow-hidden rounded-panel border border-border">
              <TableViewport label="Batch campaign items">
                <table className="w-full min-w-[640px] border-collapse text-left">
                  <caption className="sr-only">Batch campaign scheduling results</caption>
                  <thead className="sticky top-0 z-10 border-b border-border bg-surface">
                    <tr>
                      <th scope="col" className="w-10 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        #
                      </th>
                      <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Campaign
                      </th>
                      <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {isSimulation ? "Simulated Schedule" : "Planned Date"}
                      </th>
                      <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Status
                      </th>
                      <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {isSimulation ? "Simulated ID" : "Provider ID"}
                      </th>
                      <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Details
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {items.map((item) => {
                      const preview = previewByCampaignId.get(item.campaignId);
                      const tz =
                        preview?.timezone ??
                        campaignTimezonesById?.get(item.campaignId) ??
                        "Asia/Jakarta";
                      const local = utcIsoToLocalParts(item.plannedAt, tz);
                      return (
                        <tr key={item.id} className="hover:bg-muted/30">
                          <td className="px-3 py-2 text-xs text-muted-foreground tabular-nums">
                            {item.position + 1}
                          </td>
                          <td className="max-w-[200px] truncate px-3 py-2 text-xs font-medium text-foreground">
                            {campaignNamesById?.get(item.campaignId) ??
                              preview?.campaignName ??
                              item.campaignId.slice(0, 8)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground tabular-nums">
                            {formatPlannedDateLabel(local.date)}, {local.time}{" "}
                            {timezoneShortLabel(tz)}
                          </td>
                          <td className="px-3 py-2">
                            <BatchItemStatusBadge
                              status={item.status}
                              isSimulation={isSimulation}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted-foreground">
                            {item.providerCampaignId ?? "—"}
                          </td>
                          <td
                            title={item.errorMessage ?? undefined}
                            className="max-w-[240px] truncate px-3 py-2 text-[11px] text-muted-foreground"
                          >
                            {item.errorMessage ??
                              (item.status === "unknown"
                                ? "Verify status in Webpushr before retrying."
                                : isSimulation && item.status === "scheduled"
                                  ? "Local eligibility passed · Simulated provider accepted"
                                  : "—")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableViewport>
            </div>

            {/* Safe Simulation Payload Preview (No Secrets) */}
            {isSimulation && (detail.payloadPreviews?.length ?? 0) > 0 ? (
              <div className="rounded-panel border border-border bg-muted/20">
                <button
                  type="button"
                  onClick={() => setShowPayloads((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-muted/40"
                >
                  <span className="flex items-center gap-1.5">
                    {showPayloads ? (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    )}
                    <span>
                      Inspect Simulated Payloads ({detail.payloadPreviews!.length})
                    </span>
                  </span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    Local validation only · No credentials exposed
                  </span>
                </button>
                {showPayloads ? (
                  <div className="max-h-60 divide-y divide-border/70 overflow-y-auto border-t border-border px-3 py-2 text-[11px]">
                    {detail.payloadPreviews!.map((p) => (
                      <div key={p.campaignId} className="space-y-1 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-foreground">{p.campaignName}</span>
                          <span className="text-muted-foreground">
                            {p.providerAccepted
                              ? "Mock provider accepted"
                              : p.blockedReason
                                ? `Blocked locally: ${p.blockedReason}`
                                : "Not submitted"}
                          </span>
                        </div>
                        {p.payload ? (
                          <pre className="overflow-x-auto rounded-compact bg-background p-2 font-mono text-[10px] text-foreground">
                            {JSON.stringify(p.payload, null, 2)}
                          </pre>
                        ) : (
                          <p className="text-status-danger-foreground">
                            Could not build valid scheduling payload.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Sticky Footer */}
          <DialogFooter className="shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {canPause && onPause ? (
                <Button variant="outline" size="sm" disabled={busy} onClick={onPause}>
                  <Pause className="size-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </Button>
              ) : null}
              {canResume && onResume ? (
                <Button variant="outline" size="sm" disabled={busy} onClick={onResume}>
                  <Play className="size-3.5" aria-hidden="true" />
                  <span>Resume</span>
                </Button>
              ) : null}
              {canStop && onStopRemaining ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-status-danger-foreground hover:bg-status-danger-surface"
                  disabled={busy}
                  onClick={() => setConfirmStop(true)}
                >
                  <Square className="size-3.5" aria-hidden="true" />
                  <span>Stop Remaining</span>
                </Button>
              ) : null}
              {canRetry && onRetryFailed ? (
                <Button variant="outline" size="sm" disabled={busy} onClick={onRetryFailed}>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Retry Eligible Failures</span>
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {terminal && !isSimulation && onViewHistory ? (
                <Button variant="outline" size="sm" onClick={onViewHistory}>
                  View Campaign History
                </Button>
              ) : null}
              {onMinimize && !terminal && !readOnly ? (
                <Button variant="outline" size="sm" onClick={onMinimize}>
                  Minimize
                </Button>
              ) : null}
              <Button size="sm" onClick={() => (onDone ? onDone() : onOpenChange(false))}>
                {terminal || readOnly ? "Done" : "Close"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Stop Remaining Confirmation */}
      <Dialog open={confirmStop} onOpenChange={setConfirmStop}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Stop remaining campaigns?</DialogTitle>
            <DialogDescription>
              Stop scheduling the remaining campaigns? Campaigns already accepted by Webpushr will remain scheduled.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmStop(false)}>
              Keep Scheduling
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setConfirmStop(false);
                onStopRemaining?.();
              }}
            >
              Stop Remaining
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
