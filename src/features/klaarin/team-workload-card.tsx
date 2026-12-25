"use client";

import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  klaarinErrorMessage, missingKlaarinWorkloadScopes,
  type KlaarinConnectionSummary,
} from "./connection-model";
import {
  type KlaarinTeamMemberRow, type KlaarinTeamRecord,
  type KlaarinWorkloadOverview, type KlaarinWorkloadSyncRun,
} from "./workload-model";
import { getCurrentJakartaMonthBounds } from "@/lib/calculations/klaarin-workload";
import { invalidateKlaarinOperationalQueries } from "@/lib/query/cache-invalidation";

const endpoint = "/api/workspace/klaarin/workload";
const field =
  "min-h-8 min-w-0 rounded-control border border-input bg-background px-2 py-1 text-xs text-foreground [color-scheme:light] dark:[color-scheme:dark]";
const timestamp = (value: string | null) => (value ? formatTimestampJakarta(value) : "—");

function formatHours(seconds: number | null): string {
  if (seconds === null) return "Unavailable";
  return `${(seconds / 3600).toFixed(2)}h`;
}

function availabilityBadge(row: KlaarinTeamMemberRow) {
  switch (row.availability_status) {
    case "leave":
      return { label: "On leave", variant: "warning" as const };
    case "holiday":
      return { label: "Holiday", variant: "neutral" as const };
    case "time_data":
      return { label: "Time data", variant: "success" as const };
    case "estimate_fallback":
      return { label: "Estimate fallback", variant: "info" as const };
    default:
      return { label: "No data", variant: "neutral" as const };
  }
}

function buildTeamTree(teams: KlaarinTeamRecord[]) {
  const byId = new Set(teams.map((t) => t.external_team_id));
  const children = new Map<number | null, KlaarinTeamRecord[]>();
  for (const team of teams) {
    const parentKey = team.parent_team_id !== null && byId.has(team.parent_team_id) ? team.parent_team_id : null;
    const list = children.get(parentKey) ?? [];
    list.push(team);
    children.set(parentKey, list);
  }
  const ordered: { team: KlaarinTeamRecord; depth: number }[] = [];
  function walk(parentId: number | null, depth: number) {
    for (const child of children.get(parentId) ?? []) {
      ordered.push({ team: child, depth });
      walk(child.external_team_id, depth + 1);
    }
  }
  walk(null, 0);
  return ordered;
}

async function runTimeSync(
  body: { action: "sync_time_logs"; periodFrom: string; periodTo: string },
  onProgress: (run: KlaarinWorkloadSyncRun) => void,
): Promise<{ run?: KlaarinWorkloadSyncRun; error?: string }> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => null);
    return { error: payload?.error ?? "Time log synchronization could not start." };
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let latest: KlaarinWorkloadSyncRun | undefined;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      let boundary = buffer.indexOf("\n");
      while (boundary >= 0) {
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 1);
        boundary = buffer.indexOf("\n");
        if (!line.trim()) continue;
        const event = JSON.parse(line) as { run?: KlaarinWorkloadSyncRun; error?: string };
        if (event.error) return { error: event.error };
        if (event.run) {
          latest = event.run;
          onProgress(event.run);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return latest ? { run: latest } : { error: "Stream ended before sync confirmation. Refresh history." };
}

