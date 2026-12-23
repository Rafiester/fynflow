import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  localDateTimeToUtcIso,
} from "@/features/webpushr/campaigns/calendar-utils";
import {
  CAMPAIGN_MESSAGE_MAX,
  CAMPAIGN_NAME_MAX,
  CAMPAIGN_TITLE_MAX,
  CAMPAIGN_URL_MAX,
  campaignDateSchema,
  campaignTimeSchema,
  campaignTimezoneSchema,
  type PushCampaign,
} from "@/features/webpushr/campaigns/model";
import {
  MAX_IMPORT_BATCH_SIZE,
  type BulkImportResult,
} from "@/features/webpushr/import/import-model";
import { DEFAULT_WEBPUSHR_AUDIENCE } from "@/features/webpushr/model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditTimeline } from "@/lib/auth/permissions";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
  requireActiveUser,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";
import {
  createLocalAssetMetadataStore,
  getHostedAssetById,
  setHostedAssetOrphanedAt,
} from "@/services/webpushr/assets/metadata";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { computeCampaignContentFingerprint } from "@/services/webpushr/content-fingerprint";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { resolveOperationalWebpushrConnection } from "@/services/webpushr/website-isolation";

export const runtime = "nodejs";

const WORKSPACE_ID = "default";

const importRowSchema = z
  .object({
    rowKey: z.string().min(1).max(64),
    sourceRowNumber: z.number().int().min(1).max(10_000),
    campaignName: z
      .string()
      .max(CAMPAIGN_NAME_MAX)
      .refine((v) => v.trim().length > 0, "Campaign name is required."),
    notificationTitle: z
      .string()
      .max(CAMPAIGN_TITLE_MAX, `Title exceeds ${CAMPAIGN_TITLE_MAX} characters.`)
      .refine((v) => v.trim().length > 0, "Notification title is required."),
    notificationMessage: z
      .string()
      .max(CAMPAIGN_MESSAGE_MAX, `Message exceeds ${CAMPAIGN_MESSAGE_MAX} characters.`)
      .refine((v) => v.trim().length > 0, "Notification message is required."),
    targetUrl: z
      .string()
      .max(CAMPAIGN_URL_MAX, `URL exceeds ${CAMPAIGN_URL_MAX} characters.`)
      .refine((val) => {
        try {
          const u = new URL(val.trim());
          return (u.protocol === "http:" || u.protocol === "https:") && !/\s/.test(val.trim());
        } catch {
          return false;
        }
      }, "Destination URL must be a valid HTTP or HTTPS URL."),
    plannedDate: campaignDateSchema,
    plannedTime: campaignTimeSchema,
    timezone: campaignTimezoneSchema,
    approvalStatus: z.enum(["approved", "pending", "rejected", "unknown", "missing"]),
    approvalRaw: z.string().max(120).nullable(),
    remarks: z.string().max(1000).nullable(),
    imageReference: z
      .object({
        raw: z.string().max(2000).nullable(),
        type: z.enum([
          "google_drive_folder",
          "google_drive_file",
          "direct_image_url",
          "article_url",
          "filename",
          "plain_text",
          "missing",
          "unknown",
        ]),
        label: z.string().max(500).nullable(),
        url: z.string().max(2000).nullable(),
        filename: z.string().max(255).nullable(),
      })
      .strict(),
    imageAssetId: z.string().uuid().nullable().optional(),
    imageMatchStatus: z
      .enum(["matched", "manual", "needs_review", "ambiguous", "unmatched", "no_image"])
      .optional(),
    originalContent: z
      .object({
        notificationTitle: z.string().max(1000).nullable().optional(),
        notificationMessage: z.string().max(2000).nullable().optional(),
        targetUrl: z.string().max(2000).nullable().optional(),
        hadImageReference: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const bulkImportSchema = z
  .object({
    batchId: z.string().uuid(),
    connectionId: z.string().uuid().optional(),
    sourceType: z.enum(["excel", "paste"]),
    sourceFilename: z.string().max(255).nullable(),
    sourceWorksheet: z.string().max(255).nullable(),
    rows: z
      .array(importRowSchema)
      .min(1, "Select at least one row to import.")
      .max(MAX_IMPORT_BATCH_SIZE, `Maximum ${MAX_IMPORT_BATCH_SIZE} rows per batch.`),
  })
  .strict();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

function dupKey(plannedAtIso: string, title: string, url: string): string {
  return `${Date.parse(plannedAtIso)}|${title.trim().toLowerCase()}|${url.trim().toLowerCase()}`;
}

function resolveImportApprovalFields(
  row: z.infer<typeof importRowSchema>,
  connectionFingerprint: string | null,
) {
  const originalTitle = row.originalContent?.notificationTitle ?? row.notificationTitle;
  const originalMessage = row.originalContent?.notificationMessage ?? row.notificationMessage;
  const originalTargetUrl = row.originalContent?.targetUrl ?? row.targetUrl;
  const imageAssetId = row.imageAssetId ?? null;

  // Determine image_review_status from deterministic match status + image reference expectation.
  let imageReviewStatus: "confirmed" | "needs_review" | "ambiguous" | "unmatched" | "no_image";
  if (row.imageMatchStatus === "ambiguous") {
    imageReviewStatus = "ambiguous";
  } else if (row.imageMatchStatus === "needs_review") {
    imageReviewStatus = "needs_review";
  } else if (row.imageMatchStatus === "unmatched") {
    imageReviewStatus = "unmatched";
  } else if (row.imageMatchStatus === "no_image") {
    imageReviewStatus = "no_image";
  } else if (row.imageMatchStatus === "matched" || row.imageMatchStatus === "manual") {
    imageReviewStatus = imageAssetId ? "confirmed" : "no_image";
  } else if (imageAssetId) {
    imageReviewStatus = "confirmed";
  } else if (
    row.originalContent?.hadImageReference ||
    (row.imageReference.type !== "missing" && row.imageReference.type !== "unknown")
  ) {
    imageReviewStatus = "unmatched";
  } else {
    imageReviewStatus = "no_image";
  }

  // Compute server-side baseline fingerprint strictly from ORIGINAL spreadsheet content
  // so edits made in Step 4 Review BEFORE first save are caught as modified_after_approval.
  const sourceApprovedFingerprint =
    row.approvalStatus === "approved"
      ? computeCampaignContentFingerprint({
          notificationTitle: originalTitle,
          notificationMessage: originalMessage,
          targetUrl: originalTargetUrl,
          imageAssetId,
          audience: DEFAULT_WEBPUSHR_AUDIENCE,
          connectionFingerprint,
        })
      : null;

  const currentFingerprint = computeCampaignContentFingerprint({
    notificationTitle: row.notificationTitle,
    notificationMessage: row.notificationMessage,
    targetUrl: row.targetUrl,
    imageAssetId,
    audience: DEFAULT_WEBPUSHR_AUDIENCE,
    connectionFingerprint,
  });

  const modifiedBeforeSave =
    row.approvalStatus === "approved" && sourceApprovedFingerprint !== currentFingerprint;

  let reviewStatus: "approved" | "needs_review" | "blocked";
  if (row.approvalStatus === "pending" || row.approvalStatus === "rejected") {
    reviewStatus = "blocked";
  } else if (row.approvalStatus === "approved") {
    reviewStatus = modifiedBeforeSave ? "needs_review" : "approved";
  } else {
    reviewStatus = "needs_review";
  }

  return {
    sourceProvenance: "import" as const,
    sourceApprovedFingerprint,
    originalTitle,
    originalMessage,
    originalTargetUrl,
    originalImageAssetId: imageAssetId,
    reviewStatus,
    imageReviewStatus,
  };
}

export async function POST(request: NextRequest) {
  let isLocal = false;
  let role: "administrator" | "project_manager" | "management_viewer" = "administrator";
  let actorUserId: string | null = null;

  if (allowsLocalWebpushr(request.headers)) {
    isLocal = true;
    role = "administrator";
    actorUserId = null;
  } else {
    const auth = await requireActiveUser();
    if (!auth.ok) {
      return jsonResponse({ error: auth.error }, auth.status);
    }
    if (auth.user.status !== "active") {
      return jsonResponse({ error: "An active account is required." }, 403);
    }
    role = auth.user.role;
    actorUserId = auth.user.id;
  }

  if (!canEditTimeline(role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  if (!isLocal) {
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

  const parsed = bulkImportSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message ?? "Invalid import payload." },
      400,
    );
  }

  const payload = parsed.data;
  const nowIso = new Date().toISOString();

  if (isLocal) {
    const file = path.join(dataDirectory(), "webpushr-campaigns", "v1", "campaigns.json");
    const result = await withFileLock(file, async () => {
      let existing: (PushCampaign & { importBatchId?: string; importRowKey?: string })[] = [];
      try {
        existing = JSON.parse(await readFile(file, "utf8")) as typeof existing;
        if (!Array.isArray(existing)) existing = [];
      } catch {
        existing = [];
      }

      const existingBatchRows = new Set(
        existing
          .filter((c) => c.importBatchId === payload.batchId && c.importRowKey)
          .map((c) => c.importRowKey!),
      );
      const existingDupKeys = new Set(
        existing
          .filter((c) => c.status !== "cancelled")
          .map((c) => dupKey(c.plannedAt, c.notificationTitle ?? "", c.targetUrl ?? "")),
      );

      const items: BulkImportResult["items"] = [];
      const created: typeof existing = [];
      let importedCount = 0;
      let skippedDuplicates = 0;
      let failedCount = 0;

      for (const row of payload.rows) {
        if (existingBatchRows.has(row.rowKey)) {
          skippedDuplicates += 1;
          items.push({
            rowKey: row.rowKey,
            sourceRowNumber: row.sourceRowNumber,
            status: "duplicate",
            error: "Already imported in this batch.",
          });
          continue;
        }
        try {
          const plannedAt = localDateTimeToUtcIso(row.plannedDate, row.plannedTime, row.timezone);
          const dk = dupKey(plannedAt, row.notificationTitle, row.targetUrl);
          if (existingDupKeys.has(dk)) {
            skippedDuplicates += 1;
            items.push({
              rowKey: row.rowKey,
              sourceRowNumber: row.sourceRowNumber,
              status: "duplicate",
              error: "Duplicate campaign already exists.",
            });
            continue;
          }

          if (row.imageAssetId) {
            const localMeta = await createLocalAssetMetadataStore().getById(row.imageAssetId);
            if (!localMeta || localMeta.deletionState !== "active") {
              failedCount += 1;
              items.push({
                rowKey: row.rowKey,
                sourceRowNumber: row.sourceRowNumber,
                status: "failed",
                error: "Selected campaign image could not be found.",
              });
              continue;
            }
          }

          const id = randomUUID();
          const approvalFields = resolveImportApprovalFields(row, null);
          created.push({
            id,
            campaignName: row.campaignName,
            notificationTitle: row.notificationTitle,
            notificationMessage: row.notificationMessage,
            targetUrl: row.targetUrl,
            plannedAt,
            timezone: row.timezone,
            audience: DEFAULT_WEBPUSHR_AUDIENCE,
            status: "draft", // Always draft — never schedules!
            providerCampaignId: null,
            imageAssetId: row.imageAssetId ?? null,
            sourceWorksheet: payload.sourceWorksheet,
            sourceRowNumber: row.sourceRowNumber,
            sourceProvenance: approvalFields.sourceProvenance,
            sourceApprovalStatus: row.approvalStatus,
            sourceApprovalRaw: row.approvalRaw,
            sourceApprovedFingerprint: approvalFields.sourceApprovedFingerprint,
            reviewedContentFingerprint: null,
            originalTitle: approvalFields.originalTitle,
            originalMessage: approvalFields.originalMessage,
            originalTargetUrl: approvalFields.originalTargetUrl,
            originalImageAssetId: approvalFields.originalImageAssetId,
            reviewStatus: approvalFields.reviewStatus,
            reviewedBy: null,
            reviewedByName: null,
            reviewedAt: null,
            reviewReason: null,
            imageReviewStatus: approvalFields.imageReviewStatus,
            remarks: row.remarks,
            imageReference: row.imageReference,
            createdBy: null,
            createdByName: "Local Workspace",
            updatedBy: null,
            updatedByName: "Local Workspace",
            createdAt: nowIso,
            updatedAt: nowIso,
            revision: randomUUID(),
            importBatchId: payload.batchId,
            importRowKey: row.rowKey,
          });
          if (row.imageAssetId) {
            await createLocalAssetMetadataStore()
              .setOrphanedAt(row.imageAssetId, null)
              .catch(() => undefined);
          }
          existingDupKeys.add(dk);
          importedCount += 1;
          items.push({
            rowKey: row.rowKey,
            sourceRowNumber: row.sourceRowNumber,
            status: "imported",
            campaignId: id,
          });
        } catch {
          failedCount += 1;
          items.push({
            rowKey: row.rowKey,
            sourceRowNumber: row.sourceRowNumber,
            status: "failed",
            error: "Could not normalize campaign date/time.",
          });
        }
      }

      if (created.length > 0) {
        await writePrivateJson(file, [...existing, ...created]);
      }

      return {
        batchId: payload.batchId,
        importedCount,
        skippedDuplicates,
        failedCount,
        items,
      } satisfies BulkImportResult;
    });

    return jsonResponse(result, 200);
  }

  // Hosted Supabase path
  if (!getSupabaseSecretKey()) {
    return jsonResponse(
      { error: "Campaign storage requires server-side Supabase configuration." },
      503,
    );
  }
  const db = createSupabaseAdminClient();
  const targetConnectionId =
    payload.connectionId ??
    request.nextUrl.searchParams.get("connectionId") ??
    null;
  const hostedConn = targetConnectionId
    ? await resolveOperationalWebpushrConnection(targetConnectionId, {
        isLocal: false,
      }).catch(() => null)
    : null;
  const connectionFingerprint = hostedConn?.connectionFingerprint ?? null;

  let existingQuery = db
    .from("webpushr_campaigns")
    .select("planned_at,notification_title,target_url,status,import_batch_id,import_row_key")
    .eq("workspace_id", WORKSPACE_ID);
  if (targetConnectionId) {
    existingQuery = existingQuery.eq("connection_id", targetConnectionId);
  }
  const { data: existingRows } = await existingQuery;

  const existingBatchRows = new Set<string>();
  const existingDupKeys = new Set<string>();
  for (const r of (existingRows ?? []) as {
    planned_at: string;
    notification_title: string | null;
    target_url: string | null;
    status: string;
    import_batch_id: string | null;
    import_row_key: string | null;
  }[]) {
    if (r.import_batch_id === payload.batchId && r.import_row_key) {
      existingBatchRows.add(r.import_row_key);
    }
    if (r.status !== "cancelled" && r.notification_title && r.target_url) {
      existingDupKeys.add(dupKey(r.planned_at, r.notification_title, r.target_url));
    }
  }

  const items: BulkImportResult["items"] = [];
  let importedCount = 0;
  let skippedDuplicates = 0;
  let failedCount = 0;

  for (const row of payload.rows) {
    if (existingBatchRows.has(row.rowKey)) {
      skippedDuplicates += 1;
      items.push({
        rowKey: row.rowKey,
        sourceRowNumber: row.sourceRowNumber,
        status: "duplicate",
        error: "Already imported in this batch.",
      });
      continue;
    }

    let plannedAt: string;
    try {
      plannedAt = localDateTimeToUtcIso(row.plannedDate, row.plannedTime, row.timezone);
    } catch {
      failedCount += 1;
      items.push({
        rowKey: row.rowKey,
        sourceRowNumber: row.sourceRowNumber,
        status: "failed",
        error: "Could not normalize campaign date/time.",
      });
      continue;
    }

    const dk = dupKey(plannedAt, row.notificationTitle, row.targetUrl);
    if (existingDupKeys.has(dk)) {
      skippedDuplicates += 1;
      items.push({
        rowKey: row.rowKey,
        sourceRowNumber: row.sourceRowNumber,
        status: "duplicate",
        error: "Duplicate campaign already exists.",
      });
      continue;
    }

    if (row.imageAssetId) {
      const assetMeta = await getHostedAssetById(row.imageAssetId).catch(() => null);
      if (!assetMeta || assetMeta.deletionState !== "active") {
        failedCount += 1;
        items.push({
          rowKey: row.rowKey,
          sourceRowNumber: row.sourceRowNumber,
          status: "failed",
          error: "Selected campaign image could not be found.",
        });
        continue;
      }
    }

    const approvalFields = resolveImportApprovalFields(row, connectionFingerprint);
    const { data: inserted, error: insertErr } = await db
      .from("webpushr_campaigns")
      .insert({
        workspace_id: WORKSPACE_ID,
        connection_id: targetConnectionId,
        connection_ownership_status: targetConnectionId ? "assigned" : "legacy_unassigned",
        campaign_name: row.campaignName,
        notification_title: row.notificationTitle,
        notification_message: row.notificationMessage,
        target_url: row.targetUrl,
        planned_at: plannedAt,
        timezone: row.timezone,
        audience: DEFAULT_WEBPUSHR_AUDIENCE,
        status: "draft", // Always draft — never schedules!
        provider_campaign_id: null,
        image_asset_id: row.imageAssetId ?? null,
        created_by: actorUserId,
        updated_by: actorUserId,
        revision: randomUUID(),
        import_batch_id: payload.batchId,
        import_row_key: row.rowKey,
        source_worksheet: payload.sourceWorksheet,
        source_row_number: row.sourceRowNumber,
        source_provenance: approvalFields.sourceProvenance,
        source_approval_status: row.approvalStatus,
        source_approval_raw: row.approvalRaw,
        source_approved_fingerprint: approvalFields.sourceApprovedFingerprint,
        reviewed_content_fingerprint: null,
        original_title: approvalFields.originalTitle,
        original_message: approvalFields.originalMessage,
        original_target_url: approvalFields.originalTargetUrl,
        original_image_asset_id: approvalFields.originalImageAssetId,
        review_status: approvalFields.reviewStatus,
        image_review_status: approvalFields.imageReviewStatus,
        remarks: row.remarks,
        image_reference_raw: row.imageReference.raw,
        image_reference_type: row.imageReference.type,
        image_reference_url: row.imageReference.url,
        image_reference_label: row.imageReference.label,
        image_reference_filename: row.imageReference.filename,
        imported_at: nowIso,
        imported_by: actorUserId,
      })
      .select("id")
      .single();

    if (insertErr) {
      if (insertErr.code === "23505") {
        skippedDuplicates += 1;
        items.push({
          rowKey: row.rowKey,
          sourceRowNumber: row.sourceRowNumber,
          status: "duplicate",
          error: "Already imported in this batch.",
        });
      } else {
        failedCount += 1;
        items.push({
          rowKey: row.rowKey,
          sourceRowNumber: row.sourceRowNumber,
          status: "failed",
          error: "Failed to save draft campaign.",
        });
      }
      continue;
    }

    existingDupKeys.add(dk);
    if (row.imageAssetId) {
      await setHostedAssetOrphanedAt(row.imageAssetId, null).catch(() => undefined);
    }
    importedCount += 1;
    items.push({
      rowKey: row.rowKey,
      sourceRowNumber: row.sourceRowNumber,
      status: "imported",
      campaignId: (inserted as { id: string }).id,
    });
  }

  await db
    .from("webpushr_campaign_import_batches")
    .upsert(
      {
        id: payload.batchId,
        workspace_id: WORKSPACE_ID,
        source_type: payload.sourceType,
        source_filename: payload.sourceFilename,
        source_worksheet: payload.sourceWorksheet,
        total_rows: payload.rows.length,
        imported_count: importedCount,
        skipped_duplicates: skippedDuplicates,
        failed_count: failedCount,
        imported_by: actorUserId,
      },
      { onConflict: "id" },
    )
    .then(() => undefined, () => undefined);

  return jsonResponse({
    batchId: payload.batchId,
    importedCount,
    skippedDuplicates,
    failedCount,
    items,
  } satisfies BulkImportResult);
}
