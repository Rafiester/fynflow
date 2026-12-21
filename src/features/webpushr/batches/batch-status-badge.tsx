import { Badge } from "@/components/ui/badge";
import type { BatchItemStatus, BatchStatus } from "./batch-model";

const BATCH_STATUS_META: Record<
  BatchStatus,
  { label: string; variant: "neutral" | "info" | "success" | "warning" | "error" }
> = {
  pending_confirmation: { label: "Pending Confirmation", variant: "neutral" },
  queued: { label: "Queued", variant: "info" },
  running: { label: "Scheduling", variant: "info" },
  paused: { label: "Paused", variant: "warning" },
  completed: { label: "Completed", variant: "success" },
  partial: { label: "Partial", variant: "warning" },
  failed: { label: "Failed", variant: "error" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

const BATCH_ITEM_STATUS_META: Record<
  BatchItemStatus,
  { label: string; variant: "neutral" | "info" | "success" | "warning" | "error" }
> = {
  pending: { label: "Pending", variant: "neutral" },
  processing: { label: "Processing", variant: "info" },
  scheduled: { label: "Scheduled", variant: "info" },
  failed: { label: "Failed", variant: "error" },
  blocked: { label: "Blocked", variant: "warning" },
  unknown: { label: "Uncertain", variant: "warning" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

export function BatchStatusBadge({
  status,
  isSimulation = false,
}: {
  status: BatchStatus;
  isSimulation?: boolean;
}) {
  const meta = BATCH_STATUS_META[status];
  const label = isSimulation
    ? status === "completed"
      ? "Simulation Complete"
      : status === "partial"
        ? "Simulation Partial"
        : status === "failed"
          ? "Simulation Failed"
          : status === "running" || status === "queued"
            ? "Simulating"
            : meta.label
    : meta.label;
  return <Badge variant={meta.variant}>{label}</Badge>;
}

export function BatchItemStatusBadge({
  status,
  isSimulation = false,
}: {
  status: BatchItemStatus;
  isSimulation?: boolean;
}) {
  const meta = BATCH_ITEM_STATUS_META[status];
  const label =
    isSimulation && status === "scheduled" ? "Simulated" : meta.label;
  return <Badge variant={meta.variant}>{label}</Badge>;
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return sec === 0 ? `${min}m` : `${min}m ${sec}s`;
}
