import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  countItemsBySection,
  type PricingCatalogItem,
  type PricingCatalogResponse,
  type PricingImportBatchSummary,
  type StoredPricingCatalogItem,
} from "@/features/pricing/model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";

const WORKSPACE_ID = "default";
const ITEMS_TABLE = "pricing_catalog_items";
const BATCHES_TABLE = "pricing_import_batches";

interface LocalPricingFile {
  items: StoredPricingCatalogItem[];
  lastBatch: PricingImportBatchSummary | null;
}

function localFilePath(root = dataDirectory()): string {
  return path.join(root, "pricing", "v1", "catalog.json");
}

async function readLocalCatalog(file: string): Promise<LocalPricingFile> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<LocalPricingFile>;
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      lastBatch: parsed.lastBatch ?? null,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { items: [], lastBatch: null };
    }
    throw new Error("Could not read local master pricing catalog.");
  }
}

function mapSupabaseItem(row: Record<string, unknown>): StoredPricingCatalogItem {
  const num = (v: unknown) =>
    v === null || v === undefined || v === "" ? null : Number(v);
  return {
    id: String(row.id),
    itemKey: String(row.item_key),
    section: row.section as StoredPricingCatalogItem["section"],
    category: String(row.category),
    scope: String(row.scope),
    billingModel: String(row.billing_model),
    costBasis: row.cost_basis as StoredPricingCatalogItem["costBasis"],
    currency: (row.currency as StoredPricingCatalogItem["currency"]) ?? "IDR",
    modalPrice: Number(row.modal_price),
    modalUsd: num(row.modal_usd),
    lowPrice: num(row.low_price),
    mediumPrice: num(row.medium_price),
    highPrice: num(row.high_price),
    sourceSheet: String(row.source_sheet),
    sourceRow: Number(row.source_row),
    updatedAt: String(row.updated_at),
  };
}

export async function loadMasterPricingCatalog(opts: {
  isLocal: boolean;
  rootOverride?: string;
}): Promise<PricingCatalogResponse> {
  if (opts.isLocal) {
    const local = await readLocalCatalog(localFilePath(opts.rootOverride));
    return {
      items: local.items,
      lastUpdatedAt: local.lastBatch?.importedAt ?? local.items[0]?.updatedAt ?? null,
      lastBatch: local.lastBatch,
      countsBySection: countItemsBySection(local.items),
    };
  }

  if (!getSupabaseSecretKey()) {
    throw new Error("Supabase configuration is required for hosted Master Pricing.");
  }
  const db = createSupabaseAdminClient();
  const [itemsRes, batchRes] = await Promise.all([
    db
      .from(ITEMS_TABLE)
      .select("*")
      .eq("workspace_id", WORKSPACE_ID)
      .order("section", { ascending: true })
      .order("source_row", { ascending: true }),
    db
      .from(BATCHES_TABLE)
      .select("*")
      .eq("workspace_id", WORKSPACE_ID)
      .order("imported_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (itemsRes.error) throw new Error("Could not load Master Pricing catalog.");
  const items = ((itemsRes.data ?? []) as Record<string, unknown>[]).map(mapSupabaseItem);
  const b = batchRes.data as Record<string, unknown> | null;
  const lastBatch: PricingImportBatchSummary | null = b
    ? {
        id: String(b.id),
        fileName: String(b.file_name),
        sheetName: String(b.sheet_name),
        addedCount: Number(b.added_count),
        updatedCount: Number(b.updated_count),
        removedCount: Number(b.removed_count),
        invalidCount: Number(b.invalid_count),
        totalValidCount: Number(b.total_valid_count),
        importedAt: String(b.imported_at),
      }
    : null;

  return {
    items,
    lastUpdatedAt: lastBatch?.importedAt ?? items[0]?.updatedAt ?? null,
    lastBatch,
    countsBySection: countItemsBySection(items),
  };
}

export async function replaceMasterPricingCatalog(
  input: {
    fileName: string;
    sheetName: string;
    addedCount: number;
    updatedCount: number;
    removedCount: number;
    invalidCount: number;
    items: PricingCatalogItem[];
  },
  opts: { isLocal: boolean; actorUserId: string | null; rootOverride?: string },
): Promise<{ batch: PricingImportBatchSummary; totalItems: number }> {
  if (!input.items.length) {
    throw new Error("Cannot commit an empty Master Pricing import.");
  }
  const nowIso = new Date().toISOString();

  if (opts.isLocal) {
    const file = localFilePath(opts.rootOverride);
    return withFileLock(file, async () => {
      const current = await readLocalCatalog(file);
      const idByKey = new Map(current.items.map((i) => [i.itemKey, i.id]));
      const nextItems: StoredPricingCatalogItem[] = input.items.map((item) => ({
        ...item,
        id: idByKey.get(item.itemKey) ?? randomUUID(),
        updatedAt: nowIso,
      }));
      const batch: PricingImportBatchSummary = {
        id: randomUUID(),
        fileName: input.fileName,
        sheetName: input.sheetName,
        addedCount: input.addedCount,
        updatedCount: input.updatedCount,
        removedCount: input.removedCount,
        invalidCount: input.invalidCount,
        totalValidCount: nextItems.length,
        importedAt: nowIso,
      };
      await writePrivateJson(file, { items: nextItems, lastBatch: batch });
      return { batch, totalItems: nextItems.length };
    });
  }

  if (!getSupabaseSecretKey()) {
    throw new Error("Supabase configuration is required for hosted Master Pricing.");
  }
  const db = createSupabaseAdminClient();
  const { data, error } = await db.rpc("replace_master_pricing_catalog", {
    p_workspace_id: WORKSPACE_ID,
    p_file_name: input.fileName,
    p_sheet_name: input.sheetName,
    p_imported_by: opts.actorUserId,
    p_added_count: input.addedCount,
    p_updated_count: input.updatedCount,
    p_removed_count: input.removedCount,
    p_invalid_count: input.invalidCount,
    p_items: input.items,
  });
  if (error || !data) {
    throw new Error(error?.message ?? "Could not commit Master Pricing import.");
  }
  const payload = data as { batchId: string; importedAt: string; totalItems: number };
  return {
    batch: {
      id: payload.batchId,
      fileName: input.fileName,
      sheetName: input.sheetName,
      addedCount: input.addedCount,
      updatedCount: input.updatedCount,
      removedCount: input.removedCount,
      invalidCount: input.invalidCount,
      totalValidCount: payload.totalItems,
      importedAt: payload.importedAt,
    },
    totalItems: payload.totalItems,
  };
}