export function KlaarinTeamWorkloadCard({
  accountId,
  connection,
  onUpgradePermissions,
  upgrading,
}: {
  accountId: string | undefined;
  connection: KlaarinConnectionSummary | undefined;
  onUpgradePermissions: () => void;
  upgrading: boolean;
}) {
  const queryClient = useQueryClient();
  const defaults = getCurrentJakartaMonthBounds();
  const [periodFrom, setPeriodFrom] = useState(defaults.periodFrom);
  const [periodTo, setPeriodTo] = useState(defaults.periodTo);
  const [selectedIds, setSelectedIds] = useState<number[] | null>(null);
  const [busyKind, setBusyKind] = useState<"teams" | "selection" | "time_logs" | "workload" | "calendar" | null>(null);
  const [streamRun, setStreamRun] = useState<KlaarinWorkloadSyncRun | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "warning"; text: string } | null>(null);

  const queryKey = ["klaarin-workload-overview", accountId];
  const query = useQuery({
    queryKey: [...queryKey, periodFrom, periodTo],
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<KlaarinWorkloadOverview> => {
      const params = new URLSearchParams({ periodFrom, periodTo });
      const response = await fetch(`${endpoint}?${params}`, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "Could not load synchronized team workload data.");
      return body;
    },
  });

  const data = query.data;
  const activeSelection = selectedIds ?? data?.selectedTeamIds ?? [];

  const details = connection?.details;
  const missingScopes = missingKlaarinWorkloadScopes(details);
  const connected = Boolean(details && connection?.expiresAt && !connection.error);
  const canReadTeams = Boolean(details?.teamAccess);
  const canReadTime = Boolean(details?.timeAccess);
  const canReadWorkload = Boolean(details?.workloadAccess);
  const canReadHolidays = Boolean(details?.holidayAccess);

  const tree = buildTeamTree(data?.teams ?? []);

  async function runSimpleAction(
    kind: "teams" | "selection" | "workload" | "calendar",
    payload: unknown,
    successText: string,
  ) {
    setBusyKind(kind);
    setFeedback(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "Synchronization failed.");
      if (kind === "selection") setSelectedIds(null);
      setFeedback({ tone: "success", text: successText });
      await invalidateKlaarinOperationalQueries(queryClient);
    } catch (error) {
      setFeedback({ tone: "warning", text: error instanceof Error ? error.message : "Action failed." });
    } finally {
      setBusyKind(null);
    }
  }

  async function handleSyncTimeLogs() {
    setBusyKind("time_logs");
    setFeedback(null);
    setStreamRun(null);
    try {
      const res = await runTimeSync(
        { action: "sync_time_logs", periodFrom, periodTo },
        (run) => setStreamRun(run),
      );
      if (res.error) {
        setFeedback({ tone: "warning", text: res.error });
      } else if (res.run) {
        setFeedback({
          tone: "success",
          text: `Time logs synchronized (${res.run.retrieved} entries retrieved across ${res.run.pages} chunks).`,
        });
      }
      await invalidateKlaarinOperationalQueries(queryClient);
    } catch (error) {
      setFeedback({ tone: "warning", text: error instanceof Error ? error.message : "Time sync failed." });
    } finally {
      setBusyKind(null);
    }
  }

  function toggleTeam(teamId: number) {
    const current = new Set(activeSelection);
    if (current.has(teamId)) current.delete(teamId);
    else current.add(teamId);
    setSelectedIds([...current].sort((a, b) => a - b));
  }

  const selectionDirty =
    selectedIds !== null &&
    JSON.stringify(selectedIds) !== JSON.stringify(data?.selectedTeamIds ?? []);

  return (
    <section aria-labelledby="klaarin-workload-heading" className="min-w-0 space-y-4 rounded-panel border border-border bg-card p-4 shadow-panel sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="klaarin-workload-heading" className="text-subsection font-semibold">Team &amp; Workload Data</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Operational read-only foundation from Klaarin teams, time reports, native workload, and persisted holidays.
          </p>
        </div>
        <Badge variant={missingScopes.length === 0 && connected ? "success" : "warning"}>
          {missingScopes.length === 0 && connected ? "Permissions verified" : "Additional permissions required"}
        </Badge>
      </div>

      {connected && missingScopes.length > 0 ? (
        <SectionMessage tone="warning" role="status" className="[&>div:last-child]:flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1 text-xs">
              <p className="font-medium">
                Missing read scopes: <span className="font-mono">{missingScopes.join(", ")}</span>
              </p>
              <p className="text-muted-foreground">
                Reauthorize read-only access to retrieve Klaarin teams, nested members, team-wide hours, workload capacity, and public holidays without losing existing mappings.
              </p>
            </div>
            <Button size="sm" variant="outline" loading={upgrading} disabled={busyKind !== null} onClick={onUpgradePermissions}>
              Upgrade Permissions
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {query.error ? <SectionMessage tone="warning" role="status">{query.error.message}</SectionMessage> : null}
      {feedback ? <SectionMessage tone={feedback.tone} role="status">{feedback.text}</SectionMessage> : null}

      <div className="flex flex-wrap items-end justify-between gap-3 border-y border-border py-3 text-xs">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1">Period from (WIB)
            <input type="date" className={field} value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} disabled={busyKind !== null} />
          </label>
          <label className="grid gap-1">Period through (WIB)
            <input type="date" className={field} value={periodTo} min={periodFrom} onChange={(e) => setPeriodTo(e.target.value)} disabled={busyKind !== null} />
          </label>
        </div>
        <span className="text-[11px] text-muted-foreground">
          Selected teams: {activeSelection.length} root ({data?.resolvedTeamIds.length ?? 0} total incl. subteams) · Target benchmark: 70% monthly
        </span>
      </div>

      {/* Compact Sync Sources Table */}
      <div className="overflow-auto rounded-panel border border-border">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-muted/60 text-text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Data Source</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Last Successful Sync</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            <tr>
              <th scope="row" className="px-3 py-2 font-medium text-foreground">
                Team Directory
                <div className="text-[11px] font-normal text-muted-foreground">
                  {data ? `${data.members.length} members across ${data.resolvedTeamIds.length} team(s)` : "Teams & nested members"}
                </div>
              </th>
              <td className="px-3 py-2">
                <Badge variant={!canReadTeams ? "warning" : data?.lastTeamSyncAt ? "success" : "neutral"}>
                  {!canReadTeams ? "Scope required" : data?.lastTeamSyncAt ? "Synced" : "Not synced"}
                </Badge>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{timestamp(data?.lastTeamSyncAt ?? null)}</td>
              <td className="px-3 py-2 text-right">
                <Button
                  size="xs"
                  variant="outline"
                  loading={busyKind === "teams"}
                  disabled={!connected || !canReadTeams || busyKind !== null}
                  onClick={() => void runSimpleAction("teams", { action: "sync_teams" }, "Team directory synchronized.")}
                >
                  Sync Teams
                </Button>
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-3 py-2 font-medium text-foreground">
                Public Holidays
                <div className="text-[11px] font-normal text-muted-foreground">
                  {data ? `${data.holidays.length} holiday(s) in range` : "Read-only calendar exclusions"}
                </div>
              </th>
              <td className="px-3 py-2">
                <Badge variant={!canReadHolidays ? "warning" : data?.lastCalendarSyncAt ? "success" : "neutral"}>
                  {!canReadHolidays ? "Scope required" : data?.lastCalendarSyncAt ? "Synced" : "Not synced"}
                </Badge>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{timestamp(data?.lastCalendarSyncAt ?? null)}</td>
              <td className="px-3 py-2 text-right">
                <Button
                  size="xs"
                  variant="outline"
                  loading={busyKind === "calendar"}
                  disabled={!connected || !canReadHolidays || busyKind !== null}
                  onClick={() => void runSimpleAction("calendar", { action: "sync_calendar", periodFrom, periodTo }, "Persisted holidays synchronized (read-only).")}
                >
                  Sync Holidays
                </Button>
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-3 py-2 font-medium text-foreground">
                Actual Time Logs
                <div className="text-[11px] font-normal text-muted-foreground">
                  Deduplicated member entries ({periodFrom} to {periodTo})
                </div>
              </th>
              <td className="px-3 py-2">
                <Badge variant={!canReadTime ? "warning" : data?.lastTimeSyncAt ? "success" : "neutral"}>
                  {!canReadTime ? "Scope required" : data?.lastTimeSyncAt ? "Synced" : "Not synced"}
                </Badge>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{timestamp(data?.lastTimeSyncAt ?? null)}</td>
              <td className="px-3 py-2 text-right">
                <Button
                  size="xs"
                  variant="outline"
                  loading={busyKind === "time_logs"}
                  disabled={!connected || !canReadTime || busyKind !== null}
                  onClick={() => void handleSyncTimeLogs()}
                >
                  Sync Time Logs
                </Button>
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-3 py-2 font-medium text-foreground">
                Native Workload &amp; Capacity
                <div className="text-[11px] font-normal text-muted-foreground">
                  {data?.settings
                    ? `${data.settings.workingHoursPerDay}h/day · ${data.settings.workingDaysPerMonth}d/mo (${data.settings.totalMonthlyHours}h)`
                    : "Klaarin capacity calibration & snapshot"}
                </div>
              </th>
              <td className="px-3 py-2">
                <Badge variant={!canReadWorkload ? "warning" : data?.lastWorkloadSyncAt ? "success" : "neutral"}>
                  {!canReadWorkload ? "Scope required" : data?.lastWorkloadSyncAt ? "Synced" : "Not synced"}
                </Badge>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{timestamp(data?.lastWorkloadSyncAt ?? null)}</td>
              <td className="px-3 py-2 text-right">
                <Button
                  size="xs"
                  variant="outline"
                  loading={busyKind === "workload"}
                  disabled={!connected || !canReadWorkload || busyKind !== null}
                  onClick={() => void runSimpleAction("workload", { action: "sync_workload", mode: "monthly", periodFrom, periodTo }, "Native workload snapshot synchronized.")}
                >
                  Sync Workload
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {streamRun && busyKind === "time_logs" ? (
        <div className="space-y-1 text-xs" role="status">
          <p>Retrieving time report chunks: {streamRun.pages} chunks · {streamRun.retrieved} entries deduplicated</p>
          <progress aria-label="Time log synchronization" className="block h-2 w-full accent-link" />
        </div>
      ) : null}

      <details className="text-xs" open={tree.length > 0 && (data?.selectedTeamIds.length ?? 0) === 0}>
        <summary className="cursor-pointer font-medium">
          Team selector ({activeSelection.length} root team(s) selected · includes nested child teams)
        </summary>
        {tree.length > 0 ? (
          <div className="mt-2 space-y-2 rounded-panel border border-border p-3">
            <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {tree.map(({ team, depth }) => (
                <li key={team.external_team_id} style={{ paddingLeft: `${depth * 14}px` }}>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={activeSelection.includes(team.external_team_id)}
                      onChange={() => toggleTeam(team.external_team_id)}
                      disabled={busyKind !== null}
                    />
                    <span className="truncate font-medium">{team.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">#{team.external_team_id}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                loading={busyKind === "selection"}
                disabled={!selectionDirty || busyKind !== null}
                onClick={() => void runSimpleAction("selection", { action: "select_teams", teamIds: activeSelection }, "Selected teams saved.")}
              >
                Save Selected Teams
              </Button>
              <span className="text-muted-foreground">
                Selecting a parent team automatically includes nested subteams during time and workload sync.
              </span>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-muted-foreground">No teams synchronized yet. Click Sync Team Directory once team permissions are active.</p>
        )}
      </details>

      <details className="rounded-panel border border-border px-3 py-2 text-xs">
        <summary className="cursor-pointer font-medium">
          Synchronized team directory details ({data?.members.length ?? 0} members)
        </summary>
        <div tabIndex={0} role="region" aria-label="Synchronized team directory" className="mt-2 overflow-auto rounded-panel border border-border">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted text-text-secondary">
              <tr>
                <th scope="col" className="px-3 py-2">Member name</th>
                <th scope="col" className="px-3 py-2">Team(s)</th>
                <th scope="col" className="px-3 py-2 text-right">Tasks</th>
                <th scope="col" className="px-3 py-2 text-right">Actual logged hours</th>
                <th scope="col" className="px-3 py-2">Data availability</th>
                <th scope="col" className="px-3 py-2">Last synchronized</th>
              </tr>
            </thead>
            <tbody>
              {(data?.members ?? []).map((member) => {
                const badge = availabilityBadge(member);
                return (
                  <tr key={member.external_user_id} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-medium">
                      <div>{member.display_name ?? member.external_user_id}</div>
                      <div className="font-mono text-[11px] font-normal text-muted-foreground">
                        {member.workspace_role ?? "member"}
                      </div>
                    </th>
                    <td className="px-3 py-2">{member.team_names.length ? member.team_names.join(", ") : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{member.task_count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatHours(member.actual_logged_seconds)}
                      {member.running_timer_count > 0 ? (
                        <span className="ml-1 text-[11px] text-muted-foreground">
                          (+{member.running_timer_count} running)
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </td>
                    <td className="px-3 py-2">{timestamp(member.last_synced_at)}</td>
                  </tr>
                );
              })}
              {!data?.members.length ? (
                <tr className="border-t border-border">
                  <td colSpan={6} className="px-3 py-3 text-muted-foreground">
                    No synchronized team members yet for this selection.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </details>

      {data?.history.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">Team &amp; workload sync history ({data.history.length})</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {data.history.map((run) => (
              <li key={run.id}>
                {timestamp(run.started_at)} · <span className="font-mono">{run.sync_kind}</span> · {run.status} ({run.retrieved} retrieved / {run.processed} processed)
                {run.error ? ` · ${klaarinErrorMessage[run.error]}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
