"use client";

import {
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  Eye,
  ImagePlus,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import {
  CAMPAIGN_IMAGE_ACCEPT,
  CampaignImageError,
  type ProcessedCampaignImage,
} from "../images/image-model";
import {
  disposeProcessedCampaignImage,
  processCampaignImage,
} from "../images/image-processing";
import { formatBytes } from "../images/image-validation";
import type { CampaignImageAssetSummary } from "./model";

function extractImageFromClipboard(
  event: ClipboardEvent<HTMLElement>,
): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item && item.kind === "file" && item.type.startsWith("image/")) {
      return item.getAsFile();
    }
  }
  return null;
}

export function CampaignImageField({
  value,
  savedAsset,
  disabled,
  processing,
  onChange,
  onRemoveSaved,
  onProcessingChange,
  onOpenPreview,
}: {
  value: ProcessedCampaignImage | null;
  savedAsset: CampaignImageAssetSummary | null;
  disabled: boolean;
  processing: boolean;
  onChange: (next: ProcessedCampaignImage | null) => void;
  onRemoveSaved: () => void;
  onProcessingChange: (next: boolean) => void;
  onOpenPreview: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedLoadError, setSavedLoadError] = useState(false);

  const interactive = !disabled && !processing;
  const activePreview = value
    ? {
        previewUrl: value.previewUrl,
        fileName: value.fileName,
        width: value.width,
        height: value.height,
        originalWidth: value.originalWidth,
        originalHeight: value.originalHeight,
        resized: value.resized,
        originalSize: value.originalSize,
        sizeBytes: value.optimizedSize,
        compressionRatio: value.compressionRatio,
        reencoded: value.reencoded,
        isPendingUpload: true,
      }
    : savedAsset
      ? {
          previewUrl: savedAsset.previewUrl,
          fileName: savedAsset.fileName,
          width: savedAsset.width,
          height: savedAsset.height,
          resized: false,
          sizeBytes: savedAsset.sizeBytes,
          compressionRatio: 0,
          reencoded: false,
          isPendingUpload: false,
        }
      : null;

  function openFilePicker() {
    if (!interactive) return;
    inputRef.current?.click();
  }

  async function handleFile(file: File | null | undefined) {
    if (!file || !interactive) return;
    setError(null);
    setSavedLoadError(false);
    onProcessingChange(true);
    try {
      const processed = await processCampaignImage(file);
      // Dispose the previous object URL only after the replacement succeeds.
      disposeProcessedCampaignImage(value);
      onChange(processed);
    } catch (err) {
      const message =
        err instanceof CampaignImageError
          ? err.message
          : "Could not process this image. Please try another file.";
      setError(message);
    } finally {
      onProcessingChange(false);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  }

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    if (!interactive) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (!interactive) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (!interactive) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (!interactive) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void handleFile(file);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLElement>) {
    if (!interactive) return;
    const file = extractImageFromClipboard(event);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    void handleFile(file);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!interactive) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFilePicker();
    }
  }

  function handleRemove() {
    if (!interactive) return;
    setError(null);
    setSavedLoadError(false);
    if (value) {
      disposeProcessedCampaignImage(value);
      onChange(null);
    } else if (savedAsset) {
      onRemoveSaved();
    }
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  return (
    <div
      className="space-y-2.5"
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Campaign Image
        </h3>
        <span className="text-[11px] text-muted-foreground">Optional · WebP 500px</span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={CAMPAIGN_IMAGE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        disabled={!interactive}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
        }}
      />

      {processing ? (
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-border bg-muted/35 px-4 py-5 text-center"
        >
          <Loader2
            className="size-5 animate-spin text-muted-foreground"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Optimizing image to WebP…
            </p>
            <p className="text-[11px] text-muted-foreground">
              Please wait before saving your draft.
            </p>
          </div>
        </div>
      ) : activePreview ? (
        <div
          tabIndex={disabled ? -1 : 0}
          aria-label="Selected campaign image"
          className={cn(
            "rounded-panel border bg-card p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            dragging ? "border-ring bg-muted/40" : "border-border",
          )}
        >
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={onOpenPreview}
              aria-label={`Preview ${activePreview.fileName}`}
              className="group relative h-16 w-24 shrink-0 overflow-hidden rounded-control border border-border bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {savedLoadError && !activePreview.isPendingUpload ? (
                <span className="flex size-full items-center justify-center px-1 text-[10px] text-muted-foreground">
                  Missing file
                </span>
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={activePreview.previewUrl}
                  alt={activePreview.fileName}
                  onError={() => {
                    if (!activePreview.isPendingUpload) setSavedLoadError(true);
                  }}
                  className="size-full object-contain transition-opacity group-hover:opacity-90"
                />
              )}
            </button>

            <div className="min-w-0 flex-1 space-y-1">
              <p
                className="truncate text-xs font-medium text-foreground"
                title={activePreview.fileName}
              >
                {activePreview.fileName}
              </p>
              <p className="text-[11px] text-muted-foreground tabular-nums">
                {activePreview.resized &&
                activePreview.originalWidth &&
                activePreview.originalHeight
                  ? `${activePreview.originalWidth} × ${activePreview.originalHeight} → ${activePreview.width} × ${activePreview.height}`
                  : `${activePreview.width} × ${activePreview.height}`}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                <span className="text-muted-foreground">
                  {activePreview.originalSize !== undefined &&
                  activePreview.originalSize !== activePreview.sizeBytes
                    ? `${formatBytes(activePreview.originalSize)} → ${formatBytes(activePreview.sizeBytes)}`
                    : formatBytes(activePreview.sizeBytes)}
                </span>
                {activePreview.compressionRatio > 0 ? (
                  <span className="font-medium text-status-success-foreground">
                    {activePreview.compressionRatio}% smaller
                  </span>
                ) : activePreview.isPendingUpload && !activePreview.reencoded ? (
                  <span className="text-muted-foreground">Already optimized</span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
            <p className="text-[11px] text-muted-foreground">
              {activePreview.isPendingUpload
                ? "Will be saved when you save this draft."
                : "Saved with this campaign draft."}
            </p>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onOpenPreview}
              >
                <Eye className="size-3.5" aria-hidden="true" />
                <span>Preview</span>
              </Button>
              {!disabled ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={openFilePicker}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>Replace</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-status-danger-foreground hover:bg-status-danger-surface"
                    onClick={handleRemove}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <div
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-disabled={disabled}
          aria-label="Drop an image here or browse"
          onClick={openFilePicker}
          onKeyDown={handleKeyDown}
          className={cn(
            "flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-panel border border-dashed px-4 py-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            disabled
              ? "cursor-not-allowed border-border/70 bg-muted/20 text-muted-foreground"
              : dragging
                ? "cursor-copy border-ring bg-muted/50 text-foreground"
                : "cursor-pointer border-border bg-muted/25 hover:border-foreground/30 hover:bg-muted/40",
          )}
        >
          <ImagePlus
            className="size-5 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-xs font-medium text-foreground">
            Drop an image here or browse
          </p>
          <p className="text-[11px] text-muted-foreground">
            JPG, PNG or WebP · Max 10 MB
          </p>
        </div>
      )}

      {error ? (
        <p
          role="alert"
          className="flex items-start gap-1.5 text-xs text-status-danger-foreground"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
