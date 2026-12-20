"use client";

import {
  CAMPAIGN_IMAGE_BATCH_CONCURRENCY,
  CampaignImageError,
  type ProcessedCampaignImage,
} from "./image-model";
import {
  disposeProcessedCampaignImage,
  processCampaignImage,
} from "./image-processing";

export const MAX_OPTIMIZED_ASSET_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB server upload limit

export interface BulkImageSourceItem {
  id: string;
  file: File;
  entryPath: string | null;
  folderLabel: string | null;
  folderKind: "push" | "email" | "root" | "other";
}

export interface BulkProcessedImage {
  id: string;
  sourcePath: string | null;
  folderLabel: string | null;
  folderKind: "push" | "email" | "root" | "other";
  image: ProcessedCampaignImage;
  /** SHA-256 hex digest of optimized WebP bytes for exact deduplication. */
  checksum: string;
  /** Set when another image in the same batch has identical optimized WebP bytes. */
  duplicateOfId: string | null;
  /** Set if the user explicitly confirms reusing an already-matched image across campaigns. */
  uploadedAssetId?: string | null;
}

export interface BulkImageFailure {
  item: BulkImageSourceItem;
  error: string;
}

export function disposeBulkProcessedImages(
  items: readonly BulkProcessedImage[],
): void {
  for (const item of items) {
    disposeProcessedCampaignImage(item.image);
  }
}

export async function computeFileSha256Hex(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export interface BulkProcessResult {
  processed: BulkProcessedImage[];
  failed: BulkImageFailure[];
  cancelled: boolean;
}

/**
 * Processes extracted ZIP or selected images sequentially per worker with
 * bounded concurrency (default 2), abort/cancel support, 2 MB upload limit check,
 * and SHA-256 checksum deduplication.
 */
export async function processBulkCampaignImages(
  items: readonly BulkImageSourceItem[],
  opts: {
    concurrency?: number;
    existingChecksums?: ReadonlyMap<string, string>;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number, currentName: string) => void;
  } = {},
): Promise<BulkProcessResult> {
  if (items.length === 0) {
    return { processed: [], failed: [], cancelled: false };
  }

  const concurrency = Math.min(
    4,
    Math.max(1, Math.round(opts.concurrency ?? CAMPAIGN_IMAGE_BATCH_CONCURRENCY)),
  );
  const processed: BulkProcessedImage[] = [];
  const failed: BulkImageFailure[] = [];
  const seenChecksums = new Map<string, string>(opts.existingChecksums ?? []);

  let nextIndex = 0;
  let completed = 0;
  let cancelled = false;

  async function worker() {
    while (true) {
      if (opts.signal?.aborted) {
        cancelled = true;
        return;
      }
      const idx = nextIndex;
      if (idx >= items.length) return;
      nextIndex += 1;

      const item = items[idx]!;
      try {
        const image = await processCampaignImage(item.file);
        if (image.optimizedSize > MAX_OPTIMIZED_ASSET_UPLOAD_BYTES) {
          disposeProcessedCampaignImage(image);
          failed.push({
            item,
            error: "Optimized WebP exceeds the 2 MB upload limit.",
          });
          continue;
        }
        const checksum = await computeFileSha256Hex(image.file);
        const existingId = seenChecksums.get(checksum) ?? null;
        if (!existingId) {
          seenChecksums.set(checksum, item.id);
        }
        processed.push({
          id: item.id,
          sourcePath: item.entryPath,
          folderLabel: item.folderLabel,
          folderKind: item.folderKind,
          image,
          checksum,
          duplicateOfId: existingId,
        });
      } catch (err) {
        const message =
          err instanceof CampaignImageError
            ? err.message
            : "Could not process this image.";
        failed.push({ item, error: message });
      } finally {
        completed += 1;
        opts.onProgress?.(completed, items.length, item.file.name);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );

  // Preserve original deterministic order.
  const order = new Map(items.map((item, i) => [item.id, i]));
  processed.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  return { processed, failed, cancelled };
}
