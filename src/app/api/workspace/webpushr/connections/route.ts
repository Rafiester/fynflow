import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createWebpushrConnectionSchema,
  replaceWebpushrConnectionCredentialsSchema,
  updateWebpushrConnectionSchema,
} from "@/features/webpushr/connections-model";
import { webpushrCredentialsSchema } from "@/features/webpushr/model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { WebpushrClient } from "@/services/webpushr/client";
import {
  createWebsiteConnection,
  listWebsiteConnectionSummaries,
  removeWebsiteConnection,
  replaceWebsiteConnectionCredentials,
  testWebsiteConnection,
  toSafeWebsiteConnectionSummary,
  updateWebsiteConnection,
} from "@/services/webpushr/connections-store";
import { webpushrEncryptionKey } from "@/services/webpushr/credentials";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { assignLegacyCampaignsToConnection } from "@/services/webpushr/website-isolation";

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
      credentials: webpushrCredentialsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("create"),
      ...createWebpushrConnectionSchema.shape,
    })
    .strict(),
  z
    .object({
      action: z.literal("update"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      ...updateWebpushrConnectionSchema.shape,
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
      action: z.literal("replace_credentials"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
      ...replaceWebpushrConnectionCredentialsSchema.shape,
    })
    .strict(),
  z
    .object({
      action: z.literal("disable"),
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
  z
    .object({
      action: z.literal("assign_legacy_campaigns"),
      connectionId: z.string().uuid(),
      campaignIds: z.array(z.string().uuid()).min(1).max(200),
      reason: z.string().trim().max(200).optional(),
      confirmOwnership: z.literal(true),
    })
    .strict(),
]);

async function resolveAccess(request: NextRequest) {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      isLocal: true as const,
      userId: null,
      role: "administrator" as const,
      denied: null,
    };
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

function checkCsrfOrigin(request: NextRequest, isLocal: boolean) {
  if (!isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  try {
    const connections = await listWebsiteConnectionSummaries({
      isLocal: access.isLocal,
    });
    return jsonResponse({
      connections,
      encryptionReady: Boolean(webpushrEncryptionKey()),
      canConfigure: canConfigureIntegrations(access.role),
      discoverySupported: false,
      discoveryNote:
        "Webpushr POST /v1/authentication does not return website name, domain, or site ID. Enter website identity manually and acknowledge ownership.",
    });
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse(
      { error: "Only administrators can manage Webpushr website connections." },
      403,
    );
  }
  const csrf = checkCsrfOrigin(request, access.isLocal);
  if (csrf) return csrf;

  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid connection request.",
        code: "validation_error",
      },
      400,
    );
  }

  const opts = { isLocal: access.isLocal };
  const actorUserId = access.isLocal ? null : access.userId;

  try {
    switch (parsed.data.action) {
      case "test_draft": {
        const client = new WebpushrClient(parsed.data.credentials);
        const { verifiedAt } = await client.verifyAuthentication();
        return jsonResponse({
          ok: true,
          verifiedAt,
          websiteIdentityVerified: false,
          note: "Credentials authenticated. Webpushr does not return website domain; verify Website URL manually.",
        });
      }
      case "create": {
        const created = await createWebsiteConnection(
          {
            websiteName: parsed.data.websiteName,
            websiteUrl: parsed.data.websiteUrl,
            environment: parsed.data.environment,
            credentials: parsed.data.credentials,
            preferences: parsed.data.preferences,
            acknowledgeWebsiteIdentity: parsed.data.acknowledgeWebsiteIdentity,
            actorUserId,
          },
          opts,
        );
        return jsonResponse(
          { connection: toSafeWebsiteConnectionSummary(created) },
          201,
        );
      }
      case "update": {
        const updated = await updateWebsiteConnection(
          parsed.data.id,
          parsed.data.revision,
          {
            websiteName: parsed.data.websiteName,
            websiteUrl: parsed.data.websiteUrl,
            environment: parsed.data.environment,
            deliveryEnabled: parsed.data.deliveryEnabled,
            preferences: parsed.data.preferences,
            actorUserId,
          },
          opts,
        );
        return jsonResponse({
          connection: toSafeWebsiteConnectionSummary(updated),
        });
      }
      case "test": {
        const result = await testWebsiteConnection(parsed.data.id, opts);
        return jsonResponse({
          ok: true,
          ...result,
        });
      }
      case "replace_credentials": {
        const res = await replaceWebsiteConnectionCredentials(
          parsed.data.id,
          parsed.data.revision,
          {
            credentials: parsed.data.credentials,
            acknowledgeWebsiteIdentity: parsed.data.acknowledgeWebsiteIdentity,
            actorUserId,
          },
          opts,
        );
        return jsonResponse({
          connection: toSafeWebsiteConnectionSummary(res.record),
          credentialsRotated: res.credentialsRotated,
          approvalReverificationRequired: res.approvalReverificationRequired,
        });
      }
      case "disable": {
        const updated = await updateWebsiteConnection(
          parsed.data.id,
          parsed.data.revision,
          { enabled: false, actorUserId },
          opts,
        );
        return jsonResponse({
          connection: toSafeWebsiteConnectionSummary(updated),
        });
      }
      case "enable": {
        const updated = await updateWebsiteConnection(
          parsed.data.id,
          parsed.data.revision,
          { enabled: true, actorUserId },
          opts,
        );
        return jsonResponse({
          connection: toSafeWebsiteConnectionSummary(updated),
        });
      }
      case "delete": {
        await removeWebsiteConnection(parsed.data.id, parsed.data.revision, opts);
        return jsonResponse({ deleted: true });
      }
      case "assign_legacy_campaigns": {
        if (!actorUserId && !access.isLocal) {
          return jsonResponse({ error: "Authenticated administrator required." }, 403);
        }
        const result = await assignLegacyCampaignsToConnection(
          {
            connectionId: parsed.data.connectionId,
            campaignIds: parsed.data.campaignIds,
            actorUserId: actorUserId ?? "local-admin",
            reason: parsed.data.reason,
            confirmOwnership: parsed.data.confirmOwnership,
          },
          opts,
        );
        return jsonResponse(result);
      }
    }
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
