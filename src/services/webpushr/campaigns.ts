import { randomUUID } from "node:crypto";
import {
  buildDuplicateCampaignName,
  type CampaignDraftFields,
  type CampaignImageAssetSummary,
  type CampaignStatus,
  type PushCampaign,
} from "@/features/webpushr/campaigns/model";
import {
  localDateTimeToUtcIso,
  periodBoundsInTimeZone,
} from "@/features/webpushr/campaigns/calendar-utils";
import { DEFAULT_WEBPUSHR_AUDIENCE } from "@/features/webpushr/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import {
  getHostedAssetById,
  getHostedAssetsByIds,
  setHostedAssetOrphanedAt,
  type CampaignAssetRecord,
} from "./assets/metadata";
import {
  computeCampaignContentFingerprint,
  hasSubstantiveContentChanged,
} from "./content-fingerprint";
import { WebpushrError } from "./errors";

const WORKSPACE_ID = "default";
const TABLE = "webpushr_campaigns";
const COLUMNS =
  "id,connection_id,connection_ownership_status,campaign_name,notification_title,notification_message,target_url,planned_at,timezone,audience,status,provider_campaign_id,scheduled_at,scheduled_by,last_schedule_error_code,last_schedule_error,delivered_at,first_observed_sent_at,image_retention_removed_at,image_asset_id,source_worksheet,source_row_number,source_provenance,source_approval_status,source_approval_raw,source_approved_fingerprint,reviewed_content_fingerprint,original_title,original_message,original_target_url,original_image_asset_id,review_status,reviewed_by,reviewed_at,review_reason,image_review_status,remarks,image_reference_raw,image_reference_type,image_reference_url,image_reference_label,image_reference_filename,created_by,updated_by,created_at,updated_at,revision";

type CampaignRow = {
  id: string;
  connection_id?: string | null;
  connection_ownership_status?: "assigned" | "legacy_unassigned" | "ambiguous" | null;
  campaign_name: string;
  notification_title: string | null;
  notification_message: string | null;
  target_url: string | null;
  planned_at: string;
  timezone: string;
  audience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
  status: CampaignStatus;
  provider_campaign_id: string | null;
  scheduled_at?: string | null;
  scheduled_by?: string | null;
  last_schedule_error_code?: string | null;
  last_schedule_error?: string | null;
  delivered_at?: string | null;
  first_observed_sent_at?: string | null;
  image_retention_removed_at?: string | null;
  image_asset_id: string | null;
  source_worksheet?: string | null;
  source_row_number?: number | null;
  source_provenance?: "manual" | "import" | "duplicate" | null;
  source_approval_status?: "approved" | "pending" | "rejected" | "unknown" | "missing" | null;
  source_approval_raw?: string | null;
  source_approved_fingerprint?: string | null;
  reviewed_content_fingerprint?: string | null;
  original_title?: string | null;
  original_message?: string | null;
  original_target_url?: string | null;
  original_image_asset_id?: string | null;
  review_status?: "not_required" | "approved" | "needs_review" | "blocked" | "confirmed" | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_reason?: string | null;
  image_review_status?: "confirmed" | "needs_review" | "ambiguous" | "unmatched" | "no_image" | null;
  remarks?: string | null;
  image_reference_raw?: string | null;
  image_reference_type?:
    | "google_drive_folder"
    | "google_drive_file"
    | "direct_image_url"
    | "article_url"
    | "filename"
    | "plain_text"
    | "missing"
    | "unknown"
    | null;
  image_reference_url?: string | null;
  image_reference_label?: string | null;
  image_reference_filename?: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  revision: string;
};

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Campaign storage requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  return createSupabaseAdminClient();
}

function storageFailure() {
  return new WebpushrError(
    "Campaign storage is unavailable. Verify the database migration and try again.",
    503,
    "storage_error",
  );
}

function toAssetSummary(record: CampaignAssetRecord): CampaignImageAssetSummary {
  return {
    id: record.id,
    fileName: record.originalFilename,
    mimeType: record.mimeType,
    width: record.width,
    height: record.height,
    sizeBytes: record.sizeBytes,
    visibility: record.visibility,
    previewUrl: `/api/workspace/webpushr/assets/${record.id}`,
  };
}

