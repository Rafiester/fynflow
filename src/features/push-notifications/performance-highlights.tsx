"use client";

import { ChevronDown, Download, Eye, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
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
import { ReportSectionHeader } from "@/components/shared/reporting-tools";
import type { RankedNotification } from "@/lib/calculations/push-notification-report";
import { RankingPanel } from "./ranking-panel";
import { getRankingVisual } from "./ranking-visual-data";
import {
  formatPeriodLabel,
  type ExportVisualKind,
  type ReportExportSnapshot,
} from "./report-export";

const EXPORT_OPERATION_TIMEOUT_MS = 15_000;

function freezeExportSnapshot(snapshot: ReportExportSnapshot): ReportExportSnapshot {
  return {
    ...snapshot,
    partialNotes: [...snapshot.partialNotes],
    top: snapshot.top.map((item) => ({ ...item })),
    bottom: snapshot.bottom.map((item) => ({ ...item })),
    spreadsheetLines: snapshot.spreadsheetLines.map((line) => [...line]),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      window.setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

function revokeLater(url: string | null | undefined, delayMs = 60_000) {
  if (!url) return;
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore already-revoked object URLs.
    }
  }, delayMs);
}

export function PerformanceHighlights({
  top,
  bottom,
  exportSnapshot,
  isProvisional = false,
  exportDisabledReason,
  onNotify,
}: {
  top: RankedNotification[];
  bottom: RankedNotification[];
  exportSnapshot: ReportExportSnapshot;
  isProvisional?: boolean;
  exportDisabledReason?: string | null;
  onNotify?: (kind: "success" | "error", text: string) => void;
}) {
  const topRanking = getRankingVisual("top", top);
  const bottomRanking = getRankingVisual("bottom", bottom);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<{
    message: string;
    kind: ExportVisualKind;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewState, setPreviewState] = useState<{
    url: string;
    blob: Blob;
    filename: string;
  } | null>(null);

  const exportBlocked = Boolean(exportDisabledReason);
  const noData = exportSnapshot.notifications === 0 && !top.length && !bottom.length;
  const triggerDisabled = exporting || exportBlocked || noData;
  const triggerTooltip = exportDisabledReason ?? (noData ? "No report data available to export." : null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function closePreview() {
    setPreviewOpen(false);
    setPreviewState((current) => {
      // Delay revocation so an immediately preceding Download click is never cancelled.
      revokeLater(current?.url, 60_000);
      return null;
    });
  }

  async function handleExport(kind: ExportVisualKind) {
    if (exportBlocked || noData || inFlightRef.current) return;
    inFlightRef.current = true;
    const frozen = freezeExportSnapshot(exportSnapshot);
    setExportError(null);
    setExporting(true);
    try {
      const filename = await withTimeout(
        (async () => {
          const { downloadReportVisual } = await import("./export-ranking-visuals");
          return downloadReportVisual(kind, frozen);
        })(),
        EXPORT_OPERATION_TIMEOUT_MS,
        "PNG export timed out. Please try again.",
      );
      if (mountedRef.current) {
        onNotify?.("success", `Downloaded ${filename}`);
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Could not generate the PNG. Please try again.";
      console.error("[Export Visuals] Failed to export PNG:", err);
      if (mountedRef.current) {
        setExportError({ message, kind });
        onNotify?.("error", message);
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
      }
    }
  }

  async function openFullReportPreview() {
    if (exportBlocked || noData || inFlightRef.current) return;
    inFlightRef.current = true;
    const frozen = freezeExportSnapshot(exportSnapshot);
    setExportError(null);
    setExporting(true);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const next = await withTimeout(
        (async () => {
          const { createFullReportPreview } = await import("./export-ranking-visuals");
          return createFullReportPreview(frozen);
        })(),
        EXPORT_OPERATION_TIMEOUT_MS,
        "Preview rendering timed out. Please try again.",
      );
      if (!mountedRef.current) {
        revokeLater(next.url, 1_000);
        return;
      }
      setPreviewState((prev) => {
        revokeLater(prev?.url, 5_000);
        return next;
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Could not render the full report preview.";
      console.error("[Export Visuals] Preview failed:", err);
      if (mountedRef.current) {
        setExportError({ message, kind: "full-report" });
        setPreviewOpen(false);
        onNotify?.("error", message);
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setPreviewLoading(false);
        setExporting(false);
      }
    }
  }

  function scheduleAction(fn: () => void) {
    // Allow Radix DropdownMenu to close and restore body pointer-events/focus first.
    window.setTimeout(fn, 0);
  }

  function downloadPreviewBlob() {
    if (!previewState) return;
    try {
      const link = document.createElement("a");
      link.href = previewState.url;
      link.download = previewState.filename;
      link.rel = "noopener";
      link.style.display = "none";
      document.body.append(link);
      link.click();
      link.remove();
      onNotify?.("success", `Downloaded ${previewState.filename}`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not download the PNG.";
      console.error("[Export Visuals] Preview download failed:", err);
      onNotify?.("error", message);
    }
  }

  return (
    <section
      aria-labelledby="push-performance-heading"
      className="space-y-3.5"
    >
      <ReportSectionHeader
        headingId="push-performance-heading"
        title="Performance Highlights"
        description={
          isProvisional
            ? "Provisional Ranking — reconcile potential duplicates to finalize results."
            : "Highest and lowest performing notifications ranked by total clicks."
        }
        actions={
          <div className="flex items-center gap-2">
            {isProvisional ? (
              <Badge variant="warning">Provisional Ranking</Badge>
            ) : null}
            {triggerDisabled ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                      disabled
                    >
                      {exporting ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{exporting ? "Generating PNG..." : "Export Visuals"}</span>
                      <ChevronDown className="size-3.5 opacity-75" aria-hidden="true" />
                    </Button>
                  </span>
                </TooltipTrigger>
                {triggerTooltip ? (
                  <TooltipContent className="max-w-xs">
                    {triggerTooltip}
                  </TooltipContent>
                ) : null}
              </Tooltip>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    <span>Export Visuals</span>
                    <ChevronDown className="size-3.5 opacity-75" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem
                    onSelect={() => scheduleAction(() => void handleExport("overview"))}
                  >
                    Monthly Overview
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!top.length}
                    onSelect={() => scheduleAction(() => void handleExport("top-3"))}
                  >
                    Top 3 Notifications
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!bottom.length}
                    onSelect={() => scheduleAction(() => void handleExport("bottom-3"))}
                  >
                    Bottom 3 Notifications
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!top.length && !bottom.length}
                    onSelect={() => scheduleAction(() => void handleExport("highlights"))}
                  >
                    Combined Highlights
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => scheduleAction(() => void openFullReportPreview())}
                  >
                    <Eye className="size-3.5" aria-hidden="true" />
                    <span>Full Monthly Report Visual</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        }
      />
      {exportError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-panel border border-status-danger-border/60 bg-status-danger-surface/50 px-3 py-1.5 text-xs text-status-danger-foreground"
        >
          <span>{exportError.message}</span>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              const kind = exportError.kind;
              if (kind === "full-report") void openFullReportPreview();
              else void handleExport(kind);
            }}
          >
            <RefreshCw className="size-3" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </div>
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <RankingPanel ranking={topRanking} />
        <RankingPanel ranking={bottomRanking} />
      </div>

      <Dialog
        open={previewOpen}
        onOpenChange={(open) => {
          if (!open) closePreview();
        }}
      >
        <DialogContent className="flex max-h-[90vh] w-[96vw] max-w-5xl flex-col gap-3 overflow-hidden">
          <DialogHeader>
            <DialogTitle>Full Monthly Report Visual</DialogTitle>
            <DialogDescription>
              {formatPeriodLabel(exportSnapshot.period)} · 1920 × 1080 PNG
              {exportSnapshot.isDemo ? " · DEMO DATA" : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto rounded-panel border border-border bg-muted/30 p-3">
            {previewLoading || !previewState ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Rendering high-resolution preview…</span>
              </div>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={previewState.url}
                alt={`Full monthly report preview for ${formatPeriodLabel(exportSnapshot.period)}`}
                className="max-h-[62vh] w-auto rounded-compact border border-border bg-white object-contain shadow-xs"
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closePreview}>
              Close
            </Button>
            <Button
              disabled={previewLoading || !previewState}
              onClick={downloadPreviewBlob}
            >
              <Download className="size-3.5" aria-hidden="true" />
              <span>Download PNG</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
