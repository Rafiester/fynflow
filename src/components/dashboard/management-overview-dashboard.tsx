"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/controls";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import { DataTable, TableViewport } from "@/components/ui/table";
import { useAuthSession } from "@/hooks/use-auth-context";
import {
  projectHealthVariant,
  type ManagementOverviewResponse,
  type ProjectHealthStatus,
} from "@/features/overview/dashboard-model";
import type { WorkloadViewMode } from "@/features/klaarin/workload-dashboard-model";
import { getJakartaDateString } from "@/lib/calculations/klaarin-workload";
import { formatTimestampJakarta, getDaysInMonth, pad2 } from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";

const ProjectDetailDrawer = dynamic(
  () => import("./project-detail-drawer").then((m) => m.ProjectDetailDrawer),
  { ssr: false },
);

type ProjectSortKey = "health" | "name" | "completion" | "overdue" | "actualHours";
export type DashboardProjectScope = "mapped" | "fynflow" | "all";

function diagnosticHref(category: string, fallbackHref?: string): string {
  switch (category) {
    case "no_approved_mappings":
      return "/integration?tab=projects";
    case "no_team_selected":
    case "migration_missing":
      return "/integration?tab=workload";
    case "sync_required":
      return "/integration?tab=tasks";
    case "missing_oauth_scopes":
      return "/integration?tab=overview";
    default:
      return fallbackHref || "/integration";
  }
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

function freshnessBadge(state: ManagementOverviewResponse["freshness"]["overallState"]) {
  switch (state) {
    case "complete":
      return { label: "Synced", variant: "success" as const };
    case "partial":
      return { label: "Partial Sync", variant: "info" as const };
    case "stale":
      return { label: "Stale (>26h)", variant: "warning" as const };
    case "failed":
      return { label: "Sync Failed", variant: "error" as const };
    case "reauth_required":
      return { label: "Reauth Required", variant: "error" as const };
    case "missing":
    default:
      return { label: "Sync Required", variant: "neutral" as const };
  }
}

export function ManagementOverviewDashboard({
  initialProjectScope = "mapped",
}: {
  initialProjectScope?: DashboardProjectScope;
} = {}) {
  const queryClient = useQueryClient();
  const { effectiveRole } = useAuthSession();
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
  const [projectScope, setProjectScope] = useState<DashboardProjectScope>(initialProjectScope);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [upcomingDays, setUpcomingDays] = useState<number>(7);

  const [syncDetailsOpen, setSyncDetailsOpen] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);

  const [search, setSearch] = useState("");
  const [healthFilter, setHealthFilter] = useState<ProjectHealthStatus | "all">("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<ProjectSortKey>("health");
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<5 | 10 | 20>(5);

  const [queueTab, setQueueTab] = useState<"overdue" | "upcoming" | "review">("overdue");
  const [detailProjectKey, setDetailProjectKey] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["overview-dashboard", mode, from, to, weekBucket, teamId, projectFilter, assigneeId, upcomingDays],
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<ManagementOverviewResponse> => {
      const params = new URLSearchParams({
        mode,
        from,
        to,
        project: projectFilter,
        upcomingDays: String(upcomingDays),
      });
      if (mode === "weekly") params.set("week", String(weekBucket));
      if (teamId) params.set("teamId", teamId);
      if (assigneeId) params.set("assigneeId", assigneeId);
      const res = await fetch(`/api/overview/dashboard?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Failed to load management overview.");
      return body;
    },
  });

  const detailQuery = useQuery({
    queryKey: ["overview-dashboard-detail", detailProjectKey, mode, from, to, weekBucket, teamId, assigneeId, upcomingDays],
    enabled: Boolean(detailProjectKey),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<ManagementOverviewResponse> => {
      const params = new URLSearchParams({
        mode,
        from,
        to,
        project: projectFilter,
        upcomingDays: String(upcomingDays),
        projectDetailId: detailProjectKey!,
      });
      if (mode === "weekly") params.set("week", String(weekBucket));
      if (teamId) params.set("teamId", teamId);
      if (assigneeId) params.set("assigneeId", assigneeId);
      const res = await fetch(`/api/overview/dashboard?${params}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Failed to load project detail.");
      return body;
    },
  });

  const data = query.data;

  function selectMode(next: WorkloadViewMode) {
    setMode(next);
    if (next === "daily") {
      setFrom(todayWib);
      setTo(todayWib);
    } else if (next === "weekly") {
      const day = Number(todayWib.slice(8, 10));
      setWeekBucket(day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4);
      setFrom(initMonth.from);
      setTo(initMonth.to);
    } else if (next === "monthly") {
      const m = shiftMonth(from, 0);
      setFrom(m.from);
      setTo(m.to);
    }
  }

  function stepPeriod(dir: -1 | 1) {
    if (mode === "daily") {
      const next = shiftIsoDate(from, dir);
      setFrom(next);
      setTo(next);
    } else if (mode === "weekly") {
      const nextW = weekBucket + dir;
      if (nextW >= 1 && nextW <= 4) {
        setWeekBucket(nextW);
      } else {
        const nextM = shiftMonth(from, dir);
        setFrom(nextM.from);
        setTo(nextM.to);
        setWeekBucket(dir > 0 ? 1 : 4);
      }
    } else {
      const nextM = shiftMonth(from, dir);
      setFrom(nextM.from);
      setTo(nextM.to);
    }
  }

  function toggleSort(key: ProjectSortKey) {
    setPage(1);
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(key === "name");
    }
  }

  const scopedProjectOptions = useMemo(() => {
    const opts = data?.options.projects ?? [];
    if (projectScope === "mapped") return opts.filter((p) => p.isMapped);
    if (projectScope === "fynflow") return opts.filter((p) => p.isMapped || p.key.startsWith("local:"));
    return opts;
  }, [data?.options.projects, projectScope]);

  const mappedProjectsTotal = useMemo(
    () => (data?.projects ?? []).filter((p) => p.isMapped).length,
    [data?.projects],
  );

  const fynflowProjectsTotal = useMemo(
    () => (data?.projects ?? []).filter((p) => p.isMapped || p.projectId !== null).length,
    [data?.projects],
  );

  const scopedProjects = useMemo(() => {
    const list = data?.projects ?? [];
    if (projectScope === "mapped") return list.filter((p) => p.isMapped);
    if (projectScope === "fynflow") return list.filter((p) => p.isMapped || p.projectId !== null);
    return list;
  }, [data?.projects, projectScope]);

  const projectStatuses = useMemo(
    () => [...new Set(scopedProjects.map((p) => p.nativeProjectStatus))].sort(),
    [scopedProjects],
  );

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const healthRank: Record<ProjectHealthStatus, number> = {
      "At Risk": 0,
      "Needs Attention": 1,
      "On Track": 2,
      "On Hold": 3,
      Completed: 4,
      "Data Unavailable": 5,
    };
    return [...scopedProjects]
      .filter((p) => (healthFilter === "all" ? true : p.health === healthFilter))
      .filter((p) => (statusFilter === "all" ? true : p.nativeProjectStatus === statusFilter))
      .filter(
        (p) =>
          !q ||
          p.projectName.toLowerCase().includes(q) ||
          p.projectCode.toLowerCase().includes(q) ||
          (p.externalProjectName ?? "").toLowerCase().includes(q),
      )
      .sort((a, b) => {
        let cmp = 0;
        switch (sortKey) {
          case "name":
            cmp = a.projectName.localeCompare(b.projectName);
            break;
          case "completion":
            cmp = (a.taskCompletionPct ?? -1) - (b.taskCompletionPct ?? -1);
            break;
          case "overdue":
            cmp = a.overdueTasks - b.overdueTasks;
            break;
          case "actualHours":
            cmp = (a.actualHours ?? -1) - (b.actualHours ?? -1);
            break;
          case "health":
          default:
            cmp = healthRank[a.health] - healthRank[b.health] || b.overdueTasks - a.overdueTasks;
            break;
        }
        return sortAsc ? cmp : -cmp;
      });
  }, [scopedProjects, healthFilter, statusFilter, search, sortKey, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filteredProjects.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedProjects = useMemo(
    () => filteredProjects.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredProjects, safePage, pageSize],
  );

  // Project Health summary derived strictly from scopedProjects (existing classifications)
  const healthDistribution = useMemo(() => {
    const counts = {
      onTrack: 0,
      needsAttention: 0,
      atRisk: 0,
      completed: 0,
      onHold: 0,
      unavailable: 0,
    };
    for (const p of scopedProjects) {
      if (p.health === "On Track") counts.onTrack += 1;
      else if (p.health === "Needs Attention") counts.needsAttention += 1;
      else if (p.health === "At Risk") counts.atRisk += 1;
      else if (p.health === "Completed") counts.completed += 1;
      else if (p.health === "On Hold") counts.onHold += 1;
      else counts.unavailable += 1;
    }
    const evaluatedTotal =
      counts.onTrack + counts.needsAttention + counts.atRisk + counts.completed + counts.onHold;
    return { ...counts, evaluatedTotal, total: scopedProjects.length };
  }, [scopedProjects]);

  const consolidatedDiagnostics = data?.diagnostics ?? [];
  const consolidatedNotes = data?.freshness.coverageNotes ?? [];
  const primaryDiagnostic = consolidatedDiagnostics[0] ?? null;

  const badge = query.isPending && !data
    ? { label: "Loading…", variant: "info" as const }
    : query.isError && !data
      ? { label: "Load Error", variant: "error" as const }
      : freshnessBadge(data?.freshness.overallState ?? "missing");

  const hasCriticalSyncIssue =
    Boolean(query.error) ||
    data?.freshness.overallState === "failed" ||
    data?.freshness.overallState === "reauth_required" ||
    primaryDiagnostic?.severity === "error";

  const kpis = data?.kpis;
  const activeDetail =
    detailProjectKey && detailQuery.data?.projectDetail?.project.projectKey === detailProjectKey
      ? detailQuery.data.projectDetail
      : null;

  const moreFiltersActiveCount =
    (projectScope !== initialProjectScope ? 1 : 0) + (upcomingDays !== 7 ? 1 : 0);

  const tasksSynced = Boolean(data?.freshness.lastTaskSyncAt);
  const timeSynced = Boolean(data?.freshness.lastTimeSyncAt);
  const hasWorkingHoursData =
    (data?.projectHours ?? []).some((ph) => (ph.actualHours ?? 0) > 0 || (ph.estimatedHours ?? 0) > 0);
  const hasDailyTrendData =
    (data?.dailyTrend ?? []).some((pt) => (pt.actualHours ?? 0) > 0 || (pt.targetPaceHours ?? 0) > 0) &&
    timeSynced;

  const attentionItems = data?.attentionItems ?? [];
  const visibleAttentionItems = showAllAttention ? attentionItems : attentionItems.slice(0, 5);

  const activeQueueItems =
    queueTab === "overdue"
      ? data?.overdueTasks ?? []
      : queueTab === "upcoming"
        ? data?.upcomingDeadlines ?? []
        : data?.reviewBottlenecks ?? [];

  const workloadEstimatedTotal = useMemo(() => {
    const members = data?.workloadMembers ?? [];
    if (members.length === 0) return null;
    let sum = 0;
    let hasAny = false;
    for (const m of members) {
      if (m.estimatedAssignedHours !== null) {
        sum += m.estimatedAssignedHours;
        hasAny = true;
      }
    }
    return hasAny ? sum : null;
  }, [data?.workloadMembers]);

  const lastSuccessfulSyncAt = useMemo(() => {
    const timestamps = [
      data?.freshness.lastTaskSyncAt,
      data?.freshness.lastTimeSyncAt,
      data?.freshness.lastTeamSyncAt,
      data?.freshness.lastWorkloadSyncAt,
    ].filter((t): t is string => Boolean(t));
    if (timestamps.length === 0) return null;
    timestamps.sort();
    return timestamps[timestamps.length - 1] ?? null;
  }, [data?.freshness]);

  return (
    <div className="space-y-4">
      {/* 1. Compact Dashboard Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Dashboard reporting granularity"
            className="inline-flex h-8 items-center rounded-md border border-border bg-muted/40 p-0.5"
          >
            {(["daily", "weekly", "monthly", "custom"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => selectMode(item)}
                className={cn(
                  "h-7 cursor-pointer rounded-[5px] px-2.5 text-xs font-medium capitalize transition-colors",
                  mode === item
                    ? "bg-surface text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item}
              </button>
            ))}
          </div>

          {mode !== "custom" ? (
            <div className="flex items-center gap-1">
              <Button
                size="icon-sm"
                variant="outline"
                className="h-8 w-8"
                aria-label="Previous reporting period"
                onClick={() => stepPeriod(-1)}
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="min-w-24 px-1.5 text-center font-medium tabular-nums">
                {data?.period.label ?? (mode === "weekly" ? `W${weekBucket}` : from.slice(0, 7))}
              </span>
              <Button
                size="icon-sm"
                variant="outline"
                className="h-8 w-8"
                aria-label="Next reporting period"
                onClick={() => stepPeriod(1)}
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 px-2.5 text-xs"
                onClick={() => selectMode(mode)}
              >
                Current
              </Button>
            </div>
          ) : null}

          {mode === "daily" ? (
            <Input
              aria-label="Overview date"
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
              <Input
                aria-label="Overview start date"
                type="date"
                className="h-8 w-36 text-xs"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <span className="text-muted-foreground">–</span>
              <Input
                aria-label="Overview end date"
                type="date"
                className="h-8 w-36 text-xs"
                value={to}
                min={from}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label="Filter dashboard by team"
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            className="h-8 text-xs"
          >
            <option value="">Selected Teams (IT Default)</option>
            {(data?.options.teams ?? []).map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.name}
                {t.isSelected ? " ★" : ""}
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="Filter dashboard by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="h-8 max-w-44 text-xs"
          >
            <option value="all">All Projects</option>
            {scopedProjectOptions.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
                {p.isMapped ? "" : " (Unmapped)"}
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="Filter dashboard by assignee"
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
            className="h-8 max-w-40 text-xs"
          >
            <option value="">All Assignees</option>
            {(data?.options.assignees ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </NativeSelect>

          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 gap-1.5 px-2.5 text-xs">
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                More Filters
                {moreFiltersActiveCount > 0 ? (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                    {moreFiltersActiveCount}
                  </span>
                ) : null}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3 p-3.5 text-xs">
              <div className="space-y-1">
                <label
                  htmlFor="overview-project-scope-select"
                  className="text-[11px] font-medium text-muted-foreground"
                >
                  Project Reporting Scope
                </label>
                <NativeSelect
                  id="overview-project-scope-select"
                  aria-label="Project reporting scope"
                  value={projectScope}
                  onChange={(e) => {
                    setProjectScope(e.target.value as DashboardProjectScope);
                    setProjectFilter("all");
                    setPage(1);
                  }}
                  className="h-8 w-full text-xs"
                >
                  <option value="mapped">Mapped Projects ({mappedProjectsTotal})</option>
                  <option value="fynflow">All FynFlow Projects ({fynflowProjectsTotal})</option>
                  <option value="all">All Eligible ({data?.projects.length ?? 0})</option>
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="overview-upcoming-window-select"
                  className="text-[11px] font-medium text-muted-foreground"
                >
                  Upcoming Deadline Window
                </label>
                <NativeSelect
                  id="overview-upcoming-window-select"
                  aria-label="Upcoming deadline window"
                  value={String(upcomingDays)}
                  onChange={(e) => setUpcomingDays(Number(e.target.value))}
                  className="h-8 w-full text-xs"
                >
                  <option value="0">Due Today</option>
                  <option value="3">Next 3 Days</option>
                  <option value="7">Next 7 Days</option>
                  <option value="14">Next 14 Days</option>
                </NativeSelect>
              </div>
            </PopoverContent>
          </Popover>

          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 px-2.5 text-xs"
            onClick={() => void queryClient.invalidateQueries({ queryKey: ["overview-dashboard"] })}
            disabled={query.isFetching}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {/* 2. Consolidated Synchronization Status */}
      <div
        className={cn(
          "rounded-lg border px-3.5 py-2.5 text-xs",
          hasCriticalSyncIssue
            ? "border-status-warning-border bg-status-warning-surface/35"
            : "border-border bg-surface",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            {hasCriticalSyncIssue ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-status-warning-foreground" aria-hidden="true" />
            ) : null}
            <Badge variant={badge.variant}>{badge.label}</Badge>
            <span className="text-foreground">
              {query.isPending && !data
                ? "Retrieving synchronized projects, tasks, and workload status…"
                : query.error
                  ? query.error instanceof Error
                    ? query.error.message
                    : "Could not load management overview."
                  : data?.freshness.overallState === "missing" ||
                      data?.freshness.overallState === "partial"
                    ? "Initial synchronization required. Some operational metrics are not available yet."
                    : primaryDiagnostic
                      ? `${primaryDiagnostic.title}: ${primaryDiagnostic.detail}`
                      : `Last Klaarin sync: ${lastSuccessfulSyncAt ? formatTimestampJakarta(lastSuccessfulSyncAt) : "Not synced"} · Cutoff ${data?.period.cutoffDate ?? "—"} WIB`}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {query.error ? (
              <Button
                size="xs"
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                Retry
              </Button>
            ) : null}
            <button
              type="button"
              aria-expanded={syncDetailsOpen}
              onClick={() => setSyncDetailsOpen((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {syncDetailsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Details
            </button>
            {isAdmin ? (
              <Link
                href={
                  primaryDiagnostic
                    ? diagnosticHref(primaryDiagnostic.category, primaryDiagnostic.actionHref)
                    : "/integration?tab=automation"
                }
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                Manage Sync
              </Link>
            ) : null}
          </div>
        </div>

        {syncDetailsOpen ? (
          <div className="mt-2.5 border-t border-border/80 pt-2.5 text-[11px] text-muted-foreground">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <span className="font-medium text-foreground">Project Directory:</span>{" "}
                {mappedProjectsTotal} mapped / {data?.projects.length ?? 0} total
              </div>
              <div>
                <span className="font-medium text-foreground">Task Sync:</span>{" "}
                {data?.freshness.lastTaskSyncAt
                  ? formatTimestampJakarta(data.freshness.lastTaskSyncAt)
                  : "Not synced"}
              </div>
              <div>
                <span className="font-medium text-foreground">Team Directory:</span>{" "}
                {data?.freshness.lastTeamSyncAt
                  ? formatTimestampJakarta(data.freshness.lastTeamSyncAt)
                  : "Not synced"}
              </div>
              <div>
                <span className="font-medium text-foreground">Time Logs:</span>{" "}
                {data?.freshness.lastTimeSyncAt
                  ? formatTimestampJakarta(data.freshness.lastTimeSyncAt)
                  : "Not synced"}
              </div>
              <div>
                <span className="font-medium text-foreground">Workload Data:</span>{" "}
                {data?.freshness.lastWorkloadSyncAt
                  ? formatTimestampJakarta(data.freshness.lastWorkloadSyncAt)
                  : "Not synced"}
              </div>
              <div>
                <span className="font-medium text-foreground">Historical Snapshots:</span>{" "}
                {data?.freshness.hasHistoricalProjectSnapshots ? "Available" : "Current state only"}
              </div>
            </div>

            {data?.freshness.historicalLimitationNote ||
            consolidatedDiagnostics.length > 0 ||
            consolidatedNotes.length > 0 ? (
              <ul className="mt-2 space-y-1 border-t border-border/60 pt-2">
                {data?.freshness.historicalLimitationNote ? (
                  <li>{data.freshness.historicalLimitationNote}</li>
                ) : null}
                {consolidatedDiagnostics.map((diag, idx) => (
                  <li key={`${diag.category}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="text-foreground">{diag.title}:</strong> {diag.detail}
                    </span>
                    {diag.actionLabel ? (
                      <Link
                        href={diagnosticHref(diag.category, diag.actionHref)}
                        className="font-medium text-link underline underline-offset-2"
                      >
                        {diag.actionLabel}
                      </Link>
                    ) : null}
                  </li>
                ))}
                {consolidatedNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 3. Four Primary Management KPIs */}
      <section aria-label="Primary management KPIs" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div
          className={cn(
            "rounded-lg border p-4 transition-colors",
            kpis ? "border-status-info-border bg-status-info-surface/40" : "border-border bg-surface",
          )}
        >
          <div className="text-[12px] font-medium text-status-info-foreground">Active Projects</div>
          <div className="mt-1.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-foreground">
            {kpis ? kpis.activeProjectsCount : "—"}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground tabular-nums">
            {kpis ? `${kpis.onTrackProjectsCount} on track · ${mappedProjectsTotal} mapped` : "Loading workspace…"}
          </div>
        </div>

        <div
          className={cn(
            "rounded-lg border p-4 transition-colors",
            kpis && tasksSynced && kpis.atRiskProjectsCount > 0
              ? "border-status-danger-border bg-status-danger-surface/40"
              : kpis && tasksSynced && kpis.attentionProjectsCount > 0
                ? "border-status-warning-border bg-status-warning-surface/40"
                : "border-border bg-surface",
          )}
        >
          <div
            className={cn(
              "text-[12px] font-medium",
              kpis && tasksSynced && kpis.atRiskProjectsCount > 0
                ? "text-status-danger-foreground"
                : kpis && tasksSynced && kpis.attentionProjectsCount > 0
                  ? "text-status-warning-foreground"
                  : "text-muted-foreground",
            )}
          >
            Projects Requiring Attention
          </div>
          <div
            className={cn(
              "mt-1.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums",
              kpis && tasksSynced && kpis.atRiskProjectsCount > 0
                ? "text-status-danger-foreground"
                : kpis && tasksSynced && kpis.attentionProjectsCount > 0
                  ? "text-status-warning-foreground"
                  : "text-foreground",
            )}
          >
            {kpis && tasksSynced ? kpis.atRiskProjectsCount + kpis.attentionProjectsCount : "—"}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground tabular-nums">
            {!kpis
              ? "Loading…"
              : !tasksSynced
                ? "Tasks not synced"
                : kpis.atRiskProjectsCount + kpis.attentionProjectsCount === 0
                  ? "No risk flags in active projects"
                  : `${kpis.atRiskProjectsCount} at risk · ${kpis.attentionProjectsCount} needs attention`}
          </div>
        </div>

        <div
          className={cn(
            "rounded-lg border p-4 transition-colors",
            kpis &&
              timeSynced &&
              kpis.teamActualUtilizationPct !== null &&
              kpis.teamActualUtilizationPct >= kpis.monthlyTargetPct
              ? "border-status-success-border bg-status-success-surface/40"
              : "border-border bg-surface",
          )}
        >
          <div
            className={cn(
              "text-[12px] font-medium",
              kpis &&
                timeSynced &&
                kpis.teamActualUtilizationPct !== null &&
                kpis.teamActualUtilizationPct >= kpis.monthlyTargetPct
                ? "text-status-success-foreground"
                : "text-muted-foreground",
            )}
          >
            Team Utilization
          </div>
          <div className="mt-1.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-foreground">
            {kpis?.teamEffectiveCapacityHours === 0
              ? "N/A"
              : kpis?.teamActualUtilizationPct !== null && kpis?.teamActualUtilizationPct !== undefined
                ? `${kpis.teamActualUtilizationPct.toFixed(1)}%`
                : "—"}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground tabular-nums">
            {kpis
              ? timeSynced
                ? `Target ${kpis.monthlyTargetPct}% · ${kpis.membersTargetAchievedCount + kpis.membersOnTrackCount} on pace`
                : "Time logs not synced"
              : "Loading…"}
          </div>
        </div>

        <div
          className={cn(
            "rounded-lg border p-4 transition-colors",
            kpis && timeSynced && kpis.actualLoggedHours !== null
              ? "border-status-teal-border bg-status-teal-surface/40"
              : "border-border bg-surface",
          )}
        >
          <div
            className={cn(
              "text-[12px] font-medium",
              kpis && timeSynced && kpis.actualLoggedHours !== null
                ? "text-status-teal-foreground"
                : "text-muted-foreground",
            )}
          >
            Actual Logged Hours
          </div>
          <div className="mt-1.5 text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-foreground">
            {kpis?.actualLoggedHours !== null && kpis?.actualLoggedHours !== undefined
              ? `${kpis.actualLoggedHours.toFixed(1)}h`
              : "—"}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground tabular-nums">
            {kpis?.teamEffectiveCapacityHours !== null && kpis?.teamEffectiveCapacityHours !== undefined && timeSynced
              ? `of ${kpis.teamEffectiveCapacityHours.toFixed(0)}h effective capacity`
              : "Time logs not synced"}
          </div>
        </div>
      </section>

      {/* 4. Above-the-Fold Overview: Project Health & Team Workload */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <div>
                <CardTitle>Project Health Overview</CardTitle>
                <p className="text-xs text-muted-foreground">
                  {healthDistribution.total > 0
                    ? `${healthDistribution.evaluatedTotal} of ${healthDistribution.total} projects evaluated`
                    : "No projects in selected scope"}
                </p>
              </div>
              {kpis?.overallTaskCompletionPct !== null && kpis?.overallTaskCompletionPct !== undefined ? (
                <div className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
                  <span>
                    Completion <strong className="text-foreground">{kpis.overallTaskCompletionPct.toFixed(1)}%</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Overdue <strong className="text-foreground">{kpis.overdueTasksCount ?? 0}</strong>
                  </span>
                </div>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-3.5 text-xs">
            {healthDistribution.evaluatedTotal === 0 ? (
              <div className="rounded-md border border-dashed border-border bg-muted/20 px-4 py-5 text-center">
                <p className="font-medium text-foreground">Project health coverage unavailable</p>
                <p className="mt-1 text-muted-foreground">
                  {healthDistribution.unavailable > 0
                    ? `${healthDistribution.unavailable} ${healthDistribution.unavailable === 1 ? "project lacks" : "projects lack"} synchronized Klaarin task data and cannot be classified as healthy.`
                    : "Approve Klaarin project mappings and synchronize tasks to evaluate project health."}
                </p>
              </div>
            ) : (
              <>
                <div
                  className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
                  role="img"
                  aria-label={`Project health distribution across ${healthDistribution.evaluatedTotal} evaluated projects`}
                >
                  {healthDistribution.onTrack > 0 ? (
                    <div
                      style={{ width: `${(healthDistribution.onTrack / healthDistribution.evaluatedTotal) * 100}%` }}
                      className="bg-[#16A34A]"
                      title={`On Track: ${healthDistribution.onTrack}`}
                    />
                  ) : null}
                  {healthDistribution.needsAttention > 0 ? (
                    <div
                      style={{ width: `${(healthDistribution.needsAttention / healthDistribution.evaluatedTotal) * 100}%` }}
                      className="bg-[#D97706]"
                      title={`Needs Attention: ${healthDistribution.needsAttention}`}
                    />
                  ) : null}
                  {healthDistribution.atRisk > 0 ? (
                    <div
                      style={{ width: `${(healthDistribution.atRisk / healthDistribution.evaluatedTotal) * 100}%` }}
                      className="bg-[#DC2626]"
                      title={`At Risk: ${healthDistribution.atRisk}`}
                    />
                  ) : null}
                  {healthDistribution.completed > 0 ? (
                    <div
                      style={{ width: `${(healthDistribution.completed / healthDistribution.evaluatedTotal) * 100}%` }}
                      className="bg-[#2563EB]"
                      title={`Completed: ${healthDistribution.completed}`}
                    />
                  ) : null}
                  {healthDistribution.onHold > 0 ? (
                    <div
                      style={{ width: `${(healthDistribution.onHold / healthDistribution.evaluatedTotal) * 100}%` }}
                      className="bg-[#71717A]"
                      title={`On Hold: ${healthDistribution.onHold}`}
                    />
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-[#16A34A]" aria-hidden="true" />
                      On Track
                    </span>
                    <span className="font-semibold tabular-nums">{healthDistribution.onTrack}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-[#D97706]" aria-hidden="true" />
                      Attention
                    </span>
                    <span className="font-semibold tabular-nums">{healthDistribution.needsAttention}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-[#DC2626]" aria-hidden="true" />
                      At Risk
                    </span>
                    <span className="font-semibold tabular-nums">{healthDistribution.atRisk}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-[#2563EB]" aria-hidden="true" />
                      Completed
                    </span>
                    <span className="font-semibold tabular-nums">{healthDistribution.completed}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-[#71717A]" aria-hidden="true" />
                      On Hold
                    </span>
                    <span className="font-semibold tabular-nums">{healthDistribution.onHold}</span>
                  </div>
                  {healthDistribution.unavailable > 0 ? (
                    <div className="flex items-center justify-between rounded-md border border-dashed border-border px-2.5 py-1.5">
                      <span className="text-muted-foreground">Unavailable</span>
                      <span className="font-semibold tabular-nums">{healthDistribution.unavailable}</span>
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 w-full">
              <div>
                <CardTitle>Team Workload Overview</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Actual logged hours vs. capacity and estimated task effort
                </p>
              </div>
              <Link
                href="/workload"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                View Team Workload
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {!data?.workloadMembers.length ? (
              <div className="rounded-md border border-dashed border-border bg-muted/20 px-4 py-5 text-center">
                <p className="font-medium text-foreground">No synchronized workload data</p>
                <p className="mt-1 text-muted-foreground">
                  Synchronize teams and time logs in Integration Center to inspect member utilization.
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 rounded-md border border-border bg-muted/20 px-3 py-2 tabular-nums">
                  <div>
                    <div className="text-[11px] text-muted-foreground">Actual Util.</div>
                    <div className="font-semibold text-foreground">
                      {kpis?.teamActualUtilizationPct !== null && kpis?.teamActualUtilizationPct !== undefined
                        ? `${kpis.teamActualUtilizationPct.toFixed(1)}%`
                        : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">Monthly Target</div>
                    <div className="font-semibold text-foreground">{kpis?.monthlyTargetPct ?? 70}%</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">Est. Assigned</div>
                    <div className="font-semibold text-foreground">
                      {workloadEstimatedTotal !== null ? `${workloadEstimatedTotal.toFixed(1)}h` : "Unestimated"}
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-border">
                  {data.workloadMembers.slice(0, 5).map((m) => (
                    <div key={m.externalUserId} className="flex items-center justify-between gap-2 py-1.5">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{m.displayName}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          Actual: {m.actualPeriodHours !== null ? `${m.actualPeriodHours.toFixed(1)}h` : "Unavailable"} · Est:{" "}
                          {m.estimatedAssignedHours !== null ? `${m.estimatedAssignedHours.toFixed(1)}h` : "Unest."}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge
                          variant={
                            m.progressStatus === "Target Achieved"
                              ? "success"
                              : m.progressStatus === "On Track"
                                ? "info"
                                : m.progressStatus === "Behind Target Pace"
                                  ? "warning"
                                  : "neutral"
                          }
                        >
                          {m.progressStatus}
                        </Badge>
                        {m.risks.overallocated ? <Badge variant="error">Over</Badge> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 5. Refined Project Overview Table */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex flex-wrap items-center gap-2.5">
              <CardTitle>Project Overview ({filteredProjects.length})</CardTitle>
              <div
                role="group"
                aria-label="Project table scope"
                className="inline-flex h-7 items-center rounded-md border border-border bg-muted/40 p-0.5 text-[11px]"
              >
                {([
                  { id: "mapped", label: `Mapped (${mappedProjectsTotal})` },
                  { id: "fynflow", label: `FynFlow (${fynflowProjectsTotal})` },
                  { id: "all", label: `All (${data?.projects.length ?? 0})` },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={projectScope === opt.id}
                    onClick={() => {
                      setProjectScope(opt.id);
                      setProjectFilter("all");
                      setPage(1);
                    }}
                    className={cn(
                      "cursor-pointer rounded-[4px] px-2 py-0.5 font-medium transition-colors",
                      projectScope === opt.id
                        ? "bg-surface text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                aria-label="Search projects"
                placeholder="Search projects..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                onClear={() => {
                  setSearch("");
                  setPage(1);
                }}
                fieldSize="compact"
                wrapperClassName="w-44"
                className="text-xs"
              />
              <NativeSelect
                aria-label="Filter by project health"
                value={healthFilter}
                onChange={(e) => {
                  setHealthFilter(e.target.value as ProjectHealthStatus | "all");
                  setPage(1);
                }}
                className="h-8 text-xs"
              >
                <option value="all">All Health</option>
                <option value="At Risk">At Risk</option>
                <option value="Needs Attention">Needs Attention</option>
                <option value="On Track">On Track</option>
                <option value="On Hold">On Hold</option>
                <option value="Completed">Completed</option>
                <option value="Data Unavailable">Data Unavailable</option>
              </NativeSelect>
              <NativeSelect
                aria-label="Filter by project status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-8 text-xs"
              >
                <option value="all">All Statuses</option>
                {projectStatuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
        </CardHeader>

        <TableViewport label="Project overview table">
          <DataTable caption="Synchronized project health and completion metrics" className="min-w-[48rem]">
            <thead>
              <tr className="h-row border-b border-border bg-table-header text-table font-medium text-text-secondary">
                <th scope="col" className="px-3 py-2 text-left">
                  <button
                    type="button"
                    onClick={() => toggleSort("name")}
                    className="inline-flex cursor-pointer items-center gap-1"
                  >
                    Project <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-left">
                  <button
                    type="button"
                    onClick={() => toggleSort("health")}
                    className="inline-flex cursor-pointer items-center gap-1"
                  >
                    Health <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("completion")}
                    className="inline-flex cursor-pointer items-center gap-1"
                  >
                    Task Completion <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("overdue")}
                    className="inline-flex cursor-pointer items-center gap-1"
                  >
                    Overdue <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("actualHours")}
                    className="inline-flex cursor-pointer items-center gap-1"
                  >
                    Actual Hours <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {paginatedProjects.map((proj) => (
                <tr key={proj.projectKey} className="h-row transition-colors hover:bg-table-row-hover">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDetailProjectKey(proj.projectKey)}
                        className="cursor-pointer rounded text-left font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {proj.projectName}
                      </button>
                      {!proj.isMapped ? (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          Unmapped
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={projectHealthVariant(proj.health)} title={proj.healthReasons.join(" ")}>
                      {proj.health}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {proj.taskCompletionPct !== null ? (
                      <span>
                        <span className="font-medium text-foreground">{proj.taskCompletionPct.toFixed(1)}%</span>
                        <span className="ml-1.5 text-[11px] text-muted-foreground">
                          ({proj.completedTasks}/{proj.eligibleTotalTasks})
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not Available</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {proj.eligibleTotalTasks > 0 ? (
                      <span className={proj.overdueTasks > 0 ? "text-status-error-foreground" : "text-foreground"}>
                        {proj.overdueTasks}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {proj.actualHours !== null ? `${proj.actualHours.toFixed(1)}h` : "Unavailable"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setDetailProjectKey(proj.projectKey)}
                        className="cursor-pointer rounded px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        Details
                      </button>
                      {proj.klaarinUrl ? (
                        <a
                          href={proj.klaarinUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${proj.projectName} in Klaarin`}
                          className="inline-flex items-center rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {query.isPending && !data ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    Loading workspace projects and task health…
                  </td>
                </tr>
              ) : query.isError && !data ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-status-warning-foreground">
                    Could not load project overview. Check the synchronization bar above or click Retry.
                  </td>
                </tr>
              ) : filteredProjects.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    {projectScope === "mapped" && mappedProjectsTotal === 0 && fynflowProjectsTotal > 0 ? (
                      <div className="space-y-2">
                        <p>No approved Klaarin project mappings yet.</p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <Button size="xs" variant="outline" onClick={() => setProjectScope("fynflow")}>
                            View FynFlow Projects ({fynflowProjectsTotal})
                          </Button>
                          {isAdmin ? (
                            <Link href="/integration?tab=projects" className="font-medium text-link underline underline-offset-2">
                              Manage Mappings
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      "No matching projects found for this filter."
                    )}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </DataTable>
        </TableViewport>

        {filteredProjects.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
            <span className="tabular-nums">
              Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredProjects.length)} of{" "}
              {filteredProjects.length} projects
            </span>
            <div className="flex items-center gap-2">
              <NativeSelect
                aria-label="Projects per page"
                value={String(pageSize)}
                onChange={(e) => {
                  setPageSize(Number(e.target.value) as 5 | 10 | 20);
                  setPage(1);
                }}
                className="h-7 text-xs"
              >
                <option value="5">5 / page</option>
                <option value="10">10 / page</option>
                <option value="20">20 / page</option>
              </NativeSelect>
              <Button
                size="icon-sm"
                variant="outline"
                className="h-7 w-7"
                aria-label="Previous projects page"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <span className="tabular-nums">
                {safePage} / {totalPages}
              </span>
              <Button
                size="icon-sm"
                variant="outline"
                className="h-7 w-7"
                aria-label="Next projects page"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {/* 6. Requires Attention & Deadlines / Stale Activity */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2 w-full">
              <CardTitle>Requires Attention ({attentionItems.length})</CardTitle>
              {attentionItems.length > 5 ? (
                <button
                  type="button"
                  onClick={() => setShowAllAttention((v) => !v)}
                  className="cursor-pointer text-xs font-medium text-link hover:underline"
                >
                  {showAllAttention ? "Show fewer" : `Show all (${attentionItems.length})`}
                </button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="text-xs">
            {visibleAttentionItems.length > 0 ? (
              <div className="divide-y divide-border">
                {visibleAttentionItems.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            item.severity === "high"
                              ? "error"
                              : item.severity === "medium"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {item.severity}
                        </Badge>
                        <span className="font-semibold text-foreground">{item.entityName}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{item.metricLabel}</span>
                      </div>
                      <p className="text-muted-foreground">{item.reason}</p>
                    </div>
                    <Link
                      href={item.href}
                      className="shrink-0 font-medium text-link hover:underline"
                    >
                      Open
                    </Link>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-4 text-center text-muted-foreground">
                {tasksSynced || timeSynced
                  ? "No active attention flags detected for the current scope."
                  : "Synchronize Klaarin tasks and time logs to surface operational risks."}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <CardTitle>Deadlines &amp; Stale Activity</CardTitle>
              <div className="inline-flex h-7 items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setQueueTab("overdue")}
                  className={cn(
                    "cursor-pointer rounded-[4px] px-2 py-0.5 font-medium transition-colors",
                    queueTab === "overdue" ? "bg-surface text-foreground shadow-2xs" : "text-muted-foreground",
                  )}
                >
                  Overdue ({data?.overdueTasks.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueTab("upcoming")}
                  className={cn(
                    "cursor-pointer rounded-[4px] px-2 py-0.5 font-medium transition-colors",
                    queueTab === "upcoming" ? "bg-surface text-foreground shadow-2xs" : "text-muted-foreground",
                  )}
                >
                  Due Soon ({data?.upcomingDeadlines.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueTab("review")}
                  className={cn(
                    "cursor-pointer rounded-[4px] px-2 py-0.5 font-medium transition-colors",
                    queueTab === "review" ? "bg-surface text-foreground shadow-2xs" : "text-muted-foreground",
                  )}
                >
                  Stale Review ({data?.reviewBottlenecks.length ?? 0})
                </button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="text-xs">
            {!tasksSynced ? (
              <p className="py-4 text-center text-muted-foreground">
                Task deadline and review tracking unavailable until Klaarin tasks are synchronized.
              </p>
            ) : activeQueueItems.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">
                No {queueTab === "overdue" ? "overdue tasks" : queueTab === "upcoming" ? "upcoming deadlines" : "stale review tasks"} in the selected scope.
              </p>
            ) : (
              <div className="max-h-72 divide-y divide-border overflow-y-auto pr-1">
                {activeQueueItems.slice(0, 20).map((t) => (
                  <div key={t.externalTaskId} className="flex items-start justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-foreground">{t.title}</span>
                        <Badge
                          variant={
                            queueTab === "overdue" ? "error" : queueTab === "review" ? "warning" : "info"
                          }
                        >
                          {queueTab === "overdue"
                            ? `${t.overdueDays}d · ${t.overdueSeverity}`
                            : queueTab === "upcoming"
                              ? t.remainingDays === 0
                                ? "Due Today"
                                : `${t.remainingDays}d left`
                              : `${t.daysSinceLastUpdate}d stale`}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {t.projectName} · {t.assigneeName ?? "Unassigned"} · {t.status}
                        {t.deadline ? ` · Due ${t.deadline}` : ""}
                      </p>
                    </div>
                    {t.url ? (
                      <a
                        href={t.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open task ${t.externalTaskId} in Klaarin`}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 7. Working Hours & Daily Trend (Compact Empty States When Unsynced) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Working Hours by Project</CardTitle>
            <p className="text-xs text-muted-foreground">
              Actual logged hours deduplicated per entry; unmapped Klaarin work grouped distinctly.
            </p>
          </CardHeader>
          {hasWorkingHoursData ? (
            <TableViewport label="Working hours by project">
              <DataTable caption="Actual hours and team share by project">
                <thead>
                  <tr className="h-row border-b border-border bg-table-header text-table font-medium text-text-secondary">
                    <th scope="col" className="px-3 py-2 text-left">Project</th>
                    <th scope="col" className="px-3 py-2 text-right">Actual Hrs</th>
                    <th scope="col" className="px-3 py-2 text-right">Share</th>
                    <th scope="col" className="px-3 py-2 text-right">Estimated</th>
                    <th scope="col" className="px-3 py-2 text-right">Members</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {(data?.projectHours ?? []).slice(0, 8).map((ph) => (
                    <tr key={ph.projectKey} className="h-row">
                      <td className="px-3 py-2">
                        <span className="font-medium">{ph.projectName}</span>
                        {!ph.isMapped ? (
                          <span className="ml-1.5 text-[10px] text-muted-foreground">(Unmapped)</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">
                        {ph.actualHours !== null ? `${ph.actualHours.toFixed(1)}h` : "Unavailable"}
                      </td>
                      <td className="px-3 py-2 text-right text-muted-foreground">
                        {ph.shareOfTeamHoursPct !== null ? `${ph.shareOfTeamHoursPct.toFixed(1)}%` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right text-muted-foreground">
                        {ph.estimatedHours !== null ? `${ph.estimatedHours.toFixed(1)}h` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right">{ph.contributingMemberCount}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableViewport>
          ) : (
            <CardContent className="text-xs">
              <p className="rounded-md border border-dashed border-border bg-muted/20 px-4 py-5 text-center text-muted-foreground">
                {timeSynced
                  ? "No project working hours recorded for this reporting period."
                  : "Time logs have not been synchronized yet. Actual project hours will appear after sync."}
              </p>
            </CardContent>
          )}
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Actual Daily Logged Hours vs. Target Pace</CardTitle>
            <p className="text-xs text-muted-foreground">
              {data?.freshness.historicalLimitationNote ?? "Asia/Jakarta daily time-log distribution."}
            </p>
          </CardHeader>
          <CardContent className="text-xs">
            {hasDailyTrendData && data ? (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data.dailyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} />
                    <YAxis unit="h" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                    <RechartsTooltip
                      contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", fontSize: "12px" }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="actualHours" name="Actual Hours" fill="#0891b2" maxBarSize={22} />
                    <Line type="monotone" dataKey="targetPaceHours" name="Target Pace" stroke="#16a34a" dot={false} strokeWidth={1.75} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="rounded-md border border-dashed border-border bg-muted/20 px-4 py-5 text-center text-muted-foreground">
                {timeSynced
                  ? "No daily logged hours recorded in this reporting window."
                  : "Daily logged-hour trend unavailable until Klaarin time logs are synchronized."}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {detailProjectKey ? (
        <ProjectDetailDrawer
          open
          detail={activeDetail}
          loading={detailQuery.isFetching}
          error={detailQuery.error instanceof Error ? detailQuery.error.message : null}
          periodLabel={data?.period.label ?? ""}
          onRetry={() => void detailQuery.refetch()}
          onClose={() => setDetailProjectKey(null)}
        />
      ) : null}
    </div>
  );
}
