"use client";

import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Images,
  Info,
  Mail,
  MailOpen,
  MousePointerClick,
  Plug,
  RefreshCw,
  Search,
  Send,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { SearchInput } from "@/components/ui/input";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import { DataTable, TableViewport } from "@/components/ui/table";
import {
  ReportEmptyState,
  ReportMonthPicker,
  ReportPageHeader,
} from "@/components/shared/reporting-tools";
import { useAuthSession } from "@/hooks/use-auth-context";
import { mailjetReportMetrics } from "@/lib/calculations/mailjet";
import { canTriggerSync } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { formatStatsRetrievedAt } from "./campaign-report-model";
import type { SavedMailjetCampaign } from "./model";
import {
  CreativePreview,
  creativeQueryKey,
  loadCreative,
} from "./creative-preview";
import type { CreativeResult } from "./creative-model";
import { useCampaignReportExport } from "./campaign-export-dialog";
import { MailjetSyncProgressView } from "./sync-progress";
import { useMailjet } from "./use-mailjet";

const numbers = new Intl.NumberFormat("en-US");
const percentages = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const countLabel = (value: number | null) =>
  value === null ? "—" : numbers.format(value);
const PAGE_SIZE = 25;
const compactDateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatCompactPublishDate(
  iso: string | null,
  includeYear: boolean,
): { short: string; full: string; year?: string } {
  if (!iso) return { short: "—", full: "—" };
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { short: "—", full: "—" };
  const parts = Object.fromEntries(
    compactDateFormat.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const full = `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} WIB`;
  const short = includeYear
    ? `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`
    : `${parts.day} ${parts.month}, ${parts.hour}:${parts.minute}`;
  return { short, full, year: parts.year };
}

const columns = [
  "Campaign Name",
  "Publish Date",
  "Sent",
  "Delivered",
  "Opened",
  "Clicked",
];

const dateLabel = (date: string | null) =>
  date ? `${formatTimestampJakarta(date)} WIB` : "—";
const title = (campaign: SavedMailjetCampaign) =>
  campaign.name ?? campaign.subject ?? `Campaign ${campaign.id}`;

export function CampaignReportView({
  initialPeriod,
  local,
}: {
  initialPeriod: string;
  local: boolean;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [allMonths, setAllMonths] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const { effectiveRole, user } = useAuthSession();
  const queryClient = useQueryClient();
  const [previewFailed, setPreviewFailed] = useState(false);
  const previewToastIdRef = useRef(0);
  const [previewToast, setPreviewToast] = useState<{
    kind: "success" | "error";
    text: string;
    id: number;
  } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const canSync = canTriggerSync(effectiveRole);
  const {
    query,
    run,
    busy,
    error,
    message,
    available,
    sync,
    syncToast,
    dismissSyncToast,
    clearCompletedSync,
    reconnect,
  } = useMailjet(allMonths ? "all" : period, local);
  const status = query.data?.status;
  const hasKeys = status?.credentialsConfigured ?? status?.connected;
  const campaigns = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return (query.data?.campaigns ?? []).filter((campaign) =>
      [campaign.name, campaign.subject, campaign.id].some((value) =>
        value?.toLocaleLowerCase().includes(term),
      ),
    );
  }, [query.data?.campaigns, search]);
  const totalPages = Math.max(1, Math.ceil(campaigns.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedCampaigns = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return campaigns.slice(start, start + PAGE_SIZE);
  }, [campaigns, safePage]);
  const includeYearInDate = useMemo(() => {
    if (allMonths) return true;
    const selectedYear = period.slice(0, 4);
    const years = new Set(
      paginatedCampaigns
        .map((c) => formatCompactPublishDate(c.sentAt, false).year)
        .filter(Boolean),
    );
    return years.size > 1 || (years.size === 1 && !years.has(selectedYear));
  }, [allMonths, paginatedCampaigns, period]);
  const active = campaigns.find((campaign) => campaign.id === selected);
  const scope = `${local ? "local" : user?.id}:${status?.verifiedAt ?? ""}`;

  const reportExport = useCampaignReportExport(
    scope,
    allMonths ? "all" : period,
  );
  const selection = (query.data?.campaigns ?? []).filter(({ id }) =>
    selectedIds.has(id),
  );
  const allFiltered =
    campaigns.length > 0 && campaigns.every(({ id }) => selectedIds.has(id));

  function openCampaign(id: string) {
    clearCompletedSync();
    setSelected(id);
  }

  function backToCampaigns() {
    clearCompletedSync();
    setSelected(null);
  }

  function showPreviewToast(kind: "success" | "error", text: string) {
    const id = ++previewToastIdRef.current;
    setPreviewToast({ kind, text, id });
    window.setTimeout(() => {
      setPreviewToast((current) => (current?.id === id ? null : current));
    }, 4000);
  }

  function selectCampaigns(ids: string[], checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function preparePreviews() {
    const items = query.data?.campaigns ?? [];
    if (!items.length || preparing) return;
    setPreparing(true);
    setPreviewFailed(false);
    let completed = 0;
    let failed = 0;
    let unavailable = 0;
    try {
      for (let index = 0; index < items.length; index += 2) {
        await Promise.all(
          items.slice(index, index + 2).map(async ({ id }) => {
            try {
              const key = creativeQueryKey(scope, id);
              const prior = queryClient.getQueryData<CreativeResult>(key);
              const result =
                prior?.status === "ready"
                  ? prior
                  : await queryClient.fetchQuery({
                      queryKey: key,
                      queryFn: ({ signal }) => loadCreative(id, false, signal),
                      retry: false,
                    });
              if (result.status === "unavailable") unavailable++;
            } catch {
              failed++;
            } finally {
              completed++;
            }
          }),
        );
      }
      if (failed > 0) {
        setPreviewFailed(true);
        showPreviewToast(
          "error",
          `Loaded ${completed - failed} previews; ${failed} failed to load.`,
        );
      } else {
        const suffix = unavailable ? ` (${unavailable} unavailable)` : "";
        showPreviewToast(
          "success",
          `Loaded previews for ${completed} ${completed === 1 ? "campaign" : "campaigns"}${suffix}.`,
        );
      }
    } finally {
      setPreparing(false);
    }
  }

  if (!available || (status && !hasKeys)) {
    return (
      <div className="space-y-5">
        <ReportPageHeader
          title="Campaigns"
          subtitle="Synchronize and export Mailjet email campaign performance."
        />
        <Card>
          <ReportEmptyState
            icon={Plug}
            title="Mailjet is not connected"
            description="Connect your Mailjet API credentials in Integration Center to retrieve campaign statistics and previews."
            action={
              <Link
                href="/integration#mailjet"
                className="inline-flex h-[34px] items-center rounded-control border border-border bg-surface px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Configure Mailjet
              </Link>
            }
          />
        </Card>
      </div>
    );
  }
  const toastText = syncToast
    ? syncToast.kind === "error"
      ? `${syncToast.message} Check your connection or credentials and retry.`
      : syncToast.count > 0
        ? `Synchronized ${syncToast.count} ${syncToast.count === 1 ? "campaign" : "campaigns"}.`
        : (query.data?.campaigns.length ?? 0) > 0
          ? "Campaigns are already up to date."
          : "Sync completed — no campaigns found for this period."
    : null;

  const activeToast = syncToast && toastText
    ? {
        kind: syncToast.kind,
        text: toastText,
        dismiss: dismissSyncToast,
      }
    : previewToast
      ? {
          kind: previewToast.kind,
          text: previewToast.text,
          dismiss: () => setPreviewToast(null),
        }
      : null;

  const toastBanner = activeToast ? (
    <Toast tone={activeToast.kind === "error" ? "danger" : "success"} onDismiss={activeToast.dismiss}>
      {activeToast.text}
    </Toast>
  ) : null;

  if (active) {
    const metrics = mailjetReportMetrics(active.metrics);
    const kpis = [
      {
        label: "Total Email Sent",
        value: countLabel(metrics[0]?.count ?? null),
        supporting: "Campaign recipients",
        icon: Send,
      },
      {
        label: "Delivered",
        value: countLabel(metrics[1]?.count ?? null),
        supporting:
          metrics[1]?.rate !== null && metrics[1]?.rate !== undefined
            ? `${percentages.format(metrics[1].rate)} delivery rate`
            : "Delivery rate unavailable",
        icon: CheckCircle2,
      },
      {
        label: "Opened",
        value: countLabel(metrics[2]?.count ?? null),
        supporting:
          metrics[2]?.rate !== null && metrics[2]?.rate !== undefined
            ? `${percentages.format(metrics[2].rate)} open rate`
            : "Open rate unavailable",
        icon: MailOpen,
      },
      {
        label: "Clicked",
        value: countLabel(metrics[3]?.count ?? null),
        supporting:
          metrics[3]?.rate !== null && metrics[3]?.rate !== undefined
            ? `${percentages.format(metrics[3].rate)} click-to-open`
            : "Click-to-open unavailable",
        icon: MousePointerClick,
      },
    ];

    return (
      <section className="space-y-4">
        {reportExport.dialog}
        {toastBanner}

        <header>
          <nav
            aria-label="Breadcrumb"
            className="mb-3 flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground"
          >
            <button
              type="button"
              onClick={backToCampaigns}
              className="inline-flex items-center gap-1.5 rounded-md py-0.5 pl-0 pr-1.5 transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Campaigns</span>
            </button>
            <ChevronRight
              className="size-3.5 text-muted-foreground/60"
              aria-hidden="true"
            />
            <span className="text-foreground">Campaign Details</span>
          </nav>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-section font-semibold text-foreground wrap-anywhere">
                {title(active)}
              </h2>
              {active.subject && active.subject !== title(active) ? (
                <p className="mt-1 text-[13.5px] font-normal leading-snug text-foreground/80 wrap-anywhere">
                  {active.subject}
                </p>
              ) : null}
              <p className="mt-1 text-xs font-normal text-muted-foreground">
                Published {dateLabel(active.sentAt)}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={reportExport.open}
                onClick={() => void reportExport.start("preview", [active])}
              >
                <Eye className="size-[15px]" aria-hidden="true" />
                <span>Report Preview</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    className="gap-1.5"
                    disabled={reportExport.open}
                  >
                    <Download className="size-[15px]" aria-hidden="true" />
                    <span>Export Report</span>
                    <ChevronDown
                      className="size-3.5 opacity-80"
                      aria-hidden="true"
                    />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => void reportExport.start("report", [active])}
                  >
                    Full Report PNG
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      void reportExport.start("creative", [active])
                    }
                  >
                    Email Creative PNG
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      void reportExport.start("statistics", [active])
                    }
                  >
                    Statistics Table PNG
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => void reportExport.start("pptx", [active])}
                  >
                    PowerPoint Slide
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-border bg-border xl:grid-cols-4">
          {kpis.map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.label}
                className="flex min-w-0 flex-col justify-between gap-2 bg-card p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {kpi.label}
                  </span>
                  <Icon
                    className="size-4 shrink-0 text-muted-foreground/75"
                    aria-hidden="true"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-kpi wrap-anywhere font-semibold leading-none tracking-tight text-foreground tabular-nums">
                    {kpi.value}
                  </p>
                  <p className="text-support font-normal text-muted-foreground tabular-nums">
                    {kpi.supporting}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,48fr)_minmax(0,52fr)]">
          <CreativePreview
            key={`${scope}:${active.id}`}
            scope={scope}
            id={active.id}
          />
          <CampaignDetails campaign={active} />
        </div>
      </section>
    );
  }

  const rangeStart = campaigns.length ? (safePage - 1) * PAGE_SIZE + 1 : 0;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, campaigns.length);

  return (
    <div className="space-y-5">
      {reportExport.dialog}
      {toastBanner}

      <ReportPageHeader
        title="Campaigns"
        subtitle={
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Last sync:{" "}
              {status?.lastSyncAt
                ? formatStatsRetrievedAt(status.lastSyncAt)
                : "Never"}
            </span>
          </span>
        }
        actions={
          <>
            {query.data?.campaigns.length ? (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={preparing || Boolean(busy)}
                onClick={() => void preparePreviews()}
              >
                <Images className="size-[15px]" aria-hidden="true" />
                <span>
                  {preparing
                    ? "Loading Previews…"
                    : previewFailed
                      ? "Retry Previews"
                      : "Load Previews"}
                </span>
              </Button>
            ) : null}
            {canSync && status && hasKeys ? (
              <Button
                size="sm"
                className="gap-1.5"
                disabled={Boolean(
                  busy ||
                  reportExport.open ||
                  status.syncing ||
                  !status.encryptionReady,
                )}
                onClick={() =>
                  void run({
                    action: "sync",
                    period: allMonths ? undefined : period,
                  })
                }
              >
                <RefreshCw
                  className={cn(
                    "size-[15px]",
                    busy === "sync" && "animate-spin",
                  )}
                  aria-hidden="true"
                />
                <span>{busy === "sync" ? "Syncing…" : "Sync Now"}</span>
              </Button>
            ) : null}
          </>
        }
      />

      <MailjetSyncProgressView
        state={sync}
        status={status}
        reconnect={() => void reconnect()}
      />

      {status && !status.encryptionReady ? (
        <SectionMessage tone="warning">A server encryption key is required to sync Mailjet.</SectionMessage>
      ) : null}
      {error || query.error ? (
        <SectionMessage tone="danger" role="alert">
          {error || query.error?.message}
          {query.error ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          ) : null}
        </SectionMessage>
      ) : null}
      {message ? (
        <SectionMessage tone="success" role="status">{message}</SectionMessage>
      ) : null}

      <Card className="min-w-0 overflow-hidden">
        {/* Integrated Filter & Selection Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="w-full sm:w-64">
              <SearchInput
                aria-label="Search campaigns"
                value={search}
                maxLength={200}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Search campaigns…"
              />
            </div>

            <ReportMonthPicker
              period={period}
              allMonths={allMonths}
              allowAllMonths
              onSelectPeriod={(nextPeriod) => {
                setPeriod(nextPeriod);
                setAllMonths(false);
                setSelectedIds(new Set());
                setPage(1);
              }}
              onSelectAllMonths={() => {
                setAllMonths(true);
                setSelectedIds(new Set());
                setPage(1);
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selection.length > 0 ? (
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-foreground tabular-nums">
                  {numbers.format(selection.length)} selected
                </span>
                <span className="text-border" aria-hidden="true">
                  |
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-7 rounded-[6px] px-2 text-xs font-medium"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear
                </Button>
                <Button
                  size="xs"
                  className="h-7 gap-1.5 rounded-[6px] px-2.5 text-xs font-medium"
                  disabled={reportExport.open}
                  onClick={() => void reportExport.start("batch", selection)}
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  <span>Export Selected</span>
                </Button>
              </div>
            ) : (
              <span className="text-xs text-muted-foreground tabular-nums">
                {numbers.format(campaigns.length)}{" "}
                {campaigns.length === 1 ? "campaign" : "campaigns"}
              </span>
            )}
          </div>
        </div>

        {campaigns.length ? (
          <>
            <TableViewport label="Campaign table scroll area">
              <DataTable caption="Mailjet campaigns" className="min-w-[46rem]">
                <thead>
                  <tr className="h-row border-b border-border bg-table-heading text-support font-medium text-text-secondary">
                    <th scope="col" className="w-10 px-3 text-center">
                      <input
                        type="checkbox"
                        className="size-4 align-middle"
                        aria-label="Select All filtered campaigns"
                        checked={allFiltered}
                        onChange={(event) =>
                          selectCampaigns(
                            campaigns.map(({ id }) => id),
                            event.target.checked,
                          )
                        }
                      />
                    </th>
                    {columns.map((column, index) => (
                      <th
                        key={column}
                        scope="col"
                        className={cn(
                          "px-3 font-medium",
                          index < 2 ? "text-left" : "text-right",
                        )}
                      >
                        {column}
                      </th>
                    ))}
                    <th scope="col" className="w-8 pr-3">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {paginatedCampaigns.map((campaign) => {
                    const isChecked = selectedIds.has(campaign.id);
                    const compactDate = formatCompactPublishDate(
                      campaign.sentAt,
                      includeYearInDate,
                    );
                    return (
                      <tr
                        key={campaign.id}
                        onClick={() => openCampaign(campaign.id)}
                        className={cn(
                          "group h-row cursor-pointer transition-colors duration-(--motion-control)",
                          isChecked
                            ? "bg-selected-surface hover:bg-hover-surface"
                            : "hover:bg-table-row-hover",
                        )}
                      >
                        <td
                          className="px-3 text-center"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            className="size-4 align-middle"
                            aria-label={`Select ${title(campaign)}`}
                            checked={isChecked}
                            onChange={(event) =>
                              selectCampaigns(
                                [campaign.id],
                                event.target.checked,
                              )
                            }
                          />
                        </td>
                        <th
                          scope="row"
                          className="min-w-52 px-3 py-2 text-left font-medium text-foreground"
                        >
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              openCampaign(campaign.id);
                            }}
                            className="block w-full text-left wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring cursor-pointer"
                          >
                            {title(campaign)}
                          </button>
                        </th>
                        <td
                          className="whitespace-nowrap px-3 py-2 text-muted-foreground tabular-nums"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span
                                className="cursor-pointer"
                                onClick={() => openCampaign(campaign.id)}
                              >
                                {compactDate.short}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{compactDate.full}</TooltipContent>
                          </Tooltip>
                        </td>
                        {[
                          campaign.metrics.total,
                          campaign.metrics.sent,
                          campaign.metrics.opened,
                          campaign.metrics.clicked,
                        ].map((value, index) => (
                          <td
                            key={columns[index + 2]}
                            className="px-3 py-2 text-right tabular-nums text-foreground"
                          >
                            {countLabel(value)}
                          </td>
                        ))}
                        <td className="w-8 pr-3 text-right">
                          <ChevronRight
                            className="inline-block size-3.5 text-muted-foreground/50 transition-colors duration-150 group-hover:text-foreground"
                            aria-hidden="true"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            </TableViewport>
            <nav aria-label="Campaign pagination" className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-support text-muted-foreground tabular-nums">
              <span>
                Showing {numbers.format(rangeStart)}–{numbers.format(rangeEnd)}{" "}
                of {numbers.format(campaigns.length)}{" "}
                {campaigns.length === 1 ? "campaign" : "campaigns"}
              </span>
              {totalPages > 1 ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    className="h-7 px-2 text-xs"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <span className="px-1.5">
                    Page {safePage} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    className="h-7 px-2 text-xs"
                    disabled={safePage >= totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(totalPages, p + 1))
                    }
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </nav>
          </>
        ) : query.isPending ? (
          <div role="status" aria-label="Loading campaigns" className="space-y-2 p-4">
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-9 w-full rounded-md bg-muted/60 motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : query.error ? (
          <ReportEmptyState
            icon={AlertCircle}
            title="Unable to load campaigns"
            description={query.error.message}
            action={
              <Button
                variant="outline"
                size="sm"
                className="min-h-control-compact rounded-control px-3 text-xs"
                onClick={() => void query.refetch()}
              >
                Retry
              </Button>
            }
          />
        ) : search.trim() ? (
          <ReportEmptyState
            icon={Search}
            title="No matching campaigns"
            description={`No campaigns match "${search.trim()}".`}
            action={
              <Button
                variant="outline"
                size="sm"
                className="min-h-control-compact rounded-control px-3 text-xs"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
              >
                Clear search
              </Button>
            }
          />
        ) : (
          <ReportEmptyState
            icon={Mail}
            title="No campaigns for this period"
            description="Select another reporting month or synchronize campaigns from Mailjet."
            action={
              !allMonths ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-control-compact rounded-control px-3 text-xs"
                  onClick={() => {
                    setAllMonths(true);
                    setSelectedIds(new Set());
                    setPage(1);
                  }}
                >
                  View All Months
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>
    </div>
  );
}

function CampaignDetails({ campaign }: { campaign: SavedMailjetCampaign }) {
  const sender = [campaign.senderName, campaign.senderEmail]
    .filter(Boolean)
    .join(" · ");
  const metadata = [
    { label: "Campaign ID", value: campaign.id },
    ...(sender ? [{ label: "Sender", value: sender }] : []),
  ];

  return (
    <Card className="min-w-0">
      <CardHeader className="min-h-12 px-4 py-2">
        <CardTitle className="text-sm font-semibold">Campaign Statistics</CardTitle>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Campaign information"
                >
                  <Info className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Campaign information</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-72 p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Campaign Information
            </p>
            <dl className="space-y-1.5 text-xs">
              {metadata.map((item) => (
                <div
                  key={item.label}
                  className="flex items-start justify-between gap-3"
                >
                  <dt className="shrink-0 text-muted-foreground">
                    {item.label}
                  </dt>
                  <dd className="text-right font-medium text-foreground wrap-anywhere tabular-nums">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </DropdownMenuContent>
        </DropdownMenu>
      </CardHeader>
      <CardContent className="space-y-3 p-4">
        <DataTable caption="Campaign statistics">
          <thead>
            <tr className="border-b border-border text-support text-text-secondary">
              <th scope="col" className="py-2 pr-2 text-left font-medium">
                Metric
              </th>
              <th scope="col" className="py-2 px-2 text-right font-medium">
                Count
              </th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">
                Rate
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {mailjetReportMetrics(campaign.metrics).map(
              ({ label, count, rate }, index) => (
                <tr
                  key={label}
                  className={cn(
                    "h-9 transition-colors duration-150 hover:bg-muted/35",
                    index === 0 && "bg-primary-subtle font-medium",
                  )}
                >
                  <th
                    scope="row"
                    className={cn(
                      "py-1.5 pr-2 text-left",
                      index === 0 ? "font-medium" : "font-normal",
                    )}
                  >
                    {label}
                  </th>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {countLabel(count)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {rate === null ? "—" : percentages.format(rate)}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </DataTable>
        <div className="space-y-1 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
          <p className="leading-relaxed">
            Opens and clicks count messages. A dash indicates unavailable data,
            a zero denominator, or a metric without a rate.
          </p>
          <p className="font-medium tabular-nums">
            Statistics retrieved: {formatStatsRetrievedAt(campaign.statsRetrievedAt)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
