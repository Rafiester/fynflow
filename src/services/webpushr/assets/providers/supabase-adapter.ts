import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { WebpushrAssetError } from "../errors";
import {
  isValidStorageKey,
  MAX_OPTIMIZED_WEBP_BYTES,
  WORKSPACE_ID,
} from "../validation";
import type {
  AssetStorageAdapter,
  PhysicalAssetObject,
  ProviderHealthCheckResult,
} from "./types";

export const DEFAULT_WEBPUSHR_SUPABASE_BUCKET = "webpushr-campaign-images";

// Minimal valid 1×1 lossless WebP probe used ONLY on explicit Admin Test Storage write check.
const TINY_WEBP_PROBE = Buffer.from(
  "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
  "base64",
);

export function readConfiguredSupabaseBucket(): string {
  const raw = process.env.WEBPUSHR_SUPABASE_BUCKET?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_WEBPUSHR_SUPABASE_BUCKET;
}

export function isSupabaseStorageEnvReady(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && getSupabaseSecretKey(),
  );
}

function isNotFoundError(error: { message?: string; statusCode?: string | number } | null): boolean {
  if (!error) return false;
  const code = String(error.statusCode ?? "");
  const msg = (error.message ?? "").toLowerCase();
  return code === "404" || msg.includes("not found") || msg.includes("does not exist");
}

function assertSafeKey(storageKey: string): void {
  if (!isValidStorageKey(storageKey)) {
    throw new WebpushrAssetError("Invalid asset object key.", 400, "validation_error");
  }
}

