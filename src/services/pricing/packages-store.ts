import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  CustomPackageItem,
  CustomPackageRecord,
} from "@/features/pricing/packages-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";

const WORKSPACE_ID = "default";
const PACKAGES_TABLE = "pricing_custom_packages";
const ITEMS_TABLE = "pricing_custom_package_items";

function localPackagesPath(root = dataDirectory()): string {
  return path.join(root, "pricing", "v1", "packages.json");
}

async function readLocalPackages(file: string): Promise<CustomPackageRecord[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CustomPackageRecord[]) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Could not read saved custom packages.");
  }
}

function mapSupabaseItemRow(row: Record<string, unknown>): CustomPackageItem {
  const freqKind = String(row.frequency_kind ?? "one_time");
  const frequency =
    freqKind === "monthly"
      ? {
          kind: "monthly" as const,
          months: Math.max(1, Math.trunc(Number(row.frequency_months ?? 1))),
        }
      : freqKind === "yearly"
        ? { kind: "yearly" as const }
        : { kind: "one_time" as const };

  return {
    itemKey: (row.item_key as string | null) ?? null,
    isCustom: Boolean(row.is_custom),
    section: String(row.section) as CustomPackageItem["section"],
    category: String(row.category),
    name: String(row.name),
    ...(row.description ? { description: String(row.description) } : {}),
    billingModel: String(row.billing_model),
    billingBucket: String(row.billing_bucket) as CustomPackageItem["billingBucket"],
    frequency,
    snapshotUnitPrice: Number(row.snapshot_unit_price ?? 0),
    overrideUnitPrice:
      row.override_unit_price === null || row.override_unit_price === undefined
        ? null
        : Number(row.override_unit_price),
    quantity: Math.max(1, Math.trunc(Number(row.quantity ?? 1))),
    markupPct: Number(row.markup_pct ?? 0),
  };
}

function mapSupabasePackageRow(
  row: Record<string, unknown>,
  items: CustomPackageItem[],
): CustomPackageRecord {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    ownerUserId: String(row.owner_user_id),
    name: String(row.name),
    description: (row.description as string | null) ?? null,
    items,
    createdBy: (row.created_by as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new Error("Supabase configuration is required for hosted Custom Packages.");
  }
  return createSupabaseAdminClient();
}

