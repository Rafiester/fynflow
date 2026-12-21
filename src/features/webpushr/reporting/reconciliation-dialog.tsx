"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, GitMerge, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage } from "@/components/ui/feedback";
import { cn } from "@/lib/utils/cn";
import {
  formatShortDateLabel,
  formatSignedCountDelta,
  formatSignedPpDelta,
} from "@/features/push-notifications/report-export";
import {
  formatCtrPct,
  formatMetricCount,
} from "../campaigns/monitoring-model";
import type {
  AutomaticReportRow,
  ReconciliationAction,
} from "./reporting-model";

export interface DuplicatePair {
  manualRow: AutomaticReportRow;
  webpushrRow: AutomaticReportRow;
  reasons: string[];
  existingAction?: ReconciliationAction;
}

const ACTION_OPTIONS: {
  id: ReconciliationAction;
  label: string;
  description: string;
}[] = [
  {
    id: "use_webpushr",
    label: "Use Webpushr",
    description: "Display cached Webpushr data in Combined report. Manual original is preserved.",
  },
  {
    id: "use_manual",
    label: "Use Manual",
    description: "Display Manual entry in Combined report. Cached Webpushr data is preserved.",
  },
  {
    id: "keep_both",
    label: "Keep Both",
    description: "Count both records intentionally and clear the duplicate warning.",
  },
  {
    id: "link_records",
    label: "Link Records",
    description: "Link as one logical notification using provider metrics while keeping manual record.",
  },
];

const REASON_LABELS: Record<string, string> = {
  same_reporting_date: "Same reporting date",
  same_normalized_title: "Same notification title",
  same_destination_url: "Same destination URL",
  same_message: "Same message body",
};

