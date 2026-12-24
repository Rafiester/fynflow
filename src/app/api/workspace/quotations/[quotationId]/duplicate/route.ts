import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { duplicateQuotationSchema } from "@/features/quotation/persistence-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  duplicateQuotation,
  QuotationForbiddenError,
  QuotationNotFoundError,
  type QuotationStoreContext,
} from "@/services/quotation/store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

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

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ quotationId: string }> },
) {
  const { denied, ctx } = await resolveContext(request);
  if (denied || !ctx) return denied!;

  if (!ctx.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  const { quotationId } = await context.params;
  if (!uuidSchema.safeParse(quotationId).success) {
    return jsonResponse({ error: "Invalid quotation ID." }, 400);
  }

  const raw = await request.json().catch(() => ({}));
  const parsed = duplicateQuotationSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid duplicate payload." },
      400,
    );
  }

  try {
    const quotation = await duplicateQuotation(quotationId, parsed.data.keepClientInfo, ctx);
    return jsonResponse({ quotation }, 201);
  } catch (error) {
    if (error instanceof QuotationNotFoundError) {
      return jsonResponse({ error: error.message }, 404);
    }
    if (error instanceof QuotationForbiddenError) {
      return jsonResponse({ error: error.message }, 403);
    }
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not duplicate quotation." },
      503,
    );
  }
}
