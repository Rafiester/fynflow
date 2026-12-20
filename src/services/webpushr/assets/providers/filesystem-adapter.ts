import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { WebpushrAssetError } from "../errors";
import {
  assetFileExists,
  deleteAssetFile,
  readAssetBytes,
  resolveAssetRootDirectory,
  scanPhysicalAssetFiles,
  writeAssetBytesAtomic,
} from "../filesystem";
import type {
  AssetStorageAdapter,
  PhysicalAssetObject,
  ProviderHealthCheckResult,
} from "./types";

export function createFilesystemStorageAdapter(opts: {
  isLocal: boolean;
  overrideDir?: string;
}): AssetStorageAdapter {
  const resolveRoot = () =>
    resolveAssetRootDirectory({
      isLocal: opts.isLocal,
      overrideDir: opts.overrideDir,
    });

  return {
    provider: "filesystem",
    bucketName: null,

    async upload(storageKey: string, bytes: Uint8Array): Promise<void> {
      await writeAssetBytesAtomic(resolveRoot(), storageKey, bytes);
    },

    async download(storageKey: string): Promise<Uint8Array> {
      return readAssetBytes(resolveRoot(), storageKey);
    },

    async delete(storageKey: string): Promise<boolean> {
      return deleteAssetFile(resolveRoot(), storageKey);
    },

    async exists(storageKey: string): Promise<boolean> {
      return assetFileExists(resolveRoot(), storageKey);
    },

    async listObjects(): Promise<PhysicalAssetObject[]> {
      return scanPhysicalAssetFiles(resolveRoot());
    },

    async calculateUsage(): Promise<number> {
      const objects = await scanPhysicalAssetFiles(resolveRoot());
      return objects.reduce((acc, obj) => acc + obj.sizeBytes, 0);
    },

    async checkHealth(checkOpts?: {
      verifyWrite?: boolean;
    }): Promise<ProviderHealthCheckResult> {
      const checkedAt = new Date().toISOString();
      let root: string;
      try {
        root = resolveRoot();
      } catch (err) {
        return {
          provider: "filesystem",
          configured: false,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName: null,
          errorMessage:
            err instanceof WebpushrAssetError
              ? err.message
              : "Filesystem storage directory is not configured.",
          checkedAt,
        };
      }

      let readVerified = false;
      let writeVerified = false;
      let errorMessage: string | null = null;

      try {
        await access(root, constants.R_OK);
        readVerified = true;
      } catch {
        if (opts.isLocal) {
          try {
            await mkdir(root, { recursive: true, mode: 0o700 });
            readVerified = true;
          } catch {
            errorMessage = "Local asset directory could not be created.";
          }
        } else {
          errorMessage = "Configured asset directory is not accessible.";
        }
      }

      if (readVerified) {
        if (checkOpts?.verifyWrite) {
          const probe = path.join(root, `.health-${randomUUID()}.tmp`);
          try {
            await writeFile(probe, "ok", { mode: 0o600 });
            writeVerified = true;
          } catch {
            errorMessage = "Configured asset directory is not writable.";
          } finally {
            await rm(probe, { force: true }).catch(() => undefined);
          }
        } else {
          try {
            await access(root, constants.W_OK);
            writeVerified = true;
          } catch {
            errorMessage = "Configured asset directory is not writable.";
          }
        }
      }

      return {
        provider: "filesystem",
        configured: true,
        available: readVerified,
        readVerified,
        writeVerified,
        bucketName: null,
        errorMessage,
        checkedAt,
      };
    },
  };
}