export async function listCustomPackages(opts: {
  isLocal: boolean;
  actorUserId: string;
  rootOverride?: string;
}): Promise<CustomPackageRecord[]> {
  if (opts.isLocal) {
    const all = await readLocalPackages(localPackagesPath(opts.rootOverride));
    return all
      .filter((p) => p.ownerUserId === opts.actorUserId)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  const db = requireDb();
  const { data: pkgRows, error: pkgErr } = await db
    .from(PACKAGES_TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("owner_user_id", opts.actorUserId)
    .order("updated_at", { ascending: false });

  if (pkgErr) throw new Error("Could not load saved custom packages.");
  if (!pkgRows || pkgRows.length === 0) return [];

  const ids = (pkgRows as { id: string }[]).map((r) => r.id);
  const { data: itemRows, error: itemErr } = await db
    .from(ITEMS_TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .in("package_id", ids)
    .order("position", { ascending: true });

  if (itemErr) throw new Error("Could not load custom package items.");

  const itemsByPkg = new Map<string, CustomPackageItem[]>();
  for (const row of (itemRows ?? []) as Record<string, unknown>[]) {
    const pkgId = String(row.package_id);
    const list = itemsByPkg.get(pkgId) ?? [];
    list.push(mapSupabaseItemRow(row));
    itemsByPkg.set(pkgId, list);
  }

  return (pkgRows as Record<string, unknown>[]).map((row) =>
    mapSupabasePackageRow(row, itemsByPkg.get(String(row.id)) ?? []),
  );
}

export async function getCustomPackageById(
  packageId: string,
  opts: { isLocal: boolean; actorUserId: string; rootOverride?: string },
): Promise<CustomPackageRecord | null> {
  if (opts.isLocal) {
    const all = await readLocalPackages(localPackagesPath(opts.rootOverride));
    const found = all.find(
      (p) => p.id === packageId && p.ownerUserId === opts.actorUserId,
    );
    return found ?? null;
  }

  const db = requireDb();
  const { data: pkgRow, error: pkgErr } = await db
    .from(PACKAGES_TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", packageId)
    .eq("owner_user_id", opts.actorUserId)
    .maybeSingle();

  if (pkgErr) throw new Error("Could not load custom package.");
  if (!pkgRow) return null;

  const { data: itemRows, error: itemErr } = await db
    .from(ITEMS_TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("package_id", packageId)
    .order("position", { ascending: true });

  if (itemErr) throw new Error("Could not load custom package items.");

  return mapSupabasePackageRow(
    pkgRow as Record<string, unknown>,
    ((itemRows ?? []) as Record<string, unknown>[]).map(mapSupabaseItemRow),
  );
}

export async function createCustomPackage(
  input: {
    name: string;
    description?: string | null;
    items: CustomPackageItem[];
  },
  opts: { isLocal: boolean; actorUserId: string; rootOverride?: string },
): Promise<CustomPackageRecord> {
  const nowIso = new Date().toISOString();

  if (opts.isLocal) {
    const file = localPackagesPath(opts.rootOverride);
    return withFileLock(file, async () => {
      const current = await readLocalPackages(file);
      const record: CustomPackageRecord = {
        id: randomUUID(),
        workspaceId: WORKSPACE_ID,
        ownerUserId: opts.actorUserId,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        items: input.items,
        createdBy: opts.actorUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await writePrivateJson(file, [record, ...current]);
      return record;
    });
  }

  const db = requireDb();
  const { data, error } = await db.rpc("save_pricing_custom_package", {
    p_workspace_id: WORKSPACE_ID,
    p_owner_user_id: opts.actorUserId,
    p_package_id: null,
    p_name: input.name.trim(),
    p_description: input.description?.trim() || null,
    p_items: input.items,
  });
  if (error || !data) {
    throw new Error(error?.message ?? "Could not save custom package.");
  }
  const createdId = String((data as { packageId: string }).packageId);
  const loaded = await getCustomPackageById(createdId, opts);
  if (!loaded) throw new Error("Saved package could not be reloaded.");
  return loaded;
}

export async function updateCustomPackage(
  packageId: string,
  input: {
    name: string;
    description?: string | null;
    items: CustomPackageItem[];
  },
  opts: { isLocal: boolean; actorUserId: string; rootOverride?: string },
): Promise<CustomPackageRecord | null> {
  const nowIso = new Date().toISOString();

  if (opts.isLocal) {
    const file = localPackagesPath(opts.rootOverride);
    return withFileLock(file, async () => {
      const current = await readLocalPackages(file);
      const idx = current.findIndex(
        (p) => p.id === packageId && p.ownerUserId === opts.actorUserId,
      );
      if (idx < 0) return null;
      const existing = current[idx]!;
      const updated: CustomPackageRecord = {
        ...existing,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        items: input.items,
        updatedAt: nowIso,
      };
      const next = [...current];
      next[idx] = updated;
      await writePrivateJson(file, next);
      return updated;
    });
  }

  const db = requireDb();
  const { error } = await db.rpc("save_pricing_custom_package", {
    p_workspace_id: WORKSPACE_ID,
    p_owner_user_id: opts.actorUserId,
    p_package_id: packageId,
    p_name: input.name.trim(),
    p_description: input.description?.trim() || null,
    p_items: input.items,
  });
  if (error) {
    if (error.message.toLowerCase().includes("not found")) return null;
    throw new Error(error.message);
  }
  return getCustomPackageById(packageId, opts);
}

export async function renameCustomPackage(
  packageId: string,
  input: { name: string; description?: string | null },
  opts: { isLocal: boolean; actorUserId: string; rootOverride?: string },
): Promise<CustomPackageRecord | null> {
  const nowIso = new Date().toISOString();

  if (opts.isLocal) {
    const file = localPackagesPath(opts.rootOverride);
    return withFileLock(file, async () => {
      const current = await readLocalPackages(file);
      const idx = current.findIndex(
        (p) => p.id === packageId && p.ownerUserId === opts.actorUserId,
      );
      if (idx < 0) return null;
      const existing = current[idx]!;
      const updated: CustomPackageRecord = {
        ...existing,
        name: input.name.trim(),
        description:
          input.description !== undefined
            ? input.description?.trim() || null
            : existing.description,
        updatedAt: nowIso,
      };
      const next = [...current];
      next[idx] = updated;
      await writePrivateJson(file, next);
      return updated;
    });
  }

  const db = requireDb();
  const patch: Record<string, unknown> = {
    name: input.name.trim(),
    updated_at: nowIso,
  };
  if (input.description !== undefined) {
    patch.description = input.description?.trim() || null;
  }
  const { data, error } = await db
    .from(PACKAGES_TABLE)
    .update(patch)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", packageId)
    .eq("owner_user_id", opts.actorUserId)
    .select("id")
    .maybeSingle();

  if (error) throw new Error("Could not rename custom package.");
  if (!data) return null;
  return getCustomPackageById(packageId, opts);
}

export async function duplicateCustomPackage(
  packageId: string,
  nameOverride: string | undefined,
  opts: { isLocal: boolean; actorUserId: string; rootOverride?: string },
): Promise<CustomPackageRecord | null> {
  const existing = await getCustomPackageById(packageId, opts);
  if (!existing) return null;
  const copyName = (nameOverride?.trim() || `${existing.name} (Copy)`).slice(0, 120);
  return createCustomPackage(
    {
      name: copyName,
      description: existing.description,
      items: existing.items.map((item) => ({ ...item })),
    },
    opts,
  );
}

export async function deleteCustomPackage(
  packageId: string,
  opts: { isLocal: boolean; actorUserId: string; rootOverride?: string },
): Promise<boolean> {
  if (opts.isLocal) {
    const file = localPackagesPath(opts.rootOverride);
    return withFileLock(file, async () => {
      const current = await readLocalPackages(file);
      const next = current.filter(
        (p) => !(p.id === packageId && p.ownerUserId === opts.actorUserId),
      );
      if (next.length === current.length) return false;
      await writePrivateJson(file, next);
      return true;
    });
  }

  const db = requireDb();
  const { data, error } = await db
    .from(PACKAGES_TABLE)
    .delete()
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", packageId)
    .eq("owner_user_id", opts.actorUserId)
    .select("id")
    .maybeSingle();

  if (error) throw new Error("Could not delete custom package.");
  return Boolean(data);
}