function mapRow(
  row: CampaignRow,
  names: Map<string, string>,
  assets: Map<string, CampaignAssetRecord>,
): PushCampaign {
  const assetRecord = row.image_asset_id ? assets.get(row.image_asset_id) : undefined;
  return {
    id: row.id,
    connectionId: row.connection_id ?? null,
    connectionOwnershipStatus: row.connection_ownership_status ?? null,
    campaignName: row.campaign_name,
    notificationTitle: row.notification_title,
    notificationMessage: row.notification_message,
    targetUrl: row.target_url,
    plannedAt: row.planned_at,
    timezone: row.timezone,
    audience: row.audience,
    status: row.status,
    providerCampaignId: row.provider_campaign_id,
    scheduledAt: row.scheduled_at ?? null,
    scheduledBy: row.scheduled_by ?? null,
    scheduledByName: row.scheduled_by ? (names.get(row.scheduled_by) ?? null) : null,
    lastScheduleErrorCode: row.last_schedule_error_code ?? null,
    lastScheduleError: row.last_schedule_error ?? null,
    deliveredAt: row.delivered_at ?? null,
    firstObservedSentAt: row.first_observed_sent_at ?? null,
    imageRetentionRemovedAt: row.image_retention_removed_at ?? null,
    imageAssetId: row.image_asset_id,
    imageAsset: assetRecord ? toAssetSummary(assetRecord) : null,
    sourceWorksheet: row.source_worksheet ?? null,
    sourceRowNumber: row.source_row_number ?? null,
    sourceProvenance: row.source_provenance ?? null,
    sourceApprovalStatus: row.source_approval_status ?? null,
    sourceApprovalRaw: row.source_approval_raw ?? null,
    sourceApprovedFingerprint: row.source_approved_fingerprint ?? null,
    reviewedContentFingerprint: row.reviewed_content_fingerprint ?? null,
    originalTitle: row.original_title ?? null,
    originalMessage: row.original_message ?? null,
    originalTargetUrl: row.original_target_url ?? null,
    originalImageAssetId: row.original_image_asset_id ?? null,
    reviewStatus: row.review_status ?? null,
    reviewedBy: row.reviewed_by ?? null,
    reviewedByName: row.reviewed_by ? (names.get(row.reviewed_by) ?? null) : null,
    reviewedAt: row.reviewed_at ?? null,
    reviewReason: row.review_reason ?? null,
    imageReviewStatus: row.image_review_status ?? null,
    remarks: row.remarks ?? null,
    imageReference:
      row.image_reference_type || row.image_reference_raw
        ? {
            raw: row.image_reference_raw ?? null,
            type: row.image_reference_type ?? "unknown",
            label: row.image_reference_label ?? null,
            url: row.image_reference_url ?? null,
            filename: row.image_reference_filename ?? null,
          }
        : null,
    createdBy: row.created_by,
    createdByName: row.created_by ? (names.get(row.created_by) ?? null) : null,
    updatedBy: row.updated_by,
    updatedByName: row.updated_by ? (names.get(row.updated_by) ?? null) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

async function resolveAssetSummaries(
  rows: readonly CampaignRow[],
): Promise<Map<string, CampaignAssetRecord>> {
  const ids = Array.from(
    new Set(
      rows
        .map((r) => r.image_asset_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  if (ids.length === 0) return new Map();
  try {
    return await getHostedAssetsByIds(ids);
  } catch {
    // Graceful degradation if asset metadata migration has not yet been applied.
    return new Map();
  }
}

async function assertHostedAssetExists(assetId: string): Promise<void> {
  const found = await getHostedAssetById(assetId);
  if (!found || found.deletionState !== "active") {
    throw new WebpushrError(
      "Referenced campaign image could not be found or is being removed.",
      400,
      "validation_error",
    );
  }
}

async function syncHostedAssetOrphanState(assetId: string): Promise<void> {
  try {
    const db = requireDb();
    const { count } = await db
      .from(TABLE)
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", WORKSPACE_ID)
      .eq("image_asset_id", assetId);
    await setHostedAssetOrphanedAt(
      assetId,
      (count ?? 0) === 0 ? new Date().toISOString() : null,
    );
  } catch {
    // Non-fatal; cleanup reconciliation re-checks references authoritatively.
  }
}

async function resolveProfileNames(
  db: ReturnType<typeof createSupabaseAdminClient>,
  rows: readonly CampaignRow[],
): Promise<Map<string, string>> {
  const ids = Array.from(
    new Set(
      rows
        .flatMap((r) => [r.created_by, r.updated_by, r.scheduled_by, r.reviewed_by])
        .filter((id): id is string => Boolean(id)),
    ),
  );
  if (!ids.length) return new Map();
  const { data } = await db
    .from("user_profiles")
    .select("id,full_name")
    .in("id", ids);
  return new Map((data ?? []).map((p: { id: string; full_name: string }) => [p.id, p.full_name]));
}

export async function listHostedCampaigns(opts: {
  period?: string;
  scope: "scheduler" | "history" | "all";
  timeZone: string;
  connectionId?: string;
  ownershipFilter?: "unassigned";
}): Promise<PushCampaign[]> {
  const db = requireDb();
  let query = db
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", WORKSPACE_ID);

  if (opts.ownershipFilter === "unassigned") {
    query = query.in("connection_ownership_status", ["legacy_unassigned", "ambiguous"]);
  } else if (opts.connectionId) {
    query = query.eq("connection_id", opts.connectionId);
  }

  if (opts.period) {
    const { startUtcIso, endUtcIso } = periodBoundsInTimeZone(opts.period, opts.timeZone);
    query = query.gte("planned_at", startUtcIso).lt("planned_at", endUtcIso);
  }
  if (opts.scope === "history") {
    query = query.neq("status", "draft").order("planned_at", { ascending: false });
  } else {
    query = query.order("planned_at", { ascending: true }).order("id", { ascending: true });
  }

  const { data, error } = await query;
  if (error) throw storageFailure();
  const rows = (data ?? []) as CampaignRow[];
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, rows),
    resolveAssetSummaries(rows),
  ]);
  return rows.map((row) => mapRow(row, names, assets));
}

export async function getHostedCampaign(id: string): Promise<PushCampaign> {
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select(COLUMNS)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .maybeSingle();
  if (error) throw storageFailure();
  if (!data) {
    throw new WebpushrError("Campaign not found.", 404, "validation_error");
  }
  const row = data as CampaignRow;
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, [row]),
    resolveAssetSummaries([row]),
  ]);
  return mapRow(row, names, assets);
}

