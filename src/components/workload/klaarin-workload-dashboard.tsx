"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer,
  Tooltip as RechartsTooltip, XAxis, YAxis,
} from "recharts";
import { ArrowDownUp, ChevronLeft, ChevronRight, Info, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionMessage } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import { DataTable, TableViewport } from "@/components/ui/table";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { invalidateWorkspaceDependentQueries } from "@/lib/query/cache-invalidation";
import {
  progressBadgeVariant,
  type WorkloadDashboardResponse,
  type WorkloadMemberRow,
  type WorkloadViewMode,
} from "@/features/klaarin/workload-dashboard-model";
import { getJakartaDateString } from "@/lib/calculations/klaarin-workload";
import { formatTimestampJakarta, getDaysInMonth, pad2 } from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";

const MemberDrilldownDrawer = dynamic(
  () => import("./member-drilldown-drawer").then((m) => m.MemberDrilldownDrawer),
  { ssr: false },
);

type SortKey = "actualUtil" | "estimatedAlloc" | "remainingTarget" | "taskCount" | "name";

function ProgressBar({
  pct,
  status,
  label,
}: {
  pct: number | null;
  status: WorkloadMemberRow["progressStatus"];
  label: string;
}) {
  const width = pct === null ? 0 : Math.min(100, Math.max(0, pct));
  const fillClass =
    pct !== null && pct > 100
      ? "bg-red-600"
      : status === "Target Achieved"
        ? "bg-emerald-600"
        : status === "On Track"
          ? "bg-blue-600"
          : status === "Behind Target Pace"
            ? "bg-amber-500"
            : "bg-muted-foreground/30";

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct === null ? 0 : Math.round(pct)}
      className="relative h-2.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className={cn("h-full rounded-full transition-[width] duration-200", fillClass)} style={{ width: `${width}%` }} />
      <span
        aria-hidden="true"
        title="70% monthly target"
        className="pointer-events-none absolute inset-y-0 left-[70%] w-px bg-foreground/45"
      />
    </div>
  );
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function shiftMonth(isoDate: string, deltaMonths: number): { from: string; to: string } {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const targetYear = dt.getUTCFullYear();
  const targetMonth = dt.getUTCMonth() + 1;
  return {
    from: `${targetYear}-${pad2(targetMonth)}-01`,
    to: `${targetYear}-${pad2(targetMonth)}-${pad2(getDaysInMonth(targetYear, targetMonth))}`,
  };
}

