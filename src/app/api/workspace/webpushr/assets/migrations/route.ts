import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { resolveAssetAccess } from "@/services/webpushr/assets/access";
import { publicWebpushrAssetError } from "@/services/webpushr/assets/errors";
import {
  computeRetainedSourceSummary,
  controlStorageMigration,
  executeRetainedSourceCleanup,
  getStorageMigrationDetail,
  listStorageMigrations,
  preflightStorageMigration,
  previewRetainedSourceCleanup,
  processStorageMigrationStep,
  startStorageMigration,
  startStorageRollback,
} from "@/services/webpushr/assets/migration";
import {
  createLocalAssetMetadataStore,
  listHostedActiveAssets,
} from "@/services/webpushr/assets/metadata";
import { saveActiveStorageProvider } from "@/services/webpushr/assets/settings";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

const endpointRefSchema = z
  .object({
    provider: z.enum(["filesystem", "supabase", "object_storage"]),
    bucket: z.string().trim().max(128).nullable().optional(),
    connectionId: z.string().uuid().nullable().optional(),
  })
  .strict();

const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("preflight"),
      destination: endpointRefSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("start"),
      destination: endpointRefSchema,
      switchDefault: z.boolean().optional().default(true),
      retentionDays: z.number().int().min(1).max(90).optional().default(7),
      confirmMigration: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("step"),
      migrationId: z.string().uuid(),
      maxItems: z.number().int().min(1).max(10).optional().default(5),
    })
    .strict(),
  z
    .object({
      action: z.literal("pause"),
      migrationId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("resume"),
      migrationId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("retry_failed"),
      migrationId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("stop"),
      migrationId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("rollback"),
      migrationId: z.string().uuid(),
      confirmRollback: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("preview_source_cleanup"),
    })
    .strict(),
  z
    .object({
      action: z.literal("cleanup_sources"),
      confirmCleanup: z.literal(true),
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
    return jsonResponse({ error: "Only administrators can view storage migrations." }, 403);
  }

  const opts = { isLocal: access.isLocal };
  const id = request.nextUrl.searchParams.get("id");
  try {
    if (id) {
      if (!z.string().uuid().safeParse(id).success) {
        return jsonResponse({ error: "Invalid migration ID." }, 400);
      }
      const detail = await getStorageMigrationDetail(id, opts);
      return jsonResponse(detail);
    }
    const [{ activeMigration, migrations }, assets] = await Promise.all([
      listStorageMigrations(opts),
      opts.isLocal
        ? createLocalAssetMetadataStore().listActive()
        : listHostedActiveAssets(),
    ]);
    const retainedCopies = await computeRetainedSourceSummary(assets, opts);
    return jsonResponse({ activeMigration, migrations, retainedCopies });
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
    return jsonResponse({ error: "Only administrators can manage storage migrations." }, 403);
  }
  const csrf = checkAdminOrigin(request, access.isLocal);
  if (csrf) return csrf;

  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid storage migration request.",
        code: "validation_error",
      },
      400,
    );
  }

  const opts = { isLocal: access.isLocal };
  const actorUserId = access.isLocal ? null : access.userId;

  try {
    switch (parsed.data.action) {
      case "preflight": {
        const dst = parsed.data.destination;
        if (dst.provider === "object_storage" && !dst.connectionId) {
          return jsonResponse({ error: "Select an Object Storage connection." }, 400);
        }
        const preflight = await preflightStorageMigration(
          {
            provider: dst.provider,
            bucket: dst.bucket ?? null,
            connectionId: dst.provider === "object_storage" ? (dst.connectionId ?? null) : null,
          },
          opts,
        );
        return jsonResponse({ preflight });
      }
      case "start": {
        const dst = parsed.data.destination;
        if (dst.provider === "object_storage" && !dst.connectionId) {
          return jsonResponse({ error: "Select an Object Storage connection." }, 400);
        }
        const destRef = {
          provider: dst.provider,
          bucket: dst.bucket ?? null,
          connectionId: dst.provider === "object_storage" ? (dst.connectionId ?? null) : null,
        };
        const batch = await startStorageMigration(
          {
            destination: destRef,
            actorUserId,
            retentionDays: parsed.data.retentionDays,
          },
          opts,
        );
        if (parsed.data.switchDefault) {
          await saveActiveStorageProvider(
            destRef.provider,
            actorUserId,
            opts,
            destRef.connectionId,
          );
        }
        return jsonResponse({ batch }, 201);
      }
      case "step": {
        const result = await processStorageMigrationStep(
          parsed.data.migrationId,
          { maxItems: parsed.data.maxItems },
          opts,
        );
        return jsonResponse(result);
      }
      case "pause":
      case "resume":
      case "retry_failed":
      case "stop": {
        const batch = await controlStorageMigration(
          parsed.data.migrationId,
          parsed.data.action,
          opts,
        );
        return jsonResponse({ batch });
      }
      case "rollback": {
        const batch = await startStorageRollback(
          parsed.data.migrationId,
          actorUserId,
          opts,
        );
        return jsonResponse({ batch }, 201);
      }
      case "preview_source_cleanup": {
        const preview = await previewRetainedSourceCleanup(opts);
        return jsonResponse({ preview });
      }
      case "cleanup_sources": {
        const result = await executeRetainedSourceCleanup(opts);
        return jsonResponse({ result });
      }
    }
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