export async function createHostedDraft(
  draft: CampaignDraftFields,
  actorUserId: string,
  connectionId?: string,
): Promise<PushCampaign> {
  const db = requireDb();
  if (draft.imageAssetId) {
    await assertHostedAssetExists(draft.imageAssetId);
  }
  const plannedAt = localDateTimeToUtcIso(draft.plannedDate, draft.plannedTime, draft.timezone);
  const { data, error } = await db
    .from(TABLE)
    .insert({
      workspace_id: WORKSPACE_ID,
      connection_id: connectionId ?? null,
      connection_ownership_status: connectionId ? "assigned" : "legacy_unassigned",
      campaign_name: draft.campaignName,
      notification_title: draft.notificationTitle,
      notification_message: draft.notificationMessage,
      target_url: draft.targetUrl,
      planned_at: plannedAt,
      timezone: draft.timezone,
      audience: DEFAULT_WEBPUSHR_AUDIENCE,
      status: "draft",
      provider_campaign_id: null,
      image_asset_id: draft.imageAssetId ?? null,
      source_provenance: "manual",
      review_status: "needs_review",
      image_review_status: draft.imageAssetId ? "confirmed" : "no_image",
      created_by: actorUserId,
      updated_by: actorUserId,
      revision: randomUUID(),
    })
    .select(COLUMNS)
    .single();
  if (error || !data) throw storageFailure();
  const row = data as CampaignRow;
  if (row.image_asset_id) {
    await setHostedAssetOrphanedAt(row.image_asset_id, null).catch(() => undefined);
  }
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, [row]),
    resolveAssetSummaries([row]),
  ]);
  return mapRow(row, names, assets);
}

