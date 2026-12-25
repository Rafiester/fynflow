"use client";

import Link from "next/link";
import { ExternalLink, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, SheetContent } from "@/components/ui/dialog";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  projectHealthVariant,
  type ProjectDetailDrilldown,
} from "@/features/overview/dashboard-model";

export { projectHealthVariant };

export function ProjectDetailDrawer({
  open,
  detail,
  loading,
  error,
  periodLabel,
  onRetry,
  onClose,
}: {
  open?: boolean;
  detail: ProjectDetailDrilldown | null;
  loading: boolean;
  error: string | null;
  periodLabel: string;
  onRetry?: () => void;
  onClose: () => void;
}) {
  const isOpen = open ?? (loading || Boolean(error) || detail !== null);
  const project = detail?.project;

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && onClose()}>
      <SheetContent aria-describedby={undefined}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-section font-semibold wrap-anywhere">
                {project ? project.projectName : loading ? "Loading project details…" : "Project Details"}
              </DialogTitle>
              {project ? (
                <Badge variant={projectHealthVariant(project.health)}>{project.health}</Badge>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {project
                ? `${project.projectCode} · Status: ${project.nativeProjectStatus}${periodLabel ? ` · ${periodLabel}` : ""}`
                : loading
                  ? "Retrieving synchronized project health, deadlines, and hours…"
                  : error
                    ? "Project details request failed"
                    : "Project details unavailable"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {project?.klaarinUrl ? (
              <a
                href={project.klaarinUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1 rounded-control border border-border px-2.5 text-xs font-medium hover:bg-muted"
              >
                <span>Open in Klaarin</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
            <Button variant="ghost" size="icon-sm" aria-label="Close project detail drawer" onClick={onClose}>
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <div data-lenis-prevent className="flex-1 space-y-5 overflow-y-auto px-4 py-4 overscroll-contain">
          {loading ? (
            <p className="text-xs text-muted-foreground">Loading synchronized project health, deadlines, and working hours…</p>
          ) : error ? (
            <div className="space-y-2 rounded-panel border border-status-warning-border bg-status-warning-surface px-3 py-2.5 text-xs text-status-warning-foreground">
              <p>{error}</p>
              <div className="flex items-center gap-2">
                {onRetry ? (
                  <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
              </div>
            </div>
          ) : detail && project ? (
            <>
              {/* Classification Reasons */}
              <section className="space-y-1.5 rounded-panel border border-border bg-muted/20 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Health Classification Reasons</h3>
                  {project.projectId ? (
                    <Link href="/timeline" className="text-xs font-medium underline underline-offset-2 hover:text-foreground text-muted-foreground">
                      View Master Timeline
                    </Link>
                  ) : null}
                </div>
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {project.healthReasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
                <p className="pt-1 text-[11px] text-muted-foreground">
                  Last task sync: {project.lastTaskSyncAt ? formatTimestampJakarta(project.lastTaskSyncAt) : "Not synced"} · Review/blocked durations reflect elapsed days since task updatedAt.
                </p>
              </section>

              {/* Summary Strip */}
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-md border border-border p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Task Completion</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {project.taskCompletionPct !== null ? `${project.taskCompletionPct.toFixed(1)}%` : "Not Available"}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    {project.completedTasks}/{project.eligibleTotalTasks} tasks
                  </div>
                </div>
                <div className="rounded-md border border-border p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Overdue / Upcoming</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {project.overdueTasks} / {project.upcomingDeadlines}
                  </div>
                  <div className="text-[10px] text-muted-foreground tabular-nums">
                    {project.missingDeadlines} missing deadline
                  </div>
                </div>
                <div className="rounded-md border border-border p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Actual Hours</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {project.actualHours !== null ? `${project.actualHours.toFixed(1)}h` : "Unavailable"}
                  </div>
                  <div className="text-[10px] text-muted-foreground">Period logged time</div>
                </div>
                <div className="rounded-md border border-border p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">Estimated Effort</div>
                  <div className="mt-0.5 text-section font-semibold wrap-anywhere tabular-nums">
                    {project.estimatedHours !== null ? `${project.estimatedHours.toFixed(1)}h` : "Unestimated"}
                  </div>
                  <div className="text-[10px] text-muted-foreground">Separate from actuals</div>
                </div>
              </div>

              {/* Status Distribution */}
              {detail.statusDistribution.length > 0 ? (
                <section className="space-y-1.5 text-xs">
                  <h3 className="font-semibold">Task Status Distribution</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.statusDistribution.map((s) => (
                      <Badge key={s.status} variant="neutral">
                        {s.status}: {s.count}
                      </Badge>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Member Contributions */}
              <section className="space-y-1.5 text-xs">
                <h3 className="font-semibold">Member Contributions ({detail.memberContributions.length})</h3>
                {detail.memberContributions.length > 0 ? (
                  <div className="overflow-auto rounded-md border border-border">
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="bg-muted text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-2.5 py-1.5">Member</th>
                          <th scope="col" className="px-2.5 py-1.5 text-right">Tasks</th>
                          <th scope="col" className="px-2.5 py-1.5 text-right">Actual Hours</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {detail.memberContributions.map((m) => (
                          <tr key={m.externalUserId}>
                            <td className="px-2.5 py-1.5 font-medium">{m.displayName}</td>
                            <td className="px-2.5 py-1.5 text-right">{m.taskCount}</td>
                            <td className="px-2.5 py-1.5 text-right">{m.actualHours.toFixed(2)}h</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-muted-foreground">No member time or task contributions recorded for this project.</p>
                )}
              </section>

              {/* Overdue Tasks */}
              {detail.overdueTasks.length > 0 ? (
                <section className="space-y-1.5 text-xs">
                  <h3 className="font-semibold text-status-danger-foreground">Overdue Tasks ({detail.overdueTasks.length})</h3>
                  <div className="space-y-1.5">
                    {detail.overdueTasks.map((t) => (
                      <div key={t.externalTaskId} className="flex items-start justify-between gap-2 rounded border border-border p-2.5">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">{t.title}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {t.assigneeName ?? "Unassigned"} · Due {t.deadline} ({t.overdueDays}d overdue · {t.overdueSeverity})
                          </p>
                        </div>
                        {t.url ? (
                          <a href={t.url} target="_blank" rel="noopener noreferrer" aria-label={`Open task ${t.externalTaskId}`} className="text-muted-foreground hover:text-foreground">
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Review / Stale Bottlenecks */}
              {detail.reviewBottlenecks.length > 0 ? (
                <section className="space-y-1.5 text-xs">
                  <h3 className="font-semibold">Review &amp; Blocked Stale Activity ({detail.reviewBottlenecks.length})</h3>
                  <div className="space-y-1.5">
                    {detail.reviewBottlenecks.map((t) => (
                      <div key={t.externalTaskId} className="rounded border border-border p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{t.title}</span>
                          <Badge variant="warning">{t.status}</Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {t.assigneeName ?? "Unassigned"} · Last Updated {t.daysSinceLastUpdate}d ago
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Recent Synchronized Task Activity */}
              <section className="space-y-1.5 pb-2 text-xs">
                <h3 className="font-semibold">Recent Synchronized Task Activity ({detail.recentActivity.length})</h3>
                <div className="space-y-1">
                  {detail.recentActivity.slice(0, 8).map((t) => (
                    <div key={t.externalTaskId} className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5">
                      <div className="min-w-0">
                        <span className="truncate font-medium">{t.title}</span>
                        <span className="ml-2 text-[11px] text-muted-foreground">{t.status}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                        {t.daysSinceLastUpdate}d ago
                      </span>
                    </div>
                  ))}
                  {detail.recentActivity.length === 0 ? (
                    <p className="text-muted-foreground">No synchronized task activity recorded yet.</p>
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
