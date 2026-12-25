"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { TableViewport } from "@/components/ui/table";
import { ReportEmptyState } from "@/components/shared/reporting-tools";
import { formatTimestampJakarta } from "@/lib/utils/date";
import type { BatchDetailResponse, ScheduleBatchRecord } from "./batch-model";
import { BatchProgressDialog } from "./batch-progress-dialog";
import { BatchStatusBadge } from "./batch-status-badge";

export function BatchHistoryView({
  websiteName,
  websiteDomain,
  local,
  canManage,
}: {
  websiteName?: string | null;
  websiteDomain?: string | null;
  local: boolean;
  canManage: boolean;
}) {
  const [page, setPage] = useState(0);
  const pageSize = 15;
  const [viewing, setViewing] = useState<BatchDetailResponse | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["webpushr-schedule-batches", local ? "local" : "hosted", page],
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const qs = new URLSearchParams({
        limit: String(pageSize),
        offset: String(page * pageSize),
      });
      const res = await fetch(`/api/workspace/webpushr/batches?${qs.toString()}`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as
        | { batches?: ScheduleBatchRecord[]; total?: number; error?: string }
        | null;
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Could not load scheduling batches.");
      }
      return {
        batches: body.batches ?? [],
        total: body.total ?? 0,
      };
    },
  });

  async function openDetails(batchId: string) {
    setLoadingDetailId(batchId);
    try {
      const res = await fetch(`/api/workspace/webpushr/batches/${batchId}`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as BatchDetailResponse | null;
      if (res.ok && body?.batch) {
        setViewing(body);
      }
    } finally {
      setLoadingDetailId(null);
    }
  }

  const batches = query.data?.batches ?? [];
  const total = query.data?.total ?? 0;
  const hasPrev = page > 0;
  const hasNext = (page + 1) * pageSize < total;

  return (
    <div className="space-y-4">
      {query.isError ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>{query.error.message}</span>
            <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      <Card className="w-full min-w-0 overflow-hidden">
        {query.isPending ? (
          <div className="space-y-2 p-4" role="status">
            <span className="sr-only">Loading scheduling batches…</span>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : batches.length === 0 ? (
          <ReportEmptyState
            icon={Layers}
            title={local ? "Batch history requires hosted mode." : "No scheduling batches yet."}
            description={
              local
                ? "Offline simulations are isolated and never stored in scheduling batch history."
                : "Bulk scheduling batches will appear here once created."
            }
          />
        ) : (
          <>
            <TableViewport label="Scheduling batch history">
              <table className="ff-table w-full min-w-[820px] border-collapse text-left text-table">
                <caption className="sr-only">Scheduling batch history</caption>
                <thead className="sticky top-0 z-10 border-b border-border bg-surface">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Batch ID
                    </th>
                    <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Created Date
                    </th>
                    <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Created By
                    </th>
                    <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Website
                    </th>
                    <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Total
                    </th>
                    <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Scheduled
                    </th>
                    <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Failed
                    </th>
                    <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Uncertain
                    </th>
                    <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Status
                    </th>
                    <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {batches.map((b) => (
                    <tr key={b.id} className="hover:bg-muted/40">
                      <td className="px-3 py-2 font-mono text-xs text-foreground">
                        {b.id.slice(0, 8)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground tabular-nums" suppressHydrationWarning>
                        {formatTimestampJakarta(b.createdAt)}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-2 text-xs text-muted-foreground">
                        {b.createdBy ? `${b.createdBy.slice(0, 8)}…` : "—"}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2 text-xs text-foreground">
                        {websiteName ?? websiteDomain ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-right text-xs font-medium tabular-nums">
                        {b.totalCount}
                      </td>
                      <td className="px-3 py-2 text-right text-xs font-medium text-status-info-foreground tabular-nums">
                        {b.scheduledCount}
                      </td>
                      <td className="px-3 py-2 text-right text-xs font-medium text-status-danger-foreground tabular-nums">
                        {b.failedCount}
                      </td>
                      <td className="px-3 py-2 text-right text-xs font-medium text-status-warning-foreground tabular-nums">
                        {b.unknownCount}
                      </td>
                      <td className="px-3 py-2">
                        <BatchStatusBadge status={b.status} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={loadingDetailId === b.id}
                          onClick={() => void openDetails(b.id)}
                        >
                          <Eye className="size-3.5" aria-hidden="true" />
                          <span>{loadingDetailId === b.id ? "Loading…" : "View Details"}</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableViewport>

            {total > pageSize ? (
              <div className="flex items-center justify-between border-t border-border px-3.5 py-2 text-xs text-muted-foreground">
                <span>
                  Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} of {total}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!hasPrev}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!hasNext}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </Card>

      <BatchProgressDialog
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
        detail={viewing}
        canManage={canManage}
        readOnly
        onDone={() => setViewing(null)}
      />
    </div>
  );
}
