import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  campaignActionSchema,
  campaignPeriodSchema,
  campaignTimezoneSchema,
  computeCampaignSummary,
} from "@/features/webpushr/campaigns/model";
import { currentPeriodInTimeZone } from "@/features/webpushr/campaigns/calendar-utils";
import { DEFAULT_WEBPUSHR_TIMEZONE } from "@/features/webpushr/model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  attachHostedDraftImages,
  bulkDeleteHostedDrafts,
  bulkUpdateHostedDrafts,
  confirmHostedCampaignImage,
  confirmHostedCampaignReview,
  createHostedDraft,
  deleteHostedDraft,
  duplicateHostedDraft,
  getHostedCampaign,
  listHostedCampaigns,
  updateHostedDraft,
} from "@/services/webpushr/campaigns";
import { publicWebpushrError } from "@/services/webpushr/errors";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { localWebpushrCampaigns } from "@/services/webpushr/local-campaigns";
import { resolveOperationalWebpushrConnection } from "@/services/webpushr/website-isolation";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

const failure = (error: unknown) => {
  const safe = publicWebpushrError(error);
  return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
};

async function resolveAccess(request: NextRequest) {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      isLocal: true,
      role: "administrator" as const,
      userId: "local",
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return { denied: jsonResponse({ error: auth.error }, auth.status) };
  }
  if (auth.user.status !== "active") {
    return { denied: jsonResponse({ error: "An active account is required." }, 403) };
  }
  return {
    isLocal: false,
    role: auth.user.role,
    userId: auth.user.id,
  };
}

