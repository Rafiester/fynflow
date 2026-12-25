"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  connectionError, klaarinErrorMessage,
  type KlaarinConnectionSummary, type KlaarinErrorCode, type KlaarinPreviewProject,
} from "./connection-model";

const path = "/api/workspace/klaarin";
type Action = "connect" | "upgrade" | "test" | "projects";
const emptyConnection: KlaarinConnectionSummary = {
  details: null, expiresAt: null, checks: [], error: null,
};

export function useKlaarinConnection(accountId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const queryKey = ["klaarin-connection", accountId];
  const [projects, setProjects] = useState<KlaarinPreviewProject[] | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const query = useQuery({
    queryKey, enabled, retry: false, refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<KlaarinConnectionSummary> => {
      const response = await fetch(path, { signal, cache: "no-store" });
      const body = await response.json();
      if (response.ok) return body;
      const code = connectionError.safeParse(body.code);
      if (code.success) return { ...emptyConnection, error: code.data };
      throw Error("Could not load the Klaarin connection.");
    },
  });
  const action = useMutation({
    mutationFn: async (kind: Action) => {
      setProjectError(null);
      if (kind === "projects") setProjects(null);
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind),
      });
      const body = await response.json();
      if (body.connection) queryClient.setQueryData(queryKey, body.connection);
      if (!response.ok) {
        const message = body.error ?? "Could not check Klaarin.";
        if (kind === "projects" && body.connection && !body.connection.error) {
          setProjectError(message);
        }
        throw Error(message);
      }
      if (kind === "connect" || kind === "upgrade") {
        const destination = new URL(body.url);
        if (destination.origin !== "https://klaarin.com" || destination.pathname !== "/oauth/authorize")
          throw Error("Unexpected Klaarin sign-in destination.");
        window.location.assign(destination.toString());
      } else if (kind === "projects") {
        setProjects(body.projects);
      }
    },
  });
  return { query, action, projects, projectError };
}

type ConnectionState = ReturnType<typeof useKlaarinConnection>;
export function klaarinBadge(state: ConnectionState, canConfigure: boolean, callbackError?: KlaarinErrorCode) {
  const { query, action } = state;
  const result = query.data;
  const error = result?.error ?? (action.isIdle && !result?.details ? callbackError : undefined);
  if (!canConfigure) return { label: "Administrator access", variant: "neutral" } as const;
  if (query.isPending || action.isPending) return { label: "Connecting…", variant: "info" } as const;
  if (error === "expired")
    return { label: "Reauthorization Required", variant: "warning" } as const;
  if (error === "authentication")
    return { label: "Reauthorization Required", variant: "error" } as const;
  if (error === "permissions")
    return { label: "Insufficient Permissions", variant: "warning" } as const;
  if (query.isError || (error && error !== "configuration" && error !== "cancelled"))
    return { label: "Connection Failed", variant: "error" } as const;
  if (result?.details && !result.error) return { label: "Connected", variant: "success" } as const;
  return { label: "Not Configured", variant: "neutral" } as const;
}

const checkLabel = (code: KlaarinErrorCode | null) =>
  code ? klaarinErrorMessage[code] : "Connection verified";

