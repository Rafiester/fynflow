import { NextResponse, type NextRequest } from "next/server";
import {
  createQuotationSchema,
  listQuotationsQuerySchema,
} from "@/features/quotation/persistence-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  createQuotation,
  listQuotations,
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

  const params = Object.fromEntries(request.nextUrl.searchParams.entries());
  const parsed = listQuotationsQuerySchema.safeParse({
    ...params,
    search: params.search || undefined,
    dateFrom: params.dateFrom || undefined,
    dateTo: params.dateTo || undefined,
  });
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid query parameters." },
      400,
    );
  }

  try {
    const result = await listQuotations(parsed.data, ctx);
    return jsonResponse(result);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not load quotations." },
      503,
    );
  }
}

export async function POST(request: NextRequest) {
  const { denied, ctx } = await resolveContext(request);
  if (denied || !ctx) return denied!;

  if (!ctx.isLocal) {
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

  const parsed = createQuotationSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid quotation payload.",
        code: "validation_error",
      },
      400,
    );
  }

  try {
    const created = await createQuotation(parsed.data.document, ctx, {
      numberingMode: parsed.data.numberingMode,
      projectCode: parsed.data.projectCode,
    });
    return jsonResponse({ quotation: created }, 201);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not create quotation." },
      503,
    );
  }
}
