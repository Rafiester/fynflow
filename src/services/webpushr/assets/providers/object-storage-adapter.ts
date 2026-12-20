import {
  buildPrefixedObjectKey,
  normalizeObjectPrefix,
} from "@/features/object-storage/model";
import {
  createS3CompatibleClient,
  type S3CompatibleClientOptions,
} from "@/services/object-storage/client";
import {
  decryptStoredConnectionCredentials,
  getRawConnectionById,
  type StoredObjectStorageConnection,
} from "@/services/object-storage/store";
import { WebpushrAssetError } from "../errors";
import type {
  AssetStorageAdapter,
  PhysicalAssetObject,
  ProviderHealthCheckResult,
} from "./types";

export interface ObjectStorageAdapterOptions {
  isLocal: boolean;
  connectionId: string;
  metaRootOverride?: string;
  /** Optional pre-loaded connection record (tests / direct reuse). */
  connectionOverride?: StoredObjectStorageConnection;
  /** Optional S3 client options (mock signer/fetch for offline tests). */
  clientOptions?: S3CompatibleClientOptions;
}

/**
 * Adapter binding Webpushr AssetStorageAdapter to a saved S3-compatible
 * Object Storage connection (Altare U3, AWS S3, Cloudflare R2, MinIO, Custom S3).
 *
 * - Never falls back silently to Supabase Storage or Local Filesystem.
 * - Never exposes credentials or raw provider responses to callers.
 */
export function createObjectStorageAdapter(
  opts: ObjectStorageAdapterOptions,
): AssetStorageAdapter {
  let cachedConnection: StoredObjectStorageConnection | null =
    opts.connectionOverride ?? null;

  async function resolveConnectionAndClient() {
    const conn =
      cachedConnection ??
      (await getRawConnectionById(opts.connectionId, {
        isLocal: opts.isLocal,
        metaRootOverride: opts.metaRootOverride,
      }));
    if (!conn) {
      throw new WebpushrAssetError(
        "The configured Object Storage connection could not be found.",
        503,
        "configuration_required",
      );
    }
    if (!conn.enabled) {
      throw new WebpushrAssetError(
        "The Object Storage connection is disabled.",
        503,
        "configuration_required",
      );
    }
    cachedConnection = conn;

    let credentials;
    if (opts.clientOptions?.signer && !conn.encryptedCredentials) {
      // Allow offline unit tests with a pre-configured mock signer.
      credentials = { accessKeyId: "MOCK", secretAccessKey: "MOCK_SECRET" };
    } else {
      try {
        credentials = decryptStoredConnectionCredentials(conn);
      } catch (err) {
        throw new WebpushrAssetError(
          err instanceof Error
            ? err.message
            : "Could not decrypt Object Storage credentials.",
          503,
          "configuration_required",
        );
      }
    }

    const client = createS3CompatibleClient(
      {
        provider: conn.provider,
        endpoint: conn.endpoint,
        region: conn.region,
        bucket: conn.bucket,
        forcePathStyle: conn.forcePathStyle,
        credentials,
      },
      {
        isLocal: opts.isLocal,
        ...opts.clientOptions,
      },
    );

    return { conn, client };
  }

  function toPhysicalKey(conn: StoredObjectStorageConnection, storageKey: string): string {
    return buildPrefixedObjectKey(conn.objectPrefix, storageKey, conn.workspaceId);
  }

  function stripPhysicalPrefix(conn: StoredObjectStorageConnection, physicalKey: string): string {
    const cleanPrefix = normalizeObjectPrefix(conn.objectPrefix);
    const fullPrefix = cleanPrefix ? `${cleanPrefix}/webpushr/` : "webpushr/";
    if (physicalKey.startsWith(fullPrefix)) {
      return physicalKey.slice(fullPrefix.length);
    }
    return physicalKey;
  }

  return {
    provider: "object_storage",
    get bucketName() {
      return cachedConnection?.bucket ?? null;
    },
    get connectionId() {
      return opts.connectionId;
    },

    async upload(storageKey: string, bytes: Uint8Array): Promise<void> {
      const { conn, client } = await resolveConnectionAndClient();
      const physicalKey = toPhysicalKey(conn, storageKey);
      try {
        await client.uploadObject(physicalKey, bytes, { contentType: "image/webp" });
      } catch (err) {
        throw new WebpushrAssetError(
          err instanceof Error ? err.message : "Failed to upload image to Object Storage.",
          502,
          "storage_error",
        );
      }
    },

    async download(storageKey: string): Promise<Uint8Array> {
      const { conn, client } = await resolveConnectionAndClient();
      const physicalKey = toPhysicalKey(conn, storageKey);
      try {
        return await client.downloadObject(physicalKey);
      } catch (err) {
        throw new WebpushrAssetError(
          err instanceof Error ? err.message : "Failed to download image from Object Storage.",
          502,
          "storage_error",
        );
      }
    },

    async delete(storageKey: string): Promise<boolean> {
      const { conn, client } = await resolveConnectionAndClient();
      const physicalKey = toPhysicalKey(conn, storageKey);
      try {
        return await client.deleteObject(physicalKey);
      } catch (err) {
        throw new WebpushrAssetError(
          err instanceof Error ? err.message : "Failed to delete image from Object Storage.",
          502,
          "storage_error",
        );
      }
    },

    async exists(storageKey: string): Promise<boolean> {
      const { conn, client } = await resolveConnectionAndClient();
      const physicalKey = toPhysicalKey(conn, storageKey);
      try {
        const res = await client.headObject(physicalKey);
        return res.exists;
      } catch {
        return false;
      }
    },

    async listObjects(): Promise<PhysicalAssetObject[]> {
      const { conn, client } = await resolveConnectionAndClient();
      const cleanPrefix = normalizeObjectPrefix(conn.objectPrefix);
      const listPrefix = cleanPrefix ? `${cleanPrefix}/webpushr/` : "webpushr/";
      const entries = await client.listObjects(listPrefix);
      return entries.map((e) => ({
        storageKey: stripPhysicalPrefix(conn, e.key),
        sizeBytes: e.sizeBytes,
      }));
    },

    async calculateUsage(): Promise<number> {
      const list = await this.listObjects();
      return list.reduce((sum, item) => sum + item.sizeBytes, 0);
    },

    async checkHealth(): Promise<ProviderHealthCheckResult> {
      const checkedAt = new Date().toISOString();
      try {
        const { conn, client } = await resolveConnectionAndClient();
        const res = await client.testConnection();
        return {
          provider: "object_storage",
          connectionId: conn.id,
          configured: true,
          available: res.ok,
          readVerified: res.stages.read,
          writeVerified: res.stages.write && res.stages.delete,
          bucketName: conn.bucket,
          errorMessage: res.ok ? null : res.message,
          checkedAt: res.checkedAt,
        };
      } catch (err) {
        return {
          provider: "object_storage",
          connectionId: opts.connectionId,
          configured: false,
          available: false,
          readVerified: false,
          writeVerified: false,
          bucketName: cachedConnection?.bucket ?? null,
          errorMessage:
            err instanceof Error ? err.message : "Object Storage connection unavailable.",
          checkedAt,
        };
      }
    },
  };
}
