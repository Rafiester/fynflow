import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireActiveUser } from "@/lib/supabase/server";
import { getScheduleBatchDetail } from "@/services/webpushr/bulk-scheduling";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  if (allowsLocalWebpushr(request.headers)) {
    return jsonResponse(
      {
        error: "Bulk scheduling queue requires hosted Supabase PostgreSQL.",
        code: "configuration_required",
      },
      403,
    );
  }

  const auth = await requireActiveUser();
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (auth.user.status !== "active") {
    return jsonResponse({ error: "An active account is required." }, 403);
  }

  const { batchId } = await context.params;
  if (!uuidSchema.safeParse(batchId).success) {
    return jsonResponse({ error: "Invalid batch ID." }, 400);
  }

  try {
    const detail = await getScheduleBatchDetail(batchId);
    return jsonResponse(detail);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
