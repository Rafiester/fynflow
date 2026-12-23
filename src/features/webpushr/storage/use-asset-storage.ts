"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import type {
  AllowedRetentionDays,
  AssetManagementResponse,
  CleanupExecuteResult,
  CleanupPreviewResult,
  CleanupScope,
  RetainedSourceCleanupPreview,
  RetainedSourceCleanupResult,
  StorageEndpointRef,
  StorageMigrationItemView,
  StorageMigrationPreflight,
  StorageMigrationSummary,
  StorageProvider,
  StorageProviderCheckResult,
  StorageReconciliationReport,
} from "./storage-model";

const ENDPOINT = "/api/workspace/webpushr/assets/management";
const MIGRATIONS_ENDPOINT = "/api/workspace/webpushr/assets/migrations";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not complete storage request. Please try again.",
    );
  }
  return body as T;
}

export function useAssetStorageManagement(enabled: boolean, local = false) {
  const { user, supabaseConfigured } = useAuthSession();
  const queryClient = useQueryClient();
  const canQuery = enabled && (local || (supabaseConfigured && Boolean(user)));
  const identity = local ? "local" : user?.id;
  const queryKey = ["webpushr-asset-storage", identity];

  const query = useQuery({
    queryKey,
    enabled: canQuery,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      readJson<AssetManagementResponse>(
        await fetch(ENDPOINT, { signal, cache: "no-store" }),
      ),
  });

  const [busy, setBusy] = useState<string | null>(null);

  async function saveSettings(input: {
    cleanupEnabled: boolean;
    imageRetentionDays: AllowedRetentionDays;
    orphanRetentionDays: number;
    cleanupTime: string;
  }) {
    setBusy("save_settings");
    try {
      await readJson(
        await fetch(ENDPOINT, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not save settings.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function previewCleanup(scope: CleanupScope, assetIds?: string[]) {
    setBusy("preview_cleanup");
    try {
      const data = await readJson<{ preview: CleanupPreviewResult }>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "preview_cleanup",
            scope,
            ...(assetIds && assetIds.length > 0 ? { assetIds } : {}),
          }),
        }),
      );
      return { ok: true as const, preview: data.preview };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not preview cleanup.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function executeCleanup(scope: CleanupScope, assetIds?: string[]) {
    setBusy("execute_cleanup");
    try {
      const data = await readJson<{ result: CleanupExecuteResult }>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "execute_cleanup",
            scope,
            ...(assetIds && assetIds.length > 0 ? { assetIds } : {}),
          }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const, result: data.result };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not execute cleanup.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function reconcileStorage() {
    setBusy("reconcile_storage");
    try {
      const data = await readJson<{ report: StorageReconciliationReport }>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reconcile_storage" }),
        }),
      );
      return { ok: true as const, report: data.report };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not inspect storage.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function testStorage(
    provider?: StorageProvider,
    verifyWrite = true,
    storageConnectionId?: string | null,
  ) {
    setBusy("test_storage");
    try {
      const data = await readJson<{ check: StorageProviderCheckResult }>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "test_storage",
            ...(provider ? { provider } : {}),
            ...(storageConnectionId !== undefined ? { storageConnectionId } : {}),
            verifyWrite,
          }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const, check: data.check };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not test storage provider.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function saveProvider(
    provider: StorageProvider,
    storageConnectionId?: string | null,
  ) {
    setBusy("save_provider");
    try {
      await readJson(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "save_provider",
            provider,
            ...(storageConnectionId !== undefined ? { storageConnectionId } : {}),
          }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not update storage provider.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function preflightMigration(destination: StorageEndpointRef) {
    setBusy("preflight_migration");
    try {
      const data = await readJson<{ preflight: StorageMigrationPreflight }>(
        await fetch(MIGRATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "preflight", destination }),
        }),
      );
      return { ok: true as const, preflight: data.preflight };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not inspect migration target.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function startMigration(input: {
    destination: StorageEndpointRef;
    switchDefault?: boolean;
    retentionDays?: number;
  }) {
    setBusy("start_migration");
    try {
      const data = await readJson<{ batch: StorageMigrationSummary }>(
        await fetch(MIGRATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "start",
            destination: input.destination,
            switchDefault: input.switchDefault ?? true,
            retentionDays: input.retentionDays ?? 7,
            confirmMigration: true,
          }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const, batch: data.batch };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not start asset migration.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function stepMigration(migrationId: string, maxItems = 5) {
    const data = await readJson<{
      batch: StorageMigrationSummary;
      processedCount: number;
      items: StorageMigrationItemView[];
    }>(
      await fetch(MIGRATIONS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "step", migrationId, maxItems }),
      }),
    );
    await queryClient.invalidateQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey: ["object-storage"] });
    return data;
  }

  async function controlMigration(
    migrationId: string,
    action: "pause" | "resume" | "retry_failed" | "stop",
  ) {
    setBusy(action);
    try {
      const data = await readJson<{ batch: StorageMigrationSummary }>(
        await fetch(MIGRATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, migrationId }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const, batch: data.batch };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not update migration state.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function getMigrationDetail(migrationId: string) {
    return readJson<{
      batch: StorageMigrationSummary;
      items: StorageMigrationItemView[];
    }>(
      await fetch(`${MIGRATIONS_ENDPOINT}?id=${encodeURIComponent(migrationId)}`, {
        cache: "no-store",
      }),
    );
  }

  async function rollbackMigration(migrationId: string) {
    setBusy("rollback");
    try {
      const data = await readJson<{ batch: StorageMigrationSummary }>(
        await fetch(MIGRATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "rollback",
            migrationId,
            confirmRollback: true,
          }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: ["object-storage"] });
      return { ok: true as const, batch: data.batch };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not start rollback.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function previewSourceCleanup() {
    setBusy("preview_source_cleanup");
    try {
      const data = await readJson<{ preview: RetainedSourceCleanupPreview }>(
        await fetch(MIGRATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "preview_source_cleanup" }),
        }),
      );
      return { ok: true as const, preview: data.preview };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not preview source cleanup.",
      };
    } finally {
      setBusy(null);
    }
  }

  async function cleanupSources() {
    setBusy("cleanup_sources");
    try {
      const data = await readJson<{ result: RetainedSourceCleanupResult }>(
        await fetch(MIGRATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "cleanup_sources", confirmCleanup: true }),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: ["object-storage"] });
      return { ok: true as const, result: data.result };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Could not clean up retained sources.",
      };
    } finally {
      setBusy(null);
    }
  }

  return {
    query,
    busy,
    saveSettings,
    previewCleanup,
    executeCleanup,
    reconcileStorage,
    testStorage,
    saveProvider,
    preflightMigration,
    startMigration,
    stepMigration,
    controlMigration,
    getMigrationDetail,
    rollbackMigration,
    previewSourceCleanup,
    cleanupSources,
  };
}
