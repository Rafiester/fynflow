import { NextResponse, type NextRequest } from "next/server";
import { campaignPeriodSchema } from "@/features/webpushr/campaigns/model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import {
  deleteReconciliationLink,
  deleteReconciliationSchema,
  listReconciliationLinks,
  saveReconciliationLink,
  saveReconciliationSchema,
} from "@/services/webpushr/reconciliation";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

async function resolveAccess(request: NextRequest) {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      denied: null,
      isLocal: true,
      role: "administrator" as const,
      userId: null,
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) return { denied: jsonResponse({ error: auth.error }, auth.status) };
  if (auth.user.status !== "active") {
    return { denied: jsonResponse({ error: "An active account is required." }, 403) };
  }
  return {
    denied: null,
    isLocal: false,
    role: auth.user.role,
    userId: auth.user.id,
  };
}

export async function GET(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  const periodParam = request.nextUrl.searchParams.get("period");
  const parsed = campaignPeriodSchema.safeParse(periodParam);
  if (!parsed.success) {
    return jsonResponse({ error: "Choose a valid month (YYYY-MM)." }, 400);
  }
  try {
    const links = await listReconciliationLinks(parsed.data, {
      isLocal: access.isLocal,
    });
    return jsonResponse({ period: parsed.data, links });
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;
  if (!canEditTimeline(access.role)) {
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
  const parsed = saveReconciliationSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid reconciliation payload." },
      400,
    );
  }
  try {
    const link = await saveReconciliationLink(parsed.data, {
      isLocal: access.isLocal,
      actorUserId: access.userId,
    });
    return jsonResponse({ link }, 200);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function DELETE(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;
  if (!canEditTimeline(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }
  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }
  const parsed = deleteReconciliationSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid delete payload." },
      400,
    );
  }
  try {
    const deleted = await deleteReconciliationLink(parsed.data, {
      isLocal: access.isLocal,
    });
    return jsonResponse({ deleted }, 200);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