export async function GET(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  const params = request.nextUrl.searchParams;
  const idParam = params.get("id");
  if (idParam !== null) {
    if (!z.string().uuid().safeParse(idParam).success) {
      return jsonResponse({ error: "Invalid campaign ID." }, 400);
    }
    try {
      const campaign = access.isLocal
        ? await localWebpushrCampaigns.get(idParam)
        : await getHostedCampaign(idParam);
      return jsonResponse({ campaign });
    } catch (error) {
      return failure(error);
    }
  }

  const tzParam = params.get("timezone");
  const parsedTz = tzParam
    ? campaignTimezoneSchema.safeParse(tzParam)
    : { success: true as const, data: DEFAULT_WEBPUSHR_TIMEZONE };
  if (!parsedTz.success) {
    return jsonResponse({ error: "Invalid timezone." }, 400);
  }
  const timeZone = parsedTz.data;

  const periodParam = params.get("period");
  const period =
    periodParam === "all"
      ? undefined
      : periodParam
        ? periodParam
        : currentPeriodInTimeZone(timeZone);
  if (period !== undefined && !campaignPeriodSchema.safeParse(period).success) {
    return jsonResponse({ error: "Choose a valid month (YYYY-MM)." }, 400);
  }

  const scopeParam = params.get("scope");
  const scope =
    scopeParam === "history" || scopeParam === "all" ? scopeParam : "scheduler";

  const connectionIdParam = params.get("connectionId");
  let connectionId: string | undefined;
  if (connectionIdParam !== null && connectionIdParam.trim() !== "") {
    const parsedConnId = z.string().uuid().safeParse(connectionIdParam.trim());
    if (!parsedConnId.success) {
      return jsonResponse({ error: "Invalid website connectionId." }, 400);
    }
    connectionId = parsedConnId.data;
  }
  const ownershipFilter =
    params.get("ownership") === "unassigned" ? ("unassigned" as const) : undefined;

  try {
    const campaigns = access.isLocal
      ? await localWebpushrCampaigns.list({
          period,
          scope,
          timeZone,
          connectionId,
          ownershipFilter,
        })
      : await listHostedCampaigns({
          period,
          scope,
          timeZone,
          connectionId,
          ownershipFilter,
        });
    return jsonResponse({
      campaigns,
      period: period ?? "all",
      timezone: timeZone,
      summary: computeCampaignSummary(campaigns),
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  if (!canEditTimeline(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  if (!access.isLocal) {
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

  const parsed = campaignActionSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    const firstIssue =
      parsed.error.issues[0]?.message ?? "Invalid campaign request payload.";
    return jsonResponse({ error: firstIssue, code: "validation_error" }, 400);
  }

  const command = parsed.data;
  try {
    switch (command.action) {
      case "create_draft": {
        const campaign = access.isLocal
          ? command.connectionId
            ? await localWebpushrCampaigns.createDraft(command.draft, command.connectionId)
            : await localWebpushrCampaigns.createDraft(command.draft)
          : command.connectionId
            ? await createHostedDraft(command.draft, access.userId, command.connectionId)
            : await createHostedDraft(command.draft, access.userId);
        return jsonResponse({ campaign, message: "Draft campaign created." }, 201);
      }
      case "update_draft": {
        const campaign = access.isLocal
          ? await localWebpushrCampaigns.updateDraft(
              command.id,
              command.revision,
              command.draft,
            )
          : await updateHostedDraft(
              command.id,
              command.revision,
              command.draft,
              access.userId,
            );
        return jsonResponse({ campaign, message: "Draft changes saved." });
      }
      case "duplicate_draft": {
        const campaign = access.isLocal
          ? await localWebpushrCampaigns.duplicateDraft(command.id)
          : await duplicateHostedDraft(command.id, access.userId);
        return jsonResponse({ campaign, message: "Draft duplicated." }, 201);
      }
      case "delete_draft": {
        if (access.isLocal) {
          await localWebpushrCampaigns.deleteDraft(command.id, command.revision);
        } else {
          await deleteHostedDraft(command.id, command.revision);
        }
        return jsonResponse({ deleted: true, message: "Draft deleted." });
      }
      case "bulk_delete_drafts": {
        const result = access.isLocal
          ? await localWebpushrCampaigns.bulkDeleteDrafts(command.items)
          : await bulkDeleteHostedDrafts(command.items);
        return jsonResponse({
          ...result,
          message:
            result.deletedIds.length === 1
              ? "Deleted 1 draft."
              : `Deleted ${result.deletedIds.length} drafts.`,
        });
      }
      case "attach_draft_images": {
        const result = access.isLocal
          ? await localWebpushrCampaigns.attachDraftImages(command.items)
          : await attachHostedDraftImages(command.items, access.userId);
        return jsonResponse({
          ...result,
          message:
            result.updatedIds.length === 1
              ? "Attached image to 1 draft."
              : `Attached images to ${result.updatedIds.length} drafts.`,
        });
      }
      case "bulk_update_drafts": {
        const result = access.isLocal
          ? await localWebpushrCampaigns.bulkUpdateDrafts(command.items)
          : await bulkUpdateHostedDrafts(command.items, access.userId);
        return jsonResponse({
          ...result,
          message:
            result.updatedIds.length === 1
              ? "Saved 1 draft."
              : `Saved ${result.updatedIds.length} drafts.`,
        });
      }
      case "confirm_review": {
        let connectionFingerprint: string | null = null;
        if (!access.isLocal) {
          const existing = await getHostedCampaign(command.id);
          const explicitConnId =
            request.nextUrl.searchParams.get("connectionId") ??
            existing.connectionId ??
            null;
          if (explicitConnId) {
            const conn = await resolveOperationalWebpushrConnection(
              explicitConnId,
              { isLocal: false },
            ).catch(() => null);
            connectionFingerprint = conn?.connectionFingerprint ?? null;
          }
        }
        const campaign = access.isLocal
          ? await localWebpushrCampaigns.confirmReview({
              id: command.id,
              expectedRevision: command.revision,
              connectionFingerprint: null,
              reason: command.reason,
              confirmImage: command.confirmImage,
            })
          : await confirmHostedCampaignReview({
              id: command.id,
              expectedRevision: command.revision,
              actorUserId: access.userId,
              connectionFingerprint,
              reason: command.reason,
              confirmImage: command.confirmImage,
            });
        return jsonResponse({ campaign, message: "Content review confirmed." });
      }
      case "confirm_image": {
        const campaign = access.isLocal
          ? await localWebpushrCampaigns.confirmImage({
              id: command.id,
              expectedRevision: command.revision,
              resolution: command.resolution,
            })
          : await confirmHostedCampaignImage({
              id: command.id,
              expectedRevision: command.revision,
              actorUserId: access.userId,
              resolution: command.resolution,
            });
        return jsonResponse({ campaign, message: "Campaign image status updated." });
      }
    }
  } catch (error) {
    return failure(error);
  }
}
