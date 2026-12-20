export const CAMPAIGN_IMAGE_TARGET_WIDTH = 500;
export const CAMPAIGN_IMAGE_QUALITY = 0.85;
export const CAMPAIGN_IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const CAMPAIGN_IMAGE_MAX_PIXELS = 25_000_000; // 25 megapixels
export const CAMPAIGN_IMAGE_BATCH_CONCURRENCY = 2;

export const CAMPAIGN_IMAGE_SUPPORTED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type SupportedImageMimeType =
  (typeof CAMPAIGN_IMAGE_SUPPORTED_MIME_TYPES)[number];

export const CAMPAIGN_IMAGE_ACCEPT = CAMPAIGN_IMAGE_SUPPORTED_MIME_TYPES.join(",");

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface ImageProcessingOptions {
  targetWidth?: number;
  quality?: number;
  maxBytes?: number;
  maxPixels?: number;
}

export interface ProcessedCampaignImage {
  /** Optimized WebP File prepared for future persistent upload. */
  file: File;
  /** Original untouched input File preserved in memory. */
  originalFile: File;
  /** Ephemeral object URL for preview only; never persist or store. */
  previewUrl: string;
  fileName: string;
  originalFileName: string;
  mimeType: "image/webp";
  originalMimeType: SupportedImageMimeType;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  originalSize: number;
  optimizedSize: number;
  /** Percentage saved (0–100); 0 when optimized size is not smaller. */
  compressionRatio: number;
  resized: boolean;
  /** False when an input WebP already met target dimensions and was kept untouched. */
  reencoded: boolean;
  temporary: true;
}

/**
 * Contract reserved for Phase 3.2 persistent image storage.
 * No storage provider is implemented in Phase 3.1.
 */
export interface CampaignImageAssetReference {
  id: string;
  storageKey: string;
  url: string;
  fileName: string;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
  uploadedAt: string;
  expiresAt: string | null;
}

export type CampaignImageErrorCode =
  | "empty_file"
  | "unsupported_format"
  | "file_too_large"
  | "invalid_image"
  | "pixel_limit_exceeded"
  | "canvas_unavailable"
  | "webp_unsupported"
  | "encoding_failed";

export class CampaignImageError extends Error {
  readonly code: CampaignImageErrorCode;

  constructor(code: CampaignImageErrorCode, message: string) {
    super(message);
    this.name = "CampaignImageError";
    this.code = code;
  }
}

export type BatchImageResult =
  | {
      index: number;
      originalFileName: string;
      ok: true;
      image: ProcessedCampaignImage;
    }
  | {
      index: number;
      originalFileName: string;
      ok: false;
      error: CampaignImageError;
    };
