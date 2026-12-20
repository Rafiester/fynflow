"use client";

import { useState } from "react";
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Monitor,
  Smartphone,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
} from "../campaigns/calendar-utils";
import type { ReviewRow } from "./review-model";

function approvalBadgeInfo(status: ReviewRow["sourceApprovalStatus"]) {
  switch (status) {
    case "approved":
      return { label: "Approved", variant: "success" as const };
    case "pending":
      return { label: "Pending", variant: "warning" as const };
    case "rejected":
      return { label: "Rejected", variant: "error" as const };
    case "missing":
      return { label: "Missing", variant: "neutral" as const };
    default:
      return { label: "Unknown", variant: "warning" as const };
  }
}

export function ReviewPreviewDialog({
  open,
  onOpenChange,
  rows,
  activeIndex,
  onChangeIndex,
  websiteName,
  websiteDomain,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly ReviewRow[];
  activeIndex: number;
  onChangeIndex: (nextIndex: number) => void;
  websiteName?: string | null;
  websiteDomain?: string | null;
}) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const safeIndex = Math.max(0, Math.min(activeIndex, rows.length - 1));
  const row = rows[safeIndex];
  if (!row) return null;

  const v = row.values;
  const siteName = websiteName?.trim() || "Your Website";
  const domain = websiteDomain?.trim() || "example.com";
  const title = v.notificationTitle.trim() || "Notification title";
  const message =
    v.notificationMessage.trim() || "Your notification message will appear here.";
  const imageUrl = v.image.kind !== "none" ? v.image.previewUrl : null;
  const approval = approvalBadgeInfo(row.sourceApprovalStatus);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="text-subsection font-semibold">
                Campaign Preview
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground tabular-nums">
                {safeIndex + 1} of {rows.length} ·{" "}
                {v.plannedDate ? formatPlannedDateLabel(v.plannedDate) : "No date"} ·{" "}
                {v.plannedTime || "—"} {timezoneShortLabel(v.timezone)}
              </DialogDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={approval.variant}>{approval.label}</Badge>
              <div
                role="group"
                aria-label="Preview device"
                className="inline-flex h-8 items-center rounded-control border border-border bg-muted/40 p-0.5"
              >
                <Button
                  type="button"
                  variant={device === "desktop" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setDevice("desktop")}
                  className="h-6 gap-1 px-2"
                >
                  <Monitor className="size-3.5" aria-hidden="true" />
                  <span>Desktop</span>
                </Button>
                <Button
                  type="button"
                  variant={device === "mobile" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setDevice("mobile")}
                  className="h-6 gap-1 px-2"
                >
                  <Smartphone className="size-3.5" aria-hidden="true" />
                  <span>Mobile</span>
                </Button>
              </div>
            </div>
          </div>
        </DialogHeader>

        <div className="flex items-center justify-center rounded-panel border border-border bg-muted/35 p-5">
          {device === "desktop" ? (
            <div className="w-full max-w-[360px] rounded-panel border border-border bg-card p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex size-5 shrink-0 items-center justify-center rounded-compact bg-muted text-muted-foreground">
                    <Bell className="size-3" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-foreground">
                      {siteName}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {domain}
                    </p>
                  </div>
                </div>
                <X className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </div>
              <div className="mt-2.5 flex items-start gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p
                    className={cn(
                      "break-words text-sm font-semibold leading-snug",
                      v.notificationTitle.trim()
                        ? "text-foreground"
                        : "italic text-muted-foreground",
                    )}
                  >
                    {title}
                  </p>
                  <p
                    className={cn(
                      "whitespace-pre-wrap break-words text-xs leading-relaxed",
                      v.notificationMessage.trim()
                        ? "text-text-secondary"
                        : "italic text-muted-foreground",
                    )}
                  >
                    {message}
                  </p>
                </div>
                {imageUrl ? (
                  <div className="size-16 shrink-0 overflow-hidden rounded-control border border-border bg-muted/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imageUrl} alt="" className="size-full object-contain" />
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="w-full max-w-[320px] overflow-hidden rounded-dialog border border-border bg-card">
              <div className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="flex size-4 shrink-0 items-center justify-center rounded-compact bg-muted text-muted-foreground">
                      <Bell className="size-2.5" aria-hidden="true" />
                    </span>
                    <span className="truncate font-medium text-foreground">{siteName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{domain}</span>
                  </div>
                  <span className="shrink-0">now</span>
                </div>
                <div className="space-y-0.5">
                  <p className="break-words text-sm font-semibold leading-snug text-foreground">
                    {title}
                  </p>
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-text-secondary">
                    {message}
                  </p>
                </div>
                {imageUrl ? (
                  <div className="mt-2 overflow-hidden rounded-control border border-border bg-muted/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageUrl}
                      alt=""
                      className="max-h-56 w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="mt-2 flex h-24 items-center justify-center gap-1.5 rounded-control border border-dashed border-border bg-muted/30 text-xs text-muted-foreground">
                    <ImageIcon className="size-4 shrink-0" aria-hidden="true" />
                    <span>No campaign image</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <p className="truncate text-[11px] text-muted-foreground" title={v.targetUrl}>
          Destination: {v.targetUrl || "—"}
        </p>

        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={safeIndex <= 0}
              onClick={() => onChangeIndex(safeIndex - 1)}
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              <span>Previous</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={safeIndex >= rows.length - 1}
              onClick={() => onChangeIndex(safeIndex + 1)}
            >
              <span>Next</span>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <Button type="button" size="xs" onClick={() => onOpenChange(false)}>
            Close Preview
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
