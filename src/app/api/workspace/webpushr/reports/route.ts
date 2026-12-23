import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentPeriodInTimeZone } from "@/features/webpushr/campaigns/calendar-utils";
import {
  campaignPeriodSchema,
  campaignTimezoneSchema,
} from "@/features/webpushr/campaigns/model";
import { reportSourceSchema } from "@/features/webpushr/reporting/reporting-model";
import { DEFAULT_WEBPUSHR_TIMEZONE } from "@/features/webpushr/model";
import { requireActiveUser } from "@/lib/supabase/server";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import {
  loadHostedAutomaticReport,
  loadLocalAutomaticReport,
} from "@/services/webpushr/reporting";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

/**
 * Read-only virtual reporting projection endpoint supporting `manual`, `webpushr`, and `combined`.
 * NEVER calls Webpushr provider API, NEVER writes to push_notification_reports,
 * and NEVER leaks credentials or internal connection fingerprints.
 */
export async function GET(request: NextRequest) {
  const isLocal = allowsLocalWebpushr(request.headers);

  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    if (auth.user.status !== "active") {
      return jsonResponse({ error: "An active account is required." }, 403);
    }
  }

  const params = request.nextUrl.searchParams;
  const tzParam = params.get("timezone");
  const parsedTz = tzParam
    ? campaignTimezoneSchema.safeParse(tzParam)
    : { success: true as const, data: DEFAULT_WEBPUSHR_TIMEZONE };
  if (!parsedTz.success) {
    return jsonResponse({ error: "Select a valid IANA timezone." }, 400);
  }
  const timezone = parsedTz.data;

  const periodParam = params.get("period");
  const parsedPeriod = periodParam
    ? campaignPeriodSchema.safeParse(periodParam)
    : { success: true as const, data: currentPeriodInTimeZone(timezone) };
  if (!parsedPeriod.success) {
    return jsonResponse({ error: "Choose a valid month (YYYY-MM)." }, 400);
  }
  const period = parsedPeriod.data;

  const sourceParam = params.get("source") ?? "manual";
  const parsedSource = reportSourceSchema.safeParse(sourceParam);
  if (!parsedSource.success) {
    return jsonResponse(
      { error: "Source must be manual, webpushr, or combined." },
      400,
    );
  }
  const source = parsedSource.data;

  const connectionIdParam = params.get("connectionId");
  let connectionId: string | undefined;
  if (connectionIdParam !== null && connectionIdParam.trim() !== "") {
    const parsedConn = z.string().uuid().safeParse(connectionIdParam.trim());
    if (!parsedConn.success) {
      return jsonResponse({ error: "Invalid website connectionId." }, 400);
    }
    connectionId = parsedConn.data;
  }

  try {
    const report = isLocal
      ? await loadLocalAutomaticReport({ period, timezone, source, connectionId })
      : await loadHostedAutomaticReport({ period, timezone, source, connectionId });
    return jsonResponse(report, 200);
  } catch {
    return jsonResponse(
      { error: "Could not load automatic push notification report." },
      500,
    );
  }
}
