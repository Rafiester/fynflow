"use client";

import { AlertTriangle, ArchiveX, Eye, Lock, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { DataTable } from "@/components/ui/table";
import { formatCtrPct, formatMetricCount } from "../campaigns/monitoring-model";
import type { AutomaticReportRow } from "./reporting-model";

export function AutomaticReportTable({
  rows,
  showSourceColumn,
  showSentAt,
  canEdit = false,
  onInspectRow,
  onUndoReconciliation,
}: {
  rows: readonly AutomaticReportRow[];
  showSourceColumn: boolean;
  showSentAt: boolean;
  canEdit?: boolean;
  onInspectRow?: (row: AutomaticReportRow) => void;
  onUndoReconciliation?: (row: AutomaticReportRow) => void;
}) {
  return (
    <div
      role="region"
      aria-label="Automatic notification report grid"
      data-lenis-prevent
      className="max-h-[min(63vh,44rem)] overflow-auto overscroll-contain"
    >
      <DataTable
        caption="Webpushr and combined notification reporting data"
        className="w-full min-w-[880px] table-fixed border-separate border-spacing-0"
      >
        <thead className="sticky top-0 z-10 bg-table-header text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
          <tr className="h-row">
            <th scope="col" className="w-10 border-b border-border px-2 text-center">
              No
            </th>
            {showSourceColumn ? (
              <th scope="col" className="w-28 border-b border-border px-2.5 text-left">
                Source
              </th>
            ) : null}
            <th scope="col" className="min-w-52 border-b border-border px-2.5 text-left">
              Name
            </th>
            {showSentAt ? (
              <th scope="col" className="w-28 border-b border-border px-2 text-left">
                Date
              </th>
            ) : null}
            <th scope="col" className="w-[72px] border-b border-border px-2 text-right">
              Attempts
            </th>
            <th scope="col" className="w-[70px] border-b border-border px-2 text-right">
              Sent
            </th>
            <th scope="col" className="w-[62px] border-b border-border px-2 text-right">
              Failed
            </th>
            <th scope="col" className="w-[82px] border-b border-border px-2 text-right">
              Delivered
            </th>
            <th scope="col" className="w-[70px] border-b border-border px-2 text-right">
              Clicked
            </th>
            <th scope="col" className="w-[70px] border-b border-border px-2 text-right">
              Closed
            </th>
            <th scope="col" className="w-[86px] border-b border-border px-2 text-right">
              Delivery CTR
            </th>
            <th scope="col" className="w-[90px] border-b border-border px-2 text-right">
              Workbook CTR
            </th>
            <th
              scope="col"
              className="sticky right-0 z-20 w-[76px] border-b border-l border-border/80 bg-table-header px-2 text-center"
            >
              Actions
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => {
            const sourceBadgeLabel =
              row.dedupeStatus === "linked"
                ? "Linked"
                : row.source === "webpushr"
                  ? "Webpushr"
                  : "Manual";
            const sourceBadgeVariant =
              row.dedupeStatus === "linked"
                ? "success"
                : row.source === "webpushr"
                  ? "info"
                  : "neutral";

            return (
              <tr key={row.rowId} className="group hover:bg-table-row-hover">
                <th
                  scope="row"
                  className="border-b border-border px-2 py-2 text-center text-xs font-normal text-muted-foreground tabular-nums"
                >
                  {idx + 1}
                </th>
                {showSourceColumn ? (
                  <td className="border-b border-l border-border/70 px-2.5 py-2 align-middle">
                    <div className="flex items-center gap-1.5">
                      <Badge variant={sourceBadgeVariant}>{sourceBadgeLabel}</Badge>
                      {row.dedupeStatus === "needs_review" ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <AlertTriangle
                              className="size-3.5 shrink-0 text-status-warning-icon"
                              aria-label="Potential duplicate needs review"
                            />
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs">
                            Potential duplicate detected. Use Review Duplicates to reconcile.
                          </TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                  </td>
                ) : null}
                <td className="border-b border-l border-border/70 px-2.5 py-2 align-middle">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="line-clamp-2 text-table font-medium text-foreground"
                      title={row.notificationTitle || row.campaignName}
                    >
                      {row.notificationTitle || row.campaignName || "—"}
                    </span>
                    {row.isReadOnly ? (
                      <Lock
                        className="size-3 shrink-0 text-muted-foreground/70"
                        aria-label="Read-only provider row"
                      />
                    ) : null}
                    {row.isStale ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <AlertTriangle
                            className="size-3 shrink-0 text-status-warning-icon"
                            aria-label="Stale cached metrics"
                          />
                        </TooltipTrigger>
                        <TooltipContent className="max-w-xs">
                          Last sync failed — displaying last known good cached metrics.
                        </TooltipContent>
                      </Tooltip>
                    ) : null}
                  </div>
                  {row.dataCompleteness === "partial" ||
                  row.dataCompleteness === "missing" ||
                  row.imageRetentionRemovedAt ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                      {row.dataCompleteness === "partial" ||
                      row.dataCompleteness === "missing" ? (
                        <span className="inline-flex items-center gap-1">
                          {row.dataCompleteness === "missing"
                            ? "Metrics pending"
                            : "Partial metrics"}
                        </span>
                      ) : null}
                      {row.imageRetentionRemovedAt ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex items-center gap-1">
                              <ArchiveX className="size-2.5" aria-hidden="true" />
                              <span>Image expired</span>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs">
                            Image removed according to the storage retention policy.
                          </TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                  ) : null}
                </td>
                {showSentAt ? (
                  <td className="border-b border-l border-border/70 px-2 py-2 text-xs text-muted-foreground tabular-nums">
                    {row.reportingDate ?? "—"}
                  </td>
                ) : null}
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {formatMetricCount(row.totalAttempts)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {formatMetricCount(row.successfullySent)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {formatMetricCount(row.failedToSend)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs font-medium text-foreground tabular-nums">
                  {formatMetricCount(row.delivered)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs font-medium text-foreground tabular-nums">
                  {formatMetricCount(row.clicked)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {formatMetricCount(row.closed)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs font-medium text-foreground tabular-nums">
                  {formatCtrPct(row.notificationCtr)}
                </td>
                <td className="border-b border-l border-border/70 px-2 py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {row.workbookCtr !== null ? `${(row.workbookCtr * 100).toFixed(2)}%` : "—"}
                </td>
                <td className="sticky right-0 z-10 border-b border-l border-border/80 bg-card px-1.5 py-2 text-center align-middle group-hover:bg-table-row-hover">
                  <div className="inline-flex items-center justify-center gap-0.5">
                    {showSourceColumn &&
                    canEdit &&
                    onUndoReconciliation &&
                    (row.dedupeStatus === "linked" ||
                      row.dedupeStatus === "conflict_resolved") &&
                    row.reconciliationManualRowId &&
                    row.reconciliationCampaignId ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Undo reconciliation decision"
                            onClick={() => onUndoReconciliation(row)}
                          >
                            <Undo2 className="size-3.5" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Undo reconciliation</TooltipContent>
                      </Tooltip>
                    ) : null}
                    {row.source === "webpushr" && onInspectRow ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`View details for ${row.notificationTitle || row.campaignName}`}
                            onClick={() => onInspectRow(row)}
                          >
                            <Eye className="size-3.5" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>View details</TooltipContent>
                      </Tooltip>
                    ) : (
                      !showSourceColumn ||
                      !canEdit ||
                      !(
                        row.dedupeStatus === "linked" ||
                        row.dedupeStatus === "conflict_resolved"
                      ) ? (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      ) : null
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    </div>
  );
}
