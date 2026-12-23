import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  objectStorageConfigSchema,
  objectStorageCredentialsSchema,
  type ObjectStorageConnectionSummary,
  type ObjectStorageUsageInfo,
} from "@/features/object-storage/model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  createS3CompatibleClient,
  ObjectStorageError,
} from "@/services/object-storage/client";
import { isObjectStorageEncryptionConfigured } from "@/services/object-storage/credentials";
import { validateObjectStorageEndpoint } from "@/services/object-storage/endpoint-security";
import { allowsLocalObjectStorage } from "@/services/object-storage/local-access";
import {
  createConnectionRecord,
  decryptStoredConnectionCredentials,
  deleteConnectionRecord,
  getRawConnectionById,
  listRawConnections,
  replaceConnectionCredentialsRecord,
  toSafeConnectionSummary,
  updateConnectionMetadata,
} from "@/services/object-storage/store";
import { loadManagedAssetsOverview } from "@/services/webpushr/assets/cleanup";
import { getAssetRetentionSettings } from "@/services/webpushr/assets/settings";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("test_draft"),
      config: objectStorageConfigSchema,
      credentials: objectStorageCredentialsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("create"),
      config: objectStorageConfigSchema,
      credentials: objectStorageCredentialsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("update"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      config: objectStorageConfigSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("replace_credentials"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      credentials: objectStorageCredentialsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("test"),
      id: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("disconnect"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("enable"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("delete"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
    })
    .strict(),
]);

function checkCsrfOrigin(request: NextRequest, isLocal: boolean) {
  if (!isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }
  return null;
}

async function resolveAccess(request: NextRequest) {
  const isLocal = allowsLocalObjectStorage(request.headers);
  if (isLocal) {
    return { isLocal: true as const, userId: null, role: "administrator" as const, denied: null };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return {
      isLocal: false as const,
      userId: null,
      role: null,
      denied: jsonResponse({ error: auth.error }, auth.status),
    };
  }
  if (auth.user.status !== "active") {
    return {
      isLocal: false as const,
      userId: null,
      role: null,
      denied: jsonResponse({ error: "An active account is required." }, 403),
    };
  }
  return {
    isLocal: false as const,
    userId: auth.user.id,
    role: auth.user.role,
    denied: null,
  };
}

function safeError(err: unknown): { status: number; message: string; code: string } {
  if (err instanceof ObjectStorageError) {
    return { status: err.status, message: err.message, code: err.code };
  }
  return {
    status: 500,
    message: "Could not complete the Object Storage operation.",
    code: "storage_error",
  };
}

async function buildSafeSummaries(isLocal: boolean): Promise<{
  connections: ObjectStorageConnectionSummary[];
  activeWebpushrConnectionId: string | null;
}> {
  const [records, webpushrSettings] = await Promise.all([
    listRawConnections({ isLocal }),
    getAssetRetentionSettings({ isLocal }).catch(() => null),
  ]);

  const activeWebpushrConnectionId =
    webpushrSettings?.storageProvider === "object_storage"
      ? (webpushrSettings.storageConnectionId ?? null)
      : null;

  const usageByConn = new Map<string, ObjectStorageUsageInfo>();
  try {
    const { assets } = await loadManagedAssetsOverview({ isLocal });
    for (const a of assets) {
      if (a.storageProvider === "object_storage" && a.storageConnectionId) {
        const entry = usageByConn.get(a.storageConnectionId) ?? {
          referencedAssets: 0,
          protectedAssets: 0,
          managedBytes: 0,
          usedBy: [],
        };
        entry.referencedAssets += 1;
        entry.managedBytes += a.sizeBytes;
        if (
          a.lifecycleStatus === "protected" ||
          a.lifecycleStatus === "available" ||
          a.lifecycleStatus === "migrating"
        ) {
          entry.protectedAssets += 1;
        }
        if (!entry.usedBy.includes("Webpushr Campaigns")) {
          entry.usedBy.push("Webpushr Campaigns");
        }
        usageByConn.set(a.storageConnectionId, entry);
      }
      if (a.retainedSource?.provider === "object_storage" && a.retainedSource.connectionId) {
        const retainedEntry = usageByConn.get(a.retainedSource.connectionId) ?? {
          referencedAssets: 0,
          protectedAssets: 0,
          managedBytes: 0,
          usedBy: [],
        };
        retainedEntry.referencedAssets += 1;
        retainedEntry.protectedAssets += 1;
        if (!retainedEntry.usedBy.includes("Migration Recovery Copies")) {
          retainedEntry.usedBy.push("Migration Recovery Copies");
        }
        usageByConn.set(a.retainedSource.connectionId, retainedEntry);
      }
    }
  } catch {
    // Missing Webpushr metadata tables must not break listing Object Storage connections.
  }

  const emptyUsage: ObjectStorageUsageInfo = {
    referencedAssets: 0,
    protectedAssets: 0,
    managedBytes: 0,
    usedBy: [],
  };

  return {
    connections: records.map((r) =>
      toSafeConnectionSummary(
        r,
        usageByConn.get(r.id) ?? emptyUsage,
        r.id === activeWebpushrConnectionId,
      ),
    ),
    activeWebpushrConnectionId,
  };
}

export async function GET(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  const baseMeta = {
    encryptionConfigured: isObjectStorageEncryptionConfigured(),
    signingConfigured: true,
    canConfigure: canConfigureIntegrations(access.role),
  };

  try {
    const { connections, activeWebpushrConnectionId } = await buildSafeSummaries(
      access.isLocal,
    );
    return jsonResponse({
      connections,
      activeWebpushrConnectionId,
      ...baseMeta,
      databaseReady: true,
      setupErrorCode: null,
      setupError: null,
    });
  } catch (err) {
    const safe = safeError(err);
    if (safe.code === "migration_required" || safe.code === "configuration_required") {
      return jsonResponse({
        connections: [],
        activeWebpushrConnectionId: null,
        ...baseMeta,
        databaseReady: false,
        setupErrorCode: safe.code,
        setupError: safe.message,
      });
    }
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Only administrators can manage storage connections." }, 403);
  }
  const csrf = checkCsrfOrigin(request, access.isLocal);
  if (csrf) return csrf;

  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid Object Storage request.",
        code: "validation_error",
      },
      400,
    );
  }

  const storeOpts = { isLocal: access.isLocal };
  const payload = parsed.data;

  try {
    switch (payload.action) {
      case "test_draft": {
        const ep = await validateObjectStorageEndpoint(payload.config.endpoint, {
          provider: payload.config.provider,
          isLocal: access.isLocal,
          resolveDns: true,
        });
        if (!ep.ok || !ep.normalizedOrigin) {
          const isDns = ep.errorCode === "dns_error";
          return jsonResponse({
            result: {
              ok: false,
              status: isDns ? "unavailable" : "verification_failed",
              stages: {
                connection: false,
                authentication: false,
                bucketAccess: false,
                read: false,
                write: false,
                delete: false,
              },
              failedStage: "connection",
              diagnostics: {
                category: isDns ? "network" : "endpoint_config",
                stage: "endpoint_validation",
                networkErrorCode: ep.networkErrorCode ?? null,
              },
              message: ep.error ?? "Invalid endpoint.",
              errorCode: ep.errorCode ?? "invalid_endpoint",
              checkedAt: new Date().toISOString(),
            },
          });
        }
        const client = createS3CompatibleClient(
          {
            provider: payload.config.provider,
            endpoint: ep.normalizedOrigin,
            region: payload.config.region,
            bucket: payload.config.bucket,
            forcePathStyle: payload.config.forcePathStyle,
            credentials: payload.credentials,
          },
          { isLocal: access.isLocal, resolveDns: true },
        );
        const result = await client.testConnection();
        return jsonResponse({ result });
      }

      case "create": {
        const ep = await validateObjectStorageEndpoint(payload.config.endpoint, {
          provider: payload.config.provider,
          isLocal: access.isLocal,
          resolveDns: false,
        });
        if (!ep.ok || !ep.normalizedOrigin) {
          return jsonResponse(
            { error: ep.error ?? "Invalid endpoint.", code: ep.errorCode ?? "invalid_endpoint" },
            400,
          );
        }
        const client = createS3CompatibleClient(
          {
            provider: payload.config.provider,
            endpoint: ep.normalizedOrigin,
            region: payload.config.region,
            bucket: payload.config.bucket,
            forcePathStyle: payload.config.forcePathStyle,
            credentials: payload.credentials,
          },
          { isLocal: access.isLocal, resolveDns: true },
        );
        const probe = await client.testConnection();
        const created = await createConnectionRecord(
          {
            ...payload.config,
            endpoint: ep.normalizedOrigin,
            credentials: payload.credentials,
            actorUserId: access.userId,
            initialStatus: probe.ok ? "connected" : probe.signingUnavailable ? "not_configured" : probe.status,
            lastVerifiedAt: probe.ok ? probe.checkedAt : null,
            lastErrorCode: probe.ok ? null : probe.errorCode,
          },
          storeOpts,
        );
        const { connections } = await buildSafeSummaries(access.isLocal);
        const summary = connections.find((c) => c.id === created.id) ?? null;
        return jsonResponse({ connection: summary, testResult: probe }, 201);
      }

      case "update": {
        const ep = await validateObjectStorageEndpoint(payload.config.endpoint, {
          provider: payload.config.provider,
          isLocal: access.isLocal,
          resolveDns: false,
        });
        if (!ep.ok || !ep.normalizedOrigin) {
          return jsonResponse(
            { error: ep.error ?? "Invalid endpoint.", code: ep.errorCode ?? "invalid_endpoint" },
            400,
          );
        }
        const { connections } = await buildSafeSummaries(access.isLocal);
        const currentSummary = connections.find((c) => c.id === payload.id);
        await updateConnectionMetadata(
          payload.id,
          payload.revision,
          { ...payload.config, endpoint: ep.normalizedOrigin },
          {
            actorUserId: access.userId,
            hasReferencedAssets: Boolean(currentSummary && currentSummary.usage.referencedAssets > 0),
          },
          storeOpts,
        );
        const next = await buildSafeSummaries(access.isLocal);
        return jsonResponse({
          connection: next.connections.find((c) => c.id === payload.id) ?? null,
        });
      }

      case "replace_credentials": {
        const existing = await getRawConnectionById(payload.id, storeOpts);
        if (!existing) {
          return jsonResponse({ error: "Storage connection not found." }, 404);
        }
        const client = createS3CompatibleClient(
          {
            provider: existing.provider,
            endpoint: existing.endpoint,
            region: existing.region,
            bucket: existing.bucket,
            forcePathStyle: existing.forcePathStyle,
            credentials: payload.credentials,
          },
          { isLocal: access.isLocal, resolveDns: true },
        );
        const probe = await client.testConnection();
        // Do NOT overwrite active credentials if live verification failed due to bad credentials.
        if (!probe.ok && !probe.signingUnavailable) {
          return jsonResponse(
            {
              error: probe.message,
              code: probe.errorCode ?? "verification_failed",
              testResult: probe,
            },
            400,
          );
        }
        await replaceConnectionCredentialsRecord(
          payload.id,
          payload.revision,
          payload.credentials,
          {
            actorUserId: access.userId,
            status: probe.ok ? "connected" : "not_configured",
            lastVerifiedAt: probe.ok ? probe.checkedAt : existing.lastVerifiedAt,
            lastErrorCode: probe.ok ? null : probe.errorCode,
          },
          storeOpts,
        );
        const next = await buildSafeSummaries(access.isLocal);
        return jsonResponse({
          connection: next.connections.find((c) => c.id === payload.id) ?? null,
          testResult: probe,
        });
      }

      case "test": {
        const existing = await getRawConnectionById(payload.id, storeOpts);
        if (!existing) {
          return jsonResponse({ error: "Storage connection not found." }, 404);
        }
        const credentials = decryptStoredConnectionCredentials(existing);
        const client = createS3CompatibleClient(
          {
            provider: existing.provider,
            endpoint: existing.endpoint,
            region: existing.region,
            bucket: existing.bucket,
            forcePathStyle: existing.forcePathStyle,
            credentials,
          },
          { isLocal: access.isLocal, resolveDns: true },
        );
        const probe = await client.testConnection();
        await updateConnectionMetadata(
          existing.id,
          existing.revision,
          {
            connectionStatus: probe.ok ? "connected" : probe.signingUnavailable ? "not_configured" : probe.status,
            lastVerifiedAt: probe.ok ? probe.checkedAt : existing.lastVerifiedAt,
            lastErrorCode: probe.ok ? null : probe.errorCode,
          },
          { actorUserId: access.userId, hasReferencedAssets: false },
          storeOpts,
        ).catch(() => undefined);
        const next = await buildSafeSummaries(access.isLocal);
        return jsonResponse({
          result: probe,
          connection: next.connections.find((c) => c.id === existing.id) ?? null,
        });
      }

      case "disconnect": {
        const { connections } = await buildSafeSummaries(access.isLocal);
        const target = connections.find((c) => c.id === payload.id);
        if (!target) return jsonResponse({ error: "Storage connection not found." }, 404);
        if (target.usage.usedBy.includes("Webpushr Image Storage")) {
          return jsonResponse(
            {
              error:
                "Change the active Webpushr Image Storage provider before disconnecting this connection.",
              code: "connection_in_use",
            },
            409,
          );
        }
        await updateConnectionMetadata(
          payload.id,
          payload.revision,
          { enabled: false, connectionStatus: "disabled" },
          { actorUserId: access.userId, hasReferencedAssets: false },
          storeOpts,
        );
        const next = await buildSafeSummaries(access.isLocal);
        return jsonResponse({
          connection: next.connections.find((c) => c.id === payload.id) ?? null,
        });
      }

      case "enable": {
        await updateConnectionMetadata(
          payload.id,
          payload.revision,
          { enabled: true, connectionStatus: "not_configured" },
          { actorUserId: access.userId, hasReferencedAssets: false },
          storeOpts,
        );
        const next = await buildSafeSummaries(access.isLocal);
        return jsonResponse({
          connection: next.connections.find((c) => c.id === payload.id) ?? null,
        });
      }

      case "delete": {
        const { connections } = await buildSafeSummaries(access.isLocal);
        const target = connections.find((c) => c.id === payload.id);
        if (!target) return jsonResponse({ error: "Storage connection not found." }, 404);
        if (!target.canDelete) {
          return jsonResponse(
            {
              error:
                target.deleteBlockReason ??
                "Connection cannot be deleted while active references exist.",
              code: "connection_in_use",
            },
            409,
          );
        }
        await deleteConnectionRecord(payload.id, payload.revision, storeOpts);
        return jsonResponse({ deleted: true });
      }
    }
  } catch (err) {
    const safe = safeError(err);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
