import type JSZip from "jszip";
import {
  CAMPAIGN_IMAGE_MAX_BYTES,
  type SupportedImageMimeType,
} from "./image-model";

export const MAX_ZIP_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_ZIP_ENTRIES = 500;
export const MAX_ZIP_EXTRACTED_BYTES = 250 * 1024 * 1024; // 250 MB
export const MAX_ZIP_SUPPORTED_IMAGES = 200;

export const ROOT_FOLDER_KEY = "__root__";
export const ROOT_FOLDER_LABEL = "Root folder";

const SUPPORTED_EXTENSIONS: Record<string, SupportedImageMimeType> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const NESTED_ARCHIVE_EXTENSIONS = new Set([
  ".zip",
  ".rar",
  ".7z",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".xlsx",
  ".xlsm",
  ".docx",
  ".pptx",
]);

const PUSH_FOLDER_PATTERNS = [
  /^push\s*notifications?$/i,
  /^push\s*notif$/i,
  /^push$/i,
  /^web\s*pushr?$/i,
  /^webpushr$/i,
];

const EMAIL_FOLDER_PATTERNS = [
  /^email\s*marketing$/i,
  /^email\s*campaigns?$/i,
  /^email$/i,
  /^edm$/i,
  /^newsletters?$/i,
];

export type ZipFolderKind = "push" | "email" | "root" | "other";

export interface ZipFolderInfo {
  key: string;
  label: string;
  kind: ZipFolderKind;
  imageCount: number;
  recommended: boolean;
}

export interface ZipImageEntryMeta {
  entryPath: string;
  fileName: string;
  folderKey: string;
  folderLabel: string;
  folderKind: ZipFolderKind;
  extension: string;
  declaredMimeType: SupportedImageMimeType;
  declaredSizeBytes: number;
}

export interface ZipSkippedEntry {
  entryPath: string;
  reason: string;
  kind: "ignored" | "rejected_nested" | "rejected_unsafe" | "rejected_size" | "rejected_limit";
}

export interface ZipInspectionResult {
  archiveName: string;
  archiveSizeBytes: number;
  totalEntries: number;
  supportedImages: ZipImageEntryMeta[];
  folders: ZipFolderInfo[];
  defaultFolderKeys: string[];
  skipped: ZipSkippedEntry[];
  warnings: string[];
}

export interface ExtractedZipImage {
  file: File;
  entryPath: string;
  folderKey: string;
  folderLabel: string;
  folderKind: ZipFolderKind;
  actualSizeBytes: number;
}

export interface ZipExtractionResult {
  images: ExtractedZipImage[];
  failed: { entryPath: string; fileName: string; error: string }[];
  totalExtractedBytes: number;
  cancelled: boolean;
}

function getExtension(name: string): string {
  const base = name.split("/").pop() ?? name;
  const idx = base.lastIndexOf(".");
  return idx >= 0 ? base.slice(idx).toLowerCase() : "";
}

function getBaseName(entryPath: string): string {
  const parts = entryPath.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? entryPath;
}

function isIgnoredSystemEntry(entryPath: string): string | null {
  const normalized = entryPath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((s) => s === "__MACOSX")) {
    return "macOS archive metadata (__MACOSX)";
  }
  const base = segments[segments.length - 1] ?? "";
  if (base === ".DS_Store") return "macOS metadata file (.DS_Store)";
  if (/^Thumbs\.db$/i.test(base)) return "Windows thumbnail cache (Thumbs.db)";
  if (/^desktop\.ini$/i.test(base)) return "Windows folder metadata (desktop.ini)";
  if (base.startsWith("~$") || base.startsWith("._")) {
    return "Temporary metadata file";
  }
  if (/\.tmp$/i.test(base)) return "Temporary file";
  return null;
}

function isUnsafeArchivePath(entryName: string, unsafeOriginalName?: string): boolean {
  if (!entryName || entryName.includes("\0")) return true;
  if (unsafeOriginalName && unsafeOriginalName !== entryName) return true;
  if (entryName.startsWith("/") || entryName.includes("\\")) return true;
  if (/^[a-zA-Z]:/.test(entryName)) return true;
  const parts = entryName.split("/");
  return parts.some((part) => part === ".." || part === ".");
}

