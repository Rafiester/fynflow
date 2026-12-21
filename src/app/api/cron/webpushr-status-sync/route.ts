import { NextResponse, type NextRequest } from "next/server";
import {
  isWebpushrAutoSyncEnabled,
  isWebpushrStatusSyncEnabled,
} from "@/features/webpushr/campaigns/status-sync-model";
import { publicWebpushrError } from "@/services/webpushr/errors";
import {
  runAutomaticStatusSync,
  verifyStatusSyncCronAuthorization,
} from "@/services/webpushr/status-sync";

export const runtime = "nodejs";
export const maxDuration = 35;

const headers = { "Cache-Control": "private, no-store" };

/**
 * Automated daily Webpushr status synchronization endpoint (target: 23:00 WIB / 16:00 UTC).
 * - Requires Bearer WEBPUSHR_STATUS_SYNC_CRON_SECRET (constant-time compare).
 * - Requires BOTH WEBPUSHR_STATUS_SYNC_ENABLED=true AND WEBPUSHR_AUTO_SYNC_ENABLED=true.
 * - Read-only toward Webpushr; never schedules or sends notifications.
 * - Bounded sequential processing with DB lease lock (safe for free-tier serverless).
 */
export async function GET(request: NextRequest) {
  const auth = verifyStatusSyncCronAuthorization(
    request.headers.get("authorization"),
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  if (!isWebpushrStatusSyncEnabled() || !isWebpushrAutoSyncEnabled()) {
    return NextResponse.json(
      {
        status: "skipped",
        reason: "Automatic status synchronization is disabled.",
      },
      { status: 403, headers },
    );
  }

  try {
    const summary = await runAutomaticStatusSync({
      syncEnabled: true,
      autoSyncEnabled: true,
    });
    return NextResponse.json(
      summary,
      {
        status: summary.status === "failed" ? 502 : 200,
        headers,
      },
    );
  } catch (error) {
    const safe = publicWebpushrError(error);
    return NextResponse.json(
      { error: safe.message, code: safe.code },
      { status: safe.status, headers },
    );
  }
}
