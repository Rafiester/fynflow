"use client";

import { DataTable, TableViewport } from "@/components/ui/table";
import React, { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Info, X } from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore, useWorkspaceLoadStatus } from "@/hooks/use-reporting-store";
import {
  computeTeamWorkload,
  type MemberWorkloadReport,
} from "@/lib/calculations/workload";
import { formatMonthLabel, formatShortDate } from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";
import type { DataSource, TaskStatus } from "@/types/domain";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { Dialog, DialogTitle, SheetContent } from "@/components/ui/dialog";
import {
  DataSourceBadge,
  TaskStatusBadge,
  WorkloadStatusBadge,
} from "@/components/shared/status-badges";

const CHART_PALETTE = [
  "#ef4444",
  "#525252",
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#0891b2",
  "#737373",
  "#ea580c",
];

function getHeatmapCellStyle(hours: number, capacity: number): string {
  if (hours <= 0 || capacity <= 0) {
    return "bg-surface text-muted-foreground/60";
  }
  const ratio = hours / capacity;
  if (ratio > 1.0) {
    return "bg-red-50 text-red-800 font-semibold dark:bg-red-950/50 dark:text-red-300";
  }
  if (ratio >= 0.85) {
    return "bg-amber-50 text-amber-900 font-semibold dark:bg-amber-950/50 dark:text-amber-300";
  }
  if (ratio >= 0.45) {
    return "bg-emerald-50 text-emerald-900 font-medium dark:bg-emerald-950/40 dark:text-emerald-300";
  }
  return "bg-blue-50/70 text-blue-900 dark:bg-blue-950/35 dark:text-blue-300";
}

export function HistoricalManualWorkloadView() {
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

  return <HistoricalManualWorkloadContent />;
}

