"use client";

import type { BulkProcessedImage } from "../images/bulk-images";

export interface BulkUploadResult {
  /** Map of canonical checksum -> uploaded asset ID. */
  assetIdByChecksum: Map<string, string>;
  /** Map of image ID -> failure message (for images that failed to upload). */
  errorsByImageId: Map<string, string>;
}

/**
 * Deduplicates optimized WebP images by SHA-256 checksum and uploads only unique
 * images used by selected campaigns, with bounded concurrency (default 2).
 * Reuses `uploadedCache` across retries so already-uploaded assets are never sent twice.
 */
export async function uploadDeduplicatedImages(
  usedImages: readonly BulkProcessedImage[],
  allImages: readonly BulkProcessedImage[],
  opts: {
    uploadedCache: Map<string, string>;
    concurrency?: number;
    onProgress?: (completed: number, total: number, fileName: string) => void;
  },
): Promise<BulkUploadResult> {
  const byId = new Map(allImages.map((img) => [img.id, img]));
  const assetIdByChecksum = new Map<string, string>(opts.uploadedCache);
  const errorsByImageId = new Map<string, string>();

  // Collect unique canonical images that still need uploading.
  const toUpload: BulkProcessedImage[] = [];
  const queuedChecksums = new Set<string>();
  for (const raw of usedImages) {
    const canonical = raw.duplicateOfId ? (byId.get(raw.duplicateOfId) ?? raw) : raw;
    if (assetIdByChecksum.has(canonical.checksum)) continue;
    if (queuedChecksums.has(canonical.checksum)) continue;
    queuedChecksums.add(canonical.checksum);
    toUpload.push(canonical);
  }

  if (toUpload.length === 0) {
    return { assetIdByChecksum, errorsByImageId };
  }

  const concurrency = Math.min(3, Math.max(1, opts.concurrency ?? 2));
  let nextIndex = 0;
  let completed = 0;

  async function worker() {
    while (true) {
      const idx = nextIndex;
      if (idx >= toUpload.length) return;
      nextIndex += 1;
      const item = toUpload[idx]!;
      try {
        const formData = new FormData();
        formData.append("file", item.image.file, item.image.fileName);
        const res = await fetch("/api/workspace/webpushr/assets", {
          method: "POST",
          body: formData,
        });
        const body = (await res.json().catch(() => null)) as
          | { asset?: { id: string }; error?: string }
          | null;
        if (!res.ok || !body?.asset?.id) {
          errorsByImageId.set(
            item.id,
            body?.error ?? "Failed to upload optimized WebP image.",
          );
        } else {
          assetIdByChecksum.set(item.checksum, body.asset.id);
          opts.uploadedCache.set(item.checksum, body.asset.id);
        }
      } catch {
        errorsByImageId.set(item.id, "Network error while uploading image.");
      } finally {
        completed += 1;
        opts.onProgress?.(completed, toUpload.length, item.image.fileName);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, toUpload.length) }, () => worker()),
  );

  // Propagate upload errors to any duplicate referencing the same failed canonical image.
  for (const raw of usedImages) {
    if (raw.duplicateOfId && errorsByImageId.has(raw.duplicateOfId)) {
      errorsByImageId.set(raw.id, errorsByImageId.get(raw.duplicateOfId)!);
    }
  }

  return { assetIdByChecksum, errorsByImageId };
}