export async function updateHostedDraft(
  id: string,
  expectedRevision: string,
  draft: CampaignDraftFields,
  actorUserId: string,
): Promise<PushCampaign> {
  const db = requireDb();
  if (typeof draft.imageAssetId === "string") {
    await assertHostedAssetExists(draft.imageAssetId);
  }
  const prior = await getHostedCampaign(id);
  if (prior.status !== "draft") {
    throw new WebpushrError(
      "Only draft campaigns can be modified.",
      409,
      "validation_error",
    );
  }
  const plannedAt = localDateTimeToUtcIso(draft.plannedDate, draft.plannedTime, draft.timezone);
  const nextRevision = randomUUID();
  const nextImageAssetId =
    draft.imageAssetId !== undefined
      ? draft.imageAssetId
      : (prior.imageAssetId ?? null);

  const substantiveChanged = hasSubstantiveContentChanged(
    {
      notificationTitle: prior.notificationTitle,
      notificationMessage: prior.notificationMessage,
      targetUrl: prior.targetUrl,
      imageAssetId: prior.imageAssetId ?? null,
      audience: prior.audience,
    },
    {
      notificationTitle: draft.notificationTitle,
      notificationMessage: draft.notificationMessage,
      targetUrl: draft.targetUrl,
      imageAssetId: nextImageAssetId,
      audience: DEFAULT_WEBPUSHR_AUDIENCE,
    },
  );

  // Never mutate source_approval_status, source_approval_raw, source_approved_fingerprint, or original_*.
  const patch: Record<string, unknown> = {
    campaign_name: draft.campaignName,
    notification_title: draft.notificationTitle,
    notification_message: draft.notificationMessage,
    target_url: draft.targetUrl,
    planned_at: plannedAt,
    timezone: draft.timezone,
    audience: DEFAULT_WEBPUSHR_AUDIENCE,
    updated_by: actorUserId,
    revision: nextRevision,
  };
  if (draft.imageAssetId !== undefined) {
    patch.image_asset_id = draft.imageAssetId;
    if (draft.imageAssetId !== (prior.imageAssetId ?? null)) {
      patch.image_review_status = draft.imageAssetId ? "confirmed" : "no_image";
    }
  }
  if (substantiveChanged) {
    patch.reviewed_content_fingerprint = null;
    patch.reviewed_by = null;
    patch.reviewed_at = null;
    patch.review_reason = null;
    patch.review_status =
      prior.sourceApprovalStatus === "pending" || prior.sourceApprovalStatus === "rejected"
        ? "blocked"
        : "needs_review";
  }

  const { data, error } = await db
    .from(TABLE)
    .update(patch)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("status", "draft")
    .eq("revision", expectedRevision)
    .select(COLUMNS)
    .maybeSingle();

  if (error) throw storageFailure();
  if (!data) {
    const existing = await getHostedCampaign(id);
    if (existing.status !== "draft") {
      throw new WebpushrError(
        "Only draft campaigns can be modified.",
        409,
        "validation_error",
      );
    }
    throw new WebpushrError(
      "This draft was modified by another session. Reload the latest version before saving.",
      409,
      "validation_error",
    );
  }
  const row = data as CampaignRow;
  if (draft.imageAssetId !== undefined) {
    if (row.image_asset_id) {
      await setHostedAssetOrphanedAt(row.image_asset_id, null).catch(() => undefined);
    }
    if (prior?.imageAssetId && prior.imageAssetId !== row.image_asset_id) {
      await syncHostedAssetOrphanState(prior.imageAssetId);
    }
  }
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, [row]),
    resolveAssetSummaries([row]),
  ]);
  return mapRow(row, names, assets);
}

