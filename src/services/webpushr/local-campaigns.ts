import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  buildDuplicateCampaignName,
  type CampaignDraftFields,
  type CampaignImageAssetSummary,
  type PushCampaign,
} from "@/features/webpushr/campaigns/model";
import {
  localDateTimeToUtcIso,
  periodBoundsInTimeZone,
} from "@/features/webpushr/campaigns/calendar-utils";
import { DEFAULT_WEBPUSHR_AUDIENCE } from "@/features/webpushr/model";
import { dataDirectory } from "@/services/local/data-directory";
import {
  withFileLock,
  WorkspaceConflict,
  writePrivateJson,
} from "@/services/local/private-file";
import { createLocalAssetMetadataStore } from "./assets/metadata";
import {
  computeCampaignContentFingerprint,
  hasSubstantiveContentChanged,
} from "./content-fingerprint";
import { WebpushrError } from "./errors";

const LOCAL_ACTOR_NAME = "Local Workspace";

function campaignsFilePath(root = dataDirectory()): string {
  return path.join(root, "webpushr-campaigns", "v1", "campaigns.json");
}

async function readAll(file: string): Promise<PushCampaign[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new WebpushrError(
        "The local campaigns file is unreadable.",
        500,
        "storage_error",
      );
    }
    return parsed as PushCampaign[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    if (error instanceof WebpushrError) throw error;
    throw new WebpushrError(
      "Could not read local campaign data.",
      500,
      "storage_error",
    );
  }
}

async function mutateFile<T>(
  file: string,
  fn: (items: PushCampaign[]) => { next: PushCampaign[]; result: T },
): Promise<T> {
  try {
    return await withFileLock(file, async () => {
      const current = await readAll(file);
      const { next, result } = fn(current);
      await writePrivateJson(file, next);
      return result;
    });
  } catch (error) {
    if (error instanceof WorkspaceConflict) {
      throw new WebpushrError(error.message, 409, "validation_error");
    }
    if (error instanceof WebpushrError) throw error;
    throw new WebpushrError(
      "Could not save local campaign data.",
      500,
      "storage_error",
    );
  }
}

