"use client";

import { Button } from "@/components/ui/button";
import type { MailjetStatus, MailjetSyncProgress } from "./model";
import type { ManualSyncState } from "./use-mailjet";

function operation(progress?: MailjetSyncProgress) {
  switch (progress?.stage) {
    case "campaigns":
      return "Discovering campaigns and reading Mailjet pages";
    case "statistics":
      return "Retrieving campaign statistics";
    case "saving":
      return "Saving synchronized campaigns";
    case "finalizing":
      return "Finalizing synchronization";
    default:
      return "Connecting to Mailjet";
  }
}

export function MailjetSyncProgressView({
  state,
  status,
  reconnect,
}: {
  state?: ManualSyncState;
  status?: MailjetStatus;
  reconnect: () => void;
}) {
  const complete = state?.type === "complete";
  const syncing =
    state?.type === "progress" ||
    state?.type === "starting" ||
    Boolean(status?.syncing);
  if (!complete && !syncing) return null;

  const progress =
    state?.type === "progress" ? state.progress : status?.progress;
  const percent = complete
    ? 100
    : progress?.stage === "statistics" && progress.total > 0
      ? Math.floor((100 * progress.completed) / progress.total)
      : undefined;
  const count =
    progress?.stage === "statistics"
      ? `${progress.completed} of ${progress.total} campaigns`
      : progress?.stage === "saving" || progress?.stage === "finalizing"
        ? `${progress.total} of ${progress.total} campaigns`
        : progress?.stage === "campaigns"
          ? `${progress.scanned} records scanned`
          : "";
  return (
    <div
      className="space-y-2 rounded-control border-s-[3px] border-status-info-border bg-status-info-surface px-3 py-3 text-table transition-opacity duration-(--motion-control) motion-reduce:transition-none"
      aria-label="Mailjet synchronization"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="font-medium text-foreground">
          {complete ? "Synchronization complete" : operation(progress)}
        </span>
        <div className="flex items-center gap-2 text-muted-foreground tabular-nums">
          {!complete && count ? <span>{count}</span> : null}
          {percent !== undefined ? (
            <span className="font-medium text-foreground">{percent}%</span>
          ) : null}
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={complete ? "Mailjet synchronization complete" : operation(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        {percent === undefined ? (
          <div className="h-full w-1/3 rounded-full bg-status-info-icon motion-safe:animate-[workspace-loader-progress_1.3s_ease-in-out_infinite_alternate]" />
        ) : (
          <div
            className="h-full rounded-full bg-status-info-icon transition-[width] duration-(--motion-layout) motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
      {!complete && state?.type === "paused" ? (
        <div className="flex justify-end">
          <Button variant="ghost" size="xs" onClick={reconnect}>
            Reconnect progress
          </Button>
        </div>
      ) : null}
    </div>
  );
}