export async function duplicateHostedDraft(
  id: string,
  actorUserId: string,
): Promise<PushCampaign> {
  const db = requireDb();
  const source = await getHostedCampaign(id);
  const { data, error } = await db
    .from(TABLE)
    .insert({
      workspace_id: WORKSPACE_ID,
      connection_id: source.connectionId ?? null,
      connection_ownership_status: source.connectionId ? "assigned" : (source.connectionOwnershipStatus ?? "legacy_unassigned"),
      campaign_name: buildDuplicateCampaignName(source.campaignName),
      notification_title: source.notificationTitle,
      notification_message: source.notificationMessage,
      target_url: source.targetUrl,
      planned_at: source.plannedAt,
      timezone: source.timezone,
      audience: DEFAULT_WEBPUSHR_AUDIENCE,
      status: "draft",
      provider_campaign_id: null,
      // Share existing asset reference safely without duplicating physical .webp files.
      image_asset_id: source.imageAssetId ?? null,
      // Duplicated drafts never inherit scheduling authorization or review confirmation,
      // but preserve source provenance & baseline to prevent bypassing pending/rejected rules.
      source_provenance: "duplicate",
      source_approval_status: source.sourceApprovalStatus ?? null,
      source_approval_raw: source.sourceApprovalRaw ?? null,
      source_approved_fingerprint: source.sourceApprovedFingerprint ?? null,
      original_title: source.originalTitle ?? source.notificationTitle ?? null,
      original_message: source.originalMessage ?? source.notificationMessage ?? null,
      original_target_url: source.originalTargetUrl ?? source.targetUrl ?? null,
      original_image_asset_id: source.originalImageAssetId ?? source.imageAssetId ?? null,
      review_status:
        source.sourceApprovalStatus === "pending" || source.sourceApprovalStatus === "rejected"
          ? "blocked"
          : "needs_review",
      reviewed_content_fingerprint: null,
      reviewed_by: null,
      reviewed_at: null,
      review_reason: null,
      image_review_status: source.imageAssetId ? "needs_review" : "no_image",
      created_by: actorUserId,
      updated_by: actorUserId,
      revision: randomUUID(),
    })
    .select(COLUMNS)
    .single();
  if (error || !data) throw storageFailure();
  const row = data as CampaignRow;
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, [row]),
    resolveAssetSummaries([row]),
  ]);
  return mapRow(row, names, assets);
}

export async function deleteHostedDraft(
  id: string,
  expectedRevision?: string,
): Promise<void> {
  const db = requireDb();
  let query = db
    .from(TABLE)
    .delete()
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", id)
    .eq("status", "draft");
  if (expectedRevision) {
    query = query.eq("revision", expectedRevision);
  }
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw storageFailure();
  if (!data) {
    const existing = await getHostedCampaign(id);
    if (existing.status !== "draft") {
      throw new WebpushrError(
        "Only draft campaigns can be deleted.",
        409,
        "validation_error",
      );
    }
    throw new WebpushrError(
      "This draft changed in another session. Reload before deleting.",
      409,
      "validation_error",
    );
  }
}

export async function bulkDeleteHostedDrafts(
  items: { id: string; revision?: string }[],
): Promise<{ deletedIds: string[]; skipped: { id: string; reason: string }[] }> {
  const db = requireDb();
  const ids = Array.from(new Set(items.map((item) => item.id)));
  const expectedById = new Map(items.map((item) => [item.id, item.revision]));
  const { data: existingRows, error: readErr } = await db
    .from(TABLE)
    .select("id,status,revision")
    .eq("workspace_id", WORKSPACE_ID)
    .in("id", ids);
  if (readErr) throw storageFailure();

  const existingById = new Map(
    ((existingRows ?? []) as { id: string; status: CampaignStatus; revision: string }[]).map(
      (r) => [r.id, r],
    ),
  );

  const deletedIds: string[] = [];
  const skipped: { id: string; reason: string }[] = [];

  for (const id of ids) {
    const row = existingById.get(id);
    if (!row) {
      skipped.push({ id, reason: "Not found" });
      continue;
    }
    if (row.status !== "draft") {
      skipped.push({ id, reason: "Non-draft campaigns cannot be deleted" });
      continue;
    }
    const expectedRev = expectedById.get(id);
    if (expectedRev && row.revision !== expectedRev) {
      skipped.push({ id, reason: "Draft modified in another session" });
      continue;
    }
    let delQuery = db
      .from(TABLE)
      .delete()
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", id)
      .eq("status", "draft");
    if (expectedRev) delQuery = delQuery.eq("revision", expectedRev);
    const { data: deleted, error: delErr } = await delQuery.select("id").maybeSingle();
    if (delErr) {
      skipped.push({ id, reason: "Delete failed" });
    } else if (!deleted) {
      skipped.push({ id, reason: "Draft changed before deletion" });
    } else {
      deletedIds.push(id);
    }
  }

  return { deletedIds, skipped };
}

export interface AttachDraftImageItem {
  id: string;
  revision: string;
  imageAssetId: string;
  replaceExisting: boolean;
}

export interface AttachDraftImagesResult {
  updatedIds: string[];
  skipped: { id: string; reason: string }[];
}

