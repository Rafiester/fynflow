import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dataDirectory } from "@/services/local/data-directory";
import { WebpushrAssetError } from "./errors";
import { isValidStorageKey } from "./validation";

function isWithin(target: string, parent: string): boolean {
  const resolvedParent = path.resolve(parent);
  const resolvedTarget = path.resolve(target);
  return (
    resolvedTarget === resolvedParent ||
    resolvedTarget.startsWith(resolvedParent + path.sep)
  );
}

/**
 * Resolves and validates the dedicated Webpushr asset root directory.
 * - Hosted/production mode REQUIRES explicit WEBPUSHR_ASSET_DIR on a persistent
 *   volume outside checkout, Next.js public/, and OS temp directories.
 * - Local development mode defaults to `<dataDirectory()>/webpushr-assets`.
 */
export function resolveAssetRootDirectory(opts: {
  isLocal?: boolean;
  overrideDir?: string;
} = {}): string {
  if (opts.overrideDir) {
    if (!path.isAbsolute(opts.overrideDir)) {
      throw new WebpushrAssetError(
        "Asset storage directory must be an absolute path.",
        503,
        "configuration_required",
      );
    }
    const resolved = path.resolve(/*turbopackIgnore: true*/ opts.overrideDir);
    const publicDir = path.join(process.cwd(), "public");
    if (isWithin(resolved, publicDir)) {
      throw new WebpushrAssetError(
        "Asset storage directory cannot be inside Next.js public/.",
        503,
        "configuration_required",
      );
    }
    return resolved;
  }

  const configured = process.env.WEBPUSHR_ASSET_DIR?.trim();
  const isHosted = !opts.isLocal || process.env.NODE_ENV === "production";

  if (configured) {
    if (!path.isAbsolute(configured)) {
      throw new WebpushrAssetError(
        "WEBPUSHR_ASSET_DIR must be an absolute directory path.",
        503,
        "configuration_required",
      );
    }
    const publicDir = path.join(process.cwd(), "public");
    if (isWithin(configured, publicDir)) {
      throw new WebpushrAssetError(
        "WEBPUSHR_ASSET_DIR must not point inside Next.js public/.",
        503,
        "configuration_required",
      );
    }
    if (isHosted) {
      const tempDirs = [tmpdir(), "/tmp"].filter(existsSync).map((d) => realpathSync(d));
      if (!existsSync(configured)) {
        throw new WebpushrAssetError(
          "WEBPUSHR_ASSET_DIR does not exist. Mount a persistent volume before uploading images.",
          503,
          "configuration_required",
        );
      }
      const real = realpathSync(configured);
      if (isWithin(real, realpathSync(process.cwd()))) {
        throw new WebpushrAssetError(
          "WEBPUSHR_ASSET_DIR must be outside the application checkout directory.",
          503,
          "configuration_required",
        );
      }
      if (tempDirs.some((tmp) => isWithin(real, tmp))) {
        throw new WebpushrAssetError(
          "WEBPUSHR_ASSET_DIR must not use a temporary OS directory.",
          503,
          "configuration_required",
        );
      }
      return real;
    }
    return path.resolve(configured);
  }

  if (isHosted) {
    throw new WebpushrAssetError(
      "Campaign image storage is not configured. Set WEBPUSHR_ASSET_DIR to a dedicated persistent volume.",
      503,
      "configuration_required",
    );
  }

  return path.join(dataDirectory(), "webpushr-assets");
}

async function assertNoSymlinkSegments(
  root: string,
  relativeKey: string,
): Promise<string> {
  if (!isValidStorageKey(relativeKey)) {
    throw new WebpushrAssetError("Invalid asset storage key.", 400, "validation_error");
  }
  const normalizedRoot = path.resolve(root);
  const segments = relativeKey.split("/");
  let current = normalizedRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    if (!isWithin(current, normalizedRoot)) {
      throw new WebpushrAssetError("Invalid asset path.", 400, "validation_error");
    }
    try {
      const stats = await lstat(current);
      if (stats.isSymbolicLink()) {
        throw new WebpushrAssetError(
          "Symbolic links are not permitted in asset storage.",
          403,
          "forbidden",
        );
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        // Remaining segments do not exist yet (safe for write / missing checks).
        return path.join(normalizedRoot, ...segments);
      }
      if (err instanceof WebpushrAssetError) throw err;
      throw new WebpushrAssetError(
        "Could not inspect asset storage path.",
        500,
        "storage_error",
      );
    }
  }
  return current;
}

