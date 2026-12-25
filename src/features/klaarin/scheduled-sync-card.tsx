"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { Switch } from "@/components/ui/controls";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { klaarinErrorMessage, type KlaarinConnectionSummary } from "./connection-model";
import { invalidateKlaarinOperationalQueries } from "@/lib/query/cache-invalidation";
import { automationStatusBadgeVariant, resolveAutomationReadiness } from "./klaarin-overview-tab";
import {
  scheduledStepKeys,
  type KlaarinAutomationOverview, type ScheduledRunStatus, type ScheduledStepKey,
} from "./schedule-model";

const endpoint = "/api/workspace/klaarin/schedule";
const timestamp = (value: string | null) => (value ? formatTimestampJakarta(value) : "—");

function statusVariant(status: ScheduledRunStatus): "success" | "warning" | "error" | "info" | "neutral" {
  switch (status) {
    case "succeeded":
      return "success";
    case "partial":
      return "warning";
    case "failed":
      return "error";
    case "running":
      return "info";
    case "skipped":
    default:
      return "neutral";
  }
}

const stepLabel: Record<ScheduledStepKey, string> = {
  projects: "Projects",
  teams: "Teams",
  calendar: "Holidays",
  workload: "Workload",
  timeLogs: "Time Logs",
  tasks: "Tasks",
};