export async function attachHostedDraftImages(
  items: readonly AttachDraftImageItem[],
  actorUserId: string,
): Promise<AttachDraftImagesResult> {
  const db = requireDb();
  const updatedIds: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const assetValidityCache = new Map<string, boolean>();

  for (const item of items) {
    let valid = assetValidityCache.get(item.imageAssetId);
    if (valid === undefined) {
      const found = await getHostedAssetById(item.imageAssetId).catch(() => null);
      valid = Boolean(found && found.deletionState === "active");
      assetValidityCache.set(item.imageAssetId, valid);
    }
    if (!valid) {
      skipped.push({ id: item.id, reason: "Image asset not found or unavailable." });
      continue;
    }

    const { data: current, error: readErr } = await db
      .from(TABLE)
      .select("id,status,revision,image_asset_id,image_review_status,source_approval_status,review_status")
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", item.id)
      .maybeSingle();

    if (readErr || !current) {
      skipped.push({ id: item.id, reason: "Campaign not found." });
      continue;
    }
    const row = current as {
      id: string;
      status: CampaignStatus;
      revision: string;
      image_asset_id: string | null;
      image_review_status: "confirmed" | "needs_review" | "ambiguous" | "unmatched" | "no_image" | null;
      source_approval_status: "approved" | "pending" | "rejected" | "unknown" | "missing" | null;
      review_status: "not_required" | "approved" | "needs_review" | "blocked" | "confirmed" | null;
    };
    if (row.status !== "draft") {
      skipped.push({ id: item.id, reason: "Only draft campaigns can be updated." });
      continue;
    }
    if (row.revision !== item.revision) {
      skipped.push({ id: item.id, reason: "Draft modified in another session." });
      continue;
    }
    if (row.image_asset_id && row.image_asset_id !== item.imageAssetId && !item.replaceExisting) {
      skipped.push({ id: item.id, reason: "Existing image requires confirmation to replace." });
      continue;
    }

    const replacingImage =
      Boolean(row.image_asset_id) && row.image_asset_id !== item.imageAssetId;
    const patch: Record<string, unknown> = {
      image_asset_id: item.imageAssetId,
      image_review_status: "confirmed",
      updated_by: actorUserId,
      revision: randomUUID(),
    };
    // Replacing an image (especially a previously confirmed one) invalidates prior content review.
    if (replacingImage || row.image_asset_id !== item.imageAssetId) {
      patch.reviewed_content_fingerprint = null;
      patch.reviewed_by = null;
      patch.reviewed_at = null;
      patch.review_reason = null;
      patch.review_status =
        row.source_approval_status === "pending" || row.source_approval_status === "rejected"
          ? "blocked"
          : "needs_review";
    }

    const { data: updated, error: updErr } = await db
      .from(TABLE)
      .update(patch)
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", item.id)
      .eq("status", "draft")
      .eq("revision", item.revision)
      .select("id")
      .maybeSingle();

    if (updErr || !updated) {
      skipped.push({ id: item.id, reason: "Draft changed before saving image." });
      continue;
    }

    updatedIds.push(item.id);
    await setHostedAssetOrphanedAt(item.imageAssetId, null).catch(() => undefined);
    if (row.image_asset_id && row.image_asset_id !== item.imageAssetId) {
      await syncHostedAssetOrphanState(row.image_asset_id);
    }
  }

  return { updatedIds, skipped };
}

export interface BulkUpdateDraftItem {
  id: string;
  revision: string;
  draft: CampaignDraftFields;
  remarks?: string | null;
}

export interface BulkUpdateDraftsResult {
  updatedIds: string[];
  conflicts: { id: string; reason: string }[];
  failed: { id: string; reason: string }[];
}

