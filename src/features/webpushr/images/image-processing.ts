"use client";

import {
  CAMPAIGN_IMAGE_BATCH_CONCURRENCY,
  CAMPAIGN_IMAGE_MAX_BYTES,
  CAMPAIGN_IMAGE_MAX_PIXELS,
  CAMPAIGN_IMAGE_QUALITY,
  CAMPAIGN_IMAGE_TARGET_WIDTH,
  CampaignImageError,
  type BatchImageResult,
  type ImageProcessingOptions,
  type ProcessedCampaignImage,
} from "./image-model";
import {
  calculateCompressionPercentage,
  calculateTargetDimensions,
  normalizeWebpFileName,
  readImageDimensionsFromBytes,
  shouldSkipWebpReencode,
  sniffImageMagicBytes,
  validateDecodedDimensions,
  validateImageFileMeta,
} from "./image-validation";

const HEADER_PEEK_BYTES = 128 * 1024;

function canvasToWebpBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(
              new CampaignImageError(
                "encoding_failed",
                "Failed to encode image as WebP. Please try another file.",
              ),
            );
            return;
          }
          if (blob.type !== "image/webp") {
            reject(
              new CampaignImageError(
                "webp_unsupported",
                "Your browser does not support WebP encoding. Please use a modern browser.",
              ),
            );
            return;
          }
          resolve(blob);
        },
        "image/webp",
        quality,
      );
    } catch {
      reject(
        new CampaignImageError(
          "encoding_failed",
          "Failed to encode image as WebP. Please try another file.",
        ),
      );
    }
  });
}

export function disposeProcessedCampaignImage(
  image: ProcessedCampaignImage | null | undefined,
): void {
  if (!image?.previewUrl) return;
  try {
    URL.revokeObjectURL(image.previewUrl);
  } catch {
    // Ignore double-revocation or non-browser environments.
  }
}