export function KlaarinScheduledSyncCard({
  accountId,
  connection,
}: {
  accountId: string | undefined;
  connection: KlaarinConnectionSummary | undefined;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["klaarin-automation-overview", accountId];
  const [busy, setBusy] = useState<"run" | "retry" | "toggle" | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const [runsPage, setRunsPage] = useState(1);

  const query = useQuery({
    queryKey,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<KlaarinAutomationOverview> => {
      const res = await fetch(endpoint, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Could not load scheduled synchronization status.");
      return body;
    },
  });

  const data = query.data;
  const readiness = resolveAutomationReadiness(data);
  const runs = data?.runs ?? [];
  const latestRun = runs[0] ?? null;
  const lastSucceededRun = runs.find((r) => r.status === "succeeded") ?? null;
  const retryableRun = runs.find((r) => (r.status === "partial" || r.status === "failed") && r.attempt < r.max_attempts) ?? null;
  const runsPerPage = 5;
  const totalRunPages = Math.max(1, Math.ceil(runs.length / runsPerPage));
  const safeRunsPage = Math.min(runsPage, totalRunPages);
  const pagedRuns = runs.slice((safeRunsPage - 1) * runsPerPage, safeRunsPage * runsPerPage);
  const manualSyncAuthorized = Boolean(connection?.details && !connection.error);

  async function runAction(
    kind: "run" | "retry" | "toggle",
    payload: unknown,
    successMsg: string,
  ) {
    setBusy(kind);
    setFeedback(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Scheduled sync action failed.");
      setFeedback({ tone: "success", text: successMsg });
      await invalidateKlaarinOperationalQueries(queryClient);
    } catch (err) {
      setFeedback({ tone: "warning", text: err instanceof Error ? err.message : "Action failed." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="klaarin-automation-heading" className="min-w-0 space-y-4 rounded-panel border border-border bg-card p-4 shadow-panel sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="klaarin-automation-heading" className="text-subsection font-semibold">
            Automatic Daily Sync &amp; Job Monitoring
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Daily schedule ({data?.schedule.cronUtc ?? "0 2 * * *"} UTC = {data?.schedule.localTimeWib ?? "09:00"} {data?.schedule.timezone ?? "Asia/Jakarta"}) via Supabase Cron &amp; Vercel orchestration.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {readiness ? (
            <Badge variant={automationStatusBadgeVariant(readiness.effectiveStatus)}>
              {readiness.label}
            </Badge>
          ) : (
            <Badge variant="neutral">Loading Status…</Badge>
          )}
        </div>
      </div>

      {data && !data.schedule.migrationApplied ? (
        <SectionMessage tone="warning" role="status">
          <strong>Status Unavailable:</strong> Phase 5 migration (<code>20261210161956_klaarin_scheduled_sync.sql</code>) has not been applied to this database yet.
        </SectionMessage>
      ) : null}

      {data && data.schedule.migrationApplied && readiness && !readiness.mandatoryConfigReady ? (
        <SectionMessage tone="warning" role="status" className="[&>div:last-child]:flex-1">
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Setup Required:</strong> Automatic daily cron is not ready ({readiness.missingPrerequisites.join(", ")}). Manual synchronization remains available whenever OAuth is connected.
              </span>
            </div>
            <details className="rounded-control border border-border/80 bg-card/70 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-foreground">
                Scheduler setup &amp; presence verification checklist
              </summary>
              <ul className="mt-2 space-y-1.5 text-muted-foreground">
                <li className="flex items-center justify-between gap-2">
                  <span><code>KLAARIN_CRON_SECRET</code> (Vercel server env)</span>
                  <Badge variant={data.schedule.cronSecretConfigured ? "success" : "warning"}>
                    {data.schedule.cronSecretConfigured ? "Configured" : "Missing"}
                  </Badge>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span><code>klaarin_daily_sync_url</code> (Supabase Vault secret)</span>
                  <Badge variant={data.schedule.vaultUrlConfigured ? "success" : "warning"}>
                    {data.schedule.vaultUrlConfigured ? "Configured" : "Pending"}
                  </Badge>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span><code>klaarin_daily_sync_secret</code> (Supabase Vault secret)</span>
                  <Badge variant={data.schedule.vaultSecretConfigured ? "success" : "warning"}>
                    {data.schedule.vaultSecretConfigured ? "Configured" : "Pending"}
                  </Badge>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span><code>pg_cron</code> job <code>{data.schedule.jobName}</code> ({data.schedule.cronUtc} {data.schedule.dbTimezone ?? "UTC"})</span>
                  <Badge variant={data.schedule.jobActive ? "success" : "warning"}>
                    {data.schedule.jobActive ? "Active" : "Inactive"}
                  </Badge>
                </li>
              </ul>
              <p className="mt-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                Secret values are never exposed in UI responses. Provision secrets on Vercel and Supabase Vault, run <strong>Run Full Sync Now</strong> to verify, then enable the <code>{data.schedule.jobName}</code> job in Supabase Cron.
              </p>
            </details>
          </div>
        </SectionMessage>
      ) : null}

      {connection?.error ? (
        <SectionMessage tone="warning" role="status">
          Klaarin OAuth connection requires attention ({klaarinErrorMessage[connection.error]}) before scheduled or manual runs can succeed.
        </SectionMessage>
      ) : null}

      {query.error ? <SectionMessage tone="warning" role="status">{query.error.message}</SectionMessage> : null}
      {feedback ? <SectionMessage tone={feedback.tone} role="status">{feedback.text}</SectionMessage> : null}

      {/* Effective Runtime Readiness vs Saved Preference */}
      <div className="space-y-3 rounded-panel border border-border bg-muted/30 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-medium text-foreground">
              Scheduler State: {readiness?.label ?? "—"}
              <span className="ml-2 font-normal text-muted-foreground">
                (Saved preference: {data ? (data.dailyAutoSyncEnabled ? "Enabled" : "Disabled") : "—"})
              </span>
            </div>
            <p className="mt-0.5 text-muted-foreground">
              {readiness?.summary ?? "Inspecting scheduler readiness…"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Switch
              checked={Boolean(data?.dailyAutoSyncEnabled)}
              disabled={
                busy !== null ||
                !data ||
                (!data.dailyAutoSyncEnabled && !readiness?.mandatoryConfigReady)
              }
              aria-label="Desired daily automatic Klaarin synchronization preference"
              onCheckedChange={(checked) =>
                void runAction(
                  "toggle",
                  { action: "toggle_auto_sync", enabled: checked },
                  checked
                    ? "Auto-sync preference saved as enabled."
                    : "Auto-sync preference paused.",
                )
              }
            />
            <span className="text-xs font-medium text-muted-foreground">
              {data?.dailyAutoSyncEnabled
                ? (readiness?.mandatoryConfigReady ? "Preference: Enabled" : "Preference: Enabled (awaiting setup)")
                : "Preference: Disabled"}
            </span>
          </div>
        </div>

        <dl className="grid gap-2 border-t border-border/60 pt-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-[11px] text-muted-foreground">Schedule &amp; Timezone</dt>
            <dd className="mt-0.5 font-medium text-foreground tabular-nums">
              {data?.schedule.localTimeWib ?? "09:00"} WIB ({data?.schedule.cronUtc ?? "0 2 * * *"} {data?.schedule.dbTimezone ?? "UTC"})
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">Next Scheduled Execution</dt>
            <dd className="mt-0.5 font-medium text-foreground tabular-nums">
              {readiness?.nextScheduledWindowGuaranteed && data
                ? timestamp(data.schedule.nextRunAt)
                : `Not scheduled (${data?.schedule.jobActive ? "setup incomplete" : "cron inactive"})`}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">Last Attempted Sync</dt>
            <dd className="mt-0.5 font-medium text-foreground tabular-nums">
              {latestRun ? `${timestamp(latestRun.started_at)} (${latestRun.trigger})` : "Never"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">Last Successful Sync</dt>
            <dd className="mt-0.5 font-medium text-foreground tabular-nums">
              {lastSucceededRun ? timestamp(lastSucceededRun.finished_at ?? lastSucceededRun.started_at) : "Never"}
            </dd>
          </div>
        </dl>
      </div>

      {/* Data Freshness Indicators */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(data?.freshness.domains ?? []).map((domain) => (
          <div key={domain.key} className="rounded-panel border border-border p-2.5 text-xs">
            <div className="flex items-center justify-between gap-1">
              <span className="font-medium">{domain.label}</span>
              <Badge variant={!domain.lastSyncedAt ? "neutral" : domain.isStale ? "warning" : "success"}>
                {!domain.lastSyncedAt ? "Missing" : domain.isStale ? "Stale" : "Fresh"}
              </Badge>
            </div>
            <div className="mt-1 truncate text-[11px] text-muted-foreground tabular-nums">
              {timestamp(domain.lastSyncedAt)}
            </div>
          </div>
        ))}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          loading={busy === "run"}
          disabled={busy !== null || !manualSyncAuthorized}
          onClick={() => void runAction("run", { action: "run_now" }, "Full Klaarin synchronization finished.")}
        >
          Run Full Sync Now
        </Button>
        {retryableRun ? (
          <Button
            size="sm"
            variant="outline"
            loading={busy === "retry"}
            disabled={busy !== null}
            onClick={() => void runAction("retry", { action: "retry", runId: retryableRun.id }, "Retry attempt completed.")}
          >
            Retry Failed Steps (Attempt {retryableRun.attempt + 1}/{retryableRun.max_attempts})
          </Button>
        ) : null}
        <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh Status
        </Button>
        {!manualSyncAuthorized ? (
          <span className="text-xs text-muted-foreground">Authorize Klaarin on Overview to enable manual sync.</span>
        ) : latestRun?.next_retry_at ? (
          <span className="text-xs text-muted-foreground">
            Next retry eligible: {timestamp(latestRun.next_retry_at)}
          </span>
        ) : null}
      </div>

      {/* Paginated Scheduled Runs History */}
      <div tabIndex={0} role="region" aria-label="Klaarin automated sync history" className="overflow-auto rounded-panel border border-border">
        <table className="w-full text-left text-xs">
          <caption className="px-3 py-2 text-left font-medium">
            Orchestration Run History ({runs.length})
          </caption>
          <thead className="bg-muted text-text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2">Started (WIB)</th>
              <th scope="col" className="px-3 py-2">Trigger</th>
              <th scope="col" className="px-3 py-2">Status</th>
              <th scope="col" className="px-3 py-2">Attempt</th>
              <th scope="col" className="px-3 py-2">Step Outcomes</th>
              <th scope="col" className="px-3 py-2">Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {pagedRuns.map((run) => (
              <tr key={run.id}>
                <td className="px-3 py-2 whitespace-nowrap">{timestamp(run.started_at)}</td>
                <td className="px-3 py-2 font-mono">{run.trigger}</td>
                <td className="px-3 py-2">
                  <Badge variant={statusVariant(run.status)}>{run.status}</Badge>
                </td>
                <td className="px-3 py-2">{run.attempt}/{run.max_attempts}</td>
                <td className="px-3 py-2">
                  <details className="text-[11px]">
                    <summary className="cursor-pointer font-medium text-foreground">
                      {scheduledStepKeys.filter((k) => run.steps[k]?.status === "succeeded").length}/{scheduledStepKeys.filter((k) => Boolean(run.steps[k])).length} step(s) succeeded
                    </summary>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {scheduledStepKeys.map((key) => {
                        const step = run.steps[key];
                        if (!step) return null;
                        return (
                          <Badge
                            key={key}
                            variant={step.status === "succeeded" ? "success" : step.status === "failed" ? "error" : "neutral"}
                            title={step.message ?? (step.error ? klaarinErrorMessage[step.error] : undefined)}
                          >
                            {stepLabel[key]}: {step.status}{step.retries > 0 ? ` (${step.retries}r)` : ""}
                          </Badge>
                        );
                      })}
                    </div>
                  </details>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {run.error ? klaarinErrorMessage[run.error] : "—"}
                </td>
              </tr>
            ))}
            {runs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-3 text-muted-foreground">
                  No orchestration runs recorded yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {runs.length > runsPerPage ? (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="tabular-nums">Page {safeRunsPage} of {totalRunPages}</span>
          <div className="flex gap-2">
            <Button size="xs" variant="outline" disabled={safeRunsPage <= 1} onClick={() => setRunsPage(safeRunsPage - 1)}>
              Previous
            </Button>
            <Button size="xs" variant="outline" disabled={safeRunsPage >= totalRunPages} onClick={() => setRunsPage(safeRunsPage + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {/* Postgres pg_cron & pg_net logs */}
      {(data?.cronRuns.length || data?.httpResponses.length) ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">
            Postgres pg_cron &amp; pg_net telemetry ({data.cronRuns.length} cron runs · {data.httpResponses.length} HTTP callbacks)
          </summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <div>
              <h3 className="mb-1 font-medium text-muted-foreground">cron.job_run_details</h3>
              <ul className="space-y-1 text-muted-foreground">
                {data.cronRuns.map((row) => (
                  <li key={row.runid}>
                    {timestamp(row.start_time)} · <span className="font-mono">{row.status}</span>
                    {row.return_message ? ` · ${row.return_message}` : ""}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-1 font-medium text-muted-foreground">net._http_response</h3>
              <ul className="space-y-1 text-muted-foreground">
                {data.httpResponses.map((res) => (
                  <li key={res.id}>
                    {timestamp(res.created)} · HTTP {res.status_code ?? "—"}
                    {res.timed_out ? " (timed out)" : ""}
                    {res.error_msg ? ` · ${res.error_msg}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      ) : null}
    </section>
  );
}