function classifyFolderSegment(segment: string): ZipFolderKind {
  const cleaned = segment.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (PUSH_FOLDER_PATTERNS.some((re) => re.test(cleaned))) return "push";
  if (EMAIL_FOLDER_PATTERNS.some((re) => re.test(cleaned))) return "email";
  return "other";
}

function deriveFolderInfo(entryPath: string): {
  folderKey: string;
  folderLabel: string;
  folderKind: ZipFolderKind;
} {
  const parts = entryPath.split("/").filter(Boolean);
  if (parts.length <= 1) {
    return {
      folderKey: ROOT_FOLDER_KEY,
      folderLabel: ROOT_FOLDER_LABEL,
      folderKind: "root",
    };
  }
  const dirParts = parts.slice(0, -1);
  // Check deepest matching semantic folder first (e.g. Suzuki-Dec/Push Notification/file.webp).
  let kind: ZipFolderKind = "other";
  for (let i = dirParts.length - 1; i >= 0; i -= 1) {
    const candidate = classifyFolderSegment(dirParts[i]!);
    if (candidate === "push" || candidate === "email") {
      kind = candidate;
      break;
    }
  }
  const folderKey = dirParts.join("/");
  return {
    folderKey,
    folderLabel: folderKey,
    folderKind: kind,
  };
}

function checkZipMagicBytes(buffer: ArrayBuffer): void {
  if (buffer.byteLength <= 0) {
    throw new Error("The selected ZIP file is empty.");
  }
  if (buffer.byteLength > MAX_ZIP_FILE_BYTES) {
    throw new Error("ZIP archive exceeds the 100 MB safety limit.");
  }
  if (buffer.byteLength < 22) {
    throw new Error("The selected file is not a valid ZIP archive.");
  }
  const view = new DataView(buffer);
  const sig = view.getUint32(0, true);
  // Standard local file header (PK\x03\x04) or empty archive (PK\x05\x06) or spanned (PK\x07\x08).
  if (sig !== 0x04034b50 && sig !== 0x06054b50 && sig !== 0x08074b50) {
    throw new Error("The selected file is not a valid ZIP archive.");
  }
}

function isEncryptedEntry(entry: unknown): boolean {
  const data = entry as { _data?: { bitFlag?: number } } | undefined;
  // General purpose bit flag 0 indicates encryption (unsupported by JSZip in browser).
  if (typeof data?._data?.bitFlag === "number" && (data._data.bitFlag & 1) === 1) {
    return true;
  }
  return false;
}

function getDeclaredUncompressedSize(entry: unknown): number {
  const data = entry as { _data?: { uncompressedSize?: number } } | undefined;
  const size = data?._data?.uncompressedSize;
  return typeof size === "number" && Number.isFinite(size) && size >= 0 ? size : 0;
}

/**
 * Inspects a ZIP archive locally in the browser using lazy-loaded JSZip.
 * Enforces safety limits on archive size, entry count, unsafe paths, encryption,
 * and nested archives. Never uploads the archive to any server.
 *
 * Known browser JSZip limitation: JSZip loads the central directory into memory
 * and inflates individual entries as Uint8Arrays rather than exposing a true
 * byte-limited streaming reader. Actual extracted bytes are re-validated during
 * sequential extraction in extractZipImages().
 */
