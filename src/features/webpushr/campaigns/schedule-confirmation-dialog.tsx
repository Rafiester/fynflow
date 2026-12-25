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
import { Input } from "@/components/ui/input";
import { subscriberIdSchema, type SchedulingReadinessResponse } from "./scheduling-model";

export function ScheduleConfirmationDialog({
  open,
  onOpenChange,
  campaign,
  readiness,
  submitting,
  submitError,
  mode, result, onReview, onEditSchedule, onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaign: PushCampaign | null;
  readiness: SchedulingReadinessResponse | null;
  submitting: boolean;
  submitError: string | null;
  mode: "schedule" | "now" | "test";
  result: { accepted: boolean; message: string } | null;
  onReview: () => void;
  onEditSchedule: () => void;
  onConfirm: (sid: string) => Promise<void>;
}) {
  const [sid, setSid] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);

  if (!campaign || !readiness) return null;

  const local = utcIsoToLocalParts(campaign.plannedAt, campaign.timezone);
  const test = mode === "test";
  const schedule = mode === "schedule";
  const availability = readiness.modes?.[mode];
  const issues = availability?.issues ?? readiness.issues;
  const validSid = subscriberIdSchema.safeParse(sid).success;
  const canConfirm =
    acknowledged &&
    readiness.deliveryEnabled &&
    availability?.ready && (!test || validSid) && !result &&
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
      <DialogContent className="flex max-h-[calc(100dvh-1.5rem)] max-w-xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2 text-subsection font-semibold">
            <Send className="size-4 text-primary" aria-hidden="true" />
            <span>{schedule ? "Schedule Campaign" : test ? "Send Test Notification" : "Send Notification Now"}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {test ? "One subscriber only. Webpushr does not document large images for tests, so the image will be omitted."
              : schedule ? "Review the website, audience and scheduled time." : "This immediately targets All Subscribers on this website. You cannot undo it."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-1 text-table tabular-nums [overflow-wrap:anywhere]">
          {/* Prominent Target Website */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-s-[3px] border-status-info-border bg-status-info-surface px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="break-words font-semibold text-foreground">
                  {readiness.websiteName ?? "Website not configured"}
                </p>
                <p className="break-all font-mono text-support text-foreground">
                  {readiness.websiteDomain ?? "—"}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="info" className="capitalize">{readiness.environment ?? "Local / unavailable"}</Badge>
              {!test && readiness.eligibility ? (
                <Badge variant={APPROVAL_BADGE_META[readiness.eligibility.approvalBadge].variant}>
                  {APPROVAL_BADGE_META[readiness.eligibility.approvalBadge].label}
                </Badge>
              ) : null}
              <Badge variant="info">
                {test ? "One subscriber" : "All Subscribers"}
              </Badge>
            </div>
          </div>

          {test && (
            <label className="block space-y-1">
              <span>Webpushr Subscriber ID</span>
              <Input inputMode="numeric" autoComplete="off" value={sid} disabled={submitting || !!result}
                onChange={(e) => { setSid(e.target.value); setAcknowledged(false); }} />
              {sid && !validSid && <span role="alert">Enter a positive numeric Subscriber ID (up to 15 digits).</span>}
            </label>
          )}
          {availability?.reason && <SectionMessage tone="warning">{availability.reason}</SectionMessage>}

          {issues.length > 0 ? (
            <SectionMessage tone="danger">
              <ul className="list-disc space-y-0.5 pl-4">
                {issues.map((issue, idx) => (
                  <li key={`${issue.field}-${idx}`}>{issue.message.includes("WEBPUSHR_") ? "Ask an administrator to configure public HTTPS image hosting." : issue.message}</li>
                ))}
              </ul>
            </SectionMessage>
          ) : null}

          {!test && readiness.duplicateWarnings.length > 0 ? (
            <div className="flex items-start gap-2 rounded-panel border border-status-warning-border bg-status-warning-surface px-3 py-2 text-support text-status-warning-foreground">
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
              <dt className="text-support text-muted-foreground">Campaign Name</dt>
              <dd className="mt-0.5 font-medium text-foreground">{campaign.campaignName}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-support text-muted-foreground">Notification Title</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {campaign.notificationTitle ?? "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-support text-muted-foreground">Notification Message</dt>
              <dd className="mt-0.5 whitespace-pre-wrap text-foreground">
                {campaign.notificationMessage ?? "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-support text-muted-foreground">Destination URL</dt>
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
            {schedule && <>
            <div>
              <dt className="text-support text-muted-foreground">Delivery Schedule</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                {formatPlannedDateLabel(local.date)}, {local.time}{" "}
                {timezoneShortLabel(campaign.timezone)}
              </dd>
            </div>
            <div>
              <dt className="text-support text-muted-foreground">Timezone / Audience</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {campaign.timezone} · All Subscribers
              </dd>
            </div>
            </>}
            {!test && campaign.imageAsset ? (
              <div className="flex items-center gap-2.5 sm:col-span-2">
                <div className="h-10 w-16 shrink-0 overflow-hidden rounded-compact border border-border bg-muted/40">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={campaign.imageAsset.previewUrl}
                    alt={campaign.imageAsset.fileName}
                    className="size-full object-cover"
                  />
                </div>
                <span className="truncate text-support text-muted-foreground">
                  {campaign.imageAsset.fileName} ({campaign.imageAsset.width}×{campaign.imageAsset.height})
                </span>
              </div>
            ) : null}
          </dl>

          <p className="text-support text-muted-foreground">
            Note: Webpushr does not automatically verify that API credentials match this website domain.
          </p>

          {!result && <label className="flex cursor-pointer items-start gap-2 rounded-panel border border-border bg-muted/25 p-2.5">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={submitting || !availability?.ready || (test && !validSid)}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span className="text-xs font-medium text-foreground">
              I confirm {readiness.websiteName} ({readiness.websiteDomain}) and {test ? `Subscriber ID ${sid}` : "All Subscribers"}{schedule ? " at the scheduled time" : " now"}.
            </span>
          </label>}

          {submitError ? (
            <p role="alert" className="text-xs text-status-danger-foreground">
              {submitError}
            </p>
          ) : null}
        </div>

        <DialogFooter className="mt-3 shrink-0">
          {result && (
            <div role="status" className="w-full text-xs">
              <SectionMessage tone={result.accepted ? "success" : "warning"}>{result.message}</SectionMessage>
            </div>
          )}
          {!result && !test && campaign.sourceApprovalStatus !== "pending" && campaign.sourceApprovalStatus !== "rejected" &&
            (issues.some(i => i.field === "approval" || i.field === "imageAssetId") || submitError) &&
            <Button size="sm" variant="outline" disabled={submitting} onClick={onReview}>Review Draft</Button>}
          {schedule && !result && <Button size="sm" variant="outline" disabled={submitting} onClick={onEditSchedule}>Edit Schedule</Button>}
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => {
              setAcknowledged(false);
              onOpenChange(false);
            }}
          >
            {result ? "Close" : "Cancel"}
          </Button>
          {!result && <Button
            size="sm"
            disabled={!canConfirm}
            onClick={() => void onConfirm(sid.trim())}
          >
            {submitting ? "Submitting…" : schedule ? "Confirm Schedule" : test ? "Send Test" : "Send Now"}
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
