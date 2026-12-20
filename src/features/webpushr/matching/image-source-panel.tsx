"use client";

import { useRef, useState, type DragEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileArchive,
  FolderOpen,
  ImagePlus,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { cn } from "@/lib/utils/cn";
import {
  disposeBulkProcessedImages,
  processBulkCampaignImages,
  type BulkImageFailure,
  type BulkImageSourceItem,
  type BulkProcessedImage,
} from "../images/bulk-images";
import {
  CAMPAIGN_IMAGE_ACCEPT,
  CAMPAIGN_IMAGE_MAX_BYTES,
} from "../images/image-model";
import { formatBytes } from "../images/image-validation";
import {
  extractZipImages,
  inspectZipArchive,
  MAX_ZIP_FILE_BYTES,
  type ZipInspectionResult,
} from "../images/zip-reader";

export interface ImageSourceState {
  archiveName: string | null;
  archiveInspection: ZipInspectionResult | null;
  selectedFolderKeys: string[];
  processedImages: BulkProcessedImage[];
  failedItems: BulkImageFailure[];
  ignoredCount: number;
  totalDiscovered: number;
}

const PROCESSING_LIMITS_TOOLTIP =
  "Processed locally in browser · WebP max 500 px · Max 100 MB ZIP · Max 10 MB per image · Original ZIP is never uploaded";

export function ImageSourcePanel({
  state,
  onChange,
  onBatchReady,
  busyExternal = false,
  detailsExtra,
}: {
  state: ImageSourceState;
  onChange: (next: ImageSourceState) => void;
  onBatchReady?: (images: readonly BulkProcessedImage[]) => void;
  busyExternal?: boolean;
  detailsExtra?: {
    matchedCount: number;
    needsReviewCount: number;
    ambiguousCount: number;
    unmatchedCount: number;
  } | null;
}) {
  const zipInputRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const archiveBufferRef = useRef<ArrayBuffer | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const duplicateCount = state.processedImages.filter((i) => i.duplicateOfId !== null).length;
  const originalTotalBytes = state.processedImages.reduce(
    (sum, i) => sum + i.image.originalSize,
    0,
  );
  const optimizedTotalBytes = state.processedImages.reduce(
    (sum, i) => sum + i.image.optimizedSize,
    0,
  );
  const savingsPct =
    originalTotalBytes > 0 && optimizedTotalBytes < originalTotalBytes
      ? Math.round(((originalTotalBytes - optimizedTotalBytes) / originalTotalBytes) * 100)
      : 0;

  const hasUploadedContent = Boolean(state.archiveName) || state.processedImages.length > 0;
  const excludedImagesCount = state.archiveInspection
    ? state.archiveInspection.supportedImages.filter(
        (img) => !state.selectedFolderKeys.includes(img.folderKey),
      ).length
    : 0;

  // Build neutral inline summary when Push & Email folders are cleanly separated.
  const folderSummaryParts: string[] = [];
  if (state.archiveInspection && state.archiveInspection.folders.length > 1) {
    const selectedByKind = state.archiveInspection.folders.filter((f) =>
      state.selectedFolderKeys.includes(f.key),
    );
    const excludedByKind = state.archiveInspection.folders.filter(
      (f) => !state.selectedFolderKeys.includes(f.key),
    );
    const selTotal = selectedByKind.reduce((s, f) => s + f.imageCount, 0);
    const excTotal = excludedByKind.reduce((s, f) => s + f.imageCount, 0);
    if (selTotal > 0) {
      const label = selectedByKind.length === 1 ? selectedByKind[0]!.label : `${selectedByKind.length} folders`;
      folderSummaryParts.push(`${selTotal} ${label} image${selTotal === 1 ? "" : "s"} selected`);
    }
    if (excTotal > 0) {
      const label = excludedByKind.length === 1 ? excludedByKind[0]!.label : `${excludedByKind.length} folders`;
      folderSummaryParts.push(`${excTotal} ${label} image${excTotal === 1 ? "" : "s"} excluded`);
    }
  }

  // Only show warning banners for actionable issues (never for routine Push + Email auto-separation).
  const actionableWarnings = (state.archiveInspection?.warnings ?? []).filter(
    (w) => !/push notification and email marketing folders/i.test(w),
  );

  function handleClearAll() {
    abortRef.current?.abort();
    disposeBulkProcessedImages(state.processedImages);
    archiveBufferRef.current = null;
    setError(null);
    setProgress(null);
    setDetailsOpen(false);
    onChange({
      archiveName: null,
      archiveInspection: null,
      selectedFolderKeys: [],
      processedImages: [],
      failedItems: [],
      ignoredCount: 0,
      totalDiscovered: 0,
    });
    if (zipInputRef.current) zipInputRef.current.value = "";
    if (imgInputRef.current) imgInputRef.current.value = "";
  }

  async function processZipSelection(
    buffer: ArrayBuffer,
    inspection: ZipInspectionResult,
    folderKeys: string[],
  ) {
    const keySet = new Set(folderKeys);
    const targetEntries = inspection.supportedImages.filter((e) => keySet.has(e.folderKey));
    if (targetEntries.length === 0) {
      disposeBulkProcessedImages(state.processedImages);
      onChange({
        archiveName: inspection.archiveName,
        archiveInspection: inspection,
        selectedFolderKeys: folderKeys,
        processedImages: [],
        failedItems: [],
        ignoredCount: inspection.skipped.length,
        totalDiscovered: inspection.totalEntries,
      });
      onBatchReady?.([]);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setProcessing(true);
    setError(null);
    setProgress({ done: 0, total: targetEntries.length, label: "Extracting archive…" });

    try {
      const extracted = await extractZipImages(buffer, targetEntries, {
        signal: controller.signal,
        onProgress: (done, total) =>
          setProgress({ done, total, label: "Extracting images from ZIP…" }),
      });

      const sourceItems: BulkImageSourceItem[] = extracted.images.map((img) => ({
        id: crypto.randomUUID(),
        file: img.file,
        entryPath: img.entryPath,
        folderLabel: img.folderLabel,
        folderKind: img.folderKind,
      }));

      const extractFailures: BulkImageFailure[] = extracted.failed.map((f) => ({
        item: {
          id: crypto.randomUUID(),
          file: new File([], f.fileName),
          entryPath: f.entryPath,
          folderLabel: null,
          folderKind: "other",
        },
        error: f.error,
      }));

      const processedResult = await processBulkCampaignImages(sourceItems, {
        signal: controller.signal,
        onProgress: (done, total, name) =>
          setProgress({ done, total, label: `Optimizing ${name}` }),
      });

      disposeBulkProcessedImages(state.processedImages);
      const nextState: ImageSourceState = {
        archiveName: inspection.archiveName,
        archiveInspection: inspection,
        selectedFolderKeys: folderKeys,
        processedImages: processedResult.processed,
        failedItems: [...extractFailures, ...processedResult.failed],
        ignoredCount: inspection.skipped.length,
        totalDiscovered: inspection.totalEntries,
      };
      onChange(nextState);
      onBatchReady?.(processedResult.processed);
      if (extractFailures.length > 0 || processedResult.failed.length > 0) {
        setDetailsOpen(true);
      }
      if (processedResult.cancelled || extracted.cancelled) {
        setError("Processing was cancelled before all images finished.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process ZIP archive.");
    } finally {
      setProcessing(false);
      setProgress(null);
    }
  }

  async function handleZipFile(file: File | null | undefined) {
    if (!file) return;
    setError(null);
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setError("Select a valid .zip archive file.");
      return;
    }
    if (file.size <= 0) {
      setError("The selected ZIP file is empty.");
      return;
    }
    if (file.size > MAX_ZIP_FILE_BYTES) {
      setError("ZIP archive exceeds the 100 MB safety limit.");
      return;
    }
    setProcessing(true);
    setProgress({ done: 0, total: 1, label: "Inspecting archive…" });
    try {
      const buffer = await file.arrayBuffer();
      const inspection = await inspectZipArchive(buffer, file.name);
      archiveBufferRef.current = buffer;
      setProcessing(false);
      await processZipSelection(buffer, inspection, inspection.defaultFolderKeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read ZIP archive.");
      setProcessing(false);
      setProgress(null);
    }
  }

  async function handleLooseImages(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;
    setError(null);

    const sourceItems: BulkImageSourceItem[] = [];
    const immediateFailures: BulkImageFailure[] = [];
    let ignored = 0;

    for (const file of list) {
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith(".jpg") &&
        !lower.endsWith(".jpeg") &&
        !lower.endsWith(".png") &&
        !lower.endsWith(".webp")
      ) {
        ignored += 1;
        continue;
      }
      if (file.size > CAMPAIGN_IMAGE_MAX_BYTES) {
        immediateFailures.push({
          item: {
            id: crypto.randomUUID(),
            file,
            entryPath: null,
            folderLabel: "Selected Files",
            folderKind: "other",
          },
          error: "File exceeds the 10 MB individual image limit.",
        });
        continue;
      }
      sourceItems.push({
        id: crypto.randomUUID(),
        file,
        entryPath: null,
        folderLabel: "Selected Files",
        folderKind: "other",
      });
    }

    if (sourceItems.length === 0 && immediateFailures.length === 0) {
      setError("No supported JPG, PNG, or WebP images were selected.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setProcessing(true);

    const existingChecksums = new Map<string, string>(
      state.processedImages
        .filter((i) => !i.duplicateOfId)
        .map((i) => [i.checksum, i.id]),
    );

    try {
      const result = await processBulkCampaignImages(sourceItems, {
        existingChecksums,
        signal: controller.signal,
        onProgress: (done, total, name) =>
          setProgress({ done, total, label: `Optimizing ${name}` }),
      });
      const merged = [...state.processedImages, ...result.processed];
      const nextFailed = [...state.failedItems, ...immediateFailures, ...result.failed];
      onChange({
        ...state,
        processedImages: merged,
        failedItems: nextFailed,
        ignoredCount: state.ignoredCount + ignored,
        totalDiscovered: state.totalDiscovered + list.length,
      });
      if (nextFailed.length > 0) setDetailsOpen(true);
      onBatchReady?.(merged);
    } finally {
      setProcessing(false);
      setProgress(null);
    }
  }

  async function handleRetryFailed() {
    const retryable = state.failedItems.filter((f) => f.item.file.size > 0);
    if (retryable.length === 0) return;
    setProcessing(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const existingChecksums = new Map<string, string>(
      state.processedImages
        .filter((i) => !i.duplicateOfId)
        .map((i) => [i.checksum, i.id]),
    );
    try {
      const res = await processBulkCampaignImages(
        retryable.map((r) => r.item),
        {
          existingChecksums,
          signal: controller.signal,
          onProgress: (done, total, name) =>
            setProgress({ done, total, label: `Retrying ${name}` }),
        },
      );
      const merged = [...state.processedImages, ...res.processed];
      const unretryable = state.failedItems.filter((f) => f.item.file.size <= 0);
      onChange({
        ...state,
        processedImages: merged,
        failedItems: [...unretryable, ...res.failed],
      });
      onBatchReady?.(merged);
    } finally {
      setProcessing(false);
      setProgress(null);
    }
  }

  function toggleFolder(folderKey: string) {
    if (!state.archiveInspection || !archiveBufferRef.current) return;
    const next = state.selectedFolderKeys.includes(folderKey)
      ? state.selectedFolderKeys.filter((k) => k !== folderKey)
      : [...state.selectedFolderKeys, folderKey];
    void processZipSelection(archiveBufferRef.current, state.archiveInspection, next);
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;
    const zip = files.find((f) => f.name.toLowerCase().endsWith(".zip"));
    if (zip) {
      void handleZipFile(zip);
    } else {
      void handleLooseImages(files);
    }
  }

  return (
    <div className="space-y-2">
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        onChange={(e) => void handleZipFile(e.target.files?.[0])}
      />
      <input
        ref={imgInputRef}
        type="file"
        accept={CAMPAIGN_IMAGE_ACCEPT}
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) void handleLooseImages(e.target.files);
          e.target.value = "";
        }}
      />

      {error ? (
        <SectionMessage tone="danger" role="alert">
          {error}
        </SectionMessage>
      ) : null}

      {actionableWarnings.length > 0 ? (
        <SectionMessage tone="warning">
          <ul className="list-disc space-y-0.5 pl-4">
            {actionableWarnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </SectionMessage>
      ) : null}

      {/* Empty Dropzone vs Compact Uploaded File Bar */}
      {!hasUploadedContent ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-panel border border-dashed px-4 py-4 transition-colors",
            dragging ? "border-ring bg-muted/50" : "border-border bg-muted/20",
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            {processing ? (
              <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : (
              <ImagePlus className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="font-medium text-foreground">
                Drop a ZIP archive or campaign images here
              </p>
              <p className="text-[11px] text-muted-foreground">
                {PROCESSING_LIMITS_TOOLTIP}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={processing || busyExternal}
              onClick={() => zipInputRef.current?.click()}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              <span>Upload ZIP</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={processing || busyExternal}
              onClick={() => imgInputRef.current?.click()}
            >
              <ImagePlus className="size-3.5" aria-hidden="true" />
              <span>Select Images</span>
            </Button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          title={PROCESSING_LIMITS_TOOLTIP}
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-panel border bg-card px-3 py-2 transition-colors",
            dragging ? "border-ring bg-muted/40" : "border-border",
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            {processing ? (
              <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : (
              <FileArchive className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="truncate font-medium text-foreground">
              {state.archiveName || "Selected images"}
            </span>
            <span className="text-muted-foreground tabular-nums">
              · {state.processedImages.length} image{state.processedImages.length === 1 ? "" : "s"} · {formatBytes(optimizedTotalBytes)}
            </span>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={processing || busyExternal}
              onClick={() => zipInputRef.current?.click()}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              <span>{state.archiveName ? "Replace ZIP" : "Upload ZIP"}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={processing || busyExternal}
              onClick={() => imgInputRef.current?.click()}
            >
              <ImagePlus className="size-3.5" aria-hidden="true" />
              <span>Add Images</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={processing || busyExternal}
              className="text-status-danger-foreground"
              onClick={handleClearAll}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              <span>Clear</span>
            </Button>
          </div>
        </div>
      )}

      {/* Processing Progress */}
      {processing && progress ? (
        <div className="flex items-center justify-between gap-3 rounded-panel border border-border bg-card px-3 py-1.5 text-xs">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-foreground">{progress.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {progress.done} / {progress.total}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{
                  width: `${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => abortRef.current?.abort()}
          >
            <XCircle className="size-3.5" aria-hidden="true" />
            <span>Cancel</span>
          </Button>
        </div>
      ) : null}

      {/* Compact Folder Chips + Neutral Summary + Expandable Processing Details */}
      {hasUploadedContent ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {state.archiveInspection && state.archiveInspection.folders.length > 0 ? (
              <>
                <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                {state.archiveInspection.folders.map((folder) => {
                  const checked = state.selectedFolderKeys.includes(folder.key);
                  return (
                    <button
                      key={folder.key}
                      type="button"
                      disabled={processing || busyExternal}
                      aria-pressed={checked}
                      onClick={() => toggleFolder(folder.key)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-control border px-2 py-0.5 text-[11px] transition-colors",
                        checked
                          ? "border-ring bg-muted font-medium text-foreground"
                          : "border-border bg-background text-muted-foreground hover:bg-muted/40",
                      )}
                    >
                      <span>{folder.label}</span>
                      <span className="tabular-nums text-[10px]">({folder.imageCount})</span>
                    </button>
                  );
                })}
              </>
            ) : null}
            {folderSummaryParts.length > 0 ? (
              <span className="text-muted-foreground">
                {folderSummaryParts.join(" · ")}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-1 rounded-control px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
            aria-expanded={detailsOpen}
          >
            {detailsOpen ? (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden="true" />
            )}
            <span>
              Processing Details
              {state.failedItems.length > 0 ? ` (${state.failedItems.length} failed)` : ""}
            </span>
          </button>
        </div>
      ) : null}

      {/* Expandable Processing Details (collapsed by default on success) */}
      {hasUploadedContent && detailsOpen ? (
        <div className="space-y-2 rounded-panel border border-border bg-muted/20 p-2.5 text-[11px]">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {[
              { label: "Discovered", value: String(state.totalDiscovered) },
              { label: "Supported", value: String(state.processedImages.length) },
              { label: "Ignored", value: String(state.ignoredCount) },
              { label: "Excluded", value: String(excludedImagesCount) },
              { label: "Duplicates", value: String(duplicateCount) },
              { label: "Original Size", value: formatBytes(originalTotalBytes) },
              { label: "Optimized Size", value: formatBytes(optimizedTotalBytes) },
              { label: "Saved", value: `${savingsPct}%` },
            ].map((stat) => (
              <div key={stat.label} className="rounded-control border border-border bg-card px-2 py-1">
                <dt className="truncate text-[10px] text-muted-foreground">{stat.label}</dt>
                <dd className="text-xs font-semibold tabular-nums text-foreground">{stat.value}</dd>
              </div>
            ))}
          </dl>

          {detailsExtra ? (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              Matching breakdown: {detailsExtra.matchedCount} matched · {detailsExtra.needsReviewCount} needs review · {detailsExtra.ambiguousCount} ambiguous · {detailsExtra.unmatchedCount} unmatched · {state.failedItems.length} failed
            </p>
          ) : null}

          {state.failedItems.length > 0 ? (
            <div className="space-y-1 rounded-control border border-status-warning-border bg-status-warning-surface/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-status-warning-foreground">
                  {state.failedItems.length} file{state.failedItems.length === 1 ? "" : "s"} could not be processed
                </span>
                {state.failedItems.some((f) => f.item.file.size > 0) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={processing || busyExternal}
                    onClick={() => void handleRetryFailed()}
                  >
                    <RotateCcw className="size-3" aria-hidden="true" />
                    <span>Retry Failed</span>
                  </Button>
                ) : null}
              </div>
              <ul className="max-h-24 space-y-0.5 overflow-y-auto text-[11px] text-muted-foreground">
                {state.failedItems.map((fail, idx) => (
                  <li key={idx} className="truncate">
                    <span className="font-medium text-foreground">{fail.item.file.name}</span> — {fail.error}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