function HistoricalManualWorkloadContent() {
  const { dataset } = useReportingStore();

  const activeProjects = useMemo(
    () => dataset.projects.filter((p) => !p.isArchived),
    [dataset.projects]
  );

  const [periodKey, setPeriodKey] = useState("2026-12");
  const [projectFilter, setProjectFilter] = useState("all");
  const [memberFilter, setMemberFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<DataSource | "all">("all");
  const [metricView, setMetricView] = useState<"actual" | "estimated">(
    "actual"
  );
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  const [year, month] = useMemo(() => {
    const [y, m] = periodKey.split("-").map(Number);
    return [y ?? 2026, m ?? 12];
  }, [periodKey]);

  const roles = useMemo(() => {
    const set = new Set(dataset.teamMembers.map((m) => m.role));
    return Array.from(set).sort();
  }, [dataset.teamMembers]);

  const workload = useMemo(
    () =>
      computeTeamWorkload({
        year,
        month,
        members: dataset.teamMembers,
        projects: dataset.projects,
        tasks: dataset.klaarinTasks,
        entries: dataset.timelineEntries,
        timeEntries: dataset.timeEntries,
        capacity: dataset.settings.workingCapacity,
        buckets: dataset.settings.timeline.buckets,
        projectIdFilter: projectFilter,
        memberIdFilter: memberFilter,
        roleFilter,
        statusFilter,
        sourceFilter,
      }),
    [
      year,
      month,
      dataset.teamMembers,
      dataset.projects,
      dataset.klaarinTasks,
      dataset.timelineEntries,
      dataset.timeEntries,
      dataset.settings.workingCapacity,
      dataset.settings.timeline.buckets,
      projectFilter,
      memberFilter,
      roleFilter,
      statusFilter,
      sourceFilter,
    ]
  );

  const selectedMember: MemberWorkloadReport | null = useMemo(
    () =>
      workload.members.find((m) => m.member.id === selectedMemberId) ?? null,
    [workload.members, selectedMemberId]
  );

  // Stacked cross-project chart data (either Actual or Estimated — never combined)
  const { stackedChartData, activeProjectCodes } = useMemo(() => {
    const projectCodeSet = new Set<string>();
    const rows = workload.members.map((m) => {
      const item: Record<string, string | number> = {
        name: m.member.name.split(" ")[0] ?? m.member.name,
      };
      for (const slice of m.projectBreakdown) {
        const val =
          metricView === "actual" ? slice.actualHours : slice.estimatedHours;
        if (val > 0) {
          projectCodeSet.add(slice.projectCode);
          item[slice.projectCode] = val;
        }
      }
      return item;
    });
    return {
      stackedChartData: rows,
      activeProjectCodes: Array.from(projectCodeSet).sort(),
    };
  }, [workload.members, metricView]);

  const weekHeaders = workload.members[0]?.weekly ?? [];

  const summaryKpis = [
    {
      label: "Team Members",
      value: String(workload.totalTeamMembers),
      sub: `${dataset.settings.workingCapacity.hoursPerDay}h/day configured`,
    },
    {
      label: "Total Working Capacity",
      value: `${workload.totalWorkingCapacityHours}h`,
      sub: `${formatMonthLabel(year, month, "short")} working days`,
    },
    {
      label: "Estimated Assigned",
      value: `${workload.totalEstimatedAssignedHours}h`,
      sub: "Distributed across working days",
    },
    {
      label: "Actual Recorded Effort",
      value: `${workload.totalActualRecordedHours}h`,
      sub: "Attributed by logged entry date",
    },
    {
      label: "Remaining Planned Cap.",
      value: `${workload.remainingPlannedCapacityHours}h`,
      sub: "Capacity minus estimated effort",
    },
    {
      label: "Potential Overallocation",
      value: String(workload.potentiallyOverallocatedCount),
      sub: "Members > 100% capacity",
    },
    {
      label: "Tasks Without Estimates",
      value: String(workload.tasksWithoutEstimatesCount),
      sub: "Shown as unestimated (not 0h)",
    },
    {
      label: "Historical Without PIC",
      value: String(workload.historicalActivitiesWithoutPicCount),
      sub: "Excel baseline records",
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div
          role="group"
          aria-label="Workload metric basis"
          className="inline-flex max-w-full flex-wrap gap-1 rounded-panel border border-border bg-surface p-1"
        >
          <button
            type="button"
            aria-pressed={metricView === "actual"}
            onClick={() => setMetricView("actual")}
            className={cn(
              "min-h-control-compact rounded-control px-3 py-1.5 text-table font-medium transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              metricView === "actual"
                ? "bg-selected-surface text-foreground"
                : "text-text-secondary hover:bg-muted hover:text-foreground"
            )}
          >
            Actual Tracked Hours
          </button>
          <button
            type="button"
            aria-pressed={metricView === "estimated"}
            onClick={() => setMetricView("estimated")}
            className={cn(
              "min-h-control-compact rounded-control px-3 py-1.5 text-table font-medium transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              metricView === "estimated"
                ? "bg-selected-surface text-foreground"
                : "text-text-secondary hover:bg-muted hover:text-foreground"
            )}
          >
            Estimated Assigned Hours
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="ff-toolbar justify-start [&>select]:max-w-full">
        <NativeSelect
          aria-label="Select reporting month"
          value={periodKey}
          onChange={(e) => setPeriodKey(e.target.value)}
        >
          <option value="2026-11">November 2026</option>
          <option value="2026-12">December 2026</option>
          <option value="2027-01">January 2027</option>
        </NativeSelect>

        <NativeSelect
          aria-label="Filter by project"
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
        >
          <option value="all">All Projects</option>
          {activeProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>

        <NativeSelect
          aria-label="Filter by team member"
          value={memberFilter}
          onChange={(e) => setMemberFilter(e.target.value)}
        >
          <option value="all">All Team Members</option>
          {dataset.teamMembers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </NativeSelect>

        <NativeSelect
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
        >
          <option value="all">All Roles</option>
          {roles.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </NativeSelect>

        <NativeSelect
          aria-label="Filter by task status"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as TaskStatus | "all")
          }
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="in_review">In Review</option>
          <option value="completed">Completed</option>
          <option value="planned">Planned</option>
        </NativeSelect>

        <NativeSelect
          aria-label="Filter by data source"
          value={sourceFilter}
          onChange={(e) =>
            setSourceFilter(e.target.value as DataSource | "all")
          }
        >
          <option value="all">All Sources</option>
          <option value="klaarin">Klaarin</option>
          <option value="manual">Manual</option>
          <option value="excel">Excel Baseline</option>
        </NativeSelect>
      </div>

      {/* 8 Summary Metrics */}
      <section className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-border bg-border sm:grid-cols-4">
        {summaryKpis.map((item) => (
          <div
            key={item.label}
            className="min-w-0 bg-card p-3 sm:p-4"
          >
            <div className="text-support font-medium text-muted-foreground">
              {item.label}
            </div>
            <div className="mt-1 text-section font-semibold wrap-anywhere tabular-nums-mono text-foreground">
              {item.value}
            </div>
            <div className="mt-1 text-support text-muted-foreground">
              {item.sub}
            </div>
          </div>
        ))}
      </section>

      {/* Weekly Workload Heatmap */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              Weekly Workload Heatmap —{" "}
              {metricView === "actual"
                ? "Actual Tracked Hours"
                : "Estimated Assigned Hours"}
            </CardTitle>
            <p className="text-support text-muted-foreground">
              Click any team member row to open cross-project breakdown and
              unestimated tasks. Bucket capacities reflect real working days and
              configured holidays (never assuming fixed 5-day buckets).
            </p>
          </div>
          <Badge variant="neutral">
            {formatMonthLabel(year, month, "long")}
          </Badge>
        </CardHeader>
        <TableViewport label="Team workload heatmap">
          <DataTable caption="Weekly team workload and capacity" className="min-w-[48rem]">
            <thead>
              <tr className="h-row border-b border-border bg-table-heading text-support font-medium text-text-secondary">
                <th scope="col" className="px-3 py-2 text-left">Team Member</th>
                <th scope="col" className="px-3 py-2 text-left">Role</th>
                {weekHeaders.map((wh) => (
                  <th
                    scope="col"
                    key={wh.week}
                    className="px-3 py-2 text-center whitespace-nowrap"
                  >
                    <div>{wh.label}</div>
                    <div className="text-support font-normal tabular-nums-mono">
                      {wh.workingDays}d · {wh.capacityHours}h
                    </div>
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right">
                  {metricView === "actual" ? "Actual Total" : "Est. Total"}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {metricView === "actual" ? "Est. Assigned" : "Actual Tracked"}
                </th>
                <th scope="col" className="px-3 py-2 text-right">Capacity</th>
                <th scope="col" className="px-3 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {workload.members.map((row) => (
                <tr
                  key={row.member.id}
                  className="h-row tabular-nums transition-colors hover:bg-table-row-hover"
                >
                  <td className="px-3 py-2 font-medium text-foreground whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setSelectedMemberId(row.member.id)}
                      className="text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded cursor-pointer"
                    >
                      {row.member.name}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                    {row.member.role}
                  </td>
                  {row.weekly.map((w) => {
                    const hrs =
                      metricView === "actual"
                        ? w.actualHours
                        : w.estimatedHours;
                    return (
                      <td
                        key={w.week}
                        className={cn(
                          "border-l border-border px-2 py-2 text-center tabular-nums-mono",
                          getHeatmapCellStyle(hrs, w.capacityHours)
                        )}
                        title={`${w.label} (${w.startDate} to ${w.endDate}): ${hrs}h / ${w.capacityHours}h capacity`}
                      >
                        {hrs > 0 ? `${hrs}h` : "–"}
                      </td>
                    );
                  })}
                  <td className="border-l border-border px-3 py-2 text-right tabular-nums-mono font-semibold text-foreground">
                    {metricView === "actual"
                      ? `${row.actualRecordedHours}h`
                      : `${row.estimatedAssignedHours}h`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums-mono text-muted-foreground">
                    {metricView === "actual"
                      ? `${row.estimatedAssignedHours}h`
                      : `${row.actualRecordedHours}h`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums-mono text-muted-foreground">
                    {row.availableCapacityHours}h
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <WorkloadStatusBadge status={row.statusLabel} />
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableViewport>
      </Card>

      {/* Cross-Project Stacked Bar Chart */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              Cross-Project Workload Distribution (
              {metricView === "actual" ? "Actual Hours" : "Estimated Hours"})
            </CardTitle>
            <p className="text-support text-muted-foreground">
              Estimated assigned effort and actual tracked hours are strictly
              separated and never summed together.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-support text-muted-foreground">
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            Click a member row above for detail drawer
          </span>
        </CardHeader>
        <CardContent>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={stackedChartData}
                margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="var(--border)"
                />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  axisLine={{ stroke: "var(--border)" }}
                  tickLine={false}
                />
                <YAxis
                  unit="h"
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    borderRadius: "6px",
                    fontSize: "12px",
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                {activeProjectCodes.map((code, idx) => (
                  <Bar
                    key={code}
                    dataKey={code}
                    stackId="proj"
                    fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                    maxBarSize={42}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Individual Resource Detail Drawer */}
      <Dialog
        open={selectedMember !== null}
        onOpenChange={(open) => !open && setSelectedMemberId(null)}
      >
        <SheetContent aria-describedby={undefined}>
          {selectedMember ? (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-border px-5 py-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <DialogTitle className="text-base font-semibold">
                      {selectedMember.member.name}
                    </DialogTitle>
                    <WorkloadStatusBadge status={selectedMember.statusLabel} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {selectedMember.member.role} ·{" "}
                    {selectedMember.member.department} ·{" "}
                    {formatMonthLabel(year, month, "long")}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close resource detail drawer"
                  onClick={() => setSelectedMemberId(null)}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>

              <div
                data-lenis-prevent
                className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-5 overscroll-contain"
              >
                {/* Summary KPIs */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <div className="text-support uppercase text-muted-foreground">
                      Capacity
                    </div>
                    <div className="mt-0.5 text-base font-semibold tabular-nums-mono">
                      {selectedMember.availableCapacityHours}h
                    </div>
                    <div className="text-support text-muted-foreground">
                      {selectedMember.totalWorkingDays} working days
                    </div>
                  </div>
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <div className="text-support uppercase text-muted-foreground">
                      Est. Assigned
                    </div>
                    <div className="mt-0.5 text-base font-semibold tabular-nums-mono">
                      {selectedMember.estimatedAssignedHours}h
                    </div>
                    <div className="text-support text-muted-foreground">
                      Rem. {selectedMember.remainingPlannedCapacityHours}h
                    </div>
                  </div>
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <div className="text-support uppercase text-muted-foreground">
                      Actual Recorded
                    </div>
                    <div className="mt-0.5 text-base font-semibold tabular-nums-mono">
                      {selectedMember.actualRecordedHours}h
                    </div>
                    <div className="text-support text-muted-foreground">
                      {selectedMember.activeTaskCount} active ·{" "}
                      {selectedMember.completedTaskCount} done
                    </div>
                  </div>
                </div>

                {/* Weekly Table */}
                <section className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-foreground">
                    Weekly Capacity vs Effort
                  </h3>
                  <table className="ff-table w-full border-collapse border border-border bg-card text-table">
                    <thead>
                      <tr className="border-b border-border bg-muted/50 text-support text-muted-foreground">
                        <th scope="col" className="px-2.5 py-1.5 text-left">Bucket</th>
                        <th scope="col" className="px-2.5 py-1.5 text-right">Work Days</th>
                        <th scope="col" className="px-2.5 py-1.5 text-right">Capacity</th>
                        <th scope="col" className="px-2.5 py-1.5 text-right">Estimated</th>
                        <th scope="col" className="px-2.5 py-1.5 text-right">Actual</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums-mono">
                      {selectedMember.weekly.map((w) => (
                        <tr key={w.week}>
                          <td className="px-2.5 py-1.5 font-medium">
                            {w.label}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-muted-foreground">
                            {w.workingDays}d
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-muted-foreground">
                            {w.capacityHours}h
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            {w.estimatedHours}h
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-semibold">
                            {w.actualHours}h
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>

                {/* Cross-Project Breakdown */}
                <section className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-foreground">
                    Project Allocation Breakdown (
                    {selectedMember.projectBreakdown.length})
                  </h3>
                  <div className="space-y-1.5">
                    {selectedMember.projectBreakdown.map((slice) => (
                      <div
                        key={slice.projectId}
                        className="flex items-center justify-between rounded border border-border px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold tabular-nums-mono mr-1.5">
                            {slice.projectCode}
                          </span>
                          <span className="text-muted-foreground truncate">
                            {slice.projectName}
                          </span>
                        </div>
                        <div className="shrink-0 tabular-nums-mono text-support">
                          <span className="text-muted-foreground mr-2">
                            Est {slice.estimatedHours}h
                          </span>
                          <span className="font-semibold">
                            Act {slice.actualHours}h
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Assigned Tasks & Unestimated Warning */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-foreground">
                      Assigned Tasks ({selectedMember.assignedTasks.length})
                    </h3>
                    {selectedMember.unestimatedTaskCount > 0 ? (
                      <Badge variant="warning">
                        {selectedMember.unestimatedTaskCount} Unestimated
                      </Badge>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    {selectedMember.assignedTasks.map((task) => (
                      <div
                        key={task.id}
                        className="rounded border border-border p-2.5 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="tabular-nums-mono text-support font-semibold">
                            {task.klaarinTaskId}
                          </span>
                          <TaskStatusBadge status={task.status} />
                        </div>
                        <p className="font-medium text-foreground">
                          {task.title}
                        </p>
                        <div className="flex flex-wrap items-center justify-between text-support text-muted-foreground tabular-nums-mono">
                          <span>
                            {formatShortDate(task.startDate)} –{" "}
                            {formatShortDate(task.deadline)}
                          </span>
                          <span>
                            Est:{" "}
                            {task.estimatedHours !== null
                              ? `${task.estimatedHours}h`
                              : "Unestimated"}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Separately Identified Manual Entries */}
                {selectedMember.manualEntries.length > 0 ? (
                  <section className="space-y-2 pb-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Manual Activity Records (
                      {selectedMember.manualEntries.length})
                    </h3>
                    <div className="space-y-1.5">
                      {selectedMember.manualEntries.map((ent) => (
                        <div
                          key={ent.id}
                          className="rounded border border-border p-2.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <DataSourceBadge source={ent.source} />
                            <span className="tabular-nums-mono text-support text-muted-foreground">
                              Est:{" "}
                              {ent.estimatedHours !== null
                                ? `${ent.estimatedHours}h`
                                : "Unestimated"}
                            </span>
                          </div>
                          <p className="font-medium text-foreground">
                            {ent.title}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Dialog>
    </div>
  );
}
