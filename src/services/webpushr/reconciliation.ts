import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  RECONCILIATION_ACTIONS,
  type ReconciliationAction,
  type ReportReconciliationLink,
} from "@/features/webpushr/reporting/reporting-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import {
  withFileLock,
  WorkspaceConflict,
  writePrivateJson,
} from "@/services/local/private-file";
import { WebpushrError } from "./errors";

const WORKSPACE_ID = "default";
const TABLE = "webpushr_report_reconciliation_links";

export interface StoredReconciliationLink extends ReportReconciliationLink {
  id: string;
  period: string;
  manualContentHash: string | null;
  campaignContentHash: string | null;
  revision: string;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const saveReconciliationSchema = z
  .object({
    period: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "Choose a valid month (YYYY-MM)."),
    manualRowId: z.string().uuid("Invalid manual row ID."),
    campaignId: z.string().uuid("Invalid campaign ID."),
    providerCampaignId: z.string().trim().min(1).max(64),
    action: z.enum(RECONCILIATION_ACTIONS),
    manualContentHash: z.string().max(64).nullable().optional(),
    campaignContentHash: z.string().max(64).nullable().optional(),
    expectedRevision: z.string().uuid().nullable().optional(),
  })
  .strict();

export const deleteReconciliationSchema = z
  .object({
    id: z.string().uuid("Invalid reconciliation ID."),
    period: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "Choose a valid month (YYYY-MM)."),
    expectedRevision: z.string().uuid().optional(),
  })
  .strict();

/**
 * Computes a lightweight identity hash over descriptive fields ONLY (title, date, url).
 * Intentionally excludes delivery statistics so routine sync updates NEVER invalidate links.
 */
export function computeReconciliationContentHash(input: {
  title?: string | null;
  reportingDate?: string | null;
  targetUrl?: string | null;
}): string {
  const payload = JSON.stringify({
    v: 1,
    title: (input.title ?? "").trim().toLowerCase(),
    date: (input.reportingDate ?? "").trim(),
    url: (input.targetUrl ?? "").trim().toLowerCase(),
  });
  return createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 24);
}

