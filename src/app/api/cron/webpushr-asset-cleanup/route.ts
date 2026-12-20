import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertLocalAssetOrHosted } from "@/services/webpushr/assets/access";
import {
  executeAssetCleanup,
  verifyCleanupCronAuthorization,
} from "@/services/webpushr/assets/cleanup";
import { publicWebpushrAssetError } from "@/services/webpushr/assets/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store" };

const cronBodySchema = z
  .object({
    mode: z.enum(["dry_run", "execute"]).optional().default("execute"),
  })
  .strict()
  .optional();

export async function POST(request: NextRequest) {
  const auth = verifyCleanupCronAuthorization(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const rawBody = await request.json().catch(() => undefined);
  const parsed = cronBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid cleanup request payload." },
      { status: 400, headers },
    );
  }

  const mode = parsed.data?.mode ?? "execute";
  try {
    const isLocal = assertLocalAssetOrHosted();
    const result = await executeAssetCleanup(
      {
        scope: "all",
        trigger: mode === "dry_run" ? "dry_run" : "scheduled",
        actorUserId: null,
      },
      { isLocal },
    );
    return NextResponse.json(
      {
        run: result.run,
        itemsCount: result.items.length,
      },
      {
        status: result.run.status === "failed" ? 500 : 200,
        headers,
      },
    );
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return NextResponse.json(
      { error: safe.message, code: safe.code },
      { status: safe.status, headers },
    );
  }
}
