import type { SupabaseClient } from "@supabase/supabase-js";
import { WebpushrAssetError } from "../errors";
import { resolveAssetRootDirectory } from "../filesystem";
import { createFilesystemStorageAdapter } from "./filesystem-adapter";
import { createObjectStorageAdapter } from "./object-storage-adapter";
import type { S3CompatibleClientOptions } from "@/services/object-storage/client";
import type { StoredObjectStorageConnection } from "@/services/object-storage/store";
import {
  createSupabaseStorageAdapter,
  isSupabaseStorageEnvReady,
  readConfiguredSupabaseBucket,
} from "./supabase-adapter";
import type {
  AssetStorageAdapter,
  ProviderAvailabilityInfo,
  StorageProvider,
} from "./types";

export type {
  AssetStorageAdapter,
  PhysicalAssetObject,
  ProviderAvailabilityInfo,
  ProviderHealthCheckResult,
  StorageProvider,
} from "./types";

export function isServerlessRuntime(): boolean {
  return process.env.VERCEL === "1";
}

export function resolveEnvDefaultStorageProvider(isLocal: boolean): StorageProvider {
  if (isLocal) return "filesystem";
  const raw = process.env.WEBPUSHR_STORAGE_PROVIDER?.trim().toLowerCase();
  if (raw === "filesystem") return "filesystem";
  return "supabase";
}

export function getProviderAvailability(opts: {
  isLocal: boolean;
  assetRootOverride?: string;
  supabaseClientOverride?: SupabaseClient;
}): ProviderAvailabilityInfo[] {
  const bucketName = readConfiguredSupabaseBucket();
  const supabaseReady = Boolean(opts.supabaseClientOverride) || isSupabaseStorageEnvReady();

  let filesystemAvailable = false;
  let filesystemReason: string | null = null;
  if (!opts.isLocal && isServerlessRuntime()) {
    filesystemAvailable = false;
    filesystemReason = "Not available on serverless environments without persistent disk.";
  } else {
    try {
      resolveAssetRootDirectory({
        isLocal: opts.isLocal,
        overrideDir: opts.assetRootOverride,
      });
      filesystemAvailable = true;
    } catch (err) {
      filesystemAvailable = false;
      filesystemReason =
        err instanceof WebpushrAssetError
          ? err.message
          : "Set WEBPUSHR_ASSET_DIR to a dedicated persistent volume.";
    }
  }

  return [
    {
      provider: "supabase",
      label: "Supabase Storage",
      available: supabaseReady,
      bucketName,
      reason: supabaseReady
        ? null
        : "Hosted Supabase URL and server key are not configured.",
    },
    {
      provider: "filesystem",
      label: "Local Filesystem",
      available: filesystemAvailable,
      bucketName: null,
      reason: filesystemReason,
    },
    {
      provider: "object_storage",
      label: "Object Storage",
      available: true,
      bucketName: null,
      reason: null,
    },
  ];
}

export function getStorageAdapter(
  provider: StorageProvider,
  opts: {
    isLocal: boolean;
    bucketName?: string | null;
    storageConnectionId?: string | null;
    assetRootOverride?: string;
    metaRootOverride?: string;
    supabaseClientOverride?: SupabaseClient;
    connectionOverride?: StoredObjectStorageConnection;
    s3ClientOptions?: S3CompatibleClientOptions;
  },
): AssetStorageAdapter {
  if (provider === "object_storage") {
    if (!opts.storageConnectionId) {
      throw new WebpushrAssetError(
        "Select an Object Storage connection in Integration Center → Webpushr → Image Storage.",
        503,
        "configuration_required",
      );
    }
    return createObjectStorageAdapter({
      isLocal: opts.isLocal,
      connectionId: opts.storageConnectionId,
      metaRootOverride: opts.metaRootOverride,
      connectionOverride: opts.connectionOverride,
      clientOptions: opts.s3ClientOptions,
    });
  }

  if (provider === "supabase") {
    if (!opts.supabaseClientOverride && !isSupabaseStorageEnvReady()) {
      throw new WebpushrAssetError(
        "Supabase Storage is not configured. Verify SUPABASE URL and server key.",
        503,
        "configuration_required",
      );
    }
    return createSupabaseStorageAdapter({
      bucketName: opts.bucketName ?? undefined,
      clientOverride: opts.supabaseClientOverride,
    });
  }

  if (!opts.isLocal && isServerlessRuntime()) {
    throw new WebpushrAssetError(
      "Filesystem storage is not supported on serverless hosting.",
      503,
      "configuration_required",
    );
  }
  return createFilesystemStorageAdapter({
    isLocal: opts.isLocal,
    overrideDir: opts.assetRootOverride,
  });
}
