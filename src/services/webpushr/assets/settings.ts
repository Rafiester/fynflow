import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AllowedRetentionDays,
  AssetRetentionSettings,
  CleanupRunRecord,
  CleanupRunStatus,
  CleanupTrigger,
  StorageHealthStatus,
  StorageProvider,
  StorageProviderCheckResult,
} from "@/features/webpushr/storage/storage-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";
import { WebpushrAssetError } from "./errors";
import {
  getStorageAdapter,
  resolveEnvDefaultStorageProvider,
} from "./providers";
import {
  readConfiguredRetentionDays,
  WORKSPACE_ID,
} from "./validation";

const MAX_HISTORY_RECORDS = 20;
const ALLOWED_RETENTION_SET = new Set<number>([7, 14, 30, 60, 90]);

function defaultRetentionDaysFromEnv(): AllowedRetentionDays {
  const days = readConfiguredRetentionDays();
  return ALLOWED_RETENTION_SET.has(days) ? (days as AllowedRetentionDays) : 30;
}

export function defaultAssetRetentionSettings(isLocal = false): AssetRetentionSettings {
  return {
    storageProvider: resolveEnvDefaultStorageProvider(isLocal),
    storageConnectionId: null,
    cleanupEnabled: false,
    imageRetentionDays: defaultRetentionDaysFromEnv(),
    orphanRetentionDays: 7,
    cleanupSchedule: "daily",
    cleanupTime: "02:00",
    cleanupTimezone: "Asia/Jakarta",
    lastCleanupAt: null,
    lastCleanupStatus: null,
    lastCleanupError: null,
    lastStorageCheckAt: null,
    lastStorageCheckStatus: null,
    lastStorageCheckError: null,
    updatedAt: new Date(0).toISOString(),
  };
}

function localSettingsPath(metaRoot = dataDirectory()): string {
  return path.join(metaRoot, "webpushr-campaigns", "v1", "asset-settings.json");
}

function localRunsPath(metaRoot = dataDirectory()): string {
  return path.join(metaRoot, "webpushr-campaigns", "v1", "cleanup-runs.json");
}

async function readJsonOrDefault<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw new WebpushrAssetError(
      "Could not read local cleanup configuration.",
      500,
      "storage_error",
    );
  }
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new WebpushrAssetError(
      "Asset cleanup settings require server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

export interface SettingsRuntimeOptions {
  isLocal: boolean;
  assetRootOverride?: string;
  metaRootOverride?: string;
  supabaseClientOverride?: SupabaseClient;
}

export async function getAssetRetentionSettings(
  opts: SettingsRuntimeOptions,
): Promise<AssetRetentionSettings> {
  const defaults = defaultAssetRetentionSettings(opts.isLocal);
  if (opts.isLocal) {
    const stored = await readJsonOrDefault<Partial<AssetRetentionSettings>>(
      localSettingsPath(opts.metaRootOverride),
      {},
    );
    return {
      ...defaults,
      ...stored,
      storageProvider:
        stored.storageProvider === "supabase" ||
        stored.storageProvider === "filesystem" ||
        stored.storageProvider === "object_storage"
          ? stored.storageProvider
          : defaults.storageProvider,
      storageConnectionId:
        typeof stored.storageConnectionId === "string"
          ? stored.storageConnectionId
          : null,
    };
  }

  const db = requireDb();
  const { data, error } = await db
    .from("webpushr_asset_settings")
    .select(
      "storage_provider,storage_connection_id,cleanup_enabled,image_retention_days,orphan_retention_days,cleanup_schedule,cleanup_time,cleanup_timezone,last_cleanup_at,last_cleanup_status,last_cleanup_error,last_storage_check_at,last_storage_check_status,last_storage_check_error,updated_at",
    )
    .eq("workspace_id", WORKSPACE_ID)
    .maybeSingle();
  if (error) return defaults;
  if (!data) return defaults;
  return {
    storageProvider:
      data.storage_provider === "filesystem" ||
      data.storage_provider === "supabase" ||
      data.storage_provider === "object_storage"
        ? (data.storage_provider as StorageProvider)
        : defaults.storageProvider,
    storageConnectionId: (data.storage_connection_id as string | null) ?? null,
    cleanupEnabled: Boolean(data.cleanup_enabled),
    imageRetentionDays: (data.image_retention_days ?? null) as AllowedRetentionDays,
    orphanRetentionDays: Number(data.orphan_retention_days ?? 7),
    cleanupSchedule: "daily",
    cleanupTime: String(data.cleanup_time ?? "02:00"),
    cleanupTimezone: String(data.cleanup_timezone ?? "Asia/Jakarta"),
    lastCleanupAt: (data.last_cleanup_at as string | null) ?? null,
    lastCleanupStatus: (data.last_cleanup_status as CleanupRunStatus | null) ?? null,
    lastCleanupError: (data.last_cleanup_error as string | null) ?? null,
    lastStorageCheckAt: (data.last_storage_check_at as string | null) ?? null,
    lastStorageCheckStatus:
      (data.last_storage_check_status as "verified" | "read_only" | "failed" | null) ??
      null,
    lastStorageCheckError: (data.last_storage_check_error as string | null) ?? null,
    updatedAt: String(data.updated_at ?? defaults.updatedAt),
  };
}

export async function saveActiveStorageProvider(
  provider: StorageProvider,
  actorUserId: string | null,
  opts: SettingsRuntimeOptions,
  storageConnectionId: string | null = null,
): Promise<AssetRetentionSettings> {
  const now = new Date().toISOString();
  const nextConnectionId = provider === "object_storage" ? storageConnectionId : null;
  if (opts.isLocal) {
    const file = localSettingsPath(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const current = await getAssetRetentionSettings(opts);
      const next: AssetRetentionSettings = {
        ...current,
        storageProvider: provider,
        storageConnectionId: nextConnectionId,
        updatedAt: now,
      };
      await writePrivateJson(file, next);
      return next;
    });
  }

  const db = requireDb();
  const { error } = await db.from("webpushr_asset_settings").upsert(
    {
      workspace_id: WORKSPACE_ID,
      storage_provider: provider,
      storage_connection_id: nextConnectionId,
      updated_by: actorUserId,
    },
    { onConflict: "workspace_id" },
  );
  if (error) {
    throw new WebpushrAssetError(
      "Could not save storage provider preference. Verify the Phase 3.4 migration.",
      503,
      "storage_error",
    );
  }
  return getAssetRetentionSettings(opts);
}

