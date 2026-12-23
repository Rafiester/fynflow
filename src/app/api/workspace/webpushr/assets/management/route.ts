import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { AllowedRetentionDays } from "@/features/webpushr/storage/storage-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { resolveAssetAccess } from "@/services/webpushr/assets/access";
import {
  executeAssetCleanup,
  loadManagedAssetsOverview,
  previewAssetCleanup,
} from "@/services/webpushr/assets/cleanup";
import { publicWebpushrAssetError } from "@/services/webpushr/assets/errors";
import { runStorageReconciliation } from "@/services/webpushr/assets/reconciliation";
import {
  getProviderAvailability,
  getStorageAdapter,
} from "@/services/webpushr/assets/providers";
import {
  computeRetainedSourceSummary,
  listStorageMigrations,
} from "@/services/webpushr/assets/migration";
import {
  createLocalAssetMetadataStore,
  listHostedActiveAssets,
} from "@/services/webpushr/assets/metadata";
import {
  checkStorageAndSchedulerHealth,
  listCleanupHistory,
  recordStorageHealthCheckResult,
  saveActiveStorageProvider,
  saveAssetRetentionSettings,
} from "@/services/webpushr/assets/settings";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

const retentionSettingsSchema = z
  .object({
    cleanupEnabled: z.boolean(),
    imageRetentionDays: z
      .union([
        z.literal(7),
        z.literal(14),
        z.literal(30),
        z.literal(60),
        z.literal(90),
        z.null(),
      ]),
    orphanRetentionDays: z.number().int().min(1).max(90).default(7),
    cleanupTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM format.")
      .default("02:00"),
  })
  .strict();

const cleanupScopeSchema = z.enum(["all", "expired", "orphan", "selected"]);

const managementActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("preview_cleanup"),
      scope: cleanupScopeSchema,
      assetIds: z.array(z.string().uuid()).max(200).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("execute_cleanup"),
      scope: cleanupScopeSchema,
      assetIds: z.array(z.string().uuid()).max(200).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("reconcile_storage"),
    })
    .strict(),
  z
    .object({
      action: z.literal("test_storage"),
      provider: z.enum(["filesystem", "supabase", "object_storage"]).optional(),
      storageConnectionId: z.string().uuid().nullable().optional(),
      verifyWrite: z.boolean().optional().default(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("save_provider"),
      provider: z.enum(["filesystem", "supabase", "object_storage"]),
      storageConnectionId: z.string().uuid().nullable().optional(),
    })
    .strict(),
]);

function checkAdminOrigin(request: NextRequest, isLocal: boolean) {
  if (!isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  try {
    const opts = { isLocal: access.isLocal };
    const [{ assets, overview, settings }, history] = await Promise.all([
      loadManagedAssetsOverview(opts),
      listCleanupHistory(opts),
    ]);
    const health = await checkStorageAndSchedulerHealth(settings, opts);
    const providers = getProviderAvailability(opts);
    const [{ activeMigration, migrations }, rawAssets] = await Promise.all([
      listStorageMigrations(opts).catch(() => ({ activeMigration: null, migrations: [] })),
      (opts.isLocal
        ? createLocalAssetMetadataStore().listActive()
        : listHostedActiveAssets()
      ).catch(() => []),
    ]);
    const retainedCopies = await computeRetainedSourceSummary(rawAssets, opts).catch(() => undefined);
    return jsonResponse({
      overview: { ...overview, ...(retainedCopies ? { retainedCopies } : {}) },
      assets,
      settings,
      health,
      history,
      providers,
      activeMigration,
      migrations,
      ...(retainedCopies ? { retainedCopies } : {}),
    });
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function PUT(request: NextRequest) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }
  const csrf = checkAdminOrigin(request, access.isLocal);
  if (csrf) return csrf;

  const parsed = retentionSettingsSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid retention settings.",
        code: "validation_error",
      },
      400,
    );
  }

  try {
    const opts = { isLocal: access.isLocal };
    const settings = await saveAssetRetentionSettings(
      {
        cleanupEnabled: parsed.data.cleanupEnabled,
        imageRetentionDays: parsed.data.imageRetentionDays as AllowedRetentionDays,
        orphanRetentionDays: parsed.data.orphanRetentionDays,
        cleanupTime: parsed.data.cleanupTime,
      },
      access.isLocal ? null : access.userId,
      opts,
    );
    const health = await checkStorageAndSchedulerHealth(settings, opts);
    return jsonResponse({ settings, health });
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }
  const csrf = checkAdminOrigin(request, access.isLocal);
  if (csrf) return csrf;

  const parsed = managementActionSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid storage action.",
        code: "validation_error",
      },
      400,
    );
  }

  const opts = { isLocal: access.isLocal };
  try {
    switch (parsed.data.action) {
      case "preview_cleanup": {
        const preview = await previewAssetCleanup(
          { scope: parsed.data.scope, assetIds: parsed.data.assetIds },
          opts,
        );
        return jsonResponse({ preview });
      }
      case "execute_cleanup": {
        const result = await executeAssetCleanup(
          {
            scope: parsed.data.scope,
            assetIds: parsed.data.assetIds,
            trigger: "manual",
            actorUserId: access.isLocal ? null : access.userId,
          },
          opts,
        );
        return jsonResponse({ result });
      }
      case "reconcile_storage": {
        const report = await runStorageReconciliation(opts);
        return jsonResponse({ report });
      }
      case "test_storage": {
        const currentSettings = (await loadManagedAssetsOverview(opts)).settings;
        const targetProvider = parsed.data.provider ?? currentSettings.storageProvider;
        const targetConnId =
          parsed.data.storageConnectionId !== undefined
            ? parsed.data.storageConnectionId
            : currentSettings.storageConnectionId ?? null;
        const adapter = getStorageAdapter(targetProvider, {
          ...opts,
          storageConnectionId: targetConnId,
        });
        const check = await adapter.checkHealth({
          verifyWrite: parsed.data.verifyWrite,
        });
        await recordStorageHealthCheckResult(check, opts).catch(() => undefined);
        return jsonResponse({ check });
      }
      case "save_provider": {
        const requestedProvider = parsed.data.provider;
        const requestedConnectionId =
          requestedProvider === "object_storage"
            ? (parsed.data.storageConnectionId ?? null)
            : null;
        if (requestedProvider === "object_storage" && !requestedConnectionId) {
          return jsonResponse(
            {
              error: "Select an Object Storage connection before saving.",
              code: "validation_error",
            },
            400,
          );
        }
        const providers = getProviderAvailability(opts);
        const target = providers.find((p) => p.provider === requestedProvider);
        if (!target || !target.available) {
          return jsonResponse(
            {
              error:
                target?.reason ??
                "The selected storage provider is not available in this environment.",
              code: "configuration_required",
            },
            503,
          );
        }
        const settings = await saveActiveStorageProvider(
          requestedProvider,
          access.isLocal ? null : access.userId,
          opts,
          requestedConnectionId,
        );
        const health = await checkStorageAndSchedulerHealth(settings, opts);
        return jsonResponse({ settings, health, providers });
      }
    }
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