export async function inspectZipArchive(
  buffer: ArrayBuffer,
  archiveName: string,
): Promise<ZipInspectionResult> {
  checkZipMagicBytes(buffer);

  let zip: JSZip;
  try {
    const JSZipModule = (await import("jszip")).default;
    zip = await JSZipModule.loadAsync(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/encrypt|password/i.test(msg)) {
      throw new Error("Encrypted ZIP archives are not supported. Upload an unencrypted ZIP.");
    }
    throw new Error("Could not read the ZIP archive. The file may be corrupted or unsupported.");
  }

  const allEntries = Object.values(zip.files);
  if (allEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `ZIP archive contains ${allEntries.length} entries, exceeding the ${MAX_ZIP_ENTRIES} entry safety limit.`,
    );
  }

  const supportedImages: ZipImageEntryMeta[] = [];
  const skipped: ZipSkippedEntry[] = [];
  const warnings: string[] = [];
  const folderMap = new Map<string, ZipFolderInfo>();
  let totalDeclaredBytes = 0;

  for (const entry of allEntries) {
    if (entry.dir) continue;

    if (isEncryptedEntry(entry)) {
      throw new Error("Encrypted ZIP archives are not supported. Upload an unencrypted ZIP.");
    }

    if (isUnsafeArchivePath(entry.name, entry.unsafeOriginalName)) {
      skipped.push({
        entryPath: entry.name,
        reason: "Unsafe archive path rejected",
        kind: "rejected_unsafe",
      });
      continue;
    }

    const ignoredReason = isIgnoredSystemEntry(entry.name);
    if (ignoredReason) {
      skipped.push({ entryPath: entry.name, reason: ignoredReason, kind: "ignored" });
      continue;
    }

    const ext = getExtension(entry.name);
    if (NESTED_ARCHIVE_EXTENSIONS.has(ext)) {
      skipped.push({
        entryPath: entry.name,
        reason: "Nested archive rejected (not extracted)",
        kind: "rejected_nested",
      });
      continue;
    }

    const mime = SUPPORTED_EXTENSIONS[ext];
    if (!mime) {
      skipped.push({
        entryPath: entry.name,
        reason: `Unsupported file type (${ext || "no extension"})`,
        kind: "ignored",
      });
      continue;
    }

    if (supportedImages.length >= MAX_ZIP_SUPPORTED_IMAGES) {
      skipped.push({
        entryPath: entry.name,
        reason: `Exceeded ${MAX_ZIP_SUPPORTED_IMAGES} supported image limit`,
        kind: "rejected_limit",
      });
      continue;
    }

    const declaredSize = getDeclaredUncompressedSize(entry);
    if (declaredSize > CAMPAIGN_IMAGE_MAX_BYTES) {
      skipped.push({
        entryPath: entry.name,
        reason: "Exceeds 10 MB individual image limit",
        kind: "rejected_size",
      });
      continue;
    }
    totalDeclaredBytes += declaredSize;
    if (totalDeclaredBytes > MAX_ZIP_EXTRACTED_BYTES) {
      throw new Error(
        "ZIP archive exceeds the 250 MB total extracted image safety limit.",
      );
    }

    const { folderKey, folderLabel, folderKind } = deriveFolderInfo(entry.name);
    supportedImages.push({
      entryPath: entry.name,
      fileName: getBaseName(entry.name),
      folderKey,
      folderLabel,
      folderKind,
      extension: ext,
      declaredMimeType: mime,
      declaredSizeBytes: declaredSize,
    });

    const existing = folderMap.get(folderKey);
    if (existing) {
      existing.imageCount += 1;
    } else {
      folderMap.set(folderKey, {
        key: folderKey,
        label: folderLabel,
        kind: folderKind,
        imageCount: 1,
        recommended: folderKind === "push",
      });
    }
  }

  const folders = Array.from(folderMap.values()).sort((a, b) => {
    const rank = (k: ZipFolderKind) =>
      k === "push" ? 0 : k === "root" ? 1 : k === "other" ? 2 : 3;
    return rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label);
  });

  const pushFolders = folders.filter((f) => f.kind === "push");
  const emailFolders = folders.filter((f) => f.kind === "email");
  const nonEmailFolders = folders.filter((f) => f.kind !== "email");

  let defaultFolderKeys: string[];
  if (pushFolders.length > 0) {
    defaultFolderKeys = pushFolders.map((f) => f.key);
    if (emailFolders.length > 0) {
      warnings.push(
        "Detected both Push Notification and Email Marketing folders. Push Notification folder was selected by default; Email Marketing images are excluded.",
      );
    }
  } else if (nonEmailFolders.length > 0) {
    defaultFolderKeys = nonEmailFolders.map((f) => f.key);
    if (emailFolders.length > 0) {
      warnings.push(
        "Email Marketing folder was excluded by default. Select it manually if needed.",
      );
    }
  } else {
    defaultFolderKeys = [];
    if (emailFolders.length > 0) {
      warnings.push(
        "Only Email Marketing images were detected. Nothing was auto-selected; choose a folder manually if intended.",
      );
    }
  }

  if (skipped.some((s) => s.kind === "rejected_nested")) {
    warnings.push("Nested archives inside the ZIP were skipped and not extracted.");
  }
  if (skipped.some((s) => s.kind === "rejected_unsafe")) {
    warnings.push("One or more entries with unsafe paths were rejected.");
  }

  return {
    archiveName,
    archiveSizeBytes: buffer.byteLength,
    totalEntries: allEntries.length,
    supportedImages,
    folders,
    defaultFolderKeys,
    skipped,
    warnings,
  };
}

