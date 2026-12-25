"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Table2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage } from "@/components/ui/feedback";
import { utcIsoToLocalParts } from "../campaigns/calendar-utils";
import type { PushCampaign } from "../campaigns/model";
import { CampaignReviewGrid } from "./campaign-review-grid";
import { createEmptyHistory, type ReviewHistoryState } from "./review-history";
import type { ReviewRow } from "./review-model";
import { computeAllRowValidations } from "./review-validation";

function toReviewRow(c: PushCampaign): ReviewRow {
  const local = utcIsoToLocalParts(c.plannedAt, c.timezone);
  const image = c.imageAsset
    ? {
        kind: "asset" as const,
        assetId: c.imageAsset.id,
        previewUrl: c.imageAsset.previewUrl,
        fileName: c.imageAsset.fileName,
        width: c.imageAsset.width,
        height: c.imageAsset.height,
        sizeBytes: c.imageAsset.sizeBytes,
      }
    : { kind: "none" as const };
  const snapshot = {
    plannedDate: local.date,
    plannedTime: local.time,
    timezone: c.timezone,
    campaignName: c.campaignName,
    notificationTitle: c.notificationTitle ?? "",
    notificationMessage: c.notificationMessage ?? "",
    targetUrl: c.targetUrl ?? "",
    remarks: c.remarks ?? "",
    image,
    excluded: false,
    campaignNameManual:
      Boolean(c.notificationTitle) && c.campaignName !== c.notificationTitle,
  };
  return {
    rowId: c.id,
    mode: "existing_draft",
    revision: c.revision,
    sourceRowNumber: c.sourceRowNumber ?? null,
    hidden: false,
    sourceApprovalStatus: c.sourceApprovalStatus ?? "missing",
    sourceApprovalRaw: c.sourceApprovalRaw ?? null,
    imageReference: c.imageReference ?? null,
    original: { ...snapshot },
    values: { ...snapshot },
  };
}