function mapRow(row: Record<string, unknown>): StoredReconciliationLink {
  return {
    id: String(row.id),
    period: String(row.period),
    manualRowId: String(row.manual_row_id),
    campaignId: String(row.campaign_id),
    providerCampaignId: String(row.provider_campaign_id),
    action: row.resolution as ReconciliationAction,
    manualContentHash: (row.manual_content_hash as string | null) ?? null,
    campaignContentHash: (row.campaign_content_hash as string | null) ?? null,
    revision: String(row.revision),
    createdBy: (row.created_by as string | null) ?? null,
    updatedBy: (row.updated_by as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function localFilePath(period: string, root = dataDirectory()): string {
  return path.join(root, "webpushr-reports", "v1", `reconciliation-${period}.json`);
}

async function readLocalLinks(file: string): Promise<StoredReconciliationLink[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredReconciliationLink[]) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new WebpushrError("Could not read local reconciliation links.", 500, "storage_error");
  }
}

export async function listReconciliationLinks(
  period: string,
  opts: { isLocal: boolean; rootOverride?: string },
): Promise<StoredReconciliationLink[]> {
  if (opts.isLocal) {
    return readLocalLinks(localFilePath(period, opts.rootOverride));
  }
  if (!getSupabaseSecretKey()) return [];
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("period", period)
    .order("created_at", { ascending: true });
  if (error) return [];
  return ((data ?? []) as Record<string, unknown>[]).map(mapRow);
}

export async function saveReconciliationLink(
  input: z.infer<typeof saveReconciliationSchema>,
  opts: { isLocal: boolean; actorUserId: string | null; rootOverride?: string },
): Promise<StoredReconciliationLink> {
  const nowIso = new Date().toISOString();

  if (opts.isLocal) {
    const file = localFilePath(input.period, opts.rootOverride);
    try {
      return await withFileLock(file, async () => {
        const current = await readLocalLinks(file);
        const idx = current.findIndex(
          (l) =>
            l.manualRowId === input.manualRowId &&
            l.campaignId === input.campaignId,
        );
        if (idx >= 0) {
          const existing = current[idx]!;
          if (
            input.expectedRevision &&
            existing.revision !== input.expectedRevision
          ) {
            throw new WebpushrError(
              "This reconciliation decision changed in another session. Reload before saving.",
              409,
              "validation_error",
            );
          }
          const updated: StoredReconciliationLink = {
            ...existing,
            action: input.action,
            providerCampaignId: input.providerCampaignId,
            manualContentHash: input.manualContentHash ?? existing.manualContentHash,
            campaignContentHash: input.campaignContentHash ?? existing.campaignContentHash,
            revision: randomUUID(),
            updatedBy: null,
            updatedAt: nowIso,
          };
          const next = [...current];
          next[idx] = updated;
          await writePrivateJson(file, next);
          return updated;
        }
        const created: StoredReconciliationLink = {
          id: randomUUID(),
          period: input.period,
          manualRowId: input.manualRowId,
          campaignId: input.campaignId,
          providerCampaignId: input.providerCampaignId,
          action: input.action,
          manualContentHash: input.manualContentHash ?? null,
          campaignContentHash: input.campaignContentHash ?? null,
          revision: randomUUID(),
          createdBy: null,
          updatedBy: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await writePrivateJson(file, [...current, created]);
        return created;
      });
    } catch (err) {
      if (err instanceof WorkspaceConflict) {
        throw new WebpushrError(err.message, 409, "validation_error");
      }
      if (err instanceof WebpushrError) throw err;
      throw new WebpushrError("Could not save reconciliation decision.", 500, "storage_error");
    }
  }

  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Reconciliation persistence requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  const db = createSupabaseAdminClient();
  const { data: existing } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("period", input.period)
    .eq("manual_row_id", input.manualRowId)
    .eq("campaign_id", input.campaignId)
    .maybeSingle();

  if (existing) {
    const existingRow = existing as Record<string, unknown>;
    if (
      input.expectedRevision &&
      String(existingRow.revision) !== input.expectedRevision
    ) {
      throw new WebpushrError(
        "This reconciliation decision changed in another session. Reload before saving.",
        409,
        "validation_error",
      );
    }
    const { data: updated, error } = await db
      .from(TABLE)
      .update({
        resolution: input.action,
        provider_campaign_id: input.providerCampaignId,
        manual_content_hash: input.manualContentHash ?? existingRow.manual_content_hash ?? null,
        campaign_content_hash: input.campaignContentHash ?? existingRow.campaign_content_hash ?? null,
        revision: randomUUID(),
        updated_by: opts.actorUserId,
      })
      .eq("id", String(existingRow.id))
      .eq("workspace_id", WORKSPACE_ID)
      .eq("revision", String(existingRow.revision))
      .select("*")
      .maybeSingle();
    if (error) {
      throw new WebpushrError("Could not update reconciliation link.", 503, "storage_error");
    }
    if (!updated) {
      throw new WebpushrError(
        "This reconciliation decision changed in another session. Reload before saving.",
        409,
        "validation_error",
      );
    }
    return mapRow(updated as Record<string, unknown>);
  }

  const { data: inserted, error } = await db
    .from(TABLE)
    .insert({
      workspace_id: WORKSPACE_ID,
      period: input.period,
      manual_row_id: input.manualRowId,
      campaign_id: input.campaignId,
      provider_campaign_id: input.providerCampaignId,
      resolution: input.action,
      manual_content_hash: input.manualContentHash ?? null,
      campaign_content_hash: input.campaignContentHash ?? null,
      revision: randomUUID(),
      created_by: opts.actorUserId,
      updated_by: opts.actorUserId,
    })
    .select("*")
    .single();
  if (error || !inserted) {
    throw new WebpushrError("Could not save reconciliation link.", 503, "storage_error");
  }
  return mapRow(inserted as Record<string, unknown>);
}

export async function deleteReconciliationLink(
  input: z.infer<typeof deleteReconciliationSchema>,
  opts: { isLocal: boolean; rootOverride?: string },
): Promise<boolean> {
  if (opts.isLocal) {
    const file = localFilePath(input.period, opts.rootOverride);
    return withFileLock(file, async () => {
      const current = await readLocalLinks(file);
      const found = current.find((l) => l.id === input.id);
      if (!found) return false;
      if (input.expectedRevision && found.revision !== input.expectedRevision) {
        throw new WebpushrError(
          "This reconciliation decision changed in another session. Reload before deleting.",
          409,
          "validation_error",
        );
      }
      await writePrivateJson(
        file,
        current.filter((l) => l.id !== input.id),
      );
      return true;
    });
  }

  if (!getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Reconciliation persistence requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }
  const db = createSupabaseAdminClient();
  let query = db
    .from(TABLE)
    .delete()
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", input.id);
  if (input.expectedRevision) {
    query = query.eq("revision", input.expectedRevision);
  }
  const { data, error } = await query.select("id").maybeSingle();
  if (error) {
    throw new WebpushrError("Could not delete reconciliation link.", 503, "storage_error");
  }
  return Boolean(data);
}