export async function writeAssetBytesAtomic(
  root: string,
  storageKey: string,
  bytes: Uint8Array,
): Promise<void> {
  const target = await assertNoSymlinkSegments(root, storageKey);
  const dir = path.dirname(target);
  const temp = `${target}.${randomUUID()}.tmp`;

  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const fd = await open(temp, "wx", 0o600);
    try {
      await fd.writeFile(bytes);
      await fd.sync();
    } finally {
      await fd.close();
    }
    const written = await readFile(temp);
    if (written.byteLength !== bytes.byteLength) {
      throw new WebpushrAssetError(
        "Asset integrity verification failed while saving.",
        500,
        "storage_error",
      );
    }
    await rename(temp, target);
    if (process.platform !== "win32") {
      const dirHandle = await open(dir, "r");
      try {
        await dirHandle.sync();
      } finally {
        await dirHandle.close();
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOSPC" || code === "EDQUOT") {
      throw new WebpushrAssetError(
        "Image storage disk is full. Contact an administrator.",
        507,
        "quota_exceeded",
      );
    }
    if (err instanceof WebpushrAssetError) throw err;
    throw new WebpushrAssetError(
      "Could not write campaign image to storage.",
      500,
      "storage_error",
    );
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

export async function readAssetBytes(
  root: string,
  storageKey: string,
): Promise<Uint8Array> {
  const target = await assertNoSymlinkSegments(root, storageKey);
  try {
    const stats = await lstat(target);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      throw new WebpushrAssetError("Asset not found.", 404, "not_found");
    }
    return new Uint8Array(await readFile(target));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new WebpushrAssetError("Asset not found.", 404, "not_found");
    }
    if (err instanceof WebpushrAssetError) throw err;
    throw new WebpushrAssetError(
      "Could not read campaign image from storage.",
      500,
      "storage_error",
    );
  }
}

export async function assetFileExists(
  root: string,
  storageKey: string,
): Promise<boolean> {
  try {
    const target = await assertNoSymlinkSegments(root, storageKey);
    const stats = await lstat(target);
    return stats.isFile() && !stats.isSymbolicLink();
  } catch {
    return false;
  }
}

export async function deleteAssetFile(
  root: string,
  storageKey: string,
): Promise<boolean> {
  const target = await assertNoSymlinkSegments(root, storageKey);
  try {
    const stats = await lstat(target);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      return false;
    }
    await rm(target, { force: false });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw new WebpushrAssetError(
      "Could not delete campaign image file.",
      500,
      "storage_error",
    );
  }
}

/**
 * Walks only `v1/default/YYYY/MM/*.webp` inside the configured asset root,
 * never following symbolic links. Intended for storage usage / orphan audits only.
 */
export async function scanPhysicalAssetFiles(
  root: string,
): Promise<{ storageKey: string; sizeBytes: number }[]> {
  const base = path.join(path.resolve(root), "v1", "default");
  const results: { storageKey: string; sizeBytes: number }[] = [];

  let years: string[];
  try {
    years = await readdir(base);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return results;
    throw new WebpushrAssetError(
      "Could not inspect campaign image storage directory.",
      500,
      "storage_error",
    );
  }

  for (const year of years) {
    if (!/^[0-9]{4}$/.test(year)) continue;
    const yearDir = path.join(base, year);
    const yearStat = await lstat(yearDir).catch(() => null);
    if (!yearStat || !yearStat.isDirectory() || yearStat.isSymbolicLink()) continue;

    const months = await readdir(yearDir).catch(() => []);
    for (const month of months) {
      if (!/^(0[1-9]|1[0-2])$/.test(month)) continue;
      const monthDir = path.join(yearDir, month);
      const monthStat = await lstat(monthDir).catch(() => null);
      if (!monthStat || !monthStat.isDirectory() || monthStat.isSymbolicLink()) continue;

      const files = await readdir(monthDir).catch(() => []);
      for (const fileName of files) {
        const storageKey = `v1/default/${year}/${month}/${fileName}`;
        if (!isValidStorageKey(storageKey)) continue;
        const filePath = path.join(monthDir, fileName);
        const fileStat = await lstat(filePath).catch(() => null);
        if (!fileStat || !fileStat.isFile() || fileStat.isSymbolicLink()) continue;
        results.push({ storageKey, sizeBytes: fileStat.size });
      }
    }
  }

  return results;
}