export function BulkEditDraftsDialog({
  open,
  onOpenChange,
  drafts,
  defaultDeliveryTime,
  websiteName,
  websiteDomain,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drafts: readonly PushCampaign[];
  defaultDeliveryTime: string;
  websiteName?: string | null;
  websiteDomain?: string | null;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<ReviewRow[]>(() => drafts.map(toReviewRow));
  const [history, setHistory] = useState<ReviewHistoryState>(createEmptyHistory);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaryMsg, setSummaryMsg] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [conflicts, setConflicts] = useState<{ id: string; reason: string }[]>([]);

  const { byRowId, summary } = useMemo(() => computeAllRowValidations(rows), [rows]);

  const modifiedRows = useMemo(
    () => rows.filter((r) => byRowId.get(r.rowId)?.modified),
    [rows, byRowId],
  );
  const hasBlockedModified = modifiedRows.some(
    (r) => byRowId.get(r.rowId)?.status === "blocked",
  );

  function requestClose() {
    if (busy) return;
    if (modifiedRows.length > 0 && !summaryMsg) {
      setConfirmDiscard(true);
      return;
    }
    onOpenChange(false);
  }

  async function handleSaveChanges() {
    if (modifiedRows.length === 0 || busy || hasBlockedModified) return;
    setBusy(true);
    setError(null);
    setSummaryMsg(null);
    setConflicts([]);

    try {
      const items = modifiedRows.map((row) => {
        const v = row.values;
        const imageChanged =
          JSON.stringify(row.original.image) !== JSON.stringify(v.image);
        return {
          id: row.rowId,
          revision: row.revision!,
          draft: {
            campaignName: v.campaignName.trim() || v.notificationTitle.trim() || "Untitled",
            notificationTitle: v.notificationTitle || null,
            notificationMessage: v.notificationMessage || null,
            targetUrl: v.targetUrl.trim() || null,
            plannedDate: v.plannedDate,
            plannedTime: v.plannedTime,
            timezone: v.timezone,
            audience: "all_subscribers" as const,
            imageAssetId: imageChanged
              ? v.image.kind === "asset"
                ? v.image.assetId
                : null
              : undefined,
          },
          remarks: v.remarks !== row.original.remarks ? (v.remarks || null) : undefined,
        };
      });

      const res = await fetch("/api/workspace/webpushr/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk_update_drafts", items }),
      });
      const body = (await res.json().catch(() => null)) as {
        updatedIds?: string[];
        conflicts?: { id: string; reason: string }[];
        failed?: { id: string; reason: string }[];
        error?: string;
      } | null;

      if (!res.ok || !body) {
        setError(body?.error ?? "Failed to save draft changes.");
        return;
      }

      const updatedSet = new Set(body.updatedIds ?? []);
      const conflictList = [...(body.conflicts ?? []), ...(body.failed ?? [])];
      setConflicts(conflictList);

      if (updatedSet.size > 0) {
        setRows((prev) =>
          prev.map((row) =>
            updatedSet.has(row.rowId)
              ? { ...row, original: { ...row.values } }
              : row,
          ),
        );
        onSaved();
      }
      setSummaryMsg(
        `Saved ${updatedSet.size} draft${updatedSet.size === 1 ? "" : "s"}${
          conflictList.length > 0 ? ` · ${conflictList.length} conflict/failed` : ""
        }.`,
      );
    } catch {
      setError("Could not reach the server to save changes.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
          else onOpenChange(true);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex h-[94vh] max-h-[94vh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden p-0"
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3">
            <div>
              <DialogTitle className="flex items-center gap-2 text-subsection font-semibold">
                <Table2 className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>Review Campaigns — Bulk Edit</span>
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                Edit selected drafts in a spreadsheet grid. Changes are only saved when you click Save Changes. Non-draft campaigns cannot be edited here.
              </DialogDescription>
            </div>
            <IconButton label="Close bulk edit" onClick={requestClose}>
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden px-5 py-3">
            {error ? (
              <SectionMessage tone="danger" role="alert">
                {error}
              </SectionMessage>
            ) : null}
            {summaryMsg ? (
              <SectionMessage tone={conflicts.length > 0 ? "warning" : "success"}>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  <span>{summaryMsg}</span>
                </div>
              </SectionMessage>
            ) : null}
            {conflicts.length > 0 ? (
              <SectionMessage tone="warning">
                <ul className="list-disc space-y-0.5 pl-4 text-xs">
                  {conflicts.map((c, idx) => (
                    <li key={idx}>{c.reason}</li>
                  ))}
                </ul>
              </SectionMessage>
            ) : null}

            <CampaignReviewGrid
              mode="existing_draft"
              rows={rows}
              onChangeRows={setRows}
              history={history}
              onChangeHistory={setHistory}
              selectedIds={selectedIds}
              onChangeSelectedIds={setSelectedIds}
              defaultDeliveryTime={defaultDeliveryTime}
              websiteName={websiteName}
              websiteDomain={websiteDomain}
              headerMeta={{
                timezone: rows[0]?.values.timezone ?? "Asia/Jakarta",
              }}
              imageOptions={Array.from(
                new Map(
                  drafts
                    .filter((d) => d.imageAsset)
                    .map((d) => [
                      d.imageAsset!.id,
                      {
                        id: d.imageAsset!.id,
                        fileName: d.imageAsset!.fileName,
                        previewUrl: d.imageAsset!.previewUrl,
                        width: d.imageAsset!.width,
                        height: d.imageAsset!.height,
                        sizeBytes: d.imageAsset!.sizeBytes,
                      },
                    ]),
                ).values(),
              )}
            />
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-5 py-2.5 text-xs">
            <span className="text-muted-foreground tabular-nums">
              {summary.modified} modified · {summary.modifiedAfterApproval} modified after approval
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={requestClose}>
                {summaryMsg && conflicts.length === 0 ? "Close" : "Cancel"}
              </Button>
              <Button
                size="sm"
                disabled={busy || modifiedRows.length === 0 || hasBlockedModified}
                onClick={() => void handleSaveChanges()}
              >
                {busy
                  ? "Saving…"
                  : `Save Changes (${modifiedRows.length})`}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard unsaved edits?</DialogTitle>
            <DialogDescription className="text-xs">
              You have {modifiedRows.length} unsaved draft modification(s). Closing will discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setConfirmDiscard(false)}>
              Keep Editing
            </Button>
            <Button
              variant="destructive"
              size="xs"
              onClick={() => {
                setConfirmDiscard(false);
                onOpenChange(false);
              }}
            >
              Discard Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
