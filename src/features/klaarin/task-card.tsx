"use client";

import { useState, type FormEvent } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import { formatTimestampJakarta, JAKARTA_TIMEZONE } from "@/lib/utils/date";
import { invalidateKlaarinOperationalQueries } from "@/lib/query/cache-invalidation";
import { klaarinErrorMessage, type KlaarinConnectionSummary } from "./connection-model";
import { taskPageSize, taskSyncScope, type TaskDirectory, type TaskRun, type TaskSyncScope, type VisibleTask } from "./task-model";

const endpoint = "/api/workspace/klaarin/tasks";
const timestamp = (value: string | null) => value ? formatTimestampJakarta(value) : "—";
const calendar = new Intl.DateTimeFormat("en-GB", {
  timeZone: JAKARTA_TIMEZONE, year: "numeric", month: "short", day: "2-digit",
});
const taskDate = (value: string | null) => value
  ? calendar.format(new Date(value.length === 10 ? `${value}T00:00:00+07:00` : value))
  : "—";
const stageLabel: Record<TaskRun["stage"], string> = {
  connecting: "Connecting to Klaarin",
  retrieving: "Retrieving project tasks",
  processing: "Preparing eligible task records",
  saving: "Comparing and saving task records",
  finished: "Finished",
};
const request = (body: unknown) => fetch(endpoint, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

async function runProject(projectId: string, scope: TaskSyncScope, progress: (run: TaskRun) => void) {
  const response = await request({ action: "sync", projectId, scope });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => null);
    return { error: body?.error ?? "Task synchronization could not start." };
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let latest: TaskRun | undefined;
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
        const event = JSON.parse(line) as { run: TaskRun } | { error: string };
        if ("error" in event) return { error: event.error };
        latest = event.run;
        progress(event.run);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!latest || latest.status === "running")
    throw Error("Progress ended before the result was confirmed. Refresh the run history.");
  return { run: latest };
}

function duration(task: VisibleTask) {
  const units = [[task.customEstimatedDays, "d"], [task.customEstimatedHours, "h"], [task.customEstimatedMinutes, "m"]];
  return units.filter(([value]) => value !== null).map(([value, unit]) => `${value}${unit}`).join(" ") || "Unestimated";
}

function RunDetails({ run }: { run: TaskRun }) {
  if (run.status === "running")
    return <span>{stageLabel[run.stage]} · {run.pages} pages · {run.retrieved} retrieved</span>;
  const elapsed = run.finished_at ? Math.max(0, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000)) : 0;
  return run.status === "failed"
    ? <span>{run.pages} pages · {run.retrieved} retrieved · {elapsed}s · {run.error ? klaarinErrorMessage[run.error] : "Check the connection and retry."}</span>
    : <span>{run.retrieved} retrieved · {run.inserted} new · {run.updated} updated · {run.unchanged} unchanged · {run.unavailable} made unavailable · {elapsed}s</span>;
}