function ComparisonColumn({
  title,
  badgeLabel,
  badgeVariant,
  row,
  other,
  showDelta = false,
}: {
  title: string;
  badgeLabel: string;
  badgeVariant: "neutral" | "info";
  row: AutomaticReportRow;
  other: AutomaticReportRow;
  showDelta?: boolean;
}) {
  const diff = (a: number | null, b: number | null) => a !== b;
  const rows: {
    label: string;
    value: string;
    delta?: string | null;
    changed: boolean;
  }[] = [
    {
      label: "Title",
      value: row.notificationTitle || row.campaignName || "—",
      changed:
        (row.notificationTitle || row.campaignName).trim().toLowerCase() !==
        (other.notificationTitle || other.campaignName).trim().toLowerCase(),
    },
    {
      label: "Date",
      value: formatShortDateLabel(row.reportingDate),
      changed: row.reportingDate !== other.reportingDate,
    },
    {
      label: "Delivered",
      value: formatMetricCount(row.delivered),
      delta: showDelta ? formatSignedCountDelta(other.delivered, row.delivered) : null,
      changed: diff(row.delivered, other.delivered),
    },
    {
      label: "Clicked",
      value: formatMetricCount(row.clicked),
      delta: showDelta ? formatSignedCountDelta(other.clicked, row.clicked) : null,
      changed: diff(row.clicked, other.clicked),
    },
    {
      label: "Closed",
      value: formatMetricCount(row.closed),
      delta: showDelta ? formatSignedCountDelta(other.closed, row.closed) : null,
      changed: diff(row.closed, other.closed),
    },
    {
      label: "Delivery CTR",
      value: formatCtrPct(row.notificationCtr),
      delta: showDelta
        ? formatSignedPpDelta(other.notificationCtr, row.notificationCtr)
        : null,
      changed: diff(row.notificationCtr, other.notificationCtr),
    },
    {
      label: "Workbook CTR",
      value:
        row.workbookCtr !== null ? `${(row.workbookCtr * 100).toFixed(2)}%` : "—",
      delta: showDelta
        ? formatSignedPpDelta(
            other.workbookCtr !== null ? other.workbookCtr * 100 : null,
            row.workbookCtr !== null ? row.workbookCtr * 100 : null,
          )
        : null,
      changed: diff(row.workbookCtr, other.workbookCtr),
    },
  ];

  return (
    <div className="rounded-panel border border-border bg-card p-3">
      <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-border/70 pb-2">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
      </div>
      <dl className="space-y-1.5 text-xs">
        {rows.map((item) => (
          <div
            key={item.label}
            className={cn(
              "flex items-baseline justify-between gap-3 rounded-compact px-1.5 py-0.5",
              item.changed && "bg-status-warning-surface/40",
            )}
          >
            <dt className="shrink-0 text-[11px] text-muted-foreground">{item.label}</dt>
            <dd
              className="flex min-w-0 items-baseline justify-end gap-1.5 text-right font-medium text-foreground tabular-nums"
              title={item.value}
            >
              <span className="min-w-0 truncate">{item.value}</span>
              {item.delta && item.delta !== "0" && item.delta !== "0.00 pp" ? (
                <span className="shrink-0 text-[10px] font-semibold text-status-warning-foreground">
                  ({item.delta})
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function ReconciliationDialog({
  open,
  onOpenChange,
  pairs,
  busy = false,
  error = null,
  onSaveDecision,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pairs: readonly DuplicatePair[];
  busy?: boolean;
  error?: string | null;
  onSaveDecision: (pair: DuplicatePair, action: ReconciliationAction) => Promise<boolean>;
}) {
  const [index, setIndex] = useState(0);
  const [selectedAction, setSelectedAction] = useState<ReconciliationAction>(
    () => pairs[0]?.existingAction ?? "link_records",
  );

  const safeIndex = Math.min(index, Math.max(0, pairs.length - 1));
  const current = pairs[safeIndex] ?? null;

  function goToIndex(nextIdx: number) {
    const clamped = Math.max(0, Math.min(pairs.length - 1, nextIdx));
    setIndex(clamped);
    setSelectedAction(pairs[clamped]?.existingAction ?? "link_records");
  }

  if (!open) return null;

  async function handleSave() {
    if (!current || busy) return;
    const ok = await onSaveDecision(current, selectedAction);
    if (ok && safeIndex < pairs.length - 1) {
      goToIndex(safeIndex + 1);
    } else if (ok && pairs.length <= 1) {
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[90vh] w-[96vw] max-w-3xl flex-col gap-0 overflow-hidden p-0"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-3">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-subsection font-semibold text-foreground">
              <GitMerge className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>Review Potential Duplicates</span>
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
              {current
                ? `Item ${safeIndex + 1} of ${pairs.length} · ${formatShortDateLabel(current.webpushrRow.reportingDate)} · Choose how this notification should appear in the Combined report.`
                : "All potential duplicates have been reviewed."}
            </DialogDescription>
          </div>
          <IconButton label="Close reconciliation dialog" onClick={() => onOpenChange(false)}>
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs" data-lenis-prevent="true">
          {error ? <SectionMessage tone="danger">{error}</SectionMessage> : null}

          {!current ? (
            <div className="py-8 text-center text-muted-foreground">
              No unresolved duplicates remain in this period.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Match signals:
                </span>
                {current.reasons.map((r) => (
                  <Badge key={r} variant="warning">
                    {REASON_LABELS[r] ?? r}
                  </Badge>
                ))}
              </div>

              {/* Side-by-Side Comparison */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ComparisonColumn
                  title="Manual Report Row"
                  badgeLabel="Manual"
                  badgeVariant="neutral"
                  row={current.manualRow}
                  other={current.webpushrRow}
                />
                <ComparisonColumn
                  title="Webpushr Cached Data"
                  badgeLabel="Webpushr"
                  badgeVariant="info"
                  row={current.webpushrRow}
                  other={current.manualRow}
                  showDelta
                />
              </div>

              {/* Operator Decision Options */}
              <fieldset className="space-y-2">
                <legend className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Reconciliation Action
                </legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {ACTION_OPTIONS.map((opt) => {
                    const active = selectedAction === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedAction(opt.id)}
                        className={cn(
                          "flex flex-col items-start rounded-panel border px-3 py-2 text-left transition-colors",
                          active
                            ? "border-primary bg-primary/5"
                            : "border-border bg-card hover:bg-muted/40",
                        )}
                      >
                        <span className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-foreground">
                          <span>{opt.label}</span>
                          {active ? (
                            <Check className="size-3.5 text-primary" aria-hidden="true" />
                          ) : null}
                        </span>
                        <span className="mt-0.5 text-[11px] text-muted-foreground">
                          {opt.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={safeIndex === 0 || busy}
              onClick={() => goToIndex(safeIndex - 1)}
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Previous</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={safeIndex >= pairs.length - 1 || busy}
              onClick={() => goToIndex(safeIndex + 1)}
            >
              <span>Skip / Next</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            {current ? (
              <Button size="sm" disabled={busy} onClick={() => void handleSave()}>
                {busy ? "Saving…" : "Save Decision"}
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
