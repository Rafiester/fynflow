import type { StorageReconciliationReport } from "@/features/webpushr/storage/storage-model";
import { createLocalCampaignsStore } from "../local-campaigns";
import { createSupabaseAdminClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { WebpushrAssetError } from "./errors";
import {
  createLocalAssetMetadataStore,
  listHostedActiveAssets,
} from "./metadata";
import { getStorageAdapter } from "./providers";
import { getAssetRetentionSettings, type SettingsRuntimeOptions } from "./settings";
import { WORKSPACE_ID } from "./validation";

/**
 * Manual read-only storage reconciliation across all referenced & active providers.
 * NEVER deletes untracked files or alters metadata automatically.
 */
export async function runStorageReconciliation(
  opts: SettingsRuntimeOptions,
): Promise<StorageReconciliationReport> {
  const [settings, records] = await Promise.all([
    getAssetRetentionSettings(opts),
    opts.isLocal
      ? createLocalAssetMetadataStore(opts.metaRootOverride).listActive()
      : listHostedActiveAssets(),
  ]);

  const providerTargets = new Map<
    string,
    { provider: "filesystem" | "supabase" | "object_storage"; bucket: string | null; connectionId: string | null }
  >();
  providerTargets.set(`${settings.storageProvider}::${settings.storageConnectionId ?? ""}`, {
    provider: settings.storageProvider,
    bucket: null,
    connectionId: settings.storageConnectionId ?? null,
  });
  for (const r of records) {
    const key = `${r.storageProvider}:${r.storageBucket ?? ""}:${r.storageConnectionId ?? ""}`;
    if (!providerTargets.has(key)) {
      providerTargets.set(key, {
        provider: r.storageProvider,
        bucket: r.storageBucket,
        connectionId: r.storageConnectionId ?? null,
      });
    }
  }

  const physicalByKey = new Map<string, number>();
  const allPhysicalKeys: { fullKey: string; sizeBytes: number }[] = [];

  for (const [targetKey, target] of providerTargets.entries()) {
    try {
      const adapter = getStorageAdapter(target.provider, {
        isLocal: opts.isLocal,
        bucketName: target.bucket,
        storageConnectionId: target.connectionId,
        assetRootOverride: opts.assetRootOverride,
        metaRootOverride: opts.metaRootOverride,
        supabaseClientOverride: opts.supabaseClientOverride,
      });
      const objs = await adapter.listObjects();
      for (const obj of objs) {
        const fullKey = `${target.provider}:${adapter.bucketName ?? ""}:${target.connectionId ?? ""}|${obj.storageKey}`;
        physicalByKey.set(fullKey, obj.sizeBytes);
        allPhysicalKeys.push({ fullKey, sizeBytes: obj.sizeBytes });
      }
      if (targetKey.includes("::") && adapter.bucketName) {
        for (const obj of objs) {
          physicalByKey.set(
            `${target.provider}:${adapter.bucketName}:${target.connectionId ?? ""}|${obj.storageKey}`,
            obj.sizeBytes,
          );
        }
      }
    } catch {
      // Unavailable old provider is surfaced via missingFiles cleanly without crashing.
    }
  }

  let referencedAssetIds = new Set<string>();
  if (opts.isLocal) {
    const campaigns = await createLocalCampaignsStore(opts.metaRootOverride).list({
      scope: "all",
      timeZone: "Asia/Jakarta",
    });
    referencedAssetIds = new Set(
      campaigns
        .map((c) => c.imageAssetId)
        .filter((id): id is string => Boolean(id)),
    );
  } else if (getSupabaseSecretKey()) {
    const db = createSupabaseAdminClient();
    const { data, error } = await db
      .from("webpushr_campaigns")
      .select("image_asset_id")
      .eq("workspace_id", WORKSPACE_ID)
      .not("image_asset_id", "is", null);
    if (error) {
      throw new WebpushrAssetError(
        "Could not verify campaign references during reconciliation.",
        503,
        "storage_error",
      );
    }
    referencedAssetIds = new Set(
      ((data ?? []) as { image_asset_id: string }[]).map((r) => r.image_asset_id),
    );
  }

  const metadataKeys = new Set<string>();
  const missingFiles: StorageReconciliationReport["missingFiles"] = [];
  const sizeMismatches: StorageReconciliationReport["sizeMismatches"] = [];
  const unreferencedAssets: StorageReconciliationReport["unreferencedAssets"] = [];
  const incompleteDeletions: StorageReconciliationReport["incompleteDeletions"] = [];

  for (const record of records) {
    const fullKey = `${record.storageProvider}:${record.storageBucket ?? ""}:${record.storageConnectionId ?? ""}|${record.storageKey}`;
    metadataKeys.add(fullKey);
    const actualSize = physicalByKey.get(fullKey);
    if (actualSize === undefined) {
      missingFiles.push({
        id: record.id,
        fileName: record.originalFilename,
        sizeBytes: record.sizeBytes,
      });
    } else if (actualSize !== record.sizeBytes) {
      sizeMismatches.push({
        id: record.id,
        fileName: record.originalFilename,
        metadataBytes: record.sizeBytes,
        actualBytes: actualSize,
      });
    }
    if (!referencedAssetIds.has(record.id)) {
      unreferencedAssets.push({
        id: record.id,
        fileName: record.originalFilename,
        sizeBytes: record.sizeBytes,
      });
    }
    if (record.deletionState === "deleting" || record.deletionState === "failed") {
      incompleteDeletions.push({
        id: record.id,
        fileName: record.originalFilename,
        deletionState: record.deletionState,
        deletionError: record.deletionError,
      });
    }
  }

  const untracked = allPhysicalKeys.filter((f) => !metadataKeys.has(f.fullKey));
  return {
    checkedAt: new Date().toISOString(),
    missingFiles,
    untrackedFilesCount: untracked.length,
    untrackedFilesBytes: untracked.reduce((acc, f) => acc + f.sizeBytes, 0),
    sizeMismatches,
    unreferencedAssets,
    incompleteDeletions,
  };
}
