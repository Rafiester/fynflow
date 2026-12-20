import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_IMAGE_MAX_BYTES,
  CAMPAIGN_IMAGE_MAX_PIXELS,
  CampaignImageError,
} from "./image-model";
import {
  calculateCompressionPercentage,
  calculateTargetDimensions,
  detectSupportedImageMimeType,
  formatBytes,
  normalizeWebpFileName,
  readImageDimensionsFromBytes,
  shouldSkipWebpReencode,
  sniffImageMagicBytes,
  validateDecodedDimensions,
  validateImageFileMeta,
} from "./image-validation";

describe("webpushr image validation & sizing", () => {
  it("resizes wider images down to 500 px preserving aspect ratio", () => {
    expect(calculateTargetDimensions(1500, 750)).toEqual({
      width: 500,
      height: 250,
      resized: true,
    });
    expect(calculateTargetDimensions(1200, 628)).toEqual({
      width: 500,
      height: 262,
      resized: true,
    });
  });

  it("never upscales images narrower than or equal to target width", () => {
    expect(calculateTargetDimensions(500, 300)).toEqual({
      width: 500,
      height: 300,
      resized: false,
    });
    expect(calculateTargetDimensions(320, 180)).toEqual({
      width: 320,
      height: 180,
      resized: false,
    });
  });

  it("skips unnecessary recompression only for WebP already within target width", () => {
    expect(
      shouldSkipWebpReencode({
        originalMimeType: "image/webp",
        originalWidth: 500,
      }),
    ).toBe(true);
    expect(
      shouldSkipWebpReencode({
        originalMimeType: "image/webp",
        originalWidth: 800,
      }),
    ).toBe(false);
    expect(
      shouldSkipWebpReencode({
        originalMimeType: "image/png",
        originalWidth: 400,
      }),
    ).toBe(false);
  });

  it("accepts JPG, PNG, and WebP and rejects unsupported formats", () => {
    expect(detectSupportedImageMimeType({ type: "image/jpeg", name: "a.jpg" })).toBe("image/jpeg");
    expect(detectSupportedImageMimeType({ type: "image/jpg", name: "a.jpg" })).toBe("image/jpeg");
    expect(detectSupportedImageMimeType({ type: "image/png", name: "a.png" })).toBe("image/png");
    expect(detectSupportedImageMimeType({ type: "image/webp", name: "a.webp" })).toBe("image/webp");
    expect(detectSupportedImageMimeType({ type: "", name: "banner.JPG" })).toBe("image/jpeg");
    expect(detectSupportedImageMimeType({ type: "image/gif", name: "anim.gif" })).toBeNull();
    expect(detectSupportedImageMimeType({ type: "image/svg+xml", name: "icon.svg" })).toBeNull();
    expect(detectSupportedImageMimeType({ type: "application/pdf", name: "doc.pdf" })).toBeNull();

    expect(() =>
      validateImageFileMeta({ name: "vector.svg", size: 1024, type: "image/svg+xml" }),
    ).toThrow(CampaignImageError);
  });

  it("enforces empty and 10 MB file size limits", () => {
    expect(() =>
      validateImageFileMeta({ name: "empty.png", size: 0, type: "image/png" }),
    ).toThrow(/empty/i);
    expect(() =>
      validateImageFileMeta({
        name: "huge.png",
        size: CAMPAIGN_IMAGE_MAX_BYTES + 1,
        type: "image/png",
      }),
    ).toThrow(/10 MB/i);
    expect(
      validateImageFileMeta({
        name: "ok.jpg",
        size: CAMPAIGN_IMAGE_MAX_BYTES,
        type: "image/jpeg",
      }),
    ).toBe("image/jpeg");
  });

  it("enforces valid and 25 MP decoded pixel limits", () => {
    expect(() => validateDecodedDimensions(0, 100)).toThrow(CampaignImageError);
    expect(() => validateDecodedDimensions(-10, 100)).toThrow(CampaignImageError);
    expect(() => validateDecodedDimensions(6000, 5000)).toThrow(/25 MP/i);
    expect(validateDecodedDimensions(5000, 5000, CAMPAIGN_IMAGE_MAX_PIXELS)).toEqual({
      width: 5000,
      height: 5000,
    });
  });

  it("sniffs magic bytes and reads header dimensions for PNG and WebP VP8X", () => {
    // Minimal PNG header (IHDR 1500x750)
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    // Width = 1500 (0x000005DC), Height = 750 (0x000002EE)
    png.set([0x00, 0x00, 0x05, 0xdc], 16);
    png.set([0x00, 0x00, 0x02, 0xee], 20);
    expect(sniffImageMagicBytes(png)).toBe("image/png");
    expect(readImageDimensionsFromBytes(png)).toEqual({ width: 1500, height: 750 });

    // Fake file claiming JPG
    const fake = new TextEncoder().encode("<html>not an image</html>");
    expect(sniffImageMagicBytes(fake)).toBeNull();

    // Minimal WebP VP8X header (600x400 => stored minus 1)
    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    webp.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    webp.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
    // width - 1 = 599 (0x0257 LE -> 0x57, 0x02, 0x00)
    webp.set([0x57, 0x02, 0x00], 24);
    // height - 1 = 399 (0x018F LE -> 0x8F, 0x01, 0x00)
    webp.set([0x8f, 0x01, 0x00], 27);
    expect(sniffImageMagicBytes(webp)).toBe("image/webp");
    expect(readImageDimensionsFromBytes(webp)).toEqual({ width: 600, height: 400 });
  });

  it("normalizes output filenames to .webp safely", () => {
    expect(normalizeWebpFileName("Fronx-Holiday.jpg")).toBe("Fronx-Holiday.webp");
    expect(normalizeWebpFileName("C:\\fakepath\\Summer Promo (1).PNG")).toBe(
      "Summer-Promo-1.webp",
    );
    expect(normalizeWebpFileName("///...png")).toBe("campaign-image.webp");
  });

  it("computes compression savings and human-readable byte sizes", () => {
    expect(calculateCompressionPercentage(284 * 1024, 42 * 1024)).toBe(85);
    expect(calculateCompressionPercentage(1000, 1200)).toBe(0);
    expect(formatBytes(284 * 1024)).toBe("284 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatBytes(512)).toBe("512 B");
  });
});