export async function bulkUpdateHostedDrafts(
  items: readonly BulkUpdateDraftItem[],
  actorUserId: string,
): Promise<BulkUpdateDraftsResult> {
  const db = requireDb();
  const updatedIds: string[] = [];
  const conflicts: { id: string; reason: string }[] = [];
  const failed: { id: string; reason: string }[] = [];

  for (const item of items) {
    if (typeof item.draft.imageAssetId === "string") {
      try {
        await assertHostedAssetExists(item.draft.imageAssetId);
      } catch {
        failed.push({ id: item.id, reason: "Selected image asset is unavailable." });
        continue;
      }
    }

    let plannedAt: string;
    try {
      plannedAt = localDateTimeToUtcIso(
        item.draft.plannedDate,
        item.draft.plannedTime,
        item.draft.timezone,
      );
    } catch {
      failed.push({ id: item.id, reason: "Invalid planned date or time." });
      continue;
    }

    const prior = await getHostedCampaign(item.id).catch(() => null);
    if (!prior) {
      failed.push({ id: item.id, reason: "Campaign not found." });
      continue;
    }
    const nextImageAssetId =
      item.draft.imageAssetId !== undefined
        ? item.draft.imageAssetId
        : (prior.imageAssetId ?? null);

    const substantiveChanged = hasSubstantiveContentChanged(
      {
        notificationTitle: prior.notificationTitle,
        notificationMessage: prior.notificationMessage,
        targetUrl: prior.targetUrl,
        imageAssetId: prior.imageAssetId ?? null,
        audience: prior.audience,
      },
      {
        notificationTitle: item.draft.notificationTitle,
        notificationMessage: item.draft.notificationMessage,
        targetUrl: item.draft.targetUrl,
        imageAssetId: nextImageAssetId,
        audience: DEFAULT_WEBPUSHR_AUDIENCE,
      },
    );

    // Preserves source_approval_status, source_approval_raw, source_approved_fingerprint, original_* & provider_campaign_id!
    const patch: Record<string, unknown> = {
      campaign_name: item.draft.campaignName,
      notification_title: item.draft.notificationTitle,
      notification_message: item.draft.notificationMessage,
      target_url: item.draft.targetUrl,
      planned_at: plannedAt,
      timezone: item.draft.timezone,
      audience: DEFAULT_WEBPUSHR_AUDIENCE,
      updated_by: actorUserId,
      revision: randomUUID(),
    };
    if (item.draft.imageAssetId !== undefined) {
      patch.image_asset_id = item.draft.imageAssetId;
      if (item.draft.imageAssetId !== (prior.imageAssetId ?? null)) {
        patch.image_review_status = item.draft.imageAssetId ? "confirmed" : "no_image";
      }
    }
    if (substantiveChanged) {
      patch.reviewed_content_fingerprint = null;
      patch.reviewed_by = null;
      patch.reviewed_at = null;
      patch.review_reason = null;
      patch.review_status =
        prior.sourceApprovalStatus === "pending" || prior.sourceApprovalStatus === "rejected"
          ? "blocked"
          : "needs_review";
    }
    if (item.remarks !== undefined) {
      patch.remarks = item.remarks;
    }

    const { data, error } = await db
      .from(TABLE)
      .update(patch)
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", item.id)
      .eq("status", "draft")
      .eq("revision", item.revision)
      .select("id,image_asset_id")
      .maybeSingle();

    if (error) {
      failed.push({ id: item.id, reason: "Database update failed." });
      continue;
    }
    if (!data) {
      const existing = await getHostedCampaign(item.id).catch(() => null);
      if (!existing) {
        failed.push({ id: item.id, reason: "Campaign not found." });
      } else if (existing.status !== "draft") {
        conflicts.push({ id: item.id, reason: "Non-draft campaigns cannot be modified." });
      } else {
        conflicts.push({
          id: item.id,
          reason: "Draft was modified by another session. Reload before saving.",
        });
      }
      continue;
    }

    const row = data as { id: string; image_asset_id: string | null };
    updatedIds.push(row.id);
    if (item.draft.imageAssetId !== undefined) {
      if (row.image_asset_id) {
        await setHostedAssetOrphanedAt(row.image_asset_id, null).catch(() => undefined);
      }
      if (prior?.imageAssetId && prior.imageAssetId !== row.image_asset_id) {
        await syncHostedAssetOrphanState(prior.imageAssetId);
      }
    }
  }

  return { updatedIds, conflicts, failed };
}

