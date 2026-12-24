import { NextResponse, type NextRequest } from "next/server";
import { quotationNumberingConfigSchema } from "@/features/quotation/numbering";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  getQuotationNumberingSettings,
  updateQuotationNumberingSettings,
  type QuotationStoreContext,
} from "@/services/quotation/store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

async function resolveContext(request: NextRequest): Promise<{
  denied: NextResponse | null;
  ctx: QuotationStoreContext | null;
}> {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      denied: null,
      ctx: { isLocal: true, actorUserId: "local", actorIsAdmin: true },
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return { denied: jsonResponse({ error: auth.error }, auth.status), ctx: null };
  }
  if (auth.user.status !== "active") {
    return {
      denied: jsonResponse({ error: "An active account is required." }, 403),
      ctx: null,
    };
  }
  return {
    denied: null,
    ctx: {
      isLocal: false,
      actorUserId: auth.user.id,
      actorIsAdmin: auth.user.role === "administrator",
    },
  };
}

export async function GET(request: NextRequest) {
  const { denied, ctx } = await resolveContext(request);
  if (denied || !ctx) return denied!;

  const yearRaw = request.nextUrl.searchParams.get("year");
  const yearNum = yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : undefined;

  try {
    const result = await getQuotationNumberingSettings(ctx, yearNum);
    return jsonResponse(result);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not load numbering settings." },
      503,
    );
  }
}

export async function PUT(request: NextRequest) {
  const { denied, ctx } = await resolveContext(request);
  if (denied || !ctx) return denied!;

  if (!ctx.isLocal) {
    if (!ctx.actorIsAdmin) {
      return jsonResponse({ error: "Administrator access is required." }, 403);
    }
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

  const parsed = quotationNumberingConfigSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid numbering configuration." },
      400,
    );
  }

  try {
    const config = await updateQuotationNumberingSettings(parsed.data, ctx);
    const updated = await getQuotationNumberingSettings(ctx);
    return jsonResponse({ ...updated, config });
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not save numbering settings." },
      503,
    );
  }
}
