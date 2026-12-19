import { NextResponse, type NextRequest } from "next/server";
import {
  webpushrActionSchema,
  type WebpushrPermissions,
} from "@/features/webpushr/model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import {
  disconnectLocalWebpushr,
  loadLocalWebpushrStatus,
  replaceLocalWebpushrCredentials,
  saveLocalWebpushrConnection,
  testLocalWebpushrConnection,
  updateLocalWebpushrPreferences,
} from "@/services/webpushr/local-workspace";
import {
  disconnectHostedWebpushr,
  loadHostedWebpushrStatus,
  replaceHostedWebpushrCredentials,
  saveHostedWebpushrConnection,
  testHostedWebpushrConnection,
  updateHostedWebpushrPreferences,
} from "@/services/webpushr/workspace";

export const runtime = "nodejs";

const hostedAdapter = {
  load: loadHostedWebpushrStatus,
  test: testHostedWebpushrConnection,
  save: saveHostedWebpushrConnection,
  replace: replaceHostedWebpushrCredentials,
  preferences: updateHostedWebpushrPreferences,
  disconnect: disconnectHostedWebpushr,
};

const localAdapter = {
  load: loadLocalWebpushrStatus,
  test: testLocalWebpushrConnection,
  save: saveLocalWebpushrConnection,
  replace: replaceLocalWebpushrCredentials,
  preferences: updateLocalWebpushrPreferences,
  disconnect: disconnectLocalWebpushr,
};

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

const failure = (error: unknown) => {
  const safe = publicWebpushrError(error);
  return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
};

function permissionsFor(role: "administrator" | "project_manager" | "management_viewer"): WebpushrPermissions {
  const canConfigure = canConfigureIntegrations(role);
  return {
    canConfigure,
    canTest: canConfigure,
    canUpdatePreferences: canConfigure,
    canReplaceCredentials: canConfigure,
    canDisconnect: canConfigure,
  };
}

async function resolveAccess(request: NextRequest) {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      adapter: localAdapter,
      isLocal: true,
      role: "administrator" as const,
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return { denied: jsonResponse({ error: auth.error }, auth.status) };
  }
  if (auth.user.status !== "active") {
    return {
      denied: jsonResponse({ error: "An active account is required." }, 403),
    };
  }
  return {
    adapter: hostedAdapter,
    isLocal: false,
    role: auth.user.role,
  };
}

export async function GET(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  try {
    const status = await access.adapter.load(permissionsFor(access.role));
    return jsonResponse(status);
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = webpushrActionSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Invalid Webpushr configuration payload.";
    return jsonResponse({ error: firstIssue, code: "validation_error" }, 400);
  }

  const command = parsed.data;
  try {
    switch (command.action) {
      case "test": {
        const { verifiedAt } = await access.adapter.test(command.credentials);
        return jsonResponse({
          verifiedAt,
          message: "Connection verified. Webpushr authorized these API credentials.",
        });
      }
      case "save": {
        const { verifiedAt } = await access.adapter.save({
          websiteName: command.websiteName,
          websiteUrl: command.websiteUrl,
          credentials: command.credentials,
          preferences: command.preferences,
        });
        return jsonResponse({
          verifiedAt,
          message: "Webpushr integration saved.",
        });
      }
      case "replace_credentials": {
        const { verifiedAt } = await access.adapter.replace({
          websiteName: command.websiteName,
          websiteUrl: command.websiteUrl,
          credentials: command.credentials,
        });
        return jsonResponse({
          verifiedAt,
          message: "Webpushr credentials updated and verified.",
        });
      }
      case "update_preferences": {
        await access.adapter.preferences({
          websiteName: command.websiteName,
          websiteUrl: command.websiteUrl,
          timezone: command.timezone,
          defaultDeliveryTime: command.defaultDeliveryTime,
          defaultAudience: command.defaultAudience,
        });
        return jsonResponse({
          message: "Default delivery preferences saved.",
        });
      }
      case "disconnect": {
        await access.adapter.disconnect();
        return jsonResponse({
          message: "Webpushr disconnected.",
        });
      }
    }
  } catch (error) {
    return failure(error);
  }
}
