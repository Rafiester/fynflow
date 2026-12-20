import { createHash, randomBytes } from "node:crypto";
import {
  readImageDimensionsFromBytes,
  sniffImageMagicBytes,
} from "@/features/webpushr/images/image-validation";
import { WebpushrAssetError } from "./errors";

export const WORKSPACE_ID = "default";
export const MAX_OPTIMIZED_WEBP_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_OPTIMIZED_WEBP_WIDTH = 500;
export const MAX_WEBP_PIXELS = 25_000_000;
export const DEFAULT_MAX_STORAGE_MB = 500;
export const DEFAULT_RETENTION_DAYS = 30;

const STORAGE_KEY_RE =
  /^v1\/default\/[0-9]{4}\/(0[1-9]|1[0-2])\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
const PUBLIC_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export interface ValidatedWebpResult {
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
  checksum: string;
}

export function validateOptimizedWebpBuffer(
  bytes: Uint8Array,
): ValidatedWebpResult {
  if (!bytes || bytes.byteLength === 0) {
    throw new WebpushrAssetError(
      "The uploaded image file is empty.",
      400,
      "validation_error",
    );
  }
  if (bytes.byteLength > MAX_OPTIMIZED_WEBP_BYTES) {
    throw new WebpushrAssetError(
      "Optimized WebP image exceeds the 2 MB upload limit.",
      413,
      "validation_error",
    );
  }
  const actualMime = sniffImageMagicBytes(bytes);
  if (actualMime !== "image/webp") {
    throw new WebpushrAssetError(
      "Only valid optimized WebP images can be uploaded.",
      415,
      "validation_error",
    );
  }
  const dimensions = readImageDimensionsFromBytes(bytes);
  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0) {
    throw new WebpushrAssetError(
      "Could not verify WebP image dimensions. The file may be corrupted.",
      400,
      "validation_error",
    );
  }
  if (dimensions.width > MAX_OPTIMIZED_WEBP_WIDTH) {
    throw new WebpushrAssetError(
      `Image width (${dimensions.width} px) exceeds the ${MAX_OPTIMIZED_WEBP_WIDTH} px limit.`,
      400,
      "validation_error",
    );
  }
  if (dimensions.width * dimensions.height > MAX_WEBP_PIXELS) {
    throw new WebpushrAssetError(
      "Image resolution exceeds the 25 MP safety limit.",
      400,
      "validation_error",
    );
  }

  const checksum = createHash("sha256").update(bytes).digest("hex");
  return {
    mimeType: "image/webp",
    width: dimensions.width,
    height: dimensions.height,
    sizeBytes: bytes.byteLength,
    checksum,
  };
}

export function isValidStorageKey(storageKey: string): boolean {
  return STORAGE_KEY_RE.test(storageKey);
}

export function buildStorageKey(assetId: string, now = new Date()): string {
  const year = String(now.getUTCFullYear()).padStart(4, "0");
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const key = `v1/${WORKSPACE_ID}/${year}/${month}/${assetId.toLowerCase()}.webp`;
  if (!isValidStorageKey(key)) {
    throw new WebpushrAssetError(
      "Could not generate a valid asset storage key.",
      500,
      "storage_error",
    );
  }
  return key;
}

export function sanitizeOriginalFilename(raw: string | null | undefined): string {
  const baseName = (raw ?? "").split(/[/\\]/).pop()?.trim() ?? "";
  const withoutExt = baseName.replace(/\.[^.]+$/, "");
  const cleaned = withoutExt
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 120);
  return `${cleaned || "campaign-image"}.webp`;
}

export function generatePublicToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isValidPublicToken(token: string): boolean {
  return PUBLIC_TOKEN_RE.test(token);
}

export function readConfiguredMaxStorageBytes(): number {
  const raw = process.env.WEBPUSHR_ASSET_MAX_STORAGE_MB?.trim();
  if (!raw) return DEFAULT_MAX_STORAGE_MB * 1024 * 1024;
  const mb = Number(raw);
  if (!Number.isFinite(mb) || mb <= 0) {
    return DEFAULT_MAX_STORAGE_MB * 1024 * 1024;
  }
  return Math.floor(mb * 1024 * 1024);
}

export function readConfiguredRetentionDays(): number {
  const raw = process.env.WEBPUSHR_ASSET_RETENTION_DAYS?.trim();
  if (!raw) return DEFAULT_RETENTION_DAYS;
  const days = Number(raw);
  if (!Number.isFinite(days) || days < 1) {
    return DEFAULT_RETENTION_DAYS;
  }
  return Math.floor(days);
}

/**
 * Trusted public HTTPS origin for future Webpushr image delivery URLs.
 * Never derives from untrusted request Host headers and rejects localhost origins.
 */
export function readPublicAssetBaseUrl(): string | null {
  const raw = process.env.WEBPUSHR_ASSET_PUBLIC_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local")
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}
