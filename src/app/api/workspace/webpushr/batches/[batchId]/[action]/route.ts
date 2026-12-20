import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  confirmBatchSchema,
  pauseBatchSchema,
  processBatchSchema,
  retryBatchSchema,
} from "@/features/webpushr/batches/batch-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  confirmScheduleBatch,
  pauseScheduleBatch,
  processScheduleBatchStep,
  resumeScheduleBatch,
  retryFailedBatchItems,
  stopScheduleBatch,
} from "@/services/webpushr/bulk-scheduling";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();

const ALLOWED_ACTIONS = new Set([
  "confirm",
  "process",
  "pause",
  "resume",
  "stop",
  "retry",
]);

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ batchId: string; action: string }> },
) {
  const { batchId, action } = await context.params;
  if (!ALLOWED_ACTIONS.has(action)) {
    return jsonResponse({ error: "Unknown batch action." }, 404);
  }

  if (allowsLocalWebpushr(request.headers)) {
    return jsonResponse(
      {
        error:
          "Live bulk scheduling actions are disabled in local development mode.",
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

  if (!uuidSchema.safeParse(batchId).success) {
    return jsonResponse({ error: "Invalid batch ID." }, 400);
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const rawBody = await request.json().catch(() => ({}));

  try {
    switch (action) {
      case "confirm": {
        const parsed = confirmBatchSchema.safeParse(rawBody);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: parsed.error.issues[0]?.message ?? "Invalid confirmation payload.",
              code: "validation_error",
            },
            400,
          );
        }
        return jsonResponse(
          await confirmScheduleBatch({
            batchId,
            actorUserId: auth.user.id,
            connectionFingerprint: parsed.data.connectionFingerprint,
          }),
        );
      }
      case "process": {
        const parsed = processBatchSchema.safeParse(rawBody);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: parsed.error.issues[0]?.message ?? "Invalid process payload.",
              code: "validation_error",
            },
            400,
          );
        }
        return jsonResponse(
          await processScheduleBatchStep({
            batchId,
            actorUserId: auth.user.id,
            maxItems: parsed.data.maxItems,
            workerId: parsed.data.workerId,
          }),
        );
      }
      case "pause": {
        const parsed = pauseBatchSchema.safeParse(rawBody);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: parsed.error.issues[0]?.message ?? "Invalid pause payload.",
              code: "validation_error",
            },
            400,
          );
        }
        return jsonResponse(
          await pauseScheduleBatch({
            batchId,
            actorUserId: auth.user.id,
            reason: parsed.data.reason,
          }),
        );
      }
      case "resume": {
        return jsonResponse(
          await resumeScheduleBatch({
            batchId,
            actorUserId: auth.user.id,
          }),
        );
      }
      case "stop": {
        return jsonResponse(
          await stopScheduleBatch({
            batchId,
            actorUserId: auth.user.id,
          }),
        );
      }
      case "retry": {
        const parsed = retryBatchSchema.safeParse(rawBody);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: parsed.error.issues[0]?.message ?? "Invalid retry payload.",
              code: "validation_error",
            },
            400,
          );
        }
        return jsonResponse(
          await retryFailedBatchItems({
            batchId,
            actorUserId: auth.user.id,
            itemIds: parsed.data.itemIds,
          }),
        );
      }
      default:
        return jsonResponse({ error: "Unknown batch action." }, 404);
    }
  } catch (error) {
    const safe = publicWebpushrError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
