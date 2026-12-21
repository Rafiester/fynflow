"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CalendarRange,
  CircleAlert,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Folders,
  Info,
  ListChecks,
  ListPlus,
  Loader2,
  X,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore, useWorkspaceLoadStatus } from "@/hooks/use-reporting-store";
import {
  AnimatedKpiIcon,
  type KpiAnimationVariant,
} from "@/components/dashboard/dashboard-animations";
import { resolveUserDisplayName } from "@/lib/auth/user-profile";
import {
  DEFAULT_DASHBOARD_DESCRIPTION,
  pickNextSupportingDescription,
} from "@/lib/utils/dashboard-greeting";
import {
  type HeatmapLevel,
  type OverviewMetric,
  type WorkloadBucketCell,
  computeOverviewExecutiveSummary,
  computeProjectWorkloadSummary,
  getDisplayProjectName,
  getHeatmapLevel,
} from "@/lib/calculations/project-workload";
import { formatShortDate, getMonthsInRange } from "@/lib/utils/date";
import { DEFAULT_ACTIVITY_STATUSES } from "@/lib/utils/status-colors";
import { cn } from "@/lib/utils/cn";
import type { TaskStatus, WeekBucketNumber } from "@/types/domain";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";

const MONTH_OPTIONS = [
  { value: 1, label: "Jan" },
  { value: 2, label: "Feb" },
  { value: 3, label: "Mar" },
  { value: 4, label: "Apr" },
  { value: 5, label: "May" },
  { value: 6, label: "Jun" },
  { value: 7, label: "Jul" },
  { value: 8, label: "Aug" },
  { value: 9, label: "Sep" },
  { value: 10, label: "Oct" },
  { value: 11, label: "Nov" },
  { value: 12, label: "Dec" },
];

const YEAR_OPTIONS = [2025, 2026, 2027, 2028];
const WEEKS: WeekBucketNumber[] = [1, 2, 3, 4];

function getHeatmapCellClasses(level: HeatmapLevel): string {
  switch (level) {
    case 1:
      return "bg-emerald-50/75 text-emerald-900 hover:bg-emerald-100/80 dark:bg-emerald-950/35 dark:hover:bg-emerald-950/55";
    case 2:
      return "bg-emerald-100/85 text-emerald-950 hover:bg-emerald-200/80 dark:bg-emerald-900/45 dark:text-emerald-100 dark:hover:bg-emerald-900/65";
    case 3:
      return "bg-emerald-200/85 text-emerald-950 hover:bg-emerald-300/75 dark:bg-emerald-800/55 dark:text-emerald-50 dark:hover:bg-emerald-800/75";
    case 4:
      return "bg-emerald-300/80 text-emerald-950 hover:bg-emerald-300 dark:bg-emerald-700/65 dark:text-white dark:hover:bg-emerald-700/85";
    default:
      return "bg-surface text-muted-foreground hover:bg-muted/50";
  }
}

function formatMetricValue(
  value: number | null,
  metric: OverviewMetric
): string {
  if (value === null) return "–";
  if (metric === "hours") {
    return value === 0 ? "0" : `${value % 1 === 0 ? value : value.toFixed(1)}`;
  }
  return String(value);
}

function getTaskStatusLabel(status: TaskStatus): string {
  switch (status) {
    case "active":
      return "Active";
    case "in_review":
      return "In Review";
    case "completed":
      return "Completed";
    case "blocked":
      return "Blocked";
    case "removed":
      return "Removed";
    default:
      return "Planned";
  }
}

function getTaskStatusVariant(
  status: TaskStatus
): "success" | "info" | "warning" | "error" | "neutral" {
  switch (status) {
    case "completed":
      return "success";
    case "active":
    case "in_review":
      return "info";
    case "blocked":
      return "warning";
    case "removed":
      return "error";
    default:
      return "neutral";
  }
}

