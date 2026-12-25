"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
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
import { Textarea } from "@/components/ui/input";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { getChangedApprovedFields } from "./eligibility";
import type { PushCampaign } from "./model";

function formatApprovalSource(campaign: PushCampaign): string {
  if (campaign.sourceProvenance === "import") {
    const raw = campaign.sourceApprovalRaw?.trim();
    const status = campaign.sourceApprovalStatus ?? "missing";
    return raw ? `Imported spreadsheet (${raw})` : `Imported spreadsheet (${status})`;
  }
  if (campaign.sourceProvenance === "duplicate") {
    return `Duplicated draft (origin: ${campaign.sourceApprovalStatus ?? "unknown"})`;
  }
  return "Manual draft";
}

export function ReviewChangesDialog({
  open,
  onOpenChange,
  campaign,
  submitting,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaign: PushCampaign | null;
  submitting: boolean;
  error: string | null;
  onConfirm: (payload: { reason?: string; confirmImage?: boolean }) => Promise<void>;
}) {
  const [checked, setChecked] = useState(false);
  const [confirmImage, setConfirmImage] = useState(false);
  const [reason, setReason] = useState("");

  if (!campaign) return null;

  const isSourceBlocked =
    campaign.sourceApprovalStatus === "pending" ||
    campaign.sourceApprovalStatus === "rejected";
  const changedFields = getChangedApprovedFields(campaign);
  const needsImageConfirm =
    Boolean(campaign.imageAssetId) &&
    (campaign.imageReviewStatus === "needs_review" ||
      campaign.imageReviewStatus === "ambiguous" ||
      !campaign.imageReviewStatus);

  const canSubmit =
    !isSourceBlocked &&
    checked &&
    !submitting;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting) return;
        if (!next) {
          setChecked(false);
          setConfirmImage(false);
          setReason("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-subsection font-semibold">
            {isSourceBlocked ? (
              <ShieldAlert className="size-4 text-status-danger-icon" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
            )}
            <span>Review Changes</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Compare original baseline content against the current draft before confirming internal review for delivery.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {/* Source provenance metadata */}
          <dl className="grid grid-cols-1 gap-2 rounded-panel border border-border bg-muted/30 p-3 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] text-muted-foreground">Approval Source</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {formatApprovalSource(campaign)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Last Modified</dt>
              <dd className="mt-0.5 font-medium text-foreground" suppressHydrationWarning>
                {campaign.updatedByName ?? "—"} · {formatTimestampJakarta(campaign.updatedAt)}
              </dd>
            </div>
            {campaign.reviewedAt ? (
              <div className="sm:col-span-2">
                <dt className="text-[11px] text-muted-foreground">Previous Internal Review</dt>
                <dd className="mt-0.5 text-foreground" suppressHydrationWarning>
                  {campaign.reviewedByName ?? "Authorized user"} · {formatTimestampJakarta(campaign.reviewedAt)}
                </dd>
              </div>
            ) : null}
          </dl>

          {isSourceBlocked ? (
            <SectionMessage tone="danger">
              This campaign has <strong>{campaign.sourceApprovalStatus}</strong> source approval. Generic internal review cannot override a pending or rejected spreadsheet approval.
            </SectionMessage>
          ) : null}

          {/* Changed Fields Diff (only changed fields!) */}
          {changedFields.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <AlertTriangle className="size-3.5 text-status-warning-icon" aria-hidden="true" />
                <span>Changed Fields ({changedFields.length})</span>
              </div>
              <div className="max-h-[min(20rem,45dvh)] space-y-2 overflow-y-auto overscroll-contain rounded-panel border border-border p-2.5">
                {changedFields.map((diff) => (
                  <div
                    key={diff.field}
                    className="space-y-1.5 rounded-compact border border-border/70 bg-card p-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{diff.label}</span>
                      <Badge variant="warning">Modified</Badge>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      <div className="rounded-compact bg-muted/40 p-2">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Original
                        </p>
                        <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                          {diff.field === "imageAssetId"
                            ? diff.original
                              ? `Asset ${diff.original.slice(0, 8)}…`
                              : "No image"
                            : diff.original || "—"}
                        </p>
                      </div>
                      <div className="rounded-compact border border-status-warning-border/60 bg-status-warning-surface/40 p-2">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-status-warning-foreground">
                          Current
                        </p>
                        <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-foreground">
                          {diff.field === "imageAssetId"
                            ? diff.current
                              ? `Asset ${diff.current.slice(0, 8)}…`
                              : "No image"
                            : diff.current || "—"}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-panel border border-border bg-card p-3 text-muted-foreground">
              No copy changes detected against the stored baseline. Confirm below to verify this content and current delivery target for scheduling.
            </div>
          )}

          {!isSourceBlocked ? (
            <>
              <div className="space-y-1">
                <label htmlFor="review-reason" className="block text-xs font-medium text-foreground">
                  Review Note (optional)
                </label>
                <Textarea
                  id="review-reason"
                  rows={2}
                  maxLength={300}
                  disabled={submitting}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Optional reason or reference for this internal review"
                />
              </div>

              {needsImageConfirm ? (
                <label className="flex cursor-pointer items-start gap-2 rounded-panel border border-border bg-muted/25 p-2.5">
                  <input
                    type="checkbox"
                    checked={confirmImage}
                    disabled={submitting}
                    onChange={(e) => setConfirmImage(e.target.checked)}
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span className="text-xs text-foreground">
                    Also confirm the currently attached campaign image ({campaign.imageAsset?.fileName ?? "attached asset"}).
                  </span>
                </label>
              ) : null}

              <label className="flex cursor-pointer items-start gap-2 rounded-panel border border-border bg-muted/25 p-2.5">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={submitting}
                  onChange={(e) => setChecked(e.target.checked)}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span className="text-xs font-medium text-foreground">
                  I confirm that the revised content has been reviewed and approved for delivery.
                </span>
              </label>

              <p className="text-[11px] text-muted-foreground">
                Original source approval status remains unchanged as audit provenance.
              </p>
            </>
          ) : null}

          {error ? (
            <p role="alert" className="text-xs text-status-danger-foreground">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          {!isSourceBlocked ? (
            <Button
              size="sm"
              disabled={!canSubmit}
              onClick={() =>
                void onConfirm({
                  reason: reason.trim() || undefined,
                  confirmImage: needsImageConfirm ? confirmImage : undefined,
                })
              }
            >
              {submitting ? "Confirming…" : "Confirm Review"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
