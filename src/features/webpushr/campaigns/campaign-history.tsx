"use client";

import { useMemo, useState } from "react";
import { Eye, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { SearchInput, NativeSelect } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import {
  ReportEmptyState,
  ReportMonthPicker,
} from "@/components/shared/reporting-tools";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import { BatchHistoryView } from "../batches/batch-history-view";
import { CampaignEditor } from "./campaign-editor";
import { CampaignStatusBadge } from "./campaign-status-badge";
import type { PushCampaign } from "./model";
import { useWebpushrCampaigns } from "./use-campaigns";

export function CampaignHistory({
  period,
  onSelectPeriod,
  defaultTimezone,
  defaultDeliveryTime,
  local,
}: {
  period: string;
  onSelectPeriod: (next: string) => void;
  defaultTimezone: string;
  defaultDeliveryTime: string;
  local: boolean;
}) {
  const { query, available } = useWebpushrCampaigns({
    period,
    scope: "history",
    timeZone: defaultTimezone,
    local,
  });

  const [historySection, setHistorySection] = useState<"campaigns" | "batches">("campaigns");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewing, setViewing] = useState<PushCampaign | null>(null);

  const filtered = useMemo(() => {
    const items = query.data?.campaigns ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.campaignName.toLowerCase().includes(q) ||
        (c.notificationTitle?.toLowerCase().includes(q) ?? false) ||
        (c.providerCampaignId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [query.data?.campaigns, search, statusFilter]);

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
      </div>

      {historySection === "batches" ? (
        <BatchHistoryView local={local} canManage={false} />
      ) : (
        <>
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
          <ReportMonthPicker
            period={period}
            onSelectPeriod={onSelectPeriod}
            ariaLabel="Select history month"
          />
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              aria-label="Filter history status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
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
            <SearchInput
              aria-label="Search campaign history"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search history…"
              className="w-56"
            />
          </div>
        </div>

        {available && query.isPending ? (
          <div className="space-y-2 p-4" role="status">
            <span className="sr-only">Loading campaign history…</span>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <ReportEmptyState
            icon={History}
            title="No campaign history yet."
            description="Scheduled, sent, failed, and cancelled campaigns will appear here."
          />
        ) : (
          <TableViewport label="Push notification campaign history">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <caption className="sr-only">Push notification campaign history</caption>
              <thead className="sticky top-0 z-10 border-b border-border bg-surface">
                <tr>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Campaign Name
                  </th>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Planned Delivery
                  </th>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Delivery Status
                  </th>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Audience
                  </th>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Webpushr Campaign ID
                  </th>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Scheduled By
                  </th>
                  <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Last Updated
                  </th>
                  <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filtered.map((campaign) => {
                  const parts = utcIsoToLocalParts(campaign.plannedAt, campaign.timezone);
                  return (
                    <tr key={campaign.id} className="hover:bg-muted/40">
                      <td className="max-w-[220px] px-3 py-2 align-middle">
                        <div className="truncate text-table font-medium text-foreground">
                          {campaign.campaignName}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {campaign.notificationTitle ?? "—"}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-middle text-xs text-foreground tabular-nums">
                        {formatPlannedDateLabel(parts.date)}, {parts.time} {timezoneShortLabel(campaign.timezone)}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <CampaignStatusBadge status={campaign.status} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-middle text-xs text-muted-foreground">
                        All Subscribers
                      </td>
                      <td className="px-3 py-2 align-middle font-mono text-xs text-muted-foreground">
                        {campaign.providerCampaignId ?? "—"}
                      </td>
                      <td className="max-w-[140px] truncate px-3 py-2 align-middle text-xs text-muted-foreground">
                        {campaign.scheduledByName ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-middle text-xs text-muted-foreground tabular-nums" suppressHydrationWarning>
                        {formatTimestampJakarta(campaign.updatedAt)}
                      </td>
                      <td className="px-3 py-2 text-right align-middle">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setViewing(campaign)}
                        >
                          <Eye className="size-3.5" aria-hidden="true" />
                          <span>View</span>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableViewport>
        )}
      </Card>

      <CampaignEditor
        state={viewing ? { mode: "view", campaign: viewing } : null}
        defaultTimezone={defaultTimezone}
        defaultDeliveryTime={defaultDeliveryTime}
        canEdit={false}
        busy={false}
        onClose={() => setViewing(null)}
        onSaveCreate={async () => null}
        onSaveUpdate={async () => null}
        onDuplicate={async () => undefined}
        onDelete={() => undefined}
      />
        </>
      )}
    </div>
  );
}
