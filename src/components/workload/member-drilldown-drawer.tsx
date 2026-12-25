"use client";

import { ExternalLink, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, SheetContent } from "@/components/ui/dialog";
import {
  progressBadgeVariant,
  type MemberWorkloadDrilldown,
} from "@/features/klaarin/workload-dashboard-model";

export { progressBadgeVariant };

function formatHours(value: number | null): string {
  if (value === null) return "Data Unavailable";
  return `${value.toFixed(1)}h`;
}

function formatPct(value: number | null, zeroCap?: boolean): string {
  if (zeroCap) return "Not Applicable";
  if (value === null) return "Data Unavailable";
  return `${value.toFixed(1)}%`;
}

export function MemberDrilldownDrawer({
  open,
  drilldown,
  loading,
  error,
  periodLabel,
  monthlyTargetPct,
  isProjectFiltered,
  onRetry,
  onClose,
}: {
  open?: boolean;
  drilldown: MemberWorkloadDrilldown | null;
  loading: boolean;
  error: string | null;
  periodLabel: string;
  monthlyTargetPct: number;
  isProjectFiltered: boolean;
  onRetry?: () => void;
  onClose: () => void;
}) {
  const isOpen = open ?? (loading || Boolean(error) || drilldown !== null);
  const member = drilldown?.member;

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && onClose()}>
      <SheetContent aria-describedby={undefined}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-section font-semibold wrap-anywhere">
                {member ? member.displayName : loading ? "Loading member workload…" : "Member Workload"}
              </DialogTitle>
              {member ? (
                <Badge variant={progressBadgeVariant(member.progressStatus)}>
                  {member.progressStatus}
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {member
                ? `${member.workspaceRole ?? "Member"} · ${member.teamNames.join(", ") || "No team"}${periodLabel ? ` · ${periodLabel}` : ""}`
                : loading
                  ? "Retrieving synchronized member workload breakdown…"
                  : error
                    ? "Member workload request failed"
                    : "Member workload unavailable"}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close member workload drawer"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <div data-lenis-prevent className="flex-1 space-y-5 overflow-y-auto px-4 py-4 overscroll-contain">
          {loading ? (
            <div className="space-y-3 text-xs text-muted-foreground">
              <p>Loading synchronized member hours, project allocation, and task breakdown…</p>
            </div>
          ) : error ? (
            <div className="space-y-2 rounded-panel border border-status-warning-border bg-status-warning-surface px-3 py-2.5 text-xs text-status-warning-foreground">
              <p>{error}</p>
              <div className="flex items-center gap-2">
                {onRetry ? <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button> : null}
                <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
              </div>
            </div>
          ) : drilldown && member ? (
            <>
              {/* Period Summary Cards */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Period Actual</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {formatHours(member.actualPeriodHours)}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    {formatPct(member.actualPeriodUtilizationPct, member.effectivePeriodCapacityHours === 0)}
                    {isProjectFiltered ? " project share" : " utilization"}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Estimated Effort</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {member.estimatedAssignedHours !== null ? `${member.estimatedAssignedHours.toFixed(1)}h` : "Unestimated"}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    {member.assignedTaskCount} tasks · {member.unestimatedTaskCount} unest.
                  </div>
                </div>
                <div className="rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Period Capacity</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {member.effectivePeriodCapacityHours !== null
                      ? `${member.effectivePeriodCapacityHours.toFixed(1)}h`
                      : "Unavailable"}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {member.capacitySource === "klaarin_native" ? "Native Klaarin" : "Calendar WIB"}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Monthly Target ({monthlyTargetPct}%)</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {formatHours(member.fullMonthTargetHours)}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    Rem. {member.remainingHoursToTarget !== null ? `${member.remainingHoursToTarget.toFixed(1)}h` : "—"}
                  </div>
                </div>
              </div>

              {/* Monthly Target Progress */}
              <section className="space-y-2 rounded-panel border border-border p-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Monthly Target Progress ({monthlyTargetPct}%)</h3>
                  <span className="tabular-nums text-muted-foreground">
                    Full-month: {formatPct(member.fullMonthUtilizationPct, member.fullMonthCapacityHours === 0)} · MTD: {formatPct(member.monthToDateUtilizationPct, member.elapsedMonthCapacityHours === 0)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                  <div>
                    <span className="text-muted-foreground">Month Actual</span>
                    <div className="font-medium tabular-nums">{formatHours(member.actualMonthHours)}</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Expected through cutoff</span>
                    <div className="font-medium tabular-nums">
                      {member.expectedHoursThroughElapsed !== null ? `${member.expectedHoursThroughElapsed.toFixed(1)}h` : "—"}
                    </div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Target Attainment</span>
                    <div className="font-medium tabular-nums">
                      {member.targetAttainmentPct !== null ? `${member.targetAttainmentPct.toFixed(1)}%` : "—"}
                    </div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Remaining Month Cap.</span>
                    <div className="font-medium tabular-nums">
                      {member.remainingMonthCapacityHours !== null ? `${member.remainingMonthCapacityHours.toFixed(1)}h` : "—"}
                    </div>
                  </div>
                </div>
              </section>

              {/* Native Klaarin Workload Snapshot (strictly separated) */}
              {member.nativeWorkload ? (
                <section className="space-y-1.5 rounded-panel border border-border bg-muted/20 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">Native Klaarin Workload Snapshot</h3>
                    <Badge variant={member.nativeWorkload.timeDataAvailable ? "success" : "info"}>
                      {member.nativeWorkload.timeDataAvailable ? "Native time data" : "Estimate fallback"}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums sm:grid-cols-6">
                    <div><span className="text-muted-foreground">Active</span><div className="font-medium">{member.nativeWorkload.activeHours}h</div></div>
                    <div><span className="text-muted-foreground">Remaining</span><div className="font-medium">{member.nativeWorkload.remainingHours}h</div></div>
                    <div><span className="text-muted-foreground">Todo</span><div className="font-medium">{member.nativeWorkload.todoHours}h</div></div>
                    <div><span className="text-muted-foreground">In Progress</span><div className="font-medium">{member.nativeWorkload.inProgressHours}h</div></div>
                    <div><span className="text-muted-foreground">Completed</span><div className="font-medium">{member.nativeWorkload.completedHours}h</div></div>
                    <div><span className="text-muted-foreground">Native Util.</span><div className="font-medium">{member.nativeWorkload.utilizationPercentage}%</div></div>
                  </div>
                </section>
              ) : null}

              {/* Daily Logged Working Hours (WIB) */}
              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold">Daily Working Hours (Asia/Jakarta)</h3>
                <div className="max-h-56 overflow-auto rounded-md border border-border">
                  <table className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 bg-muted text-muted-foreground">
                      <tr className="border-b border-border">
                        <th scope="col" className="px-2.5 py-1.5 text-left">Date</th>
                        <th scope="col" className="px-2.5 py-1.5 text-left">Day Type</th>
                        <th scope="col" className="px-2.5 py-1.5 text-right">Capacity</th>
                        <th scope="col" className="px-2.5 py-1.5 text-right">Actual Logged</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums">
                      {drilldown.dailyHours.map((day) => (
                        <tr key={day.date}>
                          <td className="px-2.5 py-1.5 font-mono">{day.date}</td>
                          <td className="px-2.5 py-1.5 text-muted-foreground">
                            {day.isHoliday ? "Holiday" : day.isWeekend ? "Weekend" : "Working Day"}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-muted-foreground">
                            {day.capacityHours !== null ? `${day.capacityHours.toFixed(1)}h` : "—"}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-medium">
                            {day.actualHours !== null ? `${day.actualHours.toFixed(2)}h` : "Unavailable"}
                            {day.runningTimerCount > 0 ? ` (+${day.runningTimerCount} active)` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Project Allocation */}
              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold">Project Breakdown ({drilldown.projectBreakdown.length})</h3>
                <div className="space-y-1.5">
                  {drilldown.projectBreakdown.map((slice) => (
                    <div key={slice.projectKey} className="flex items-center justify-between rounded border border-border px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <span className="mr-1.5 font-mono text-[11px] font-semibold">{slice.projectCode}</span>
                        <span className="truncate">{slice.projectName}</span>
                        {!slice.isMapped ? (
                          <span className="ml-1.5 text-[10px] text-muted-foreground">(Unmapped)</span>
                        ) : null}
                      </div>
                      <div className="shrink-0 tabular-nums text-[11px]">
                        <span className="mr-2 text-muted-foreground">
                          Est {slice.estimatedHours !== null ? `${slice.estimatedHours.toFixed(1)}h` : "—"}
                        </span>
                        <span className="font-semibold">Act {slice.actualHours.toFixed(2)}h</span>
                      </div>
                    </div>
                  ))}
                  {drilldown.projectBreakdown.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No project breakdown entries in this period.</p>
                  ) : null}
                </div>
              </section>

              {/* Assigned Tasks */}
              <section className="space-y-2 pb-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold">Visible Tasks ({drilldown.tasks.length})</h3>
                  {member.unestimatedTaskCount > 0 ? (
                    <Badge variant="warning">{member.unestimatedTaskCount} Missing Estimate</Badge>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  {drilldown.tasks.map((task) => (
                    <div key={task.externalTaskId} className="space-y-1 rounded border border-border p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold">#{task.externalTaskId}</span>
                        <div className="flex items-center gap-1.5">
                          {task.archived ? <Badge variant="neutral">Archived</Badge> : null}
                          <Badge variant="neutral">{task.status}</Badge>
                          {task.url ? (
                            <a
                              href={task.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open task ${task.externalTaskId} in Klaarin`}
                              className="inline-flex items-center text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                          ) : null}
                        </div>
                      </div>
                      <p className="font-medium text-foreground">{task.name}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                        <span>{task.projectName}</span>
                        <span>
                          Est: {task.estimatedHours !== null ? `${task.estimatedHours.toFixed(1)}h` : "Unestimated"} · Act:{" "}
                          {task.actualHoursInPeriod !== null ? `${task.actualHoursInPeriod.toFixed(2)}h` : "Unavailable"}
                        </span>
                      </div>
                    </div>
                  ))}
                  {drilldown.tasks.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No non-private task directory rows overlap this period. Time entries above still include authorized logged hours.
                    </p>
                  ) : null}
                </div>
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Dialog>
  );
}
