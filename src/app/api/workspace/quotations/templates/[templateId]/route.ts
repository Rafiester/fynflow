import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { templateMutationSchema } from "@/features/quotation/template-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  archiveQuotationTemplate,
  duplicateQuotationTemplate,
  getQuotationTemplateById,
  resetBuiltInQuotationTemplate,
  restoreQuotationTemplate,
  setDefaultQuotationTemplate,
  TemplateNotFoundError,
  TemplateStateError,
  updateQuotationTemplate,
  type TemplateStoreContext,
} from "@/services/quotation/templates-store";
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

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ templateId: string }> },
) {
  const { denied, ctx } = await resolveContext(request);
  if (denied || !ctx) return denied!;

  const { templateId } = await context.params;
  if (!uuidSchema.safeParse(templateId).success) {
    return jsonResponse({ error: "Invalid template ID." }, 400);
  }

  try {
    const template = await getQuotationTemplateById(templateId, ctx);
    if (!template) return jsonResponse({ error: "Template not found." }, 404);
    return jsonResponse({ template });
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not load template." },
      503,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ templateId: string }> },
) {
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

  const { templateId } = await context.params;
  if (!uuidSchema.safeParse(templateId).success) {
    return jsonResponse({ error: "Invalid template ID." }, 400);
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = templateMutationSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid template update payload." },
      400,
    );
  }

  try {
    const cmd = parsed.data;
    let template;
    if (cmd.action === "update") {
      template = await updateQuotationTemplate(
        templateId,
        { name: cmd.name, description: cmd.description, config: cmd.config },
        ctx,
      );
    } else if (cmd.action === "duplicate") {
      template = await duplicateQuotationTemplate(templateId, cmd.name, ctx);
    } else if (cmd.action === "set_default") {
      template = await setDefaultQuotationTemplate(templateId, ctx);
    } else if (cmd.action === "archive") {
      template = await archiveQuotationTemplate(templateId, ctx);
    } else if (cmd.action === "restore") {
      template = await restoreQuotationTemplate(templateId, ctx);
    } else {
      template = await resetBuiltInQuotationTemplate(templateId, ctx);
    }
    return jsonResponse({ template });
  } catch (error) {
    if (error instanceof TemplateNotFoundError) {
      return jsonResponse({ error: error.message }, 404);
    }
    if (error instanceof TemplateStateError) {
      return jsonResponse({ error: error.message }, 409);
    }
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not update template." },
      503,
    );
  }
}
