import { NextResponse, type NextRequest } from "next/server";
import { batchPreflightSchema } from "@/features/webpushr/batches/batch-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { runBulkPreflight } from "@/services/webpushr/bulk-scheduling";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";
export const maxDuration = 30;

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function POST(request: NextRequest) {
  const isLocal = allowsLocalWebpushr(request.headers);
  if (isLocal) {
    return jsonResponse(
      {
        error:
          "Bulk scheduling queue requires hosted Supabase PostgreSQL.",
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
  if (!canEditTimeline(auth.user.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  const origin = request.headers.get("origin");
  if (origin && origin !== getAppOrigin(request)) {
    return jsonResponse({ error: "Cross-origin request rejected." }, 403);
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = batchPreflightSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid preflight payload.",
        code: "validation_error",
      },
      400,
    );
  }

  try {
    const result = await runBulkPreflight({
      items: parsed.data.items,
      connectionFingerprint: parsed.data.connectionFingerprint,
    });
    return jsonResponse(result);
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
