"use client";

import { useState } from "react";
import { AlertTriangle, ExternalLink, Globe, Send } from "lucide-react";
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
import { SectionMessage } from "@/components/ui/feedback";
import {
  APPROVAL_BADGE_META,
} from "./eligibility";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import type { PushCampaign } from "./model";
import type { SchedulingReadinessResponse } from "./scheduling-model";

export function ScheduleConfirmationDialog({
  open,
  onOpenChange,
  campaign,
  readiness,
  submitting,
  submitError,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaign: PushCampaign | null;
  readiness: SchedulingReadinessResponse | null;
  submitting: boolean;
  submitError: string | null;
  onConfirm: () => Promise<void>;
}) {
  const [acknowledged, setAcknowledged] = useState(false);

  if (!campaign || !readiness) return null;

  const local = utcIsoToLocalParts(campaign.plannedAt, campaign.timezone);
  const canConfirm =
    acknowledged &&
    readiness.deliveryEnabled &&
    readiness.ready &&
    !submitting;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting) return;
        if (!next) setAcknowledged(false);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-subsection font-semibold">
            <Send className="size-4 text-primary" aria-hidden="true" />
            <span>Schedule Campaign</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Review every detail before submitting to Webpushr. This notification will be scheduled for All Subscribers.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {/* Prominent Target Website */}
          <div className="flex items-center justify-between gap-2 rounded-panel border border-border bg-muted/35 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-foreground">
                  {readiness.websiteName ?? "Website not configured"}
                </p>
                <p className="truncate font-mono text-[11px] text-foreground">
                  {readiness.websiteDomain ?? "—"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {readiness.eligibility ? (
                <Badge variant={APPROVAL_BADGE_META[readiness.eligibility.approvalBadge].variant}>
                  {APPROVAL_BADGE_META[readiness.eligibility.approvalBadge].label}
                </Badge>
              ) : null}
              <Badge variant="info">
                All Subscribers
              </Badge>
            </div>
          </div>

          {!readiness.deliveryEnabled ? (
            <SectionMessage tone="warning">
              Live scheduling is not enabled on this server (<code>WEBPUSHR_DELIVERY_ENABLED=false</code>). Draft management, preview, and validation remain available.
            </SectionMessage>
          ) : null}

          {readiness.issues.length > 0 ? (
            <SectionMessage tone="danger">
              <ul className="list-disc space-y-0.5 pl-4">
                {readiness.issues.map((issue, idx) => (
                  <li key={`${issue.field}-${idx}`}>{issue.message}</li>
                ))}
              </ul>
            </SectionMessage>
          ) : null}

          {readiness.duplicateWarnings.length > 0 ? (
            <div className="flex items-start gap-2 rounded-panel border border-status-warning-border bg-status-warning-surface px-3 py-2 text-[11px] text-status-warning-foreground">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">
                  Possible duplicate found in FynFlow ({readiness.duplicateWarnings.length})
                </p>
                <p>
                  {readiness.duplicateWarnings.map((d) => `${d.campaignName} (${d.status})`).join(", ")}. Campaigns created directly in Webpushr cannot be checked via API.
                </p>
              </div>
            </div>
          ) : null}

          <dl className="grid grid-cols-1 gap-2 rounded-panel border border-border bg-card p-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-muted-foreground">Campaign Name</dt>
              <dd className="mt-0.5 font-medium text-foreground">{campaign.campaignName}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-muted-foreground">Notification Title</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {campaign.notificationTitle ?? "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-muted-foreground">Notification Message</dt>
              <dd className="mt-0.5 whitespace-pre-wrap text-foreground">
                {campaign.notificationMessage ?? "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-muted-foreground">Destination URL</dt>
              <dd className="mt-0.5 truncate">
                {campaign.targetUrl ? (
                  <a
                    href={campaign.targetUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-link hover:underline"
                  >
                    <span className="truncate">{campaign.targetUrl}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                  </a>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Delivery Schedule</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                {formatPlannedDateLabel(local.date)}, {local.time}{" "}
                {timezoneShortLabel(campaign.timezone)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Timezone / Audience</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {campaign.timezone} · All Subscribers
              </dd>
            </div>
            {campaign.imageAsset ? (
              <div className="flex items-center gap-2.5 sm:col-span-2">
                <div className="h-10 w-16 shrink-0 overflow-hidden rounded-compact border border-border bg-muted/40">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={campaign.imageAsset.previewUrl}
                    alt={campaign.imageAsset.fileName}
                    className="size-full object-cover"
                  />
                </div>
                <span className="truncate text-[11px] text-muted-foreground">
                  {campaign.imageAsset.fileName} ({campaign.imageAsset.width}×{campaign.imageAsset.height})
                </span>
              </div>
            ) : null}
          </dl>

          <p className="text-[11px] text-muted-foreground">
            Note: Webpushr does not automatically verify that API credentials match this website domain.
          </p>

          <label className="flex cursor-pointer items-start gap-2 rounded-panel border border-border bg-muted/25 p-2.5">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={submitting}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span className="text-xs font-medium text-foreground">
              I have reviewed the website, audience, content, and delivery schedule.
            </span>
          </label>

          {submitError ? (
            <p role="alert" className="text-xs text-status-danger-foreground">
              {submitError}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => {
              setAcknowledged(false);
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
          >
            {submitting ? "Scheduling…" : "Confirm Schedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