async function hydrateLocalAssets(
  items: PushCampaign[],
  metaRoot?: string,
): Promise<PushCampaign[]> {
  const ids = Array.from(
    new Set(
      items
        .map((i) => i.imageAssetId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  if (ids.length === 0) return items;
  const map = await createLocalAssetMetadataStore(metaRoot).getByIds(ids);
  return items.map((item) => {
    if (!item.imageAssetId) return { ...item, imageAsset: null };
    const record = map.get(item.imageAssetId);
    if (!record) return { ...item, imageAsset: null };
    const summary: CampaignImageAssetSummary = {
      id: record.id,
      fileName: record.originalFilename,
      mimeType: record.mimeType,
      width: record.width,
      height: record.height,
      sizeBytes: record.sizeBytes,
      visibility: record.visibility,
      previewUrl: `/api/workspace/webpushr/assets/${record.id}`,
    };
    return { ...item, imageAsset: summary };
  });
}

export function createLocalCampaignsStore(root?: string) {
  const file = campaignsFilePath(root);
  const assetsMeta = createLocalAssetMetadataStore(root);

  return {
    async list(opts: {
      period?: string;
      scope: "scheduler" | "history" | "all";
      timeZone: string;
      connectionId?: string;
      ownershipFilter?: "unassigned";
    }): Promise<PushCampaign[]> {
      let items = await readAll(file);
      if (opts.ownershipFilter === "unassigned") {
        items = items.filter(
          (item) =>
            !item.connectionId ||
            item.connectionOwnershipStatus === "legacy_unassigned" ||
            item.connectionOwnershipStatus === "ambiguous",
        );
      } else if (opts.connectionId) {
        items = items.filter((item) => item.connectionId === opts.connectionId);
      }
      if (opts.period) {
        const { startUtcIso, endUtcIso } = periodBoundsInTimeZone(
          opts.period,
          opts.timeZone,
        );
        const startMs = Date.parse(startUtcIso);
        const endMs = Date.parse(endUtcIso);
        items = items.filter((item) => {
          const ms = Date.parse(item.plannedAt);
          return ms >= startMs && ms < endMs;
        });
      }
      if (opts.scope === "history") {
        items = items
          .filter((item) => item.status !== "draft")
          .sort((a, b) => Date.parse(b.plannedAt) - Date.parse(a.plannedAt));
      } else {
        items = items.sort(
          (a, b) =>
            Date.parse(a.plannedAt) - Date.parse(b.plannedAt) ||
            a.id.localeCompare(b.id),
        );
      }
      return hydrateLocalAssets(items, root);
    },

    async get(id: string): Promise<PushCampaign> {
      const items = await readAll(file);
      const found = items.find((item) => item.id === id);
      if (!found) {
        throw new WebpushrError("Campaign not found.", 404, "validation_error");
      }
      const [hydrated] = await hydrateLocalAssets([found], root);
      return hydrated!;
    },

    async createDraft(
      draft: CampaignDraftFields,
      connectionId?: string,
    ): Promise<PushCampaign> {
      if (draft.imageAssetId) {
        const exists = await assetsMeta.getById(draft.imageAssetId);
        if (!exists || exists.deletionState !== "active") {
          throw new WebpushrError(
            "Referenced campaign image could not be found or is being removed.",
            400,
            "validation_error",
          );
        }
      }
      const created = await mutateFile(file, (items) => {
        const now = new Date().toISOString();
        const nextItem: PushCampaign = {
          id: randomUUID(),
          connectionId: connectionId ?? null,
          connectionOwnershipStatus: connectionId ? "assigned" : "legacy_unassigned",
          campaignName: draft.campaignName,
          notificationTitle: draft.notificationTitle,
          notificationMessage: draft.notificationMessage,
          targetUrl: draft.targetUrl,
          plannedAt: localDateTimeToUtcIso(
            draft.plannedDate,
            draft.plannedTime,
            draft.timezone,
          ),
          timezone: draft.timezone,
          audience: DEFAULT_WEBPUSHR_AUDIENCE,
          status: "draft",
          providerCampaignId: null,
          imageAssetId: draft.imageAssetId ?? null,
          sourceProvenance: "manual",
          reviewStatus: "needs_review",
          imageReviewStatus: draft.imageAssetId ? "confirmed" : "no_image",
          createdBy: null,
          createdByName: LOCAL_ACTOR_NAME,
          updatedBy: null,
          updatedByName: LOCAL_ACTOR_NAME,
          createdAt: now,
          updatedAt: now,
          revision: randomUUID(),
        };
        return { next: [...items, nextItem], result: nextItem };
      });
      if (created.imageAssetId) {
        await assetsMeta.setOrphanedAt(created.imageAssetId, null).catch(() => undefined);
      }
      const [hydrated] = await hydrateLocalAssets([created], root);
      return hydrated!;
    },

    async updateDraft(
      id: string,
      expectedRevision: string,
      draft: CampaignDraftFields,
    ): Promise<PushCampaign> {
      if (typeof draft.imageAssetId === "string") {
        const exists = await assetsMeta.getById(draft.imageAssetId);
        if (!exists || exists.deletionState !== "active") {
          throw new WebpushrError(
            "Referenced campaign image could not be found or is being removed.",
            400,
            "validation_error",
          );
        }
      }
      let previousAssetId: string | null = null;
      const updated = await mutateFile(file, (items) => {
        const index = items.findIndex((item) => item.id === id);
        if (index === -1) {
          throw new WebpushrError("Campaign not found.", 404, "validation_error");
        }
        const existing = items[index]!;
        previousAssetId = existing.imageAssetId ?? null;
        if (existing.status !== "draft") {
          throw new WebpushrError(
            "Only draft campaigns can be modified.",
            409,
            "validation_error",
          );
        }
        if (existing.revision !== expectedRevision) {
          throw new WebpushrError(
            "This draft was modified by another session. Reload the latest version before saving.",
            409,
            "validation_error",
          );
        }
        const nextImageAssetId =
          draft.imageAssetId !== undefined
            ? draft.imageAssetId
            : (existing.imageAssetId ?? null);
        const substantiveChanged = hasSubstantiveContentChanged(
          {
            notificationTitle: existing.notificationTitle,
            notificationMessage: existing.notificationMessage,
            targetUrl: existing.targetUrl,
            imageAssetId: existing.imageAssetId ?? null,
            audience: existing.audience,
          },
          {
            notificationTitle: draft.notificationTitle,
            notificationMessage: draft.notificationMessage,
            targetUrl: draft.targetUrl,
            imageAssetId: nextImageAssetId,
            audience: DEFAULT_WEBPUSHR_AUDIENCE,
          },
        );
        const imageChanged =
          draft.imageAssetId !== undefined &&
          draft.imageAssetId !== (existing.imageAssetId ?? null);

        // Preserves sourceApprovalStatus, sourceApprovalRaw, sourceApprovedFingerprint, original_*.
        const nextItem: PushCampaign = {
          ...existing,
          campaignName: draft.campaignName,
          notificationTitle: draft.notificationTitle,
          notificationMessage: draft.notificationMessage,
          targetUrl: draft.targetUrl,
          plannedAt: localDateTimeToUtcIso(
            draft.plannedDate,
            draft.plannedTime,
            draft.timezone,
          ),
          timezone: draft.timezone,
          audience: DEFAULT_WEBPUSHR_AUDIENCE,
          imageAssetId: nextImageAssetId,
          imageReviewStatus: imageChanged
            ? nextImageAssetId
              ? "confirmed"
              : "no_image"
            : existing.imageReviewStatus,
          ...(substantiveChanged
            ? {
                reviewStatus:
                  existing.sourceApprovalStatus === "pending" ||
                  existing.sourceApprovalStatus === "rejected"
                    ? "blocked"
                    : "needs_review",
                reviewedContentFingerprint: null,
                reviewedBy: null,
                reviewedByName: null,
                reviewedAt: null,
                reviewReason: null,
              }
            : {}),
          updatedBy: null,
          updatedByName: LOCAL_ACTOR_NAME,
          updatedAt: new Date().toISOString(),
          revision: randomUUID(),
        };
        const next = [...items];
        next[index] = nextItem;
        return { next, result: nextItem };
      });
      if (draft.imageAssetId !== undefined) {
        if (updated.imageAssetId) {
          await assetsMeta.setOrphanedAt(updated.imageAssetId, null).catch(() => undefined);
        }
        if (previousAssetId && previousAssetId !== updated.imageAssetId) {
          const allAfter = await readAll(file);
          const stillUsed = allAfter.some((i) => i.imageAssetId === previousAssetId);
          if (!stillUsed) {
            await assetsMeta
              .setOrphanedAt(previousAssetId, new Date().toISOString())
              .catch(() => undefined);
          }
        }
      }
      const [hydrated] = await hydrateLocalAssets([updated], root);
      return hydrated!;
    },

    async duplicateDraft(id: string): Promise<PushCampaign> {
      const copy = await mutateFile(file, (items) => {
        const source = items.find((item) => item.id === id);
        if (!source) {
          throw new WebpushrError("Campaign not found.", 404, "validation_error");
        }
        const now = new Date().toISOString();
        const nextItem: PushCampaign = {
          ...source,
          id: randomUUID(),
          campaignName: buildDuplicateCampaignName(source.campaignName),
          status: "draft",
          providerCampaignId: null,
          scheduledAt: null,
          scheduledBy: null,
          scheduledByName: null,
          lastScheduleErrorCode: null,
          lastScheduleError: null,
          // Share asset reference without duplicating physical .webp binary.
          imageAssetId: source.imageAssetId ?? null,
          // Never inherit review/scheduling authorization; keep provenance to prevent bypass.
          sourceProvenance: "duplicate",
          originalTitle: source.originalTitle ?? source.notificationTitle ?? null,
          originalMessage: source.originalMessage ?? source.notificationMessage ?? null,
          originalTargetUrl: source.originalTargetUrl ?? source.targetUrl ?? null,
          originalImageAssetId: source.originalImageAssetId ?? source.imageAssetId ?? null,
          reviewStatus:
            source.sourceApprovalStatus === "pending" ||
            source.sourceApprovalStatus === "rejected"
              ? "blocked"
              : "needs_review",
          reviewedContentFingerprint: null,
          reviewedBy: null,
          reviewedByName: null,
          reviewedAt: null,
          reviewReason: null,
          imageReviewStatus: source.imageAssetId ? "needs_review" : "no_image",
          createdBy: null,
          createdByName: LOCAL_ACTOR_NAME,
          updatedBy: null,
          updatedByName: LOCAL_ACTOR_NAME,
          createdAt: now,
          updatedAt: now,
          revision: randomUUID(),
        };
        return { next: [...items, nextItem], result: nextItem };
      });
      const [hydrated] = await hydrateLocalAssets([copy], root);
      return hydrated!;
    },

    async deleteDraft(id: string, expectedRevision?: string): Promise<void> {
      let detachedAssetId: string | null = null;
      await mutateFile(file, (items) => {
        const existing = items.find((item) => item.id === id);
        if (!existing) {
          throw new WebpushrError("Campaign not found.", 404, "validation_error");
        }
        if (existing.status !== "draft") {
          throw new WebpushrError(
            "Only draft campaigns can be deleted.",
            409,
            "validation_error",
          );
        }
        if (expectedRevision && existing.revision !== expectedRevision) {
          throw new WebpushrError(
            "This draft changed in another session. Reload before deleting.",
            409,
            "validation_error",
          );
        }
        detachedAssetId = existing.imageAssetId ?? null;
        return { next: items.filter((item) => item.id !== id), result: undefined };
      });
      if (detachedAssetId) {
        const remaining = await readAll(file);
        if (!remaining.some((i) => i.imageAssetId === detachedAssetId)) {
          await assetsMeta
            .setOrphanedAt(detachedAssetId, new Date().toISOString())
            .catch(() => undefined);
        }
      }
    },

    async detachAssetFromCampaigns(
      assetId: string,
      campaignIds: readonly string[],
    ): Promise<void> {
      const targetIds = new Set(campaignIds);
      await mutateFile(file, (items) => {
        const next = items.map((item) => {
          if (
            targetIds.has(item.id) &&
            item.imageAssetId === assetId &&
            (item.status === "sent" || item.status === "cancelled")
          ) {
            return {
              ...item,
              imageAssetId: null,
              imageRetentionRemovedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
          }
          return item;
        });
        return { next, result: undefined };
      });
    },

    async bulkDeleteDrafts(
      requested: { id: string; revision?: string }[],
    ): Promise<{ deletedIds: string[]; skipped: { id: string; reason: string }[] }> {
      return mutateFile(file, (items) => {
        const byId = new Map(items.map((item) => [item.id, item]));
        const deletedIds: string[] = [];
        const deletedSet = new Set<string>();
        const skipped: { id: string; reason: string }[] = [];
        const seen = new Set<string>();

        for (const req of requested) {
          if (seen.has(req.id)) continue;
          seen.add(req.id);
          const existing = byId.get(req.id);
          if (!existing) {
            skipped.push({ id: req.id, reason: "Not found" });
            continue;
          }
          if (existing.status !== "draft") {
            skipped.push({ id: req.id, reason: "Non-draft campaigns cannot be deleted" });
            continue;
          }
          if (req.revision && existing.revision !== req.revision) {
            skipped.push({ id: req.id, reason: "Draft modified in another session" });
            continue;
          }
          deletedIds.push(req.id);
          deletedSet.add(req.id);
        }

        return {
          next: items.filter((item) => !deletedSet.has(item.id)),
          result: { deletedIds, skipped },
        };
      });
    },

    async attachDraftImages(
      requests: readonly {
        id: string;
        revision: string;
        imageAssetId: string;
        replaceExisting: boolean;
      }[],
    ): Promise<{ updatedIds: string[]; skipped: { id: string; reason: string }[] }> {
      const validAssets = new Set<string>();
      for (const req of requests) {
        if (validAssets.has(req.imageAssetId)) continue;
        const found = await assetsMeta.getById(req.imageAssetId);
        if (found && found.deletionState === "active") {
          validAssets.add(req.imageAssetId);
        }
      }

      const previousAssetIds = new Set<string>();
      const attachedAssetIds = new Set<string>();

      const result = await mutateFile(file, (items) => {
        const next = [...items];
        const byIndex = new Map(next.map((c, idx) => [c.id, idx]));
        const updatedIds: string[] = [];
        const skipped: { id: string; reason: string }[] = [];

        for (const req of requests) {
          if (!validAssets.has(req.imageAssetId)) {
            skipped.push({ id: req.id, reason: "Image asset not found or unavailable." });
            continue;
          }
          const idx = byIndex.get(req.id);
          if (idx === undefined) {
            skipped.push({ id: req.id, reason: "Campaign not found." });
            continue;
          }
          const existing = next[idx]!;
          if (existing.status !== "draft") {
            skipped.push({ id: req.id, reason: "Only draft campaigns can be updated." });
            continue;
          }
          if (existing.revision !== req.revision) {
            skipped.push({ id: req.id, reason: "Draft modified in another session." });
            continue;
          }
          if (
            existing.imageAssetId &&
            existing.imageAssetId !== req.imageAssetId &&
            !req.replaceExisting
          ) {
            skipped.push({
              id: req.id,
              reason: "Existing image requires confirmation to replace.",
            });
            continue;
          }
          if (existing.imageAssetId && existing.imageAssetId !== req.imageAssetId) {
            previousAssetIds.add(existing.imageAssetId);
          }
          attachedAssetIds.add(req.imageAssetId);
          const imageChanged = existing.imageAssetId !== req.imageAssetId;
          next[idx] = {
            ...existing,
            imageAssetId: req.imageAssetId,
            imageReviewStatus: "confirmed",
            ...(imageChanged
              ? {
                  reviewStatus:
                    existing.sourceApprovalStatus === "pending" ||
                    existing.sourceApprovalStatus === "rejected"
                      ? "blocked"
                      : "needs_review",
                  reviewedContentFingerprint: null,
                  reviewedBy: null,
                  reviewedByName: null,
                  reviewedAt: null,
                  reviewReason: null,
                }
              : {}),
            updatedBy: null,
            updatedByName: LOCAL_ACTOR_NAME,
            updatedAt: new Date().toISOString(),
            revision: randomUUID(),
          };
          updatedIds.push(req.id);
        }

        return { next, result: { updatedIds, skipped } };
      });

      for (const id of attachedAssetIds) {
        await assetsMeta.setOrphanedAt(id, null).catch(() => undefined);
      }
      if (previousAssetIds.size > 0) {
        const remaining = await readAll(file);
        for (const id of previousAssetIds) {
          if (!remaining.some((c) => c.imageAssetId === id)) {
            await assetsMeta
              .setOrphanedAt(id, new Date().toISOString())
              .catch(() => undefined);
          }
        }
      }
      return result;
    },

    async bulkUpdateDrafts(
      requests: readonly {
        id: string;
        revision: string;
        draft: CampaignDraftFields;
        remarks?: string | null;
      }[],
    ): Promise<{
      updatedIds: string[];
      conflicts: { id: string; reason: string }[];
      failed: { id: string; reason: string }[];
    }> {
      const validAssets = new Set<string>();
      for (const req of requests) {
        if (typeof req.draft.imageAssetId === "string" && !validAssets.has(req.draft.imageAssetId)) {
          const found = await assetsMeta.getById(req.draft.imageAssetId);
          if (found && found.deletionState === "active") {
            validAssets.add(req.draft.imageAssetId);
          }
        }
      }

      const attachedAssets = new Set<string>();
      const detachedAssets = new Set<string>();

      const result = await mutateFile(file, (items) => {
        const next = [...items];
        const byIndex = new Map(next.map((c, idx) => [c.id, idx]));
        const updatedIds: string[] = [];
        const conflicts: { id: string; reason: string }[] = [];
        const failed: { id: string; reason: string }[] = [];

        for (const req of requests) {
          if (
            typeof req.draft.imageAssetId === "string" &&
            !validAssets.has(req.draft.imageAssetId)
          ) {
            failed.push({ id: req.id, reason: "Selected image asset is unavailable." });
            continue;
          }
          const idx = byIndex.get(req.id);
          if (idx === undefined) {
            failed.push({ id: req.id, reason: "Campaign not found." });
            continue;
          }
          const existing = next[idx]!;
          if (existing.status !== "draft") {
            conflicts.push({ id: req.id, reason: "Non-draft campaigns cannot be modified." });
            continue;
          }
          if (existing.revision !== req.revision) {
            conflicts.push({
              id: req.id,
              reason: "Draft was modified by another session. Reload before saving.",
            });
            continue;
          }

          let plannedAt: string;
          try {
            plannedAt = localDateTimeToUtcIso(
              req.draft.plannedDate,
              req.draft.plannedTime,
              req.draft.timezone,
            );
          } catch {
            failed.push({ id: req.id, reason: "Invalid planned date or time." });
            continue;
          }

          const nextAssetId =
            req.draft.imageAssetId !== undefined
              ? req.draft.imageAssetId
              : (existing.imageAssetId ?? null);

          if (existing.imageAssetId && existing.imageAssetId !== nextAssetId) {
            detachedAssets.add(existing.imageAssetId);
          }
          if (nextAssetId) {
            attachedAssets.add(nextAssetId);
          }

          const substantiveChanged = hasSubstantiveContentChanged(
            {
              notificationTitle: existing.notificationTitle,
              notificationMessage: existing.notificationMessage,
              targetUrl: existing.targetUrl,
              imageAssetId: existing.imageAssetId ?? null,
              audience: existing.audience,
            },
            {
              notificationTitle: req.draft.notificationTitle,
              notificationMessage: req.draft.notificationMessage,
              targetUrl: req.draft.targetUrl,
              imageAssetId: nextAssetId,
              audience: DEFAULT_WEBPUSHR_AUDIENCE,
            },
          );
          const imageChanged =
            req.draft.imageAssetId !== undefined &&
            req.draft.imageAssetId !== (existing.imageAssetId ?? null);

          // Preserves sourceApprovalStatus, sourceApprovalRaw, sourceApprovedFingerprint, original_*, sourceWorksheet, sourceRowNumber & providerCampaignId!
          next[idx] = {
            ...existing,
            campaignName: req.draft.campaignName,
            notificationTitle: req.draft.notificationTitle,
            notificationMessage: req.draft.notificationMessage,
            targetUrl: req.draft.targetUrl,
            plannedAt,
            timezone: req.draft.timezone,
            audience: DEFAULT_WEBPUSHR_AUDIENCE,
            imageAssetId: nextAssetId,
            imageReviewStatus: imageChanged
              ? nextAssetId
                ? "confirmed"
                : "no_image"
              : existing.imageReviewStatus,
            ...(substantiveChanged
              ? {
                  reviewStatus:
                    existing.sourceApprovalStatus === "pending" ||
                    existing.sourceApprovalStatus === "rejected"
                      ? "blocked"
                      : "needs_review",
                  reviewedContentFingerprint: null,
                  reviewedBy: null,
                  reviewedByName: null,
                  reviewedAt: null,
                  reviewReason: null,
                }
              : {}),
            remarks: req.remarks !== undefined ? req.remarks : (existing.remarks ?? null),
            updatedBy: null,
            updatedByName: LOCAL_ACTOR_NAME,
            updatedAt: new Date().toISOString(),
            revision: randomUUID(),
          };
          updatedIds.push(req.id);
        }

        return { next, result: { updatedIds, conflicts, failed } };
      });

      for (const id of attachedAssets) {
        await assetsMeta.setOrphanedAt(id, null).catch(() => undefined);
      }
      if (detachedAssets.size > 0) {
        const remaining = await readAll(file);
        for (const id of detachedAssets) {
          if (!remaining.some((c) => c.imageAssetId === id)) {
            await assetsMeta.setOrphanedAt(id, new Date().toISOString()).catch(() => undefined);
          }
        }
      }
      return result;
    },

    async confirmReview(input: {
      id: string;
      expectedRevision: string;
      connectionFingerprint?: string | null;
      reason?: string;
      confirmImage?: boolean;
    }): Promise<PushCampaign> {
      const targetBefore = await mutateFile(file, (items) => ({
        next: items,
        result: items.find((item) => item.id === input.id) ?? null,
      }));
      if (!targetBefore) {
        throw new WebpushrError("Campaign not found.", 404, "validation_error");
      }
      if (input.confirmImage && targetBefore.imageAssetId) {
        const exists = await assetsMeta.getById(targetBefore.imageAssetId);
        if (!exists || exists.deletionState !== "active") {
          throw new WebpushrError(
            "Referenced campaign image could not be found or is being removed.",
            400,
            "validation_error",
          );
        }
      }
      const updated = await mutateFile(file, (items) => {
        const index = items.findIndex((item) => item.id === input.id);
        if (index === -1) {
          throw new WebpushrError("Campaign not found.", 404, "validation_error");
        }
        const existing = items[index]!;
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
        const reviewedFp = computeCampaignContentFingerprint({
          notificationTitle: existing.notificationTitle,
          notificationMessage: existing.notificationMessage,
          targetUrl: existing.targetUrl,
          imageAssetId: existing.imageAssetId ?? null,
          audience: existing.audience,
          connectionFingerprint: input.connectionFingerprint ?? null,
        });
        const now = new Date().toISOString();
        const nextItem: PushCampaign = {
          ...existing,
          reviewStatus: "confirmed",
          reviewedContentFingerprint: reviewedFp,
          reviewedBy: null,
          reviewedByName: LOCAL_ACTOR_NAME,
          reviewedAt: now,
          reviewReason: input.reason?.trim() || null,
          ...(input.confirmImage
            ? { imageReviewStatus: existing.imageAssetId ? "confirmed" : "no_image" }
            : {}),
          updatedBy: null,
          updatedByName: LOCAL_ACTOR_NAME,
          updatedAt: now,
          revision: randomUUID(),
        };
        const next = [...items];
        next[index] = nextItem;
        return { next, result: nextItem };
      });
      const [hydrated] = await hydrateLocalAssets([updated], root);
      return hydrated!;
    },

    async confirmImage(input: {
      id: string;
      expectedRevision: string;
      resolution: "confirm_current" | "confirm_no_image";
    }): Promise<PushCampaign> {
      const current = await this.get(input.id);
      if (input.resolution === "confirm_current") {
        if (!current.imageAssetId) {
          throw new WebpushrError(
            "No image is currently attached to this campaign.",
            400,
            "validation_error",
          );
        }
        const exists = await assetsMeta.getById(current.imageAssetId);
        if (!exists || exists.deletionState !== "active") {
          throw new WebpushrError(
            "Referenced campaign image could not be found or is being removed.",
            400,
            "validation_error",
          );
        }
      }
      let detachedAssetId: string | null = null;
      const updated = await mutateFile(file, (items) => {
        const index = items.findIndex((item) => item.id === input.id);
        if (index === -1) {
          throw new WebpushrError("Campaign not found.", 404, "validation_error");
        }
        const existing = items[index]!;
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
        const now = new Date().toISOString();
        let nextItem: PushCampaign;
        if (input.resolution === "confirm_current") {
          nextItem = {
            ...existing,
            imageReviewStatus: "confirmed",
            updatedBy: null,
            updatedByName: LOCAL_ACTOR_NAME,
            updatedAt: now,
            revision: randomUUID(),
          };
        } else {
          detachedAssetId = existing.imageAssetId ?? null;
          nextItem = {
            ...existing,
            imageAssetId: null,
            imageReviewStatus: "no_image",
            ...(existing.imageAssetId
              ? {
                  reviewStatus:
                    existing.sourceApprovalStatus === "pending" ||
                    existing.sourceApprovalStatus === "rejected"
                      ? "blocked"
                      : "needs_review",
                  reviewedContentFingerprint: null,
                  reviewedBy: null,
                  reviewedByName: null,
                  reviewedAt: null,
                  reviewReason: null,
                }
              : {}),
            updatedBy: null,
            updatedByName: LOCAL_ACTOR_NAME,
            updatedAt: now,
            revision: randomUUID(),
          };
        }
        const next = [...items];
        next[index] = nextItem;
        return { next, result: nextItem };
      });
      if (detachedAssetId) {
        const remaining = await readAll(file);
        if (!remaining.some((i) => i.imageAssetId === detachedAssetId)) {
          await assetsMeta
            .setOrphanedAt(detachedAssetId, new Date().toISOString())
            .catch(() => undefined);
        }
      }
      const [hydrated] = await hydrateLocalAssets([updated], root);
      return hydrated!;
    },
  };
}

export const localWebpushrCampaigns = {
  list: (opts: {
    period?: string;
    scope: "scheduler" | "history" | "all";
    timeZone: string;
    connectionId?: string;
    ownershipFilter?: "unassigned";
  }) => createLocalCampaignsStore().list(opts),
  get: (id: string) => createLocalCampaignsStore().get(id),
  createDraft: (draft: CampaignDraftFields, connectionId?: string) =>
    createLocalCampaignsStore().createDraft(draft, connectionId),
  updateDraft: (id: string, expectedRevision: string, draft: CampaignDraftFields) =>
    createLocalCampaignsStore().updateDraft(id, expectedRevision, draft),
  duplicateDraft: (id: string) => createLocalCampaignsStore().duplicateDraft(id),
  deleteDraft: (id: string, expectedRevision?: string) =>
    createLocalCampaignsStore().deleteDraft(id, expectedRevision),
  bulkDeleteDrafts: (items: { id: string; revision?: string }[]) =>
    createLocalCampaignsStore().bulkDeleteDrafts(items),
  attachDraftImages: (
    items: readonly {
      id: string;
      revision: string;
      imageAssetId: string;
      replaceExisting: boolean;
    }[],
  ) => createLocalCampaignsStore().attachDraftImages(items),
  bulkUpdateDrafts: (
    items: readonly {
      id: string;
      revision: string;
      draft: CampaignDraftFields;
      remarks?: string | null;
    }[],
  ) => createLocalCampaignsStore().bulkUpdateDrafts(items),
  confirmReview: (input: {
    id: string;
    expectedRevision: string;
    connectionFingerprint?: string | null;
    reason?: string;
    confirmImage?: boolean;
  }) => createLocalCampaignsStore().confirmReview(input),
  confirmImage: (input: {
    id: string;
    expectedRevision: string;
    resolution: "confirm_current" | "confirm_no_image";
  }) => createLocalCampaignsStore().confirmImage(input),
};
