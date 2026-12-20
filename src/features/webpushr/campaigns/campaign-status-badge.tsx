import { Badge } from "@/components/ui/badge";
import type { CampaignStatus } from "./model";

const STATUS_META: Record<
  CampaignStatus,
  { label: string; variant: "neutral" | "info" | "success" | "error" | "warning"; dot: string }
> = {
  draft: { label: "Draft", variant: "neutral", dot: "bg-muted-foreground" },
  scheduling: { label: "Scheduling", variant: "info", dot: "bg-status-info-icon" },
  schedule_unknown: { label: "Uncertain", variant: "warning", dot: "bg-status-warning-icon" },
  scheduled: { label: "Scheduled", variant: "info", dot: "bg-status-info-icon" },
  sent: { label: "Sent", variant: "success", dot: "bg-status-success-icon" },
  failed: { label: "Failed", variant: "error", dot: "bg-status-danger-icon" },
  cancelled: { label: "Cancelled", variant: "warning", dot: "bg-status-warning-icon" },
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const meta = STATUS_META[status];
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

export function getCampaignStatusMeta(status: CampaignStatus) {
  return STATUS_META[status];
}