export function KlaarinTaskCard({ accountId, connection, onOpenProjects }: {
  accountId: string | undefined;
  connection: KlaarinConnectionSummary | undefined;
  onOpenProjects?: () => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [page, setPage] = useState(1);
  const [scopeProject, setScopeProject] = useState("");
  const [deadlineFrom, setDeadlineFrom] = useState("");
  const [deadlineTo, setDeadlineTo] = useState("");
  const [batch, setBatch] = useState<{ current: number; total: number; finished: boolean; run?: TaskRun } | null>(null);
  const [results, setResults] = useState<{ project: string; run?: TaskRun; error?: string }[]>([]);
  const [message, setMessage] = useState("");
  const queryKey = ["klaarin-tasks", accountId];
  const query = useQuery({
    queryKey: [...queryKey, search, projectId, status, assigneeId, page],
    retry: false, refetchOnWindowFocus: false, placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<TaskDirectory> => {
      const params = new URLSearchParams({ search, page: String(page) });
      if (projectId) params.set("projectId", projectId);
      if (status) params.set("status", status);
      if (assigneeId) params.set("assigneeId", assigneeId);
      const response = await fetch(`${endpoint}?${params}`, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "Could not load the task directory.");
      return body;
    },
  });
  const data = query.data;
  const linked = data?.links ?? [];
  const active = batch !== null && !batch.finished;
  const savedRun = data?.history.find((run) => run.status === "running");
  const connected = Boolean(connection?.details?.taskAccess && connection.expiresAt && !connection.error);
  const currentRun = batch?.run ?? savedRun;
  const projectName = (id: string) => data?.projects.find((project) => project.id === id)?.name ?? id;
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  async function sync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scope = taskSyncScope.safeParse({ deadlineFrom: deadlineFrom || undefined, deadlineTo: deadlineTo || undefined });
    const selected = linked.filter((link) => !scopeProject || link.project_id === scopeProject);
    if (!scope.success || !selected.length) {
      setMessage(scope.error?.issues[0]?.message ?? "Choose an approved mapped project.");
      return;
    }
    setMessage("");
    setResults([]);
    setBatch({ current: 0, total: selected.length, finished: false });
    let finished = 0;
    try {
      for (const link of selected) {
        const current = finished + 1;
        setBatch({ current: finished, total: selected.length, finished: false });
        const result = await runProject(link.project_id, scope.data, (run) =>
          setBatch({ current: current - 1, total: selected.length, finished: false, run }));
        setResults((previous) => [...previous, { project: link.localName, ...result }]);
        finished++;
      }
    } catch {
      setMessage("The request ended before the project result was confirmed. Refresh the run history before retrying.");
    } finally {
      setBatch({ current: finished, total: selected.length, finished: true });
      await invalidateKlaarinOperationalQueries(queryClient);
    }
  }

  const completed = results.filter(({ run }) => run?.status === "succeeded");
  const failed = results.length - completed.length;
  const totals = results.reduce((counts, { run }) => ({
    retrieved: counts.retrieved + (run?.retrieved ?? 0),
    inserted: counts.inserted + (run?.inserted ?? 0),
    updated: counts.updated + (run?.updated ?? 0),
    unchanged: counts.unchanged + (run?.unchanged ?? 0),
    unavailable: counts.unavailable + (run?.unavailable ?? 0),
  }), { retrieved: 0, inserted: 0, updated: 0, unchanged: 0, unavailable: 0 });
  const lastPage = Math.max(1, Math.min(10_000, Math.ceil((data?.count ?? 0) / taskPageSize)));

  return (
    <section aria-labelledby="klaarin-tasks-heading" className="min-w-0 space-y-4 rounded-panel border border-border bg-card p-4 shadow-panel sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="klaarin-tasks-heading" className="text-subsection font-semibold">Tasks</h2>
        <Badge variant={connected ? "success" : "neutral"}>{connected ? "Task access verified" : "Task access required"}</Badge>
      </div>
      {query.error ? <SectionMessage tone="warning" role="status">{query.error.message}</SectionMessage> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{data ? `${data.total.toLocaleString()} synchronized tasks` : "Task count unavailable"} · Last successful sync {timestamp(data?.lastSuccessfulAt ?? null)}</p>
        <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={query.isFetching}>Refresh directory and history</Button>
      </div>

      {!connected ? <p className="text-xs text-muted-foreground">Connect or reconnect above with a Klaarin owner or administrator account and approve task read access.</p> : null}
      {linked.length === 0 ? (
        <SectionMessage tone="info" role="status" className="[&>div:last-child]:flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              <strong>Approved project mappings required:</strong> Link at least one FynFlow project to a Klaarin project before synchronizing task records.
            </span>
            {onOpenProjects ? (
              <Button size="xs" variant="outline" onClick={onOpenProjects}>
                Open Projects Tab
              </Button>
            ) : null}
          </div>
        </SectionMessage>
      ) : (
        <details className="rounded-control border border-border bg-muted/20 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-foreground">
            Approved project scope ({linked.length} mapped project{linked.length === 1 ? "" : "s"})
          </summary>
          <p className="mt-1.5 text-muted-foreground">
            {linked.map((link) => `${link.localName} → ${link.external_project_name} (#${link.external_project_id})`).join(" · ")}
          </p>
        </details>
      )}

      <form onSubmit={sync} className="flex flex-wrap items-end gap-2.5 border-y border-border py-3 text-table">
        <label className="grid min-w-44 gap-1 text-[12px] font-medium text-label-text">Synchronization scope
          <NativeSelect fieldSize="compact" className="w-full" value={scopeProject} onChange={(event) => setScopeProject(event.target.value)} disabled={active}>
            <option value="">All mapped projects</option>
            {linked.map((link) => <option key={link.project_id} value={link.project_id}>{link.localName}</option>)}
          </NativeSelect>
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-label-text">Deadline from (WIB)
          <Input type="date" fieldSize="compact" className="[color-scheme:light] dark:[color-scheme:dark]" value={deadlineFrom} onChange={(event) => setDeadlineFrom(event.target.value)} disabled={active} />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-label-text">Deadline through (WIB)
          <Input type="date" fieldSize="compact" className="[color-scheme:light] dark:[color-scheme:dark]" value={deadlineTo} min={deadlineFrom || undefined} onChange={(event) => setDeadlineTo(event.target.value)} disabled={active} />
        </label>
        <Button size="xs" type="submit" loading={active} disabled={!connected || !linked.length || Boolean(savedRun)}>Sync Tasks</Button>
      </form>
      {active || savedRun ? (
        <div className="space-y-1 text-xs" role="status">
          {active ? <p>{batch.current} of {batch.total} project requests completed</p> : null}
          {currentRun ? <RunDetails run={currentRun} /> : <p>Starting project sync</p>}
          <progress aria-label="Current project synchronization" className="block h-2 w-full accent-link" />
        </div>
      ) : null}
      {message ? <SectionMessage tone="warning" role="status">{message}</SectionMessage> : null}
      {results.length > 0 ? (
        <div className="space-y-1 text-xs" role={active ? undefined : "status"}>
          <h3 className="font-semibold">Sync results</h3>
          <p>{completed.length} successful · {failed} failed or blocked</p>
          {results.length > 1 ? <p>{totals.retrieved} retrieved · {totals.inserted} new · {totals.updated} updated · {totals.unchanged} unchanged · {totals.unavailable} made unavailable</p> : null}
          <ul className="space-y-1">
            {results.map((result) => (
              <li key={result.project}>{result.project} · {result.error ?? (result.run ? <RunDetails run={result.run} /> : null)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-end gap-2.5 text-table">
        <label className="grid min-w-44 flex-1 gap-1 text-[12px] font-medium text-label-text">Search task names
          <SearchInput fieldSize="compact" maxLength={100} value={search} placeholder="Search tasks…" onChange={(event) => { setSearch(event.target.value); setPage(1); }} onClear={() => { setSearch(""); setPage(1); }} />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-label-text">Project
          <NativeSelect fieldSize="compact" value={projectId} onChange={(event) => { setProjectId(event.target.value); setStatus(""); setAssigneeId(""); setPage(1); }}>
            <option value="">All projects</option>
            {linked.map((link) => <option key={link.project_id} value={link.project_id}>{link.localName}</option>)}
          </NativeSelect>
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-label-text">Status
          <NativeSelect fieldSize="compact" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {data?.statuses.map((value) => <option key={value} value={value}>{value}</option>)}
          </NativeSelect>
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-label-text">Assignee
          <NativeSelect fieldSize="compact" value={assigneeId} onChange={(event) => { setAssigneeId(event.target.value); setPage(1); }}>
            <option value="">All assignees</option>
            {data?.assignees.map(({ id, name }) => <option key={id} value={id}>{name ?? id}</option>)}
          </NativeSelect>
        </label>
      </div>

      <div tabIndex={0} role="region" aria-label="Klaarin task directory" aria-busy={query.isFetching} className="overflow-auto rounded-panel border border-border">
        <table className="w-full text-left text-xs">
          <thead className="bg-muted text-text-secondary">
            <tr>{["Task", "Project", "Assignee", "Status", "Priority", "Start", "Deadline", "Estimate", "Last changed by sync", "Source"].map((label) =>
              <th key={label} scope="col" className="whitespace-nowrap px-3 py-2">{label}</th>)}</tr>
          </thead>
          <tbody>
            {data?.items.map(({ external_task_id, project_id, payload: task, last_synced_at }) => (
              <tr key={external_task_id} className="border-t border-border">
                <th scope="row" className="min-w-52 px-3 py-2 font-medium wrap-anywhere">{task.name}</th>
                <td className="min-w-28 px-3 py-2">{projectName(project_id)}</td>
                <td className="min-w-28 px-3 py-2">{task.assignee?.displayName ?? "—"}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  <Badge variant="neutral">{task.status}</Badge>
                  {task.archived ? <span className="ml-1 text-muted-foreground">Archived</span> : null}
                </td>
                <td className="px-3 py-2">{task.priority}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{taskDate(task.startDate)}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{taskDate(task.deadline)}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{duration(task)}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{timestamp(last_synced_at)}</td>
                <td className="px-3 py-2">{task.url ? (
                  <a className="inline-flex items-center gap-1 whitespace-nowrap text-link hover:underline" href={task.url} target="_blank" rel="noreferrer" aria-label={`Open task #${external_task_id} in Klaarin`}>
                    Open <ExternalLink size={12} aria-hidden="true" />
                  </a>
                ) : "—"}</td>
              </tr>
            ))}
            {!data?.items.length ? <tr><td colSpan={10} className="px-3 py-3 text-muted-foreground">{query.isPending ? "Loading tasks…" : query.isError ? "Task directory unavailable." : "No matching tasks."}</td></tr> : null}
          </tbody>
        </table>
      </div>
      {data ? <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>Page {page} of {lastPage} · {data.count.toLocaleString()} matching tasks</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={page >= lastPage || query.isFetching} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </div> : null}
      <details className="text-xs">
        <summary className="cursor-pointer font-medium">Recent synchronization history</summary>
        {data?.history.length ? <ul className="mt-2 divide-y divide-border">
          {data.history.map((run) => <li key={run.id} className="space-y-1 py-2">
            <p className="flex flex-wrap items-center gap-2">
              <Badge variant={run.status === "succeeded" ? "success" : run.status === "failed" ? "error" : "info"}>{run.status}</Badge>
              <span>{projectName(run.project_id)} · {timestamp(run.started_at)}</span>
              {run.deadline_from || run.deadline_to ? <span>Deadlines {run.deadline_from ?? "any start"} to {run.deadline_to ?? "any end"} (WIB)</span> : null}
            </p>
            <p className="text-muted-foreground"><RunDetails run={run} /></p>
          </li>)}
        </ul> : <p className="mt-2 text-muted-foreground">No task synchronization runs.</p>}
      </details>
    </section>
  );
}
