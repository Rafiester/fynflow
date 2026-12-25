"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, Images, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage } from "@/components/ui/feedback";
import { utcIsoToLocalParts } from "../campaigns/calendar-utils";
import type { PushCampaign } from "../campaigns/model";
import { disposeBulkProcessedImages, type BulkProcessedImage } from "../images/bulk-images";
import { ImageMatchingReview } from "./image-matching-review";
import { ImageSourcePanel, type ImageSourceState } from "./image-source-panel";
import { matchCampaignImages } from "./matcher";
import type {
  CampaignImageMatchResult,
  MatchCandidateCampaign,
} from "./matching-model";
import { SUZUKI_PRODUCT_ALIASES } from "./suzuki-aliases";
import { uploadDeduplicatedImages } from "./upload-helper";

const EMPTY_SOURCE: ImageSourceState = {
  archiveName: null,
  archiveInspection: null,
  selectedFolderKeys: [],
  processedImages: [],
  failedItems: [],
  ignoredCount: 0,
  totalDiscovered: 0,
};

export function MatchImagesDialog({
  open,
  onOpenChange,
  draftCampaigns,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draftCampaigns: readonly PushCampaign[];
  onApplied: () => void;
}) {
  const uploadedCacheRef = useRef<Map<string, string>>(new Map());
  const [sourceState, setSourceState] = useState<ImageSourceState>(EMPTY_SOURCE);
  const [matches, setMatches] = useState<CampaignImageMatchResult[]>([]);
  const [confirmReplaceExisting, setConfirmReplaceExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<{
    updated: number;
    skipped: number;
    failedUpload: number;
  } | null>(null);

  const candidates = useMemo<MatchCandidateCampaign[]>(
    () =>
      draftCampaigns.map((c) => {
        const local = utcIsoToLocalParts(c.plannedAt, c.timezone);
        return {
          id: c.id,
          sourceRowNumber: c.sourceRowNumber ?? null,
          plannedDate: local.date,
          campaignName: c.campaignName,
          notificationTitle: c.notificationTitle ?? "",
          notificationMessage: c.notificationMessage ?? "",
          targetUrl: c.targetUrl ?? "",
          imageReference: c.imageReference ?? null,
          existingAssetId: c.imageAssetId ?? null,
          existingAssetName: c.imageAsset?.fileName ?? null,
        };
      }),
    [draftCampaigns],
  );

  function resetAndClose() {
    disposeBulkProcessedImages(sourceState.processedImages);
    setSourceState(EMPTY_SOURCE);
    setMatches([]);
    setConfirmReplaceExisting(false);
    setBusy(false);
    setStatusMessage(null);
    setError(null);
    setResultSummary(null);
    uploadedCacheRef.current = new Map();
    onOpenChange(false);
  }

  function runAutoMatch(
    imageList: readonly BulkProcessedImage[],
    forceResetManual = false,
  ) {
    const prev = new Map(matches.map((m) => [m.campaignId, m]));
    const next = matchCampaignImages(
      candidates,
      imageList.map((img) => ({
        id: img.id,
        originalFileName: img.image.originalFileName,
        folderLabel: img.folderLabel,
        folderKind: img.folderKind,
        checksum: img.checksum,
        duplicateOfId: img.duplicateOfId,
      })),
      prev,
      {
        aliases: SUZUKI_PRODUCT_ALIASES,
        forceResetManual,
      },
    );
    setMatches(next);
  }

  const actionableMatches = matches.filter(
    (m) => m.imageId && (m.status === "matched" || m.status === "manual"),
  );
  const existingWillReplaceCount = actionableMatches.filter((m) =>
    Boolean(candidates.find((c) => c.id === m.campaignId)?.existingAssetId),
  ).length;

  async function applyMatches() {
    if (actionableMatches.length === 0 || busy) return;
    if (existingWillReplaceCount > 0 && !confirmReplaceExisting) {
      setError("Confirm replacing existing draft images before applying.");
      return;
    }

    setBusy(true);
    setError(null);
    setStatusMessage("Uploading deduplicated campaign images…");

    try {
      const byImgId = new Map(sourceState.processedImages.map((i) => [i.id, i]));
      const usedImages = actionableMatches
        .map((m) => byImgId.get(m.imageId!))
        .filter((i): i is BulkProcessedImage => Boolean(i));

      const upload = await uploadDeduplicatedImages(
        usedImages,
        sourceState.processedImages,
        {
          uploadedCache: uploadedCacheRef.current,
          onProgress: (done, total, fileName) =>
            setStatusMessage(`Uploading image ${done}/${total}: ${fileName}`),
        },
      );

      const attachItems: {
        id: string;
        revision: string;
        imageAssetId: string;
        replaceExisting: boolean;
      }[] = [];
      let failedUpload = 0;

      for (const m of actionableMatches) {
        const draft = draftCampaigns.find((d) => d.id === m.campaignId);
        const img = byImgId.get(m.imageId!);
        if (!draft || !img) continue;
        const canonical = img.duplicateOfId ? byImgId.get(img.duplicateOfId) ?? img : img;
        const assetId = upload.assetIdByChecksum.get(canonical.checksum);
        if (!assetId) {
          failedUpload += 1;
          continue;
        }
        attachItems.push({
          id: draft.id,
          revision: draft.revision,
          imageAssetId: assetId,
          replaceExisting: confirmReplaceExisting,
        });
      }

      if (attachItems.length === 0) {
        setError("Selected images failed to upload. No drafts were modified.");
        setResultSummary({ updated: 0, skipped: 0, failedUpload });
        return;
      }

      setStatusMessage("Linking images to draft campaigns…");
      const res = await fetch("/api/workspace/webpushr/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "attach_draft_images",
          items: attachItems,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { updatedIds?: string[]; skipped?: { id: string; reason: string }[]; error?: string }
        | null;
      if (!res.ok || !body) {
        setError(body?.error ?? "Failed to attach images to draft campaigns.");
        return;
      }
      setResultSummary({
        updated: body.updatedIds?.length ?? 0,
        skipped: body.skipped?.length ?? 0,
        failedUpload,
      });
      onApplied();
    } catch {
      setError("Could not reach the server to save matched images.");
    } finally {
      setBusy(false);
      setStatusMessage(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return;
        if (!next) resetAndClose();
        else onOpenChange(true);
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3.5">
          <div>
            <DialogTitle className="flex items-center gap-2 text-subsection font-semibold">
              <Images className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>Match Images to Drafts</span>
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
              Match ZIP or local images to {draftCampaigns.length} draft campaign
              {draftCampaigns.length === 1 ? "" : "s"}. Copywriting, dates, and non-draft campaigns are never modified.
            </DialogDescription>
          </div>
          <IconButton label="Close match images dialog" onClick={() => !busy && resetAndClose()}>
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs" data-lenis-prevent="true">
          {error ? (
            <SectionMessage tone="danger" role="alert">
              {error}
            </SectionMessage>
          ) : null}

          {statusMessage ? (
            <SectionMessage tone="info">{statusMessage}</SectionMessage>
          ) : null}

          {resultSummary ? (
            <SectionMessage tone="success">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  Updated {resultSummary.updated} draft{resultSummary.updated === 1 ? "" : "s"}
                  {resultSummary.skipped > 0 ? ` · ${resultSummary.skipped} skipped` : ""}
                  {resultSummary.failedUpload > 0 ? ` · ${resultSummary.failedUpload} failed image upload` : ""}.
                </span>
              </div>
            </SectionMessage>
          ) : null}

          <ImageSourcePanel
            state={sourceState}
            onChange={setSourceState}
            onBatchReady={(imgs) => runAutoMatch(imgs, false)}
            busyExternal={busy}
          />

          {draftCampaigns.length > 0 && sourceState.processedImages.length > 0 ? (
            <>
              <ImageMatchingReview
                campaigns={candidates}
                images={sourceState.processedImages}
                matches={matches}
                onChangeMatches={setMatches}
                onAutoMatch={(force) => runAutoMatch(sourceState.processedImages, force)}
              />
              {existingWillReplaceCount > 0 ? (
                <label className="flex cursor-pointer items-center gap-2 rounded-panel border border-status-warning-border bg-status-warning-surface/60 px-3 py-2 text-status-warning-foreground">
                  <input
                    type="checkbox"
                    checked={confirmReplaceExisting}
                    onChange={(e) => setConfirmReplaceExisting(e.target.checked)}
                    className="size-3.5 accent-primary"
                  />
                  <span>
                    Replace existing images on {existingWillReplaceCount} draft campaign
                    {existingWillReplaceCount === 1 ? "" : "s"} (copywriting and dates remain unchanged).
                  </span>
                </label>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
          <Button variant="outline" size="sm" disabled={busy} onClick={resetAndClose}>
            {resultSummary ? "Close" : "Cancel"}
          </Button>
          <Button
            size="sm"
            disabled={
              busy ||
              actionableMatches.length === 0 ||
              (existingWillReplaceCount > 0 && !confirmReplaceExisting)
            }
            onClick={() => void applyMatches()}
          >
            {busy ? "Applying…" : `Apply Images (${actionableMatches.length})`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