export function KlaarinConnectionCard({ state, canConfigure }: {
  state: ConnectionState;
  canConfigure: boolean;
}) {
  const params = useSearchParams();
  const callback = params.get("klaarin");
  const callbackError = connectionError.safeParse(callback).data;
  const { action, projects, projectError, query } = state;
  const connection = query.data;
  const details = connection?.details;
  const badge = klaarinBadge(state, canConfigure, callbackError);
  const message = (!projectError ? action.error?.message : undefined) ??
    (action.isIdle && callbackError ? klaarinErrorMessage[callbackError] : undefined) ??
    (connection?.error ? klaarinErrorMessage[connection.error] : query.error?.message);
  const connecting = query.isPending || action.isPending;
  const unavailable = connection?.error === "configuration" || connection?.error === "storage" || query.isError;
  const expiresLabel = connection?.refreshSupported ? "Access token expires" : "Authorization expires";
  const expiresHint = connection?.refreshSupported
    ? connection.accessTokenExpired
      ? " · Refreshes automatically on next request"
      : " · Auto-refresh enabled"
    : " · Reconnect required after expiry";

  return (
    <section aria-labelledby="klaarin-connection-heading" className="space-y-4 rounded-panel border border-border bg-card p-4 shadow-panel sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="klaarin-connection-heading" className="text-subsection font-semibold">Klaarin MCP connection</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Read-only access to Klaarin profile, projects, tasks, teams, time logs, workload, and holidays.</p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      {canConfigure ? (
        <>
          {message ? <SectionMessage tone="warning" role="status">{message}</SectionMessage> : null}
          {action.isIdle && callback === "connected" && details && !connection?.error ? (
            <SectionMessage tone="success" role="status">Klaarin authorization and project access verified.</SectionMessage>
          ) : null}
          {details ? (
            <dl className="grid gap-3 border-t border-border/60 pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-[11px] text-muted-foreground">Workspace</dt>
                <dd className="mt-0.5 font-medium text-foreground">{details.workspaceName}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Account</dt>
                <dd className="mt-0.5 font-medium text-foreground">{details.accountName ?? "Name unavailable"} · {details.workspaceRole}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Last successful check</dt>
                <dd className="mt-0.5 font-medium text-foreground tabular-nums">{formatTimestampJakarta(details.checkedAt)}</dd>
              </div>
              {connection?.expiresAt ? (
                <div>
                  <dt className="text-[11px] text-muted-foreground">{expiresLabel}</dt>
                  <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                    {formatTimestampJakarta(connection.expiresAt)}
                    <span className="block text-[11px] font-normal text-muted-foreground">{expiresHint.replace(/^ · /, "")}</span>
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={connecting || unavailable} loading={action.isPending && action.variables === "connect"} onClick={() => action.mutate("connect")}>
              {connection?.expiresAt ? "Reconnect to Klaarin" : "Connect to Klaarin"}
            </Button>
            <Button size="sm" variant="outline" disabled={connecting || unavailable || !connection?.expiresAt || (connection.error === "expired" && !connection.refreshSupported)} loading={action.isPending && action.variables === "test"} onClick={() => action.mutate("test")}>
              Test Connection
            </Button>
            {query.isError ? <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Retry</Button> : null}
          </div>
          {projectError ? (
            <SectionMessage tone="warning" role="status" className="[&>div:last-child]:flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Project discovery failed while the Klaarin connection remained active: {projectError}</span>
                <Button size="sm" variant="outline" disabled={connecting} onClick={() => action.mutate("projects")}>
                  Retry
                </Button>
              </div>
            </SectionMessage>
          ) : null}
          {(details || connection?.checks.length) ? (
            <details className="rounded-control border border-border/80 bg-muted/20 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-foreground">
                Technical details, MCP tools &amp; connection checks
              </summary>
              <div className="mt-2.5 space-y-2.5 border-t border-border/60 pt-2.5">
                {details ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        MCP ping latency: <span className="font-mono text-foreground tabular-nums">{details.responseTimeMs} ms</span>
                      </span>
                      <Button size="xs" variant="outline" disabled={connecting || badge.label !== "Connected"} loading={action.isPending && action.variables === "projects"} onClick={() => action.mutate("projects")}>
                        Preview Raw Projects
                      </Button>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Verified MCP read tools</div>
                      <div className="mt-0.5 font-mono text-[11px] text-foreground wrap-anywhere">
                        {[
                          ...details.tools,
                          ...(details.taskAccess ? ["list_tasks"] : []),
                          ...(details.archivedTaskAccess ? ["list_archived_tasks"] : []),
                          ...(details.teamAccess ? ["list_teams", "get_team", "get_dashboard_team_members"] : []),
                          ...(details.timeAccess ? ["list_time_report_entries", "get_time_report"] : []),
                          ...(details.workloadAccess ? ["get_dashboard_workload", "get_workload_report"] : []),
                          ...(details.holidayAccess ? ["list_persisted_public_holidays"] : []),
                        ].join(", ")}
                      </div>
                    </div>
                  </>
                ) : null}
                {projects ? (
                  <div tabIndex={0} role="region" aria-label="Klaarin project preview" className="overflow-auto rounded-panel border border-border bg-card">
                    <table className="w-full text-left text-xs">
                      <caption className="px-3 py-2 text-left font-medium">Authorized projects preview ({projects.length})</caption>
                      <thead className="bg-muted text-text-secondary">
                        <tr>{["External ID", "Project", "Status", "Start date", "Deadline"].map((label) => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr>
                      </thead>
                      <tbody>
                        {projects.map((project) => (
                          <tr key={project.id} className="border-t border-border">
                            <td className="px-3 py-2 font-mono tabular-nums">{project.id}</td>
                            <th scope="row" className="min-w-36 px-3 py-2 font-medium wrap-anywhere">{project.name}</th>
                            <td className="px-3 py-2">{project.status ?? "–"}</td>
                            <td className="px-3 py-2 tabular-nums">{project.startDate?.slice(0, 10) ?? "–"}</td>
                            <td className="px-3 py-2 tabular-nums">{project.deadline?.slice(0, 10) ?? "–"}</td>
                          </tr>
                        ))}
                        {projects.length === 0 ? <tr><td colSpan={5} className="px-3 py-3">No projects are visible to this account.</td></tr> : null}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {connection?.checks.length ? (
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground">Recent connection checks</div>
                    <ul className="mt-1 space-y-1 text-muted-foreground">
                      {connection.checks.map((check, index) => <li key={`${check.at}:${index}`}>{formatTimestampJakarta(check.at)} · {checkLabel(check.error)}</li>)}
                    </ul>
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
        </>
      ) : <SectionMessage>Only FynFlow administrators can authorize, test, or preview this connection.</SectionMessage>}
    </section>
  );
}