export function KlaarinWorkloadDashboard() {
  const queryClient = useQueryClient();
  const { effectiveRole } = useAuthSession();
  const { dataset, updateSettings, ensureWorkspace } = useReportingStore();
  const isAdmin = effectiveRole === "administrator";
  const todayWib = getJakartaDateString();
  const initMonth = shiftMonth(todayWib, 0);

  const [mode, setMode] = useState<WorkloadViewMode>("monthly");
  const [from, setFrom] = useState(initMonth.from);
  const [to, setTo] = useState(initMonth.to);
  const [weekBucket, setWeekBucket] = useState<number>(() => {
    const day = Number(todayWib.slice(8, 10));
    return day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4;
  });
  const [teamId, setTeamId] = useState<string>("");
  const [memberId, setMemberId] = useState<string>("");
  const [project, setProject] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("actualUtil");
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [drilldownUserId, setDrilldownUserId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const queryKey = ["workload-dashboard", mode, from, to, weekBucket, teamId, memberId, project];
  const query = useQuery({
    queryKey,
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<WorkloadDashboardResponse> => {
      const params = new URLSearchParams({ mode, from, to, project });
      if (mode === "weekly") params.set("week", String(weekBucket));
      if (teamId) params.set("teamId", teamId);
      if (memberId) params.set("memberId", memberId);
      const res = await fetch(`/api/workload/dashboard?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Failed to load Klaarin workload metrics.");
      return body;
    },
  });

  const activeTargetPct = query.data?.targetConfig.monthlyTargetPct ?? dataset.settings.workingCapacity.monthlyTargetPct ?? 70;

  const drilldownQuery = useQuery({
    queryKey: ["workload-dashboard-drilldown", drilldownUserId, mode, from, to, weekBucket, teamId, project],
    enabled: Boolean(drilldownUserId),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<WorkloadDashboardResponse> => {
      const params = new URLSearchParams({ mode, from, to, project, memberId: drilldownUserId! });
      if (mode === "weekly") params.set("week", String(weekBucket));
      if (teamId) params.set("teamId", teamId);
      const res = await fetch(`/api/workload/dashboard?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Failed to load member breakdown.");
      return body;
    },
  });

  const data = query.data;

  function selectMode(nextMode: WorkloadViewMode) {
    setMode(nextMode);
    if (nextMode === "daily") {
      setFrom(todayWib);
      setTo(todayWib);
    } else if (nextMode === "weekly") {
      const day = Number(todayWib.slice(8, 10));
      setWeekBucket(day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4);
      setFrom(initMonth.from);
      setTo(initMonth.to);
    } else if (nextMode === "monthly") {
      const m = shiftMonth(from, 0);
      setFrom(m.from);
      setTo(m.to);
    }
  }

  function stepPeriod(direction: -1 | 1) {
    if (mode === "daily") {
      const next = shiftIsoDate(from, direction);
      setFrom(next);
      setTo(next);
    } else if (mode === "weekly") {
      const nextWeek = weekBucket + direction;
      if (nextWeek >= 1 && nextWeek <= 4) {
        setWeekBucket(nextWeek);
      } else {
        const nextM = shiftMonth(from, direction);
        setFrom(nextM.from);
        setTo(nextM.to);
        setWeekBucket(direction > 0 ? 1 : 4);
      }
    } else {
      const nextM = shiftMonth(from, direction);
      setFrom(nextM.from);
      setTo(nextM.to);
    }
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(key === "name");
    }
  }

  const sortedMembers = useMemo(() => {
    const list = [...(data?.members ?? [])];
    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = a.displayName.localeCompare(b.displayName);
          break;
        case "taskCount":
          cmp = a.assignedTaskCount - b.assignedTaskCount;
          break;
        case "estimatedAlloc":
          cmp = (a.estimatedAllocationPct ?? -1) - (b.estimatedAllocationPct ?? -1);
          break;
        case "remainingTarget":
          cmp = (a.remainingHoursToTarget ?? -1) - (b.remainingHoursToTarget ?? -1);
          break;
        case "actualUtil":
        default:
          cmp = (a.actualPeriodUtilizationPct ?? -1) - (b.actualPeriodUtilizationPct ?? -1);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [data?.members, sortKey, sortAsc]);

  const comparisonChartData = useMemo(
    () =>
      sortedMembers.map((m) => ({
        name: m.displayName.split(" ")[0] ?? m.displayName,
        Actual: m.actualPeriodHours ?? 0,
        Estimated: m.estimatedAssignedHours ?? 0,
      })),
    [sortedMembers],
  );

  async function triggerManualWorkloadRefresh() {
    if (!isAdmin) {
      await queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] });
      return;
    }
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const targetPeriodFrom = data?.period.monthFrom ?? initMonth.from;
      const targetPeriodTo = data?.period.monthTo ?? initMonth.to;
      const res = await fetch("/api/workspace/klaarin/workload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync_workload",
          mode: "monthly",
          periodFrom: targetPeriodFrom,
          periodTo: targetPeriodTo,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw Error(body?.error ?? "Klaarin workload refresh failed.");
      setSyncFeedback("Native workload snapshot refreshed. Re-sync Time Logs in Integration Center to pull new entries.");
      await queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] });
    } catch (error) {
      setSyncFeedback(error instanceof Error ? error.message : "Could not refresh workload.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleTargetChange(val: number) {
    if (!isAdmin || Number.isNaN(val) || val < 10 || val > 100) return;
    await ensureWorkspace?.();
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        monthlyTargetPct: val,
      },
    }));
    await invalidateWorkspaceDependentQueries(queryClient);
  }

  return (
    <div className="space-y-4">
      {/* Freshness & Prerequisite Strip */}
      <div className="ff-toolbar text-table">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant={data?.freshness.klaarinConnected ? "success" : "warning"}>
            {data?.freshness.klaarinConnected ? "Klaarin Connected" : "Connection Check Required"}
          </Badge>
          <span className="text-muted-foreground">
            Klaarin Time synced: {data?.freshness.lastTimeSyncAt ? formatTimestampJakarta(data.freshness.lastTimeSyncAt) : "Not synced"}
            {" · "}
            Teams synced: {data?.freshness.lastTeamSyncAt ? formatTimestampJakarta(data.freshness.lastTeamSyncAt) : "Not synced"}
            {" · "}
            Cutoff: {data?.period.cutoffDate ?? "None"} WIB
          </span>
          {data?.summary ? (
            <span className="font-medium tabular-nums">
              Coverage: {data.summary.dataCoveragePct.toFixed(0)}% ({data.summary.eligibleMembersCount}/{data.summary.totalMembers} members)
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] })}
            disabled={query.isFetching}
          >
            <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", query.isFetching && "animate-spin")} aria-hidden="true" />
            Reload View
          </Button>
          {isAdmin ? (
            <Button size="sm" variant="outline" loading={syncing} onClick={() => void triggerManualWorkloadRefresh()}>
              Sync Workload
            </Button>
          ) : null}
          <Link href="/integration?tab=workload" className="text-xs font-medium text-muted-foreground hover:text-foreground underline-offset-2 hover:underline">
            Integration Center
          </Link>
        </div>
      </div>

      {query.error ? (
        <SectionMessage tone="warning" role="status" className="[&>div:last-child]:flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{query.error instanceof Error ? query.error.message : "Could not load synchronized workload metrics."}</span>
            <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {syncFeedback ? <SectionMessage tone="info" role="status">{syncFeedback}</SectionMessage> : null}

      {(data?.freshness.staleReason || data?.freshness.coverageNotice || data?.period.weekBoundaryNote) ? (
        <SectionMessage tone={data?.freshness.staleReason ? "warning" : "info"} role="status" className="[&>div:last-child]:flex-1">
          <div className="space-y-1 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {data?.freshness.staleReason ?? data?.freshness.coverageNotice ?? data?.period.weekBoundaryNote}
              </span>
              {isAdmin && data?.freshness.staleReason ? (
                <Link href="/integration?tab=workload" className="shrink-0 font-medium underline underline-offset-2 hover:text-foreground">
                  Open Teams &amp; Workload Sync
                </Link>
              ) : null}
            </div>
            {((data?.freshness.staleReason ? 1 : 0) + (data?.freshness.coverageNotice ? 1 : 0) + (data?.period.weekBoundaryNote ? 1 : 0)) > 1 ? (
              <details className="text-support text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground">
                  Coverage &amp; week boundary notes ({(data?.freshness.staleReason ? 1 : 0) + (data?.freshness.coverageNotice ? 1 : 0) + (data?.period.weekBoundaryNote ? 1 : 0) - 1})
                </summary>
                <ul className="mt-1 space-y-1">
                  {data?.freshness.staleReason && data?.freshness.coverageNotice ? <li>{data.freshness.coverageNotice}</li> : null}
                  {data?.period.weekBoundaryNote && (data?.freshness.staleReason || data?.freshness.coverageNotice) ? <li>{data.period.weekBoundaryNote}</li> : null}
                </ul>
              </details>
            ) : null}
          </div>
        </SectionMessage>
      ) : null}

      {/* Period & Filter Controls */}
      <div className="ff-toolbar text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div role="group" aria-label="Reporting period granularity" className="inline-flex rounded-control border border-border bg-muted/40 p-0.5">
            {(["daily", "weekly", "monthly", "custom"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => selectMode(item)}
                className={cn(
                  "rounded-control px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer",
                  mode === item ? "bg-selected-surface text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item}
              </button>
            ))}
          </div>

          {mode !== "custom" ? (
            <div className="flex items-center gap-1">
              <Button size="icon-sm" variant="outline" aria-label="Previous period" onClick={() => stepPeriod(-1)}>
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="min-w-28 px-2 text-center font-medium tabular-nums">
                {data?.period.label ?? (mode === "weekly" ? `W${weekBucket}` : from.slice(0, 7))}
              </span>
              <Button size="icon-sm" variant="outline" aria-label="Next period" onClick={() => stepPeriod(1)}>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => selectMode(mode)}>
                Current
              </Button>
            </div>
          ) : null}

          {mode === "daily" ? (
            <Input
              aria-label="Daily reporting date"
              type="date"
              className="h-8 w-36 text-xs"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setTo(e.target.value);
              }}
            />
          ) : mode === "custom" ? (
            <div className="flex items-center gap-1.5">
              <Input aria-label="Custom start date" type="date" className="h-8 w-36 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
              <span>to</span>
              <Input aria-label="Custom end date" type="date" className="h-8 w-36 text-xs" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect aria-label="Filter by team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Selected Teams (IT Default)</option>
            {(data?.options.teams ?? []).map((t) => (
              <option key={t.id} value={String(t.id)}>{t.name}{t.isSelected ? " ★" : ""}</option>
            ))}
          </NativeSelect>

          <NativeSelect aria-label="Filter by member" value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">All Team Members</option>
            {(data?.options.members ?? []).map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </NativeSelect>

          <NativeSelect aria-label="Filter by project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="all">All Projects (Workspace-wide)</option>
            {(data?.options.projects ?? []).some((p) => p.isMapped) ? (
              <optgroup label="Mapped Projects">
                {(data?.options.projects ?? []).filter((p) => p.isMapped).map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </optgroup>
            ) : null}
            {(data?.options.projects ?? []).some((p) => !p.isMapped) ? (
              <optgroup label="Unmapped / External">
                {(data?.options.projects ?? []).filter((p) => !p.isMapped).map((p) => (
                  <option key={p.key} value={p.key}>{p.label} (Unmapped)</option>
                ))}
              </optgroup>
            ) : null}
          </NativeSelect>

          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            Target
            <Input
              aria-label="Monthly utilization target percentage"
              type="number"
              min={10}
              max={100}
              step={5}
              disabled={!isAdmin}
              className="h-8 w-16 text-right tabular-nums"
              value={activeTargetPct}
              onChange={(e) => handleTargetChange(Number(e.target.value))}
            />
            %
          </label>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-lg border border-status-info-border bg-status-info-surface/35 p-3">
          <div className="text-support font-medium text-status-info-foreground">Team Members</div>
          <div className="mt-1 text-lg font-semibold tabular-nums">{data?.summary.totalMembers ?? "—"}</div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {data?.targetConfig.workingHoursPerDay ? `${data.targetConfig.workingHoursPerDay}h/day Klaarin cal.` : "Calendar pending"}
          </div>
        </div>
        <div
          className={cn(
            "rounded-lg border p-3",
            data?.summary.totalActualPeriodHours !== null && data?.summary.totalActualPeriodHours !== undefined
              ? "border-status-teal-border bg-status-teal-surface/35"
              : "border-border bg-surface",
          )}
          title="Actual hours = finalized non-running Klaarin time entries in Asia/Jakarta"
        >
          <div className="flex items-center gap-1 text-support font-medium text-status-teal-foreground">
            Actual Logged Hours <Info className="h-3 w-3" aria-hidden="true" />
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {data?.summary.totalActualPeriodHours !== null && data?.summary.totalActualPeriodHours !== undefined
              ? `${data.summary.totalActualPeriodHours.toFixed(1)}h`
              : "Data Unavailable"}
          </div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {data?.summary.runningTimerCount ? `${data.summary.runningTimerCount} running excluded` : "Finalized entries only"}
          </div>
        </div>
        <div
          className={cn(
            "rounded-lg border p-3",
            data?.summary.teamActualUtilizationPct !== null &&
              data?.summary.teamActualUtilizationPct !== undefined &&
              data.summary.teamActualUtilizationPct >= activeTargetPct
              ? "border-status-success-border bg-status-success-surface/35"
              : "border-border bg-surface",
          )}
          title="Total eligible logged hours / total eligible effective capacity × 100"
        >
          <div className="flex items-center gap-1 text-support font-medium text-muted-foreground">
            {data?.filters.isProjectFiltered ? "Project Contribution" : "Team Utilization"}
            <Info className="h-3 w-3" aria-hidden="true" />
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {data?.summary.totalEffectiveCapacityHours === 0
              ? "Not Applicable"
              : data?.summary.teamActualUtilizationPct !== null && data?.summary.teamActualUtilizationPct !== undefined
                ? `${data.summary.teamActualUtilizationPct.toFixed(1)}%`
                : "Data Unavailable"}
          </div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            Cap: {data?.summary.totalEffectiveCapacityHours !== null && data?.summary.totalEffectiveCapacityHours !== undefined
              ? `${data.summary.totalEffectiveCapacityHours.toFixed(1)}h`
              : "—"}
          </div>
        </div>
        <div className="rounded-lg border border-status-discovery-border bg-status-discovery-surface/30 p-3" title="Estimated effort on overlapping synchronized tasks (never summed into actual hours)">
          <div className="text-support font-medium text-status-discovery-foreground">Estimated Allocated</div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {data?.summary.totalEstimatedAssignedHours !== null && data?.summary.totalEstimatedAssignedHours !== undefined
              ? `${data.summary.totalEstimatedAssignedHours.toFixed(1)}h`
              : "Unestimated"}
          </div>
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {data?.summary.unestimatedTaskCount ?? 0} unestimated tasks
          </div>
        </div>
        <div className="rounded-lg border border-status-success-border bg-status-success-surface/35 p-3">
          <div className="text-support font-medium text-status-success-foreground">Achieved / On Track</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-status-success-foreground">
            {data ? `${data.summary.targetAchievedCount} / ${data.summary.onTrackCount}` : "—"}
          </div>
          <div className="text-[10px] text-muted-foreground">Monthly target ≥ {activeTargetPct}%</div>
        </div>
        <div
          className={cn(
            "rounded-lg border p-3",
            data && data.summary.behindTargetCount > 0
              ? "border-status-warning-border bg-status-warning-surface/35"
              : "border-border bg-surface",
          )}
        >
          <div
            className={cn(
              "text-support font-medium",
              data && data.summary.behindTargetCount > 0
                ? "text-status-warning-foreground"
                : "text-muted-foreground",
            )}
          >
            Behind Pace / Missing
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums">
            {data ? `${data.summary.behindTargetCount} / ${data.summary.dataUnavailableCount}` : "—"}
          </div>
          <div className="text-[10px] text-muted-foreground">Pace alert vs. missing logs</div>
        </div>
      </section>

      {/* Member Workload Table */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              Team Workload &amp; Monthly Target ({activeTargetPct}%)
              {data?.filters.isProjectFiltered ? ` — ${data.filters.projectLabel}` : ""}
            </CardTitle>
            <p className="text-support text-muted-foreground">
              Click any member to inspect daily Asia/Jakarta working hours, project contributions, and task breakdown.
            </p>
          </div>
          <Badge variant="neutral">{data?.period.label ?? from}</Badge>
        </CardHeader>
        <TableViewport label="Synchronized Klaarin team workload table">
          <DataTable caption="Klaarin operational team workload and monthly target attainment" className="min-w-[64rem]">
            <thead>
              <tr className="h-row border-b border-border bg-table-header text-table font-medium text-text-secondary">
                <th scope="col" className="px-3 py-2 text-left">
                  <button type="button" onClick={() => toggleSort("name")} className="inline-flex items-center gap-1 cursor-pointer">
                    Member <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-left">Team / Role</th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("taskCount")} className="inline-flex items-center gap-1 cursor-pointer">
                    Tasks <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("estimatedAlloc")} className="inline-flex items-center gap-1 cursor-pointer">
                    Estimated <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">Actual Hrs</th>
                <th scope="col" className="px-3 py-2 text-right">Capacity</th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("actualUtil")} className="inline-flex items-center gap-1 cursor-pointer">
                    {data?.filters.isProjectFiltered ? "Proj. Share %" : "Actual Util. %"} <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="min-w-40 px-3 py-2 text-left">Monthly Target ({activeTargetPct}%)</th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button type="button" onClick={() => toggleSort("remainingTarget")} className="inline-flex items-center gap-1 cursor-pointer">
                    Rem. Target <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-left">Progress &amp; Indicators</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {sortedMembers.map((row) => (
                <tr key={row.externalUserId} className="h-row transition-colors hover:bg-table-row-hover">
                  <td className="px-3 py-2 font-medium text-foreground whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setDrilldownUserId(row.externalUserId)}
                      className="cursor-pointer rounded text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {row.displayName}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    <div className="truncate max-w-44">{row.teamNames.join(", ") || "—"}</div>
                    <div className="text-support">{row.workspaceRole ?? "member"}</div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div>{row.assignedTaskCount}</div>
                    {row.unestimatedTaskCount > 0 ? (
                      <div className="text-[10px] text-muted-foreground">{row.unestimatedTaskCount} unest.</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {row.estimatedAssignedHours !== null ? `${row.estimatedAssignedHours.toFixed(1)}h` : "Unestimated"}
                    {row.estimatedAllocationPct !== null ? (
                      <div className="text-[10px] text-muted-foreground">{row.estimatedAllocationPct.toFixed(0)}%</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">
                    {row.actualPeriodHours !== null ? `${row.actualPeriodHours.toFixed(1)}h` : "Data Unavailable"}
                    {row.runningTimerCount > 0 ? (
                      <div className="text-[10px] font-normal text-muted-foreground">+{row.runningTimerCount} active</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right text-muted-foreground">
                    <div>{row.effectivePeriodCapacityHours !== null ? `${row.effectivePeriodCapacityHours.toFixed(1)}h` : "—"}</div>
                    {mode !== "monthly" && row.fullMonthCapacityHours !== null ? (
                      <div className="text-[10px]">Mo: {row.fullMonthCapacityHours.toFixed(0)}h</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {row.effectivePeriodCapacityHours === 0
                      ? "Not Applicable"
                      : row.actualPeriodUtilizationPct !== null
                        ? `${row.actualPeriodUtilizationPct.toFixed(1)}%`
                        : "Data Unavailable"}
                  </td>
                  <td className="px-3 py-2">
                    <div className="space-y-1">
                      <ProgressBar
                        pct={row.fullMonthUtilizationPct}
                        status={row.progressStatus}
                        label={`${row.displayName} monthly utilization`}
                      />
                      <div className="flex justify-between gap-2 text-[10px] text-muted-foreground">
                        <span>
                          {row.actualMonthHours !== null && row.fullMonthTargetHours !== null
                            ? `${row.actualMonthHours.toFixed(1)} / ${row.fullMonthTargetHours.toFixed(1)}h`
                            : "—"}
                        </span>
                        <span>
                          MTD {row.monthToDateUtilizationPct !== null ? `${row.monthToDateUtilizationPct.toFixed(0)}%` : "—"}
                          {row.expectedHoursThroughElapsed !== null ? ` (Exp ${row.expectedHoursThroughElapsed.toFixed(1)}h)` : ""}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div>{row.remainingHoursToTarget !== null ? `${row.remainingHoursToTarget.toFixed(1)}h` : "—"}</div>
                    {row.remainingMonthCapacityHours !== null ? (
                      <div className="text-[10px] text-muted-foreground">Rem cap {row.remainingMonthCapacityHours.toFixed(0)}h</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant={progressBadgeVariant(row.progressStatus)}>{row.progressStatus}</Badge>
                      {row.risks.highActualUtilization ? (
                        <Badge variant="warning" title="Actual utilization exceeds 100% of effective capacity">High Actual &gt;100%</Badge>
                      ) : null}
                      {row.risks.overallocated ? (
                        <Badge variant="error" title="Estimated effort exceeds 100% of effective capacity">Overallocated</Badge>
                      ) : null}
                      {row.risks.underallocated ? (
                        <Badge variant="neutral" title="Estimated assigned workload is below threshold">Underallocated</Badge>
                      ) : null}
                      {row.risks.insufficientRemainingCapacity ? (
                        <Badge variant="warning" title="Remaining target hours exceed remaining effective working hours this month">Insuff. Cap.</Badge>
                      ) : null}
                      {row.risks.missingEstimates ? (
                        <Badge variant="neutral" title="One or more assigned tasks lack time estimates">Missing Est.</Badge>
                      ) : null}
                      {row.risks.missingTimeLogs ? (
                        <Badge variant="neutral" title="Time entries missing or unlogged for assigned work (not an employee idleness judgment)">Missing Logs</Badge>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {query.isPending && !data ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    Loading synchronized team workload metrics…
                  </td>
                </tr>
              ) : query.isError && !data ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-xs text-status-warning-foreground">
                    Could not load team workload data. Review the error notice above or click Retry.
                  </td>
                </tr>
              ) : sortedMembers.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    No synchronized team members found. Sync Klaarin Team Directory &amp; Time Logs in Integration Center to populate operational data.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </DataTable>
        </TableViewport>
      </Card>

      {/* Focused Visualizations */}
      {data && sortedMembers.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Actual Logged vs. Estimated Effort per Member</CardTitle>
                <p className="text-support text-muted-foreground">Strictly separate metrics — estimated effort is never added to actual logged hours.</p>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} />
                    <YAxis unit="h" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                    <RechartsTooltip contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", fontSize: "12px" }} />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="Actual" fill="#0891b2" maxBarSize={28} />
                    <Bar dataKey="Estimated" fill="#8b5cf6" maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Daily Logged-Hour Trend (Asia/Jakarta)</CardTitle>
                <p className="text-support text-muted-foreground">Actual daily team hours compared against daily target pace ({activeTargetPct}%).</p>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data.dailyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} tickLine={false} />
                    <YAxis unit="h" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                    <RechartsTooltip contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", fontSize: "12px" }} />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="actualHours" name="Actual Hours" fill="#0891b2" maxBarSize={24} />
                    <Line type="monotone" dataKey="targetPaceHours" name={`Target Pace (${activeTargetPct}%)`} stroke="#16a34a" dot={false} strokeWidth={1.75} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Monthly Utilization vs. {activeTargetPct}% Target</CardTitle>
                <p className="text-support text-muted-foreground">Full-month actual utilization compared against monthly minimum benchmark.</p>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={sortedMembers.map((m) => ({
                      name: m.displayName.split(" ")[0] ?? m.displayName,
                      Utilization: m.fullMonthUtilizationPct !== null ? Number(m.fullMonthUtilizationPct.toFixed(1)) : 0,
                    }))}
                    margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} />
                    <YAxis unit="%" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                    <RechartsTooltip contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", fontSize: "12px" }} />
                    <ReferenceLine y={activeTargetPct} stroke="#16a34a" strokeDasharray="4 4" />
                    <Bar dataKey="Utilization" fill="#2563eb" maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Project-Level Actual Time Distribution</CardTitle>
                <p className="text-support text-muted-foreground">Synchronized actual hours across mapped and unmapped Klaarin projects.</p>
              </div>
            </CardHeader>
            <CardContent>
              {data.projectDistribution.length > 0 ? (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={data.projectDistribution.slice(0, 8).map((p) => ({
                        name: p.projectName.length > 22 ? `${p.projectName.slice(0, 21)}…` : p.projectName,
                        Actual: Number(p.actualHours.toFixed(2)),
                      }))}
                      margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--border)" />
                      <XAxis type="number" unit="h" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                      <YAxis type="category" dataKey="name" width={128} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                      <RechartsTooltip contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", fontSize: "12px" }} />
                      <Bar dataKey="Actual" fill="#525252" maxBarSize={20} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-8 text-center text-xs text-muted-foreground">No project time distribution recorded for this period.</p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {drilldownUserId ? (
        <MemberDrilldownDrawer
          open
          drilldown={
            drilldownQuery.data?.drilldown?.member.externalUserId === drilldownUserId
              ? drilldownQuery.data.drilldown
              : null
          }
          loading={drilldownQuery.isFetching}
          error={drilldownQuery.error instanceof Error ? drilldownQuery.error.message : null}
          periodLabel={data?.period.label ?? ""}
          monthlyTargetPct={activeTargetPct}
          isProjectFiltered={Boolean(data?.filters.isProjectFiltered)}
          onRetry={() => void drilldownQuery.refetch()}
          onClose={() => setDrilldownUserId(null)}
        />
      ) : null}
    </div>
  );
}
