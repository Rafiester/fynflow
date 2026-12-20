"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ProcessedCampaignImage } from "../images/image-model";
import { formatBytes } from "../images/image-validation";
import type { CampaignImageAssetSummary } from "./model";

export interface ImagePreviewTarget {
  fileName: string;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalWidth?: number;
  originalHeight?: number;
  originalSize?: number;
  compressionRatio?: number;
  resized?: boolean;
}

export function processedImageToPreviewTarget(
  image: ProcessedCampaignImage,
): ImagePreviewTarget {
  return {
    fileName: image.fileName,
    previewUrl: image.previewUrl,
    width: image.width,
    height: image.height,
    sizeBytes: image.optimizedSize,
    originalWidth: image.originalWidth,
    originalHeight: image.originalHeight,
    originalSize: image.originalSize,
    compressionRatio: image.compressionRatio,
    resized: image.resized,
  };
}

export function savedAssetToPreviewTarget(
  asset: CampaignImageAssetSummary,
): ImagePreviewTarget {
  return {
    fileName: asset.fileName,
    previewUrl: asset.previewUrl,
    width: asset.width,
    height: asset.height,
    sizeBytes: asset.sizeBytes,
  };
}

export function CampaignImagePreviewDialog({
  image,
  open,
  onOpenChange,
}: {
  image: ImagePreviewTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!image) return null;

  const dimensionsLabel =
    image.resized && image.originalWidth && image.originalHeight
      ? `${image.originalWidth} × ${image.originalHeight} → ${image.width} × ${image.height} px`
      : `${image.width} × ${image.height} px`;

  const sizeLabel =
    image.originalSize !== undefined && image.originalSize !== image.sizeBytes
      ? `${formatBytes(image.originalSize)} → ${formatBytes(image.sizeBytes)}`
      : formatBytes(image.sizeBytes);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6 text-subsection font-semibold">
            {image.fileName}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground tabular-nums">
            WebP · {dimensionsLabel} · {sizeLabel}
            {image.compressionRatio && image.compressionRatio > 0
              ? ` · ${image.compressionRatio}% smaller`
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-center overflow-hidden rounded-panel border border-border bg-muted/40 p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.previewUrl}
            alt={`Optimized preview of ${image.fileName}`}
            className="max-h-[70vh] w-auto max-w-full rounded-control object-contain"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