export async function recordStorageHealthCheckResult(
  result: StorageProviderCheckResult,
  opts: SettingsRuntimeOptions,
): Promise<void> {
  const status: "verified" | "read_only" | "failed" =
    result.readVerified && result.writeVerified
      ? "verified"
      : result.readVerified
        ? "read_only"
        : "failed";
  if (opts.isLocal) {
    const file = localSettingsPath(opts.metaRootOverride);
    await withFileLock(file, async () => {
      const current = await getAssetRetentionSettings(opts);
      await writePrivateJson(file, {
        ...current,
        lastStorageCheckAt: result.checkedAt,
        lastStorageCheckStatus: status,
        lastStorageCheckError: result.errorMessage,
        updatedAt: result.checkedAt,
      });
    });
    return;
  }
  const db = requireDb();
  await db
    .from("webpushr_asset_settings")
    .update({
      last_storage_check_at: result.checkedAt,
      last_storage_check_status: status,
      last_storage_check_error: result.errorMessage ? result.errorMessage.slice(0, 240) : null,
    })
    .eq("workspace_id", WORKSPACE_ID);
}

export async function saveAssetRetentionSettings(
  patch: {
    cleanupEnabled: boolean;
    imageRetentionDays: AllowedRetentionDays;
    orphanRetentionDays: number;
    cleanupTime: string;
  },
  actorUserId: string | null,
  opts: SettingsRuntimeOptions,
): Promise<AssetRetentionSettings> {
  const now = new Date().toISOString();
  if (opts.isLocal) {
    const file = localSettingsPath(opts.metaRootOverride);
    return withFileLock(file, async () => {
      const current = await getAssetRetentionSettings(opts);
      const next: AssetRetentionSettings = {
        ...current,
        cleanupEnabled: patch.cleanupEnabled,
        imageRetentionDays: patch.imageRetentionDays,
        orphanRetentionDays: patch.orphanRetentionDays,
        cleanupTime: patch.cleanupTime,
        updatedAt: now,
      };
      await writePrivateJson(file, next);
      return next;
    });
  }

  const db = requireDb();
  const { error } = await db.from("webpushr_asset_settings").upsert(
    {
      workspace_id: WORKSPACE_ID,
      cleanup_enabled: patch.cleanupEnabled,
      image_retention_days: patch.imageRetentionDays,
      orphan_retention_days: patch.orphanRetentionDays,
      cleanup_schedule: "daily",
      cleanup_time: patch.cleanupTime,
      cleanup_timezone: "Asia/Jakarta",
      updated_by: actorUserId,
    },
    { onConflict: "workspace_id" },
  );
  if (error) {
    throw new WebpushrAssetError(
      "Could not save retention settings. Verify the database migration and try again.",
      503,
      "storage_error",
    );
  }
  return getAssetRetentionSettings(opts);
}

