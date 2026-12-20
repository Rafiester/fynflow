import {
  CAMPAIGN_IMAGE_MAX_BYTES,
  CAMPAIGN_IMAGE_MAX_PIXELS,
  CAMPAIGN_IMAGE_TARGET_WIDTH,
  CampaignImageError,
  type ImageDimensions,
  type SupportedImageMimeType,
} from "./image-model";

const EXTENSION_MIME_MAP: Record<string, SupportedImageMimeType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const MIME_ALIAS_MAP: Record<string, SupportedImageMimeType> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
};

export function detectSupportedImageMimeType(file: {
  type: string;
  name: string;
}): SupportedImageMimeType | null {
  const normalizedMime = file.type.trim().toLowerCase();
  if (normalizedMime) {
    return MIME_ALIAS_MAP[normalizedMime] ?? null;
  }

  const baseName = file.name.split(/[/\\]/).pop() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) {
    return null;
  }
  const ext = baseName.slice(dotIndex + 1).toLowerCase();
  return EXTENSION_MIME_MAP[ext] ?? null;
}

export function sniffImageMagicBytes(bytes: Uint8Array): SupportedImageMimeType | null {
  if (bytes.length < 3) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) >>> 0) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  );
}

/**
 * Best-effort header dimension inspection to reject oversized images before bitmap allocation.
 * Always pair with validateDecodedDimensions() after browser decoding.
 */
export function readImageDimensionsFromBytes(bytes: Uint8Array): ImageDimensions | null {
  const mime = sniffImageMagicBytes(bytes);
  if (mime === "image/png" && bytes.length >= 24) {
    // IHDR chunk starts at offset 8; width at 16, height at 20.
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mime === "image/webp" && bytes.length >= 30) {
    const chunk =
      String.fromCharCode(bytes[12] ?? 0) +
      String.fromCharCode(bytes[13] ?? 0) +
      String.fromCharCode(bytes[14] ?? 0) +
      String.fromCharCode(bytes[15] ?? 0);

    if (chunk === "VP8X" && bytes.length >= 30) {
      const width = readUint24LE(bytes, 24) + 1;
      const height = readUint24LE(bytes, 27) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }

    if (chunk === "VP8 " && bytes.length >= 30) {
      // Lossy keyframe signature 9D 01 2A at offset 23..25
      if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const rawW = (bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8);
        const rawH = (bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8);
        const width = rawW & 0x3fff;
        const height = rawH & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
    }

    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b1 = bytes[21] ?? 0;
      const b2 = bytes[22] ?? 0;
      const b3 = bytes[23] ?? 0;
      const b4 = bytes[24] ?? 0;
      const width = 1 + (((b2 & 0x3f) << 8) | b1);
      const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    return null;
  }

  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (bytes[offset] === 0xff && offset < bytes.length) {
        offset += 1;
      }
      const marker = bytes[offset] ?? 0;
      offset += 1;
      // Standalone markers without length field
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (marker === 0xda || offset + 2 > bytes.length) {
        // Start of Scan: stop header scan
        break;
      }
      const segmentLength = readUint16BE(bytes, offset);
      if (segmentLength < 2 || offset + segmentLength > bytes.length) {
        break;
      }
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= bytes.length) {
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += segmentLength;
    }
  }

  return null;
}

export function validateImageFileMeta(
  file: { name: string; size: number; type: string },
  options: { maxBytes?: number } = {},
): SupportedImageMimeType {
  const maxBytes = options.maxBytes ?? CAMPAIGN_IMAGE_MAX_BYTES;
  const mimeType = detectSupportedImageMimeType(file);
  if (!mimeType) {
    throw new CampaignImageError(
      "unsupported_format",
      "Unsupported file format. Please choose a JPG, PNG, or WebP image.",
    );
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new CampaignImageError(
      "empty_file",
      "The selected image file is empty. Please choose another file.",
    );
  }
  if (file.size > maxBytes) {
    throw new CampaignImageError(
      "file_too_large",
      `Image exceeds the ${formatBytes(maxBytes)} limit. Please choose a smaller file.`,
    );
  }
  return mimeType;
}

export function validateDecodedDimensions(
  width: number,
  height: number,
  maxPixels = CAMPAIGN_IMAGE_MAX_PIXELS,
): ImageDimensions {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new CampaignImageError(
      "invalid_image",
      "Could not read valid image dimensions. The file may be corrupted.",
    );
  }
  const pixels = width * height;
  if (pixels > maxPixels) {
    const mp = Math.round((maxPixels / 1_000_000) * 10) / 10;
    throw new CampaignImageError(
      "pixel_limit_exceeded",
      `Image resolution (${width} × ${height}) exceeds the ${mp} MP limit.`,
    );
  }
  return { width, height };
}

export function calculateTargetDimensions(
  originalWidth: number,
  originalHeight: number,
  targetWidth = CAMPAIGN_IMAGE_TARGET_WIDTH,
): { width: number; height: number; resized: boolean } {
  validateDecodedDimensions(originalWidth, originalHeight, Number.MAX_SAFE_INTEGER);
  const safeTargetWidth = Math.max(1, Math.round(targetWidth));
  if (originalWidth <= safeTargetWidth) {
    return {
      width: Math.round(originalWidth),
      height: Math.round(originalHeight),
      resized: false,
    };
  }
  const scaledHeight = Math.max(
    1,
    Math.round((originalHeight * safeTargetWidth) / originalWidth),
  );
  return {
    width: safeTargetWidth,
    height: scaledHeight,
    resized: true,
  };
}

export function shouldSkipWebpReencode(params: {
  originalMimeType: SupportedImageMimeType;
  originalWidth: number;
  targetWidth?: number;
}): boolean {
  const targetWidth = params.targetWidth ?? CAMPAIGN_IMAGE_TARGET_WIDTH;
  return (
    params.originalMimeType === "image/webp" &&
    params.originalWidth <= targetWidth
  );
}

export function normalizeWebpFileName(originalName: string): string {
  const baseName = originalName.split(/[/\\]/).pop()?.trim() ?? "";
  const withoutExt = baseName.replace(/\.[^.]+$/, "");
  const sanitized = withoutExt
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80);

  return `${sanitized || "campaign-image"}.webp`;
}

export function calculateCompressionPercentage(
  originalSize: number,
  optimizedSize: number,
): number {
  if (
    !Number.isFinite(originalSize) ||
    !Number.isFinite(optimizedSize) ||
    originalSize <= 0 ||
    optimizedSize >= originalSize
  ) {
    return 0;
  }
  return Math.round(((originalSize - optimizedSize) / originalSize) * 100);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}