export function createSupabaseStorageAdapter(opts: {
  bucketName?: string;
  /** Optional injectable mock Supabase client for unit tests. */
  clientOverride?: SupabaseClient;
} = {}): AssetStorageAdapter {
  const bucketName = opts.bucketName?.trim() || readConfiguredSupabaseBucket();

  function requireClient(): SupabaseClient {
    if (opts.clientOverride) return opts.clientOverride;
    if (!isSupabaseStorageEnvReady()) {
      throw new WebpushrAssetError(
        "Supabase Storage is not configured. Verify SUPABASE URL and server key.",
        503,
        "configuration_required",
      );
    }
    return createSupabaseAdminClient();
  }

  return {
    provider: "supabase",
    bucketName,

    async upload(storageKey: string, bytes: Uint8Array): Promise<void> {
      assertSafeKey(storageKey);
      const client = requireClient();
      const { error } = await client.storage
        .from(bucketName)
        .upload(storageKey, Buffer.from(bytes), {
          contentType: "image/webp",
          cacheControl: "3600",
          upsert: false,
        });
      if (error) {
        throw new WebpushrAssetError(
          "Could not upload campaign image to Supabase Storage.",
          503,
          "storage_error",
        );
      }
    },

    async download(storageKey: string): Promise<Uint8Array> {
      assertSafeKey(storageKey);
      const client = requireClient();
      const { data, error } = await client.storage
        .from(bucketName)
        .download(storageKey);
      if (error) {
        if (isNotFoundError(error)) {
          throw new WebpushrAssetError("Asset not found.", 404, "not_found");
        }
        throw new WebpushrAssetError(
          "Could not download campaign image from Supabase Storage.",
          503,
          "storage_error",
        );
      }
      if (!data) {
        throw new WebpushrAssetError("Asset not found.", 404, "not_found");
      }
      return new Uint8Array(await data.arrayBuffer());
    },

    async delete(storageKey: string): Promise<boolean> {
      assertSafeKey(storageKey);
      const client = requireClient();
      const { data, error } = await client.storage
        .from(bucketName)
        .remove([storageKey]);
      if (error) {
        if (isNotFoundError(error)) {
          return false;
        }
        throw new WebpushrAssetError(
          "Could not delete campaign image from Supabase Storage.",
          503,
          "storage_error",
        );
      }
      return Array.isArray(data) ? data.length > 0 : true;
    },

    async exists(storageKey: string): Promise<boolean> {
      if (!isValidStorageKey(storageKey)) return false;
      const slash = storageKey.lastIndexOf("/");
      const folder = slash >= 0 ? storageKey.slice(0, slash) : "";
      const fileName = slash >= 0 ? storageKey.slice(slash + 1) : storageKey;
      const client = requireClient();
      const { data, error } = await client.storage
        .from(bucketName)
        .list(folder, { limit: 10, search: fileName });
      if (error || !Array.isArray(data)) return false;
      return data.some((item) => item.name === fileName);
    },

    async listObjects(): Promise<PhysicalAssetObject[]> {
      const client = requireClient();
      const storage = client.storage.from(bucketName);
      const base = `v1/${WORKSPACE_ID}`;
      const results: PhysicalAssetObject[] = [];

      const { data: years, error: yearsErr } = await storage.list(base, { limit: 100 });
      if (yearsErr) {
        if (isNotFoundError(yearsErr)) return results;
        throw new WebpushrAssetError(
          "Could not list objects in Supabase Storage bucket.",
          503,
          "storage_error",
        );
      }

      for (const yearItem of years ?? []) {
        if (!/^[0-9]{4}$/.test(yearItem.name)) continue;
        const yearPrefix = `${base}/${yearItem.name}`;
        const { data: months } = await storage.list(yearPrefix, { limit: 100 });
        for (const monthItem of months ?? []) {
          if (!/^(0[1-9]|1[0-2])$/.test(monthItem.name)) continue;
          const monthPrefix = `${yearPrefix}/${monthItem.name}`;
          let offset = 0;
          const limit = 1000;
          while (true) {
            const { data: files, error: filesErr } = await storage.list(monthPrefix, {
              limit,
              offset,
            });
            if (filesErr || !files || files.length === 0) break;
            for (const f of files) {
              const storageKey = `${monthPrefix}/${f.name}`;
              if (!isValidStorageKey(storageKey)) continue;
              const rawSize = (f.metadata as { size?: number } | null)?.size ?? 0;
              results.push({
                storageKey,
                sizeBytes: Number.isFinite(rawSize) ? Number(rawSize) : 0,
              });
            }
            if (files.length < limit) break;
            offset += limit;
          }
        }
      }
      return results;
    },

    async calculateUsage(): Promise<number> {
      const objects = await this.listObjects();
      return objects.reduce((acc, obj) => acc + obj.sizeBytes, 0);
    },

    async checkHealth(checkOpts?: {
      verifyWrite?: boolean;
    }): Promise<ProviderHealthCheckResult> {
      const checkedAt = new Date().toISOString();
      if (!opts.clientOverride && !isSupabaseStorageEnvReady()) {
        return {
          provider: "supabase",
          configured: false,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName,
          errorMessage: "Supabase URL or server key is not configured.",
          checkedAt,
        };
      }

      const client = requireClient();
      const { data: bucket, error: bucketErr } = await client.storage.getBucket(bucketName);
      if (bucketErr || !bucket) {
        return {
          provider: "supabase",
          configured: true,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName,
          errorMessage: `Bucket "${bucketName}" was not found. Apply the Phase 3.4 migration.`,
          checkedAt,
        };
      }

      if (bucket.public !== false) {
        return {
          provider: "supabase",
          configured: true,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName,
          errorMessage: `Bucket "${bucketName}" must be private.`,
          checkedAt,
        };
      }

      const allowedMimes = bucket.allowed_mime_types ?? [];
      if (
        allowedMimes.length > 0 &&
        (!allowedMimes.includes("image/webp") ||
          allowedMimes.some((m) => m !== "image/webp"))
      ) {
        return {
          provider: "supabase",
          configured: true,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName,
          errorMessage: `Bucket "${bucketName}" should only allow image/webp uploads.`,
          checkedAt,
        };
      }

      if (
        typeof bucket.file_size_limit === "number" &&
        bucket.file_size_limit > MAX_OPTIMIZED_WEBP_BYTES
      ) {
        return {
          provider: "supabase",
          configured: true,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName,
          errorMessage: `Bucket "${bucketName}" file size limit exceeds 2 MB.`,
          checkedAt,
        };
      }

      // Non-destructive read access verification.
      const { error: listErr } = await client.storage
        .from(bucketName)
        .list(`v1/${WORKSPACE_ID}`, { limit: 1 });
      if (listErr) {
        return {
          provider: "supabase",
          configured: true,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName,
          errorMessage: "Could not read from Supabase Storage bucket.",
          checkedAt,
        };
      }

      let writeVerified = false;
      let errorMessage: string | null = null;

      if (checkOpts?.verifyWrite) {
        const probeKey = `_health/${randomUUID()}.webp`;
        const { error: upErr } = await client.storage
          .from(bucketName)
          .upload(probeKey, TINY_WEBP_PROBE, {
            contentType: "image/webp",
            upsert: false,
          });
        if (upErr) {
          errorMessage = "Read access verified, but write test failed.";
        } else {
          writeVerified = true;
          await client.storage
            .from(bucketName)
            .remove([probeKey])
            .catch(() => undefined);
        }
      }

      return {
        provider: "supabase",
        configured: true,
        available: true,
        readVerified: true,
        writeVerified,
        bucketName,
        errorMessage,
        checkedAt,
      };
    },
  };
}