export async function confirmHostedCampaignReview(input: {
  id: string;
  expectedRevision: string;
  actorUserId: string;
  connectionFingerprint: string | null;
  reason?: string;
  confirmImage?: boolean;
}): Promise<PushCampaign> {
  const db = requireDb();
  const existing = await getHostedCampaign(input.id);
  if (existing.status !== "draft") {
    throw new WebpushrError("Only draft campaigns can be reviewed.", 409, "validation_error");
  }
  if (existing.revision !== input.expectedRevision) {
    throw new WebpushrError(
      "This draft was modified by another session. Reload before confirming review.",
      409,
      "validation_error",
    );
  }
  if (
    existing.sourceApprovalStatus === "pending" ||
    existing.sourceApprovalStatus === "rejected"
  ) {
    throw new WebpushrError(
      `Campaigns with ${existing.sourceApprovalStatus} source approval cannot be cleared by generic review.`,
      400,
      "validation_error",
    );
  }
  if (input.confirmImage && existing.imageAssetId) {
    await assertHostedAssetExists(existing.imageAssetId);
  }

  const reviewedFp = computeCampaignContentFingerprint({
    notificationTitle: existing.notificationTitle,
    notificationMessage: existing.notificationMessage,
    targetUrl: existing.targetUrl,
    imageAssetId: existing.imageAssetId ?? null,
    audience: existing.audience,
    connectionFingerprint: input.connectionFingerprint,
  });

  const patch: Record<string, unknown> = {
    review_status: "confirmed",
    reviewed_content_fingerprint: reviewedFp,
    reviewed_by: input.actorUserId,
    reviewed_at: new Date().toISOString(),
    review_reason: input.reason?.trim() || null,
    updated_by: input.actorUserId,
    revision: randomUUID(),
  };
  if (input.confirmImage) {
    patch.image_review_status = existing.imageAssetId ? "confirmed" : "no_image";
  }

  const { data, error } = await db
    .from(TABLE)
    .update(patch)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", input.id)
    .eq("status", "draft")
    .eq("revision", input.expectedRevision)
    .select(COLUMNS)
    .maybeSingle();

  if (error) throw storageFailure();
  if (!data) {
    throw new WebpushrError(
      "This draft changed in another session. Reload before confirming review.",
      409,
      "validation_error",
    );
  }

  const row = data as CampaignRow;
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, [row]),
    resolveAssetSummaries([row]),
  ]);
  return mapRow(row, names, assets);
}

export async function confirmHostedCampaignImage(input: {
  id: string;
  expectedRevision: string;
  actorUserId: string;
  resolution: "confirm_current" | "confirm_no_image";
}): Promise<PushCampaign> {
  const db = requireDb();
  const existing = await getHostedCampaign(input.id);
  if (existing.status !== "draft") {
    throw new WebpushrError("Only draft campaigns can be updated.", 409, "validation_error");
  }
  if (existing.revision !== input.expectedRevision) {
    throw new WebpushrError(
      "This draft was modified by another session. Reload before confirming image.",
      409,
      "validation_error",
    );
  }

  const patch: Record<string, unknown> = {
    updated_by: input.actorUserId,
    revision: randomUUID(),
  };

  if (input.resolution === "confirm_current") {
    if (!existing.imageAssetId) {
      throw new WebpushrError("No image is currently attached to this campaign.", 400, "validation_error");
    }
    await assertHostedAssetExists(existing.imageAssetId);
    patch.image_review_status = "confirmed";
  } else {
    patch.image_asset_id = null;
    patch.image_review_status = "no_image";
    if (existing.imageAssetId) {
      patch.reviewed_content_fingerprint = null;
      patch.reviewed_by = null;
      patch.reviewed_at = null;
      patch.review_reason = null;
      patch.review_status =
        existing.sourceApprovalStatus === "pending" || existing.sourceApprovalStatus === "rejected"
          ? "blocked"
          : "needs_review";
    }
  }

  const { data, error } = await db
    .from(TABLE)
    .update(patch)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", input.id)
    .eq("status", "draft")
    .eq("revision", input.expectedRevision)
    .select(COLUMNS)
    .maybeSingle();

  if (error) throw storageFailure();
  if (!data) {
    throw new WebpushrError(
      "This draft changed in another session. Reload before confirming image.",
      409,
      "validation_error",
    );
  }

  if (input.resolution === "confirm_no_image" && existing.imageAssetId) {
    await syncHostedAssetOrphanState(existing.imageAssetId);
  }

  const row = data as CampaignRow;
  const [names, assets] = await Promise.all([
    resolveProfileNames(db, [row]),
    resolveAssetSummaries([row]),
  ]);
  return mapRow(row, names, assets);
}
