import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  BUILTIN_FLOOTHINK_TEMPLATE_ID,
  createBuiltInFloothinkConfig,
  createBuiltInFloothinkRecord,
  quotationTemplateConfigSchema,
  type QuotationTemplateConfig,
  type QuotationTemplateRecord,
} from "@/features/quotation/template-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";

const WORKSPACE_ID = "default";
const TABLE = "quotation_templates";

export class TemplateNotFoundError extends Error {
  constructor(message = "Template not found.") {
    super(message);
    this.name = "TemplateNotFoundError";
  }
}

export class TemplateStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateStateError";
  }
}

export interface TemplateStoreContext {
  isLocal: boolean;
  actorUserId: string;
  actorIsAdmin: boolean;
  rootOverride?: string;
}

const mutexQueues = new Map<string, Promise<unknown>>();
async function withTemplateMutex<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const prev = mutexQueues.get(file) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const tail = prev.then(() => gate);
  mutexQueues.set(file, tail);
  await prev;
  try {
    return await withFileLock(file, fn);
  } finally {
    release();
    if (mutexQueues.get(file) === tail) mutexQueues.delete(file);
  }
}

function localTemplatesPath(root = dataDirectory()): string {
  return path.join(root, "quotations", "v1", "templates.json");
}

function ensureBuiltIn(records: QuotationTemplateRecord[]): QuotationTemplateRecord[] {
  const hasBuiltIn = records.some((r) => r.id === BUILTIN_FLOOTHINK_TEMPLATE_ID);
  const next = hasBuiltIn ? [...records] : [createBuiltInFloothinkRecord(), ...records];
  // Guarantee at least one active default
  const hasDefault = next.some((r) => r.status === "active" && r.isDefault);
  if (!hasDefault) {
    return next.map((r) =>
      r.id === BUILTIN_FLOOTHINK_TEMPLATE_ID
        ? { ...r, status: "active", isDefault: true }
        : r,
    );
  }
  return next;
}

async function readLocalTemplates(file: string): Promise<QuotationTemplateRecord[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return ensureBuiltIn(Array.isArray(parsed) ? (parsed as QuotationTemplateRecord[]) : []);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return ensureBuiltIn([]);
    }
    throw new Error("Could not read quotation templates.");
  }
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new Error("Supabase configuration is required for hosted quotation templates.");
  }
  return createSupabaseAdminClient();
}