export async function recordLastCleanupMeta(
  status: CleanupRunStatus,
  errorText: string | null,
  opts: SettingsRuntimeOptions,
): Promise<void> {
  const now = new Date().toISOString();
  if (opts.isLocal) {
    const file = localSettingsPath(opts.metaRootOverride);
    await withFileLock(file, async () => {
      const current = await getAssetRetentionSettings(opts);
      await writePrivateJson(file, {
        ...current,
        lastCleanupAt: status === "succeeded" || status === "partial" ? now : current.lastCleanupAt,
        lastCleanupStatus: status,
        lastCleanupError: errorText,
        updatedAt: now,
      });
    });
    return;
  }

  const db = requireDb();
  const updatePayload: Record<string, unknown> = {
    last_cleanup_status: status,
    last_cleanup_error: errorText ? errorText.slice(0, 240) : null,
  };
  if (status === "succeeded" || status === "partial") {
    updatePayload.last_cleanup_at = now;
  }
  await db
    .from("webpushr_asset_settings")
    .update(updatePayload)
    .eq("workspace_id", WORKSPACE_ID);
}

export async function listCleanupHistory(
  opts: SettingsRuntimeOptions,
): Promise<CleanupRunRecord[]> {
  if (opts.isLocal) {
    const runs = await readJsonOrDefault<CleanupRunRecord[]>(
      localRunsPath(opts.metaRootOverride),
      [],
    );
    return runs
      .slice()
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, MAX_HISTORY_RECORDS);
  }

  const db = requireDb();
  const { data, error } = await db
    .from("webpushr_asset_cleanup_runs")
    .select(
      "id,trigger,status,images_evaluated,images_deleted,protected_skipped,failed_deletions,storage_reclaimed_bytes,duration_ms,started_at,finished_at,error",
    )
    .eq("workspace_id", WORKSPACE_ID)
    .neq("status", "running")
    .order("started_at", { ascending: false })
    .limit(MAX_HISTORY_RECORDS);
  if (error) return [];
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    trigger: r.trigger as CleanupTrigger,
    status: r.status as CleanupRunStatus,
    imagesEvaluated: Number(r.images_evaluated ?? 0),
    imagesDeleted: Number(r.images_deleted ?? 0),
    protectedSkipped: Number(r.protected_skipped ?? 0),
    failedDeletions: Number(r.failed_deletions ?? 0),
    storageReclaimedBytes: Number(r.storage_reclaimed_bytes ?? 0),
    durationMs: Number(r.duration_ms ?? 0),
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string | null) ?? null,
    error: (r.error as string | null) ?? null,
  }));
}

export async function appendLocalCleanupRun(
  run: CleanupRunRecord,
  metaRoot?: string,
): Promise<void> {
  const file = localRunsPath(metaRoot);
  await withFileLock(file, async () => {
    const existing = await readJsonOrDefault<CleanupRunRecord[]>(file, []);
    const next = [run, ...existing].slice(0, MAX_HISTORY_RECORDS);
    await writePrivateJson(file, next);
  });
}

export function isCleanupSchedulerConfigured(isLocal: boolean): boolean {
  if (isLocal) return false;
  const secret = process.env.WEBPUSHR_CLEANUP_CRON_SECRET?.trim() ?? "";
  return secret.length >= 16;
}

export function computeNextDailyCleanupUtc(
  cleanupTime: string,
  now = new Date(),
): string | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(cleanupTime);
  if (!match) return null;
  const wibHour = Number(match[1]);
  const wibMinute = Number(match[2]);
  // Asia/Jakarta is fixed UTC+7 (no DST).
  const utcHour = (wibHour - 7 + 24) % 24;
  const candidate = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      utcHour,
      wibMinute,
      0,
      0,
    ),
  );
  if (candidate.getTime() <= now.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate.toISOString();
}

export async function checkStorageAndSchedulerHealth(
  settings: AssetRetentionSettings,
  opts: SettingsRuntimeOptions,
): Promise<StorageHealthStatus> {
  let storageConfigured = false;
  let storageAccessible = false;
  let storageWritable = false;
  let errorMessage: string | null = null;

  try {
    const adapter = getStorageAdapter(settings.storageProvider, {
      isLocal: opts.isLocal,
      storageConnectionId: settings.storageConnectionId ?? null,
      assetRootOverride: opts.assetRootOverride,
      metaRootOverride: opts.metaRootOverride,
      supabaseClientOverride: opts.supabaseClientOverride,
    });
    const probe = await adapter.checkHealth({ verifyWrite: false });
    storageConfigured = probe.configured;
    storageAccessible = probe.readVerified;
    storageWritable = probe.writeVerified;
    errorMessage = probe.errorMessage;
  } catch (err) {
    errorMessage =
      err instanceof WebpushrAssetError
        ? err.message
        : "Asset storage configuration is unavailable.";
  }

  const schedulerConfigured = isCleanupSchedulerConfigured(opts.isLocal);
  const nextScheduledCleanupAt =
    schedulerConfigured && settings.cleanupEnabled
      ? computeNextDailyCleanupUtc(settings.cleanupTime)
      : null;

  return {
    storageConfigured,
    storageAccessible,
    storageWritable,
    automaticCleanupEnabled: settings.cleanupEnabled,
    schedulerConfigured,
    nextScheduledCleanupAt,
    lastSuccessfulCleanupAt: settings.lastCleanupAt,
    lastCleanupError: settings.lastCleanupError,
    errorMessage,
  };
}
