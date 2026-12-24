import { NextResponse, type NextRequest } from "next/server";
import { createQuotationTemplateSchema } from "@/features/quotation/template-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  createQuotationTemplate,
  listQuotationTemplates,
  type TemplateStoreContext,
} from "@/services/quotation/templates-store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

async function resolveContext(request: NextRequest): Promise<{
  denied: NextResponse | null;
  ctx: TemplateStoreContext | null;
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

  const includeArchived =
    request.nextUrl.searchParams.get("includeArchived") !== "false";

  try {
    const templates = await listQuotationTemplates(ctx, includeArchived);
    return jsonResponse({ templates });
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not load templates." },
      503,
    );
  }
}

export async function POST(request: NextRequest) {
  const { denied, ctx } = await resolveContext(request);
  if (denied || !ctx) return denied!;

  if (!ctx.isLocal) {
    if (!ctx.actorIsAdmin) {
      return jsonResponse({ error: "Administrator access is required to manage templates." }, 403);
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

  const parsed = createQuotationTemplateSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid template payload." },
      400,
    );
  }

  try {
    const template = await createQuotationTemplate(parsed.data, ctx);
    return jsonResponse({ template }, 201);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not create template." },
      503,
    );
  }
}