function mapSupabaseRow(row: Record<string, unknown>): QuotationTemplateRecord {
  const config = quotationTemplateConfigSchema.parse(row.config);
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    name: String(row.name),
    description: String(row.description ?? ""),
    isBuiltIn: Boolean(row.is_built_in),
    isDefault: Boolean(row.is_default),
    status: row.status === "archived" ? "archived" : "active",
    version: Math.max(1, Math.trunc(Number(row.version ?? 1))),
    config,
    createdBy: (row.created_by as string | null) ?? null,
    updatedBy: (row.updated_by as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listQuotationTemplates(
  ctx: TemplateStoreContext,
  includeArchived = true,
): Promise<QuotationTemplateRecord[]> {
  let all: QuotationTemplateRecord[];
  if (ctx.isLocal) {
    all = await readLocalTemplates(localTemplatesPath(ctx.rootOverride));
  } else {
    const db = requireDb();
    const { data, error } = await db
      .from(TABLE)
      .select("*")
      .eq("workspace_id", WORKSPACE_ID)
      .order("is_default", { ascending: false })
      .order("is_built_in", { ascending: false })
      .order("updated_at", { ascending: false });
    if (error) throw new Error("Could not load quotation templates.");
    all = ensureBuiltIn(((data ?? []) as Record<string, unknown>[]).map(mapSupabaseRow));
  }

  return all
    .filter((t) => includeArchived || t.status === "active")
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        Number(b.isBuiltIn) - Number(a.isBuiltIn) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
}

export async function getQuotationTemplateById(
  templateId: string,
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord | null> {
  if (ctx.isLocal) {
    const all = await readLocalTemplates(localTemplatesPath(ctx.rootOverride));
    return all.find((t) => t.id === templateId) ?? null;
  }
  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", templateId)
    .maybeSingle();
  if (error) throw new Error("Could not load quotation template.");
  return data ? mapSupabaseRow(data as Record<string, unknown>) : null;
}

export async function createQuotationTemplate(
  input: { name: string; description?: string; config: QuotationTemplateConfig },
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  const cleanConfig = quotationTemplateConfigSchema.parse(input.config);
  const nowIso = new Date().toISOString();

  if (ctx.isLocal) {
    const file = localTemplatesPath(ctx.rootOverride);
    return withTemplateMutex(file, async () => {
      const current = await readLocalTemplates(file);
      const record: QuotationTemplateRecord = {
        id: randomUUID(),
        workspaceId: WORKSPACE_ID,
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        isBuiltIn: false,
        isDefault: false,
        status: "active",
        version: 1,
        config: cleanConfig,
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await writePrivateJson(file, [...current, record]);
      return record;
    });
  }

  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .insert({
      workspace_id: WORKSPACE_ID,
      name: input.name.trim(),
      description: (input.description ?? "").trim(),
      is_built_in: false,
      is_default: false,
      status: "active",
      version: 1,
      config: cleanConfig,
      created_by: ctx.actorUserId,
      updated_by: ctx.actorUserId,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error("Could not create quotation template.");
  return mapSupabaseRow(data as Record<string, unknown>);
}

export async function updateQuotationTemplate(
  templateId: string,
  input: { name: string; description?: string; config: QuotationTemplateConfig },
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  const cleanConfig = quotationTemplateConfigSchema.parse(input.config);
  const nowIso = new Date().toISOString();

  if (ctx.isLocal) {
    const file = localTemplatesPath(ctx.rootOverride);
    return withTemplateMutex(file, async () => {
      const current = await readLocalTemplates(file);
      const idx = current.findIndex((t) => t.id === templateId);
      if (idx < 0) throw new TemplateNotFoundError();
      const existing = current[idx]!;
      const updated: QuotationTemplateRecord = {
        ...existing,
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        version: existing.version + 1,
        config: cleanConfig,
        updatedBy: ctx.actorUserId,
        updatedAt: nowIso,
      };
      const next = [...current];
      next[idx] = updated;
      await writePrivateJson(file, next);
      return updated;
    });
  }

  const db = requireDb();
  const existing = await getQuotationTemplateById(templateId, ctx);
  if (!existing) throw new TemplateNotFoundError();

  const { data, error } = await db
    .from(TABLE)
    .update({
      name: input.name.trim(),
      description: (input.description ?? "").trim(),
      version: existing.version + 1,
      config: cleanConfig,
      updated_by: ctx.actorUserId,
      updated_at: nowIso,
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", templateId)
    .select("*")
    .single();
  if (error || !data) throw new Error("Could not update quotation template.");
  return mapSupabaseRow(data as Record<string, unknown>);
}

export async function duplicateQuotationTemplate(
  templateId: string,
  customName: string | undefined,
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  const source = await getQuotationTemplateById(templateId, ctx);
  if (!source) throw new TemplateNotFoundError();
  return createQuotationTemplate(
    {
      name: (customName?.trim() || `${source.name} (Copy)`).slice(0, 120),
      description: source.description,
      config: structuredClone(source.config),
    },
    ctx,
  );
}

export async function setDefaultQuotationTemplate(
  templateId: string,
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  const nowIso = new Date().toISOString();

  if (ctx.isLocal) {
    const file = localTemplatesPath(ctx.rootOverride);
    return withTemplateMutex(file, async () => {
      const current = await readLocalTemplates(file);
      const target = current.find((t) => t.id === templateId);
      if (!target) throw new TemplateNotFoundError();
      if (target.status !== "active") {
        throw new TemplateStateError("Cannot set an archived template as default.");
      }
      const next = current.map((t) => ({
        ...t,
        isDefault: t.id === templateId,
        updatedAt: t.id === templateId || t.isDefault ? nowIso : t.updatedAt,
      }));
      await writePrivateJson(file, next);
      return next.find((t) => t.id === templateId)!;
    });
  }

  const db = requireDb();
  const target = await getQuotationTemplateById(templateId, ctx);
  if (!target) throw new TemplateNotFoundError();
  if (target.status !== "active") {
    throw new TemplateStateError("Cannot set an archived template as default.");
  }

  await db
    .from(TABLE)
    .update({ is_default: false, updated_by: ctx.actorUserId, updated_at: nowIso })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("is_default", true);

  const { data, error } = await db
    .from(TABLE)
    .update({ is_default: true, updated_by: ctx.actorUserId, updated_at: nowIso })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", templateId)
    .select("*")
    .single();
  if (error || !data) throw new Error("Could not set default template.");
  return mapSupabaseRow(data as Record<string, unknown>);
}

export async function archiveQuotationTemplate(
  templateId: string,
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  const nowIso = new Date().toISOString();

  if (ctx.isLocal) {
    const file = localTemplatesPath(ctx.rootOverride);
    return withTemplateMutex(file, async () => {
      const current = await readLocalTemplates(file);
      const target = current.find((t) => t.id === templateId);
      if (!target) throw new TemplateNotFoundError();
      if (target.isBuiltIn) {
        throw new TemplateStateError("The built-in Floothink template cannot be archived.");
      }
      if (target.isDefault) {
        throw new TemplateStateError("Assign another default template before archiving this one.");
      }
      const next = current.map((t) =>
        t.id === templateId ? { ...t, status: "archived" as const, updatedAt: nowIso } : t,
      );
      await writePrivateJson(file, next);
      return next.find((t) => t.id === templateId)!;
    });
  }

  const db = requireDb();
  const target = await getQuotationTemplateById(templateId, ctx);
  if (!target) throw new TemplateNotFoundError();
  if (target.isBuiltIn) {
    throw new TemplateStateError("The built-in Floothink template cannot be archived.");
  }
  if (target.isDefault) {
    throw new TemplateStateError("Assign another default template before archiving this one.");
  }
  const { data, error } = await db
    .from(TABLE)
    .update({ status: "archived", updated_by: ctx.actorUserId, updated_at: nowIso })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", templateId)
    .select("*")
    .single();
  if (error || !data) throw new Error("Could not archive template.");
  return mapSupabaseRow(data as Record<string, unknown>);
}

export async function restoreQuotationTemplate(
  templateId: string,
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  const nowIso = new Date().toISOString();
  if (ctx.isLocal) {
    const file = localTemplatesPath(ctx.rootOverride);
    return withTemplateMutex(file, async () => {
      const current = await readLocalTemplates(file);
      const idx = current.findIndex((t) => t.id === templateId);
      if (idx < 0) throw new TemplateNotFoundError();
      const updated = { ...current[idx]!, status: "active" as const, updatedAt: nowIso };
      const next = [...current];
      next[idx] = updated;
      await writePrivateJson(file, next);
      return updated;
    });
  }

  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .update({ status: "active", updated_by: ctx.actorUserId, updated_at: nowIso })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", templateId)
    .select("*")
    .single();
  if (error || !data) throw new TemplateNotFoundError();
  return mapSupabaseRow(data as Record<string, unknown>);
}

export async function resetBuiltInQuotationTemplate(
  templateId: string,
  ctx: TemplateStoreContext,
): Promise<QuotationTemplateRecord> {
  if (templateId !== BUILTIN_FLOOTHINK_TEMPLATE_ID) {
    throw new TemplateStateError("Only the built-in Floothink template can be reset to default.");
  }
  return updateQuotationTemplate(
    templateId,
    {
      name: "Floothink Default",
      description:
        "Built-in sanitized quotation layout preserving original Floothink branding, A4 proportions, and 9 payment terms.",
      config: createBuiltInFloothinkConfig(),
    },
    ctx,
  );
}