interface SelectedCellDetail {
  projectName: string;
  cell: WorkloadBucketCell;
}

export function BaselineOverviewView() {
  const { isHydrated, ensureWorkspace } = useReportingStore();
  const workspaceLoad = useWorkspaceLoadStatus();

  useEffect(() => {
    void ensureWorkspace?.();
  }, [ensureWorkspace]);

  if (workspaceLoad?.state === "error") {
    return (
      <div className="my-4 flex items-center justify-between gap-4 rounded-md border border-border bg-surface p-4">
        <p role="alert" className="text-sm text-error">{workspaceLoad.storageError}</p>
        <Button variant="outline" onClick={() => void workspaceLoad.reloadWorkspace()}>Retry</Button>
      </div>
    );
  }

  if (!isHydrated) {
    return (
      <div className="space-y-4 py-6" role="status">
        <p className="text-sm text-muted-foreground">Loading workspace baseline…</p>
        <div className="h-10 w-1/3 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-48 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    );
  }

  return <BaselineOverviewContent />;
}

function BaselineOverviewContent() {
  const { user } = useAuthSession();
  const { dataset } = useReportingStore();
  const { settings } = dataset;
  const displayName = resolveUserDisplayName(user);

  const [description, setDescription] = useState<string | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      setDescription(pickNextSupportingDescription());
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  // Reporting period & controls (matching Master Timeline filter design)
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [startYear, setStartYear] = useState<number>(
    settings.general.defaultStartYear
  );
  const [startMonth, setStartMonth] = useState<number>(
    settings.general.defaultStartMonth
  );
  const [endYear, setEndYear] = useState<number>(
    settings.general.defaultEndYear
  );
  const [endMonth, setEndMonth] = useState<number>(
    settings.general.defaultEndMonth
  );
  const [viewMode, setViewMode] = useState<"weekly" | "monthly">("weekly");
  const [metric, setMetric] = useState<OverviewMetric>("tasks");

  // Detail modal & export feedback
  const [selectedDetail, setSelectedDetail] =
    useState<SelectedCellDetail | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const months = useMemo(() => {
    const inverted =
      endYear < startYear || (endYear === startYear && endMonth < startMonth);
    const validEndYear = inverted ? startYear : endYear;
    const validEndMonth = inverted ? startMonth : endMonth;
    return getMonthsInRange(startYear, startMonth, validEndYear, validEndMonth);
  }, [startYear, startMonth, endYear, endMonth]);

  const activeProjects = useMemo(
    () => dataset.projects.filter((p) => !p.isArchived),
    [dataset.projects]
  );

  const visibleProjects = useMemo(() => {
    if (projectFilter === "all") return activeProjects;
    return activeProjects.filter((p) => p.id === projectFilter);
  }, [activeProjects, projectFilter]);

  const memberNameById = useMemo(
    () => new Map(dataset.teamMembers.map((m) => [m.id, m.name])),
    [dataset.teamMembers]
  );

  const workloadSummary = useMemo(
    () =>
      computeProjectWorkloadSummary({
        projects: visibleProjects,
        integrations: dataset.integrations,
        tasks: dataset.klaarinTasks,
        timeEntries: dataset.timeEntries,
        months,
        capacity: settings.workingCapacity,
        buckets: settings.timeline.buckets,
      }),
    [
      visibleProjects,
      dataset.integrations,
      dataset.klaarinTasks,
      dataset.timeEntries,
      months,
      settings.workingCapacity,
      settings.timeline.buckets,
    ]
  );

  const executiveSummary = useMemo(
    () =>
      computeOverviewExecutiveSummary({
        projects: visibleProjects,
        timelineRows: dataset.timelineRows,
        timelineEntries: dataset.timelineEntries,
        klaarinTasks: dataset.klaarinTasks,
        manualOverrides: dataset.manualOverrides,
        statuses: dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES,
        months,
        buckets: settings.timeline.buckets,
        workloadSummary,
      }),
    [
      visibleProjects,
      dataset.timelineRows,
      dataset.timelineEntries,
      dataset.klaarinTasks,
      dataset.manualOverrides,
      dataset.statuses,
      months,
      settings.timeline.buckets,
      workloadSummary,
    ]
  );

  const kpiCards = useMemo(
    () => [
      {
        key: "total-projects",
        lines: ["Total", "Projects"],
        value: executiveSummary.totalProjects,
        icon: Folders,
        variant: "pop" as KpiAnimationVariant,
        delayMs: 0,
        iconWrapClass: "bg-accent text-accent-foreground",
      },
      {
        key: "total-tasks",
        lines: ["Total", "Tasks"],
        value:
          executiveSummary.totalTasks !== null
            ? executiveSummary.totalTasks
            : "–",
        icon: ListChecks,
        variant: "pop" as KpiAnimationVariant,
        delayMs: 60,
        iconWrapClass: "bg-accent text-accent-foreground",
      },
      {
        key: "total-activities",
        lines: ["Total", "Activities"],
        value: executiveSummary.totalActivities,
        icon: CalendarRange,
        variant: "pop" as KpiAnimationVariant,
        delayMs: 120,
        iconWrapClass: "bg-accent text-accent-foreground",
      },
      {
        key: "additional-request",
        lines: ["Additional", "Request"],
        value: executiveSummary.additionalRequests,
        icon: ListPlus,
        variant: "pop" as KpiAnimationVariant,
        delayMs: 180,
        iconWrapClass:
          "bg-status-warning-surface text-status-warning-icon",
      },
      {
        key: "on-progress",
        lines: ["On", "Progress"],
        value: executiveSummary.onProgressCount,
        icon: Clock,
        variant: "clock" as KpiAnimationVariant,
        delayMs: 240,
        iconWrapClass:
          "bg-status-info-surface text-status-info-icon",
      },
      {
        key: "pending",
        lines: ["Pending"],
        value: executiveSummary.pendingCount,
        icon: CircleAlert,
        variant: "alert" as KpiAnimationVariant,
        delayMs: 300,
        iconWrapClass:
          "bg-status-danger-surface text-status-danger-icon",
      },
    ],
    [executiveSummary]
  );

  const maxHeatmapValue = useMemo(() => {
    if (viewMode === "weekly") {
      return metric === "hours"
        ? workloadSummary.maxWeeklyHours
        : workloadSummary.maxWeeklyTasks;
    }
    return metric === "hours"
      ? workloadSummary.maxMonthlyHours
      : workloadSummary.maxMonthlyTasks;
  }, [viewMode, metric, workloadSummary]);

  const chartData = useMemo(() => {
    const series =
      viewMode === "weekly"
        ? workloadSummary.portfolioWeekly
        : workloadSummary.portfolioMonthly;

    return series.map((item) => ({
      key: item.key,
      label: item.shortLabel,
      fullLabel: item.label,
      value:
        metric === "hours"
          ? (item.estimatedHoursTotal ?? 0)
          : (item.taskTotal ?? 0),
      hasCoverage:
        metric === "hours"
          ? item.estimatedHoursTotal !== null
          : item.taskTotal !== null,
    }));
  }, [viewMode, metric, workloadSummary]);

  const handleExportExcel = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportNotice(null);
    try {
      const { exportProjectWorkloadToExcel } = await import(
        "@/features/excel/export-project-workload"
      );
      const result = await exportProjectWorkloadToExcel({
        summary: workloadSummary,
        viewMode,
        metric,
      });
      setExportNotice({
        type: "success",
        message: `Exported ${result.fileName}`,
      });
    } catch (err) {
      setExportNotice({
        type: "error",
        message:
          err instanceof Error
            ? `Excel export failed: ${err.message}`
            : "Excel export failed. Please try again.",
      });
    } finally {
      setIsExporting(false);
    }
  }, [isExporting, workloadSummary, viewMode, metric]);

  const totalTooltipText =
    metric === "hours"
      ? "Estimated task effort distributed proportionally across working days in the selected reporting period."
      : viewMode === "weekly"
        ? "Sum of weekly task occurrences across selected weeks. Multi-week tasks contribute to each overlapping week."
        : "Unique Klaarin tasks overlapping the selected reporting period (each task counted once).";

  const chartMinWidth = Math.max(520, chartData.length * 46);

  const activeDescription = description ?? DEFAULT_DASHBOARD_DESCRIPTION;

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Welcome Greeting Section */}
      <section
        aria-label="Dashboard Welcome"
        className={cn(
          "flex items-center justify-between gap-4 transition-opacity duration-200",
          description ? "opacity-100" : "opacity-0"
        )}
      >
        <div className="min-w-0 space-y-1">
          <h2 className="text-title font-medium text-foreground wrap-anywhere">
            {displayName ? `Welcome back, ${displayName}!` : "Welcome back!"}
          </h2>
          <p className="text-body text-muted-foreground">
            {activeDescription}
          </p>
        </div>
      </section>

      {/* 1. KPI Summary Cards */}
      <section
        aria-label="Executive Summary"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-border bg-border sm:grid-cols-3 min-[86rem]:grid-cols-6"
      >
        {kpiCards.map((card) => (
          <div
            key={card.key}
            className="flex min-h-24 min-w-0 flex-col justify-between gap-2 bg-card p-3 sm:p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-h-9 text-table font-medium text-muted-foreground">
                {card.lines.map((line, idx) => (
                  <React.Fragment key={line}>
                    {idx > 0 ? <br /> : null}
                    {line}
                  </React.Fragment>
                ))}
              </span>
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]",
                  card.iconWrapClass
                )}
              >
                <AnimatedKpiIcon
                  icon={card.icon}
                  variant={card.variant}
                  delayMs={card.delayMs}
                />
              </span>
            </div>
            <div className="text-title-large font-semibold tabular-nums-mono text-foreground">
              {card.value}
            </div>
          </div>
        ))}
      </section>

      {/* 2. Activity Status Distribution */}
      <section
        aria-label="Activity Status Distribution"
        className="rounded-panel border border-border bg-card px-5 py-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-subsection font-medium text-foreground">
            Activity Status
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums-mono">
            {executiveSummary.totalStatusRows} rows
          </span>
        </div>

        <div
          role="img"
          aria-label="Activity status distribution bar"
          className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        >
          {executiveSummary.statusDistribution.map((item) =>
            item.count > 0 ? (
              <div
                key={item.id}
                style={{
                  width: `${item.percentage}%`,
                  backgroundColor: item.colorHex,
                }}
                title={`${item.name}: ${item.count}`}
                className="h-full transition-[width] duration-200 first:rounded-l-full last:rounded-r-full"
              />
            ) : null
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {executiveSummary.statusDistribution.map((item) => (
            <div
              key={item.id}
              className="inline-flex items-center gap-1.5 text-xs"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.colorHex }}
                aria-hidden="true"
              />
              <span className="text-muted-foreground">{item.name}</span>
              <span className="font-semibold tabular-nums-mono text-foreground">
                {item.count}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Compact Single-Row Reporting Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-card p-2">
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
          >
            <option value="all">All Projects</option>
            {activeProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {getDisplayProjectName(p)}
              </option>
            ))}
          </NativeSelect>

          <div className="flex flex-wrap items-center gap-1 text-xs">
            <NativeSelect
              aria-label="Start month"
              value={startMonth}
              onChange={(e) => setStartMonth(Number(e.target.value))}
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Start year"
              value={startYear}
              onChange={(e) => setStartYear(Number(e.target.value))}
            >
              {YEAR_OPTIONS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </NativeSelect>
            <span className="text-muted-foreground">–</span>
            <NativeSelect
              aria-label="End month"
              value={endMonth}
              onChange={(e) => setEndMonth(Number(e.target.value))}
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="End year"
              value={endYear}
              onChange={(e) => setEndYear(Number(e.target.value))}
            >
              {YEAR_OPTIONS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Weekly / Monthly Switcher */}
          <div
            role="group"
            aria-label="Reporting interval"
            className="inline-flex rounded-md border border-border bg-muted/40 p-0.5"
          >
            {(["weekly", "monthly"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={cn(
                  "rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  viewMode === mode
                    ? "bg-surface text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          {/* Tasks / Est. Hours Switcher */}
          <div
            role="group"
            aria-label="Workload metric"
            className="inline-flex rounded-md border border-border bg-muted/40 p-0.5"
          >
            <button
              type="button"
              onClick={() => setMetric("tasks")}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                metric === "tasks"
                  ? "bg-surface text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Tasks
            </button>
            <button
              type="button"
              onClick={() => setMetric("hours")}
              title="Estimated task effort distributed across working days"
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                metric === "hours"
                  ? "bg-surface text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Est. Hours
            </button>
          </div>

          {/* Export Excel (far-right) */}
          <Button
            variant="outline"
            size="sm"
            className="rounded-md"
            disabled={isExporting}
            onClick={() => void handleExportExcel()}
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isExporting ? "Exporting…" : "Export Excel"}</span>
          </Button>
        </div>
      </div>

      {exportNotice ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "flex items-center justify-between gap-2 rounded-[10px] border px-3 py-1.5 text-xs",
            exportNotice.type === "error"
              ? "border-status-danger-border bg-status-danger-surface text-status-danger-foreground"
              : "border-status-success-border bg-status-success-surface text-status-success-foreground"
          )}
        >
          <span className="truncate">{exportNotice.message}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6"
            aria-label="Dismiss export notification"
            onClick={() => setExportNotice(null)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {/* Primary Section: Weekly Project Workload Summary */}
      <section aria-label="Weekly Project Workload Summary" className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <h2 className="text-subsection font-medium text-foreground">
            {viewMode === "weekly"
              ? "Weekly Project Workload Summary"
              : "Monthly Project Workload Summary"}
          </h2>
          <div className="text-[11px] text-muted-foreground">
            {metric === "hours"
              ? "Estimated effort (hrs) · Klaarin demonstration data"
              : viewMode === "weekly"
                ? "Scheduled Klaarin tasks per week · Demonstration data"
                : "Unique Klaarin tasks per month · Demonstration data"}
          </div>
        </div>

        <div className="relative overflow-hidden rounded-panel border border-border bg-card">
          <div data-lenis-prevent-horizontal className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th
                    rowSpan={viewMode === "weekly" ? 2 : 1}
                    className="sticky left-0 top-0 z-30 w-[260px] min-w-[260px] max-w-[260px] border-b border-r border-border bg-muted px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-foreground"
                  >
                    Project
                  </th>

                  {viewMode === "weekly"
                    ? months.map((m) => (
                        <th
                          key={m.key}
                          colSpan={4}
                          className="sticky top-0 z-20 border-b border-r border-border bg-muted px-2 py-1.5 text-center text-[11px] font-medium text-foreground"
                        >
                          {m.label}
                        </th>
                      ))
                    : months.map((m) => (
                        <th
                          key={m.key}
                          className="sticky top-0 z-20 min-w-[96px] border-b border-r border-border bg-muted px-2 py-2 text-center text-[11px] font-medium text-foreground"
                        >
                          {m.shortLabel}
                        </th>
                      ))}

                  <th
                    rowSpan={viewMode === "weekly" ? 2 : 1}
                    className="sticky right-0 top-0 z-30 w-[92px] min-w-[84px] max-w-[110px] border-b border-l border-border bg-muted px-2 py-2 text-center text-[11px] font-medium uppercase tracking-wide text-foreground"
                  >
                    <div className="inline-flex items-center justify-center gap-1">
                      <span>Total</span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Total calculation info"
                            className="inline-flex text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded cursor-pointer"
                          >
                            <Info className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="left" className="max-w-xs">
                          {totalTooltipText}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </th>
                </tr>

                {viewMode === "weekly" ? (
                  <tr>
                    {months.map((m) =>
                      WEEKS.map((w) => (
                        <th
                          key={`${m.key}-W${w}`}
                          className="sticky top-[29px] z-20 min-w-[54px] border-b border-r border-border bg-surface px-1 py-1 text-center text-[10px] font-medium tabular-nums-mono text-muted-foreground"
                        >
                          W{w}
                        </th>
                      ))
                    )}
                  </tr>
                ) : null}
              </thead>

              <tbody>
                {workloadSummary.rows.map((row) => {
                  const rowTotal =
                    metric === "hours"
                      ? row.estimatedHoursTotal
                      : viewMode === "weekly"
                        ? row.weeklyOccurrenceTotal
                        : row.uniquePeriodTaskTotal;

                  return (
                    <tr key={row.project.id} className="group hover:bg-muted/20">
                      <td className="sticky left-0 z-10 border-b border-r border-border bg-surface group-hover:bg-muted/35 px-3 py-1.5 font-medium text-foreground">
                        <span className="block truncate" title={row.displayName}>
                          {row.displayName}
                        </span>
                      </td>

                      {viewMode === "weekly"
                        ? months.map((m) =>
                            WEEKS.map((w) => {
                              const cell = row.weeklyCells.get(`${m.key}-W${w}`);
                              const val =
                                cell && cell.hasCoverage
                                  ? metric === "hours"
                                    ? cell.estimatedHours
                                    : cell.taskCount
                                  : null;
                              const level = getHeatmapLevel(val, maxHeatmapValue);
                              const clickable = Boolean(
                                cell && cell.tasks.length > 0
                              );

                              return (
                                <td
                                  key={`${row.project.id}-${m.key}-W${w}`}
                                  className="border-b border-r border-border p-0 text-center min-w-[54px]"
                                >
                                  {clickable && cell ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedDetail({
                                          projectName: row.displayName,
                                          cell,
                                        })
                                      }
                                      aria-label={`${row.displayName} ${cell.label}: ${formatMetricValue(val, metric)} ${metric === "hours" ? "estimated hours" : "tasks"}`}
                                      className={cn(
                                        "flex h-8 w-full items-center justify-center tabular-nums-mono text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                        getHeatmapCellClasses(level)
                                      )}
                                    >
                                      {formatMetricValue(val, metric)}
                                    </button>
                                  ) : (
                                    <div
                                      className={cn(
                                        "flex h-8 w-full items-center justify-center tabular-nums-mono text-xs",
                                        val === null
                                          ? "text-muted-foreground/45"
                                          : "text-muted-foreground"
                                      )}
                                    >
                                      {formatMetricValue(val, metric)}
                                    </div>
                                  )}
                                </td>
                              );
                            })
                          )
                        : months.map((m) => {
                            const cell = row.monthlyCells.get(m.key);
                            const val =
                              cell && cell.hasCoverage
                                ? metric === "hours"
                                  ? cell.estimatedHours
                                  : cell.taskCount
                                : null;
                            const level = getHeatmapLevel(val, maxHeatmapValue);
                            const clickable = Boolean(
                              cell && cell.tasks.length > 0
                            );

                            return (
                              <td
                                key={`${row.project.id}-${m.key}`}
                                className="border-b border-r border-border p-0 text-center min-w-[96px]"
                              >
                                {clickable && cell ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedDetail({
                                        projectName: row.displayName,
                                        cell,
                                      })
                                    }
                                    aria-label={`${row.displayName} ${cell.label}: ${formatMetricValue(val, metric)} ${metric === "hours" ? "estimated hours" : "unique tasks"}`}
                                    className={cn(
                                      "flex h-8 w-full items-center justify-center tabular-nums-mono text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                      getHeatmapCellClasses(level)
                                    )}
                                  >
                                    {formatMetricValue(val, metric)}
                                  </button>
                                ) : (
                                  <div
                                    className={cn(
                                      "flex h-8 w-full items-center justify-center tabular-nums-mono text-xs",
                                      val === null
                                        ? "text-muted-foreground/45"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {formatMetricValue(val, metric)}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                      <td className="sticky right-0 z-10 border-b border-l border-border bg-surface group-hover:bg-muted/35 px-2 py-1.5 text-center tabular-nums-mono text-xs font-semibold text-foreground">
                        {formatMetricValue(rowTotal, metric)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              <tfoot>
                <tr className="bg-accent/70 font-semibold">
                  <td className="sticky bottom-0 left-0 z-20 border-t border-r border-border bg-accent px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-foreground">
                    <div className="inline-flex items-center gap-1.5">
                      <span>Portfolio Total</span>
                      {workloadSummary.hasIncompleteCoverage ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label="Incomplete historical coverage notice"
                              className="inline-flex text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded cursor-pointer"
                            >
                              <Info className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="right" className="max-w-xs">
                            Portfolio totals reflect confirmed Klaarin coverage
                            only. Standalone projects and periods prior to a
                            project&apos;s sync start date display a dash and
                            are excluded rather than treated as confirmed zeros.
                          </TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                  </td>

                  {(viewMode === "weekly"
                    ? workloadSummary.portfolioWeekly
                    : workloadSummary.portfolioMonthly
                  ).map((bucket) => {
                    const val =
                      metric === "hours"
                        ? bucket.estimatedHoursTotal
                        : bucket.taskTotal;
                    return (
                      <td
                        key={`portfolio-${bucket.key}`}
                        className="sticky bottom-0 z-10 border-t border-r border-border bg-accent/70 px-1 py-2 text-center tabular-nums-mono text-xs font-semibold text-foreground"
                      >
                        {formatMetricValue(val, metric)}
                      </td>
                    );
                  })}

                  <td className="sticky bottom-0 right-0 z-20 border-t border-l border-border bg-accent px-2 py-2 text-center tabular-nums-mono text-xs font-semibold text-accent-foreground">
                    {formatMetricValue(
                      metric === "hours"
                        ? workloadSummary.portfolioEstimatedHoursTotal
                        : viewMode === "weekly"
                          ? workloadSummary.portfolioWeeklyOccurrenceTotal
                          : workloadSummary.portfolioUniquePeriodTaskTotal,
                      metric
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      {/* Weekly / Monthly Task Distribution Chart */}
      <section
        aria-label="Weekly Task Distribution"
        className="rounded-panel border border-border bg-card p-3.5 space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-subsection font-medium text-foreground">
            {viewMode === "weekly"
              ? metric === "hours"
                ? "Weekly Estimated Effort Distribution"
                : "Weekly Task Distribution"
              : metric === "hours"
                ? "Monthly Estimated Effort Distribution"
                : "Monthly Task Distribution"}
          </h2>
          <span className="text-[11px] text-muted-foreground tabular-nums-mono">
            {metric === "hours"
              ? `Total: ${formatMetricValue(workloadSummary.portfolioEstimatedHoursTotal, "hours")}h est.`
              : viewMode === "weekly"
                ? `Total: ${formatMetricValue(workloadSummary.portfolioWeeklyOccurrenceTotal, "tasks")} weekly task occurrences`
                : `Total: ${formatMetricValue(workloadSummary.portfolioUniquePeriodTaskTotal, "tasks")} unique tasks`}
          </span>
        </div>

        <div data-lenis-prevent-horizontal className="overflow-x-auto">
          <div style={{ minWidth: chartMinWidth, height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 12, left: -16, bottom: 2 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="var(--border)"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  axisLine={{ stroke: "var(--border)" }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={metric === "hours"}
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <RechartsTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.45 }}
                  contentStyle={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(value) => [
                    metric === "hours" ? `${value} hrs (est.)` : `${value} tasks`,
                    metric === "hours" ? "Estimated Effort" : "Scheduled Tasks",
                  ]}
                  labelFormatter={(_, payload) =>
                    String(payload?.[0]?.payload?.fullLabel ?? "")
                  }
                />
                <Bar
                  dataKey="value"
                  fill="var(--brand)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Read-Only Cell Detail Modal */}
      <Dialog
        open={selectedDetail !== null}
        onOpenChange={(open) => !open && setSelectedDetail(null)}
      >
        <DialogContent className="max-w-xl rounded-[10px]">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {selectedDetail?.projectName}
            </DialogTitle>
            <p className="text-xs text-muted-foreground">
              {selectedDetail?.cell.label}
              {selectedDetail
                ? ` (${formatShortDate(selectedDetail.cell.startDate)} – ${formatShortDate(selectedDetail.cell.endDate)})`
                : ""}
            </p>
          </DialogHeader>

          {selectedDetail ? (
            <div className="space-y-3">
              {/* Compact Summary Strip */}
              <div className="grid grid-cols-3 gap-2 rounded-[8px] border border-border bg-muted/35 p-2.5 text-xs">
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    Matching Tasks
                  </div>
                  <div className="font-semibold tabular-nums-mono text-foreground">
                    {selectedDetail.cell.tasks.length}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    Estimated Effort
                  </div>
                  <div className="font-semibold tabular-nums-mono text-foreground">
                    {selectedDetail.cell.estimatedHours !== null
                      ? `${selectedDetail.cell.estimatedHours}h`
                      : "–"}
                    {selectedDetail.cell.unestimatedTaskCount > 0 ? (
                      <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                        ({selectedDetail.cell.unestimatedTaskCount} unestimated)
                      </span>
                    ) : null}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    Actual Tracked
                  </div>
                  <div className="font-semibold tabular-nums-mono text-foreground">
                    {selectedDetail.cell.actualHours > 0
                      ? `${selectedDetail.cell.actualHours}h`
                      : "–"}
                  </div>
                </div>
              </div>

              {/* Verbatim Klaarin Task List */}
              <div
                data-lenis-prevent
                className="max-h-72 overflow-y-auto divide-y divide-border rounded-[8px] border border-border"
              >
                {selectedDetail.cell.tasks.map((task) => {
                  const assigneeName = task.assigneeId
                    ? memberNameById.get(task.assigneeId) ?? "Unassigned"
                    : "Unassigned";
                  return (
                    <div
                      key={task.klaarinTaskId}
                      className="flex items-start justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {task.title}
                          </span>
                          {task.taskUrl ? (
                            <a
                              href={task.taskUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open ${task.klaarinTaskId} in Klaarin`}
                              className="inline-flex shrink-0 text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLink
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                            </a>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span className="tabular-nums-mono font-medium">
                            {task.klaarinTaskId}
                          </span>
                          <span>{assigneeName}</span>
                          <span className="tabular-nums-mono">
                            {formatShortDate(task.startDate)} –{" "}
                            {formatShortDate(task.deadline)}
                          </span>
                          <span className="tabular-nums-mono">
                            {task.estimatedHours !== null
                              ? `${task.estimatedHours}h est.`
                              : "Unestimated"}
                          </span>
                        </div>
                      </div>
                      <Badge
                        variant={getTaskStatusVariant(task.status)}
                        className="shrink-0 text-[10px]"
                      >
                        {getTaskStatusLabel(task.status)}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedDetail(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