/**
 * Extracts only selected image entries sequentially with actual-byte enforcement
 * against the 10 MB per-image and 250 MB cumulative limits.
 */
export async function extractZipImages(
  buffer: ArrayBuffer,
  entries: readonly ZipImageEntryMeta[],
  opts: {
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number) => void;
  } = {},
): Promise<ZipExtractionResult> {
  checkZipMagicBytes(buffer);
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buffer);

  const images: ExtractedZipImage[] = [];
  const failed: { entryPath: string; fileName: string; error: string }[] = [];
  let totalExtractedBytes = 0;
  let cancelled = false;

  for (let i = 0; i < entries.length; i += 1) {
    if (opts.signal?.aborted) {
      cancelled = true;
      break;
    }
    const meta = entries[i]!;
    const zipEntry = zip.file(meta.entryPath);
    if (!zipEntry) {
      failed.push({
        entryPath: meta.entryPath,
        fileName: meta.fileName,
        error: "Entry missing from archive.",
      });
      opts.onProgress?.(i + 1, entries.length);
      continue;
    }
    if (isEncryptedEntry(zipEntry)) {
      failed.push({
        entryPath: meta.entryPath,
        fileName: meta.fileName,
        error: "Encrypted archive entries are not supported.",
      });
      opts.onProgress?.(i + 1, entries.length);
      continue;
    }

    try {
      const bytes = await zipEntry.async("uint8array");
      if (bytes.byteLength <= 0) {
        failed.push({
          entryPath: meta.entryPath,
          fileName: meta.fileName,
          error: "Image entry is empty.",
        });
        continue;
      }
      if (bytes.byteLength > CAMPAIGN_IMAGE_MAX_BYTES) {
        failed.push({
          entryPath: meta.entryPath,
          fileName: meta.fileName,
          error: "Extracted image exceeds the 10 MB limit.",
        });
        continue;
      }
      totalExtractedBytes += bytes.byteLength;
      if (totalExtractedBytes > MAX_ZIP_EXTRACTED_BYTES) {
        failed.push({
          entryPath: meta.entryPath,
          fileName: meta.fileName,
          error: "Archive exceeded the 250 MB total extracted size limit.",
        });
        cancelled = true;
        break;
      }
      const copy = new Uint8Array(bytes).slice().buffer;
      const file = new File([copy], meta.fileName, {
        type: meta.declaredMimeType,
      });
      images.push({
        file,
        entryPath: meta.entryPath,
        folderKey: meta.folderKey,
        folderLabel: meta.folderLabel,
        folderKind: meta.folderKind,
        actualSizeBytes: bytes.byteLength,
      });
    } catch {
      failed.push({
        entryPath: meta.entryPath,
        fileName: meta.fileName,
        error: "Could not extract image from archive.",
      });
    } finally {
      opts.onProgress?.(i + 1, entries.length);
    }
  }

  return { images, failed, totalExtractedBytes, cancelled };
}