export async function processCampaignImage(
  inputFile: File,
  options: ImageProcessingOptions = {},
): Promise<ProcessedCampaignImage> {
  const targetWidth = options.targetWidth ?? CAMPAIGN_IMAGE_TARGET_WIDTH;
  const quality = options.quality ?? CAMPAIGN_IMAGE_QUALITY;
  const maxBytes = options.maxBytes ?? CAMPAIGN_IMAGE_MAX_BYTES;
  const maxPixels = options.maxPixels ?? CAMPAIGN_IMAGE_MAX_PIXELS;

  // 1. Validate MIME / extension and file size before reading bytes.
  const declaredMime = validateImageFileMeta(inputFile, { maxBytes });

  // 2. Sniff real file header bytes to reject disguised or corrupted files
  //    and catch oversized dimensions before bitmap allocation when available.
  const headerSlice = new Uint8Array(
    await inputFile.slice(0, HEADER_PEEK_BYTES).arrayBuffer(),
  );
  const actualMime = sniffImageMagicBytes(headerSlice);
  if (!actualMime) {
    throw new CampaignImageError(
      "unsupported_format",
      "The file content is not a valid JPG, PNG, or WebP image.",
    );
  }

  const headerDimensions = readImageDimensionsFromBytes(headerSlice);
  if (headerDimensions) {
    validateDecodedDimensions(
      headerDimensions.width,
      headerDimensions.height,
      maxPixels,
    );
  }

  // 3. Decode using native browser ImageBitmap with EXIF orientation respected.
  if (typeof createImageBitmap !== "function") {
    throw new CampaignImageError(
      "canvas_unavailable",
      "Your browser cannot process images locally. Please use a modern browser.",
    );
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(inputFile, {
      imageOrientation: "from-image",
    });
  } catch {
    throw new CampaignImageError(
      "invalid_image",
      "Could not decode this image. The file may be corrupted or unsupported.",
    );
  }

  try {
    const { width: originalWidth, height: originalHeight } =
      validateDecodedDimensions(bitmap.width, bitmap.height, maxPixels);

    const fileName = normalizeWebpFileName(inputFile.name);
    const originalMimeType = actualMime ?? declaredMime;

    // 4. Preserve WebP inputs that already meet target width without lossy recompression.
    if (
      shouldSkipWebpReencode({
        originalMimeType,
        originalWidth,
        targetWidth,
      })
    ) {
      const preservedFile = new File([inputFile], fileName, {
        type: "image/webp",
        lastModified: inputFile.lastModified,
      });
      const previewUrl = URL.createObjectURL(preservedFile);
      return {
        file: preservedFile,
        originalFile: inputFile,
        previewUrl,
        fileName,
        originalFileName: inputFile.name,
        mimeType: "image/webp",
        originalMimeType,
        originalWidth,
        originalHeight,
        width: originalWidth,
        height: originalHeight,
        originalSize: inputFile.size,
        optimizedSize: preservedFile.size,
        compressionRatio: 0,
        resized: false,
        reencoded: false,
        temporary: true,
      };
    }

    // 5. Resize proportionally without upscaling or cropping, preserving alpha transparency.
    const target = calculateTargetDimensions(
      originalWidth,
      originalHeight,
      targetWidth,
    );

    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;

    let webpBlob: Blob;
    try {
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) {
        throw new CampaignImageError(
          "canvas_unavailable",
          "Could not initialize image canvas in this browser.",
        );
      }
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);

      webpBlob = await canvasToWebpBlob(canvas, quality);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }

    const optimizedFile = new File([webpBlob], fileName, {
      type: "image/webp",
      lastModified: Date.now(),
    });
    const previewUrl = URL.createObjectURL(optimizedFile);

    return {
      file: optimizedFile,
      originalFile: inputFile,
      previewUrl,
      fileName,
      originalFileName: inputFile.name,
      mimeType: "image/webp",
      originalMimeType,
      originalWidth,
      originalHeight,
      width: target.width,
      height: target.height,
      originalSize: inputFile.size,
      optimizedSize: optimizedFile.size,
      compressionRatio: calculateCompressionPercentage(
        inputFile.size,
        optimizedFile.size,
      ),
      resized: target.resized,
      reencoded: true,
      temporary: true,
    };
  } finally {
    bitmap.close();
  }
}

export interface BatchImageProcessingOptions extends ImageProcessingOptions {
  /** Maximum concurrent image decodes/encodes (clamped between 1 and 4). */
  concurrency?: number;
  onProgress?: (completed: number, total: number) => void;
}

/**
 * Reusable bounded-concurrency pipeline for future bulk/ZIP image imports.
 */
export async function processCampaignImagesBatch(
  files: readonly File[],
  options: BatchImageProcessingOptions = {},
): Promise<BatchImageResult[]> {
  if (files.length === 0) return [];

  const concurrency = Math.min(
    4,
    Math.max(1, Math.round(options.concurrency ?? CAMPAIGN_IMAGE_BATCH_CONCURRENCY)),
  );
  const results = new Array<BatchImageResult>(files.length);
  let nextIndex = 0;
  let completed = 0;

  async function worker() {
    while (true) {
      const current = nextIndex;
      if (current >= files.length) return;
      nextIndex += 1;

      const file = files[current];
      if (!file) continue;

      try {
        const image = await processCampaignImage(file, options);
        results[current] = {
          index: current,
          originalFileName: file.name,
          ok: true,
          image,
        };
      } catch (err) {
        const error =
          err instanceof CampaignImageError
            ? err
            : new CampaignImageError(
                "invalid_image",
                "Could not process this image. Please try another file.",
              );
        results[current] = {
          index: current,
          originalFileName: file.name,
          ok: false,
          error,
        };
      } finally {
        completed += 1;
        options.onProgress?.(completed, files.length);
      }
    }
  }

  const workerCount = Math.min(concurrency, files.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
