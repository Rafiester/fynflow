"use client";

import { useState } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { formatBytes } from "../images/image-validation";
import type {
  StorageMigrationItemView,
  StorageMigrationSummary,
} from "./storage-model";

function formatDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return "—";
  const ms = Math.max(0, Date.parse(endIso) - Date.parse(startIso));
  if (!Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${ms}ms`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  return remSec > 0 ? `${min}m ${remSec}s` : `${min}m`;
}

function formatEta(batch: StorageMigrationSummary): string {
  const remaining = Math.max(
    0,
    batch.totalAssets - batch.completedAssets - batch.failedAssets - batch.skippedAssets,
  );
  if (remaining === 0 || batch.completedAssets === 0) return "—";
  const elapsedMs = Math.max(1000, Date.now() - Date.parse(batch.startedAt));
  const msPerItem = elapsedMs / batch.completedAssets;
  const sec = Math.max(1, Math.round((msPerItem * remaining) / 1000));
  if (sec < 60) return `~${sec}s`;
  return `~${Math.ceil(sec / 60)}m`;
}

export function formatEndpointLabel(
  provider: string,
  bucket: string | null,
  connectionName?: string | null,
): string {
  if (provider === "supabase") return bucket ? `Supabase (${bucket})` : "Supabase Storage";
  if (provider === "object_storage") return connectionName ?? (bucket ? `Object Storage (${bucket})` : "Object Storage");
  return "Local Filesystem";
}

export function MigrationProgressDialog({
  open,
  batch,
  items,
  sourceLabel,
  destinationLabel,
  busy,
  onOpenChange,
  onPause,
  onResume,
  onRetryFailed,
  onStop,
  onRollback,
  onRefreshDetails,
}: {
  open: boolean;
  batch: StorageMigrationSummary | null;
  items: readonly StorageMigrationItemView[];
  sourceLabel: string;
  destinationLabel: string;
  busy: string | null;
  onOpenChange: (open: boolean) => void;
  onPause: () => void;
  onResume: () => void;
  onRetryFailed: () => void;
  onStop: () => void;
  onRollback: () => void;
  onRefreshDetails: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);

  if (!batch) return null;

  const doneCount = batch.completedAssets + batch.failedAssets + batch.skippedAssets;
  const percent =
    batch.totalAssets > 0
      ? Math.min(100, Math.round((doneCount / batch.totalAssets) * 100))
      : 100;
  const isRunning = batch.status === "running";
  const isPaused = batch.status === "paused";
  const isStopped = batch.status === "stopped";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>
              {batch.kind === "rollback" ? "Migration Rollback" : "Storage Migration"}
            </span>
            <Badge
              variant={
                batch.status === "completed"
                  ? "success"
                  : batch.status === "completed_with_errors" || batch.status === "failed"
                    ? "error"
                    : batch.status === "running"
                      ? "info"
                      : "neutral"
              }
              className="capitalize"
            >
              {batch.status.replace(/_/g, " ")}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <strong className="font-medium text-foreground">{sourceLabel}</strong>
              <ArrowRight className="size-3.5" aria-hidden="true" />
              <strong className="font-medium text-foreground">{destinationLabel}</strong>
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {isRunning ? (
            <SectionMessage tone="info">
              Keep this tab open to continue bounded migration steps. Progress is persisted
              server-side and can be resumed safely after refreshing.
            </SectionMessage>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 tabular-nums">
              <span className="font-medium text-foreground">
                {doneCount} / {batch.totalAssets} processed ({formatBytes(batch.transferredBytes)}{" "}
                of {formatBytes(batch.totalBytes)})
              </span>
              <span className="font-semibold text-foreground">
                {percent}% ·{" "}
                {isRunning
                  ? `ETA ${formatEta(batch)}`
                  : batch.finishedAt
                    ? `Duration ${formatDuration(batch.startedAt, batch.finishedAt)}`
                    : "Paused"}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  "h-full transition-all",
                  batch.failedAssets > 0 ? "bg-status-warning-icon" : "bg-status-success-icon",
                )}
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-2.5 rounded-panel border border-border bg-muted/25 p-3 tabular-nums sm:grid-cols-5">
            <div>
              <dt className="text-[11px] text-muted-foreground">Total</dt>
              <dd className="mt-0.5 font-semibold text-foreground">{batch.totalAssets}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Completed</dt>
              <dd className="mt-0.5 font-semibold text-status-success-foreground">
                {batch.completedAssets}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Processing</dt>
              <dd className="mt-0.5 font-semibold text-foreground">{batch.processingAssets}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Failed</dt>
              <dd className="mt-0.5 font-semibold text-status-danger-foreground">
                {batch.failedAssets}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Skipped</dt>
              <dd className="mt-0.5 font-semibold text-muted-foreground">{batch.skippedAssets}</dd>
            </div>
          </dl>

          {batch.error ? (
            <SectionMessage tone="danger">{batch.error}</SectionMessage>
          ) : null}

          <div className="flex items-center justify-between">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                const next = !showDetails;
                setShowDetails(next);
                if (next) onRefreshDetails();
              }}
            >
              {showDetails ? "Hide Details" : "View Details"}
            </Button>
            <span className="text-[11px] text-muted-foreground tabular-nums" suppressHydrationWarning>
              Started {formatTimestampJakarta(batch.startedAt)}
            </span>
          </div>

          {showDetails ? (
            <TableViewport label="Migration asset checkpoints" className="max-h-56">
              <table className="w-full min-w-[520px] border-collapse text-left text-[11px]">
                <thead className="sticky top-0 border-b border-border bg-muted/50 text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5">File</th>
                    <th className="px-2 py-1.5">Status</th>
                    <th className="px-2 py-1.5">Size</th>
                    <th className="px-2 py-1.5">Attempts</th>
                    <th className="px-2 py-1.5">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-muted-foreground">
                        No asset checkpoints loaded.
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr key={item.id}>
                        <td className="max-w-[160px] truncate px-2.5 py-1.5 font-medium text-foreground">
                          {item.fileName}
                        </td>
                        <td className="px-2 py-1.5 capitalize">{item.status.replace(/_/g, " ")}</td>
                        <td className="px-2 py-1.5 tabular-nums">
                          {formatBytes(item.verifiedSizeBytes ?? item.expectedSizeBytes)}
                        </td>
                        <td className="px-2 py-1.5 tabular-nums">{item.attempts}</td>
                        <td className="max-w-[200px] truncate px-2 py-1.5 text-muted-foreground" title={item.lastError ?? undefined}>
                          {item.lastError ?? (item.uploadAmbiguous ? "Reconciling upload" : "—")}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableViewport>
          ) : null}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {isRunning ? (
              <Button variant="outline" size="xs" disabled={Boolean(busy)} onClick={onPause}>
                Pause
              </Button>
            ) : null}
            {isPaused || isStopped ? (
              <Button variant="outline" size="xs" disabled={Boolean(busy)} onClick={onResume}>
                Resume
              </Button>
            ) : null}
            {batch.failedAssets > 0 && !isRunning ? (
              <Button variant="outline" size="xs" disabled={Boolean(busy)} onClick={onRetryFailed}>
                Retry Failed
              </Button>
            ) : null}
            {(isRunning || isPaused) ? (
              <Button variant="outline" size="xs" disabled={Boolean(busy)} onClick={onStop}>
                Stop Remaining
              </Button>
            ) : null}
            {batch.canRollback && !isRunning ? (
              <Button variant="outline" size="xs" disabled={Boolean(busy)} onClick={onRollback}>
                <RotateCcw className="size-3" aria-hidden="true" />
                <span>Rollback ({batch.rollbackEligibleCount})</span>
              </Button>
            ) : null}
          </div>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
