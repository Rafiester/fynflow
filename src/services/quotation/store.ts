import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  calculateQuotationTotals,
  quotationDocumentSchema,
  todayJakartaIso,
  type QuotationDocument,
} from "@/features/quotation/model";
import {
  DEFAULT_NUMBERING_CONFIG,
  formatQuotationNumber,
  formatRevisionNumber,
  parseQuotationDateParts,
  sanitizePrefix,
  sanitizeProjectCode,
  sanitizeRevisionSuffix,
  type QuotationNumberingConfig,
  type QuotationNumberingMode,
} from "@/features/quotation/numbering";
import {
  canCreateRevisionFromStatus,
  QUOTATION_TEMPLATE_VERSION,
  resolveNextQuotationStatus,
  type NonArchivedQuotationStatus,
  type QuotationListResponse,
  type QuotationRecord,
  type QuotationSort,
  type QuotationStatus,
  type QuotationStatusAction,
  type QuotationSummaryRecord,
  type QuotationTotalsSnapshot,
} from "@/features/quotation/persistence-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import { dataDirectory } from "@/services/local/data-directory";
import { withFileLock, writePrivateJson } from "@/services/local/private-file";

const WORKSPACE_ID = "default";
const TABLE = "quotations";
const SETTINGS_TABLE = "quotation_numbering_settings";
const SEQUENCES_TABLE = "quotation_number_sequences";

export class QuotationNotFoundError extends Error {
  constructor(message = "Quotation not found.") {
    super(message);
    this.name = "QuotationNotFoundError";
  }
}

export class QuotationForbiddenError extends Error {
  constructor(message = "You do not have permission to access this quotation.") {
    super(message);
    this.name = "QuotationForbiddenError";
  }
}

export class QuotationConflictError extends Error {
  readonly currentRevision: number;
  constructor(currentRevision: number) {
    super("This quotation was modified in another session. Reload the latest version to avoid overwriting changes.");
    this.name = "QuotationConflictError";
    this.currentRevision = currentRevision;
  }
}

export class QuotationStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotationStateError";
  }
}

export class QuotationDuplicateNumberError extends Error {
  readonly quoteNumber: string;
  constructor(quoteNumber: string) {
    super(`Quotation number "${quoteNumber}" is already assigned to another official quotation.`);
    this.name = "QuotationDuplicateNumberError";
    this.quoteNumber = quoteNumber;
  }
}

export interface QuotationStoreContext {
  isLocal: boolean;
  actorUserId: string;
  actorIsAdmin: boolean;
  rootOverride?: string;
}

export interface ListQuotationsFilter {
  search?: string;
  status: "active" | "all" | QuotationStatus;
  dateFrom?: string;
  dateTo?: string;
  sort: QuotationSort;
  grouped?: boolean;
  page: number;
  pageSize: number;
}

export interface FinalizeNumberingInput {
  numberingMode?: QuotationNumberingMode;
  projectCode?: string;
  prefix?: string;
  manualQuoteNumber?: string;
}

interface LocalNumberingState {
  config: QuotationNumberingConfig;
  sequences: Record<string, number>; // year string -> last allocated sequence
}

const localMutexQueues = new Map<string, Promise<unknown>>();

/**
 * Serializes concurrent in-process mutations against the same local JSON file
 * before acquiring the OS-level `withFileLock`, ensuring atomic sequential
 * number allocation and revision numbering under concurrent requests.
 */
async function withLocalMutex<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const previous = localMutexQueues.get(file) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  localMutexQueues.set(file, tail);
  await previous;
  try {
    return await withFileLock(file, fn);
  } finally {
    release();
    if (localMutexQueues.get(file) === tail) {
      localMutexQueues.delete(file);
    }
  }
}

function localQuotationsPath(root = dataDirectory()): string {
  return path.join(root, "quotations", "v1", "quotations.json");
}

function localSettingsPath(root = dataDirectory()): string {
  return path.join(root, "quotations", "v1", "numbering.json");
}

async function readLocalQuotations(file: string): Promise<QuotationRecord[]> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    // Normalize legacy Phase 12.2 records missing Phase 12.3 fields seamlessly.
    return (parsed as Partial<QuotationRecord>[]).map((r) => ({
      ...(r as QuotationRecord),
      revisionNumber: typeof r.revisionNumber === "number" ? r.revisionNumber : 0,
      rootQuotationId: r.rootQuotationId || r.id || "",
      baseQuoteNumber: r.baseQuoteNumber ?? r.quoteNumber ?? "",
      numberingMode: r.numberingMode === "automatic" ? "automatic" : "manual",
      projectCode: r.projectCode ?? "",
      revisionReason: r.revisionReason ?? "",
      sequenceYear: r.sequenceYear ?? null,
      sequenceNumber: r.sequenceNumber ?? null,
    }));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Could not read saved quotations.");
  }
}

async function readLocalNumbering(file: string): Promise<LocalNumberingState> {
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<LocalNumberingState>;
    return {
      config: {
        defaultMode:
          parsed.config?.defaultMode === "automatic" ? "automatic" : "manual",
        prefix: sanitizePrefix(parsed.config?.prefix ?? DEFAULT_NUMBERING_CONFIG.prefix),
        startingSequence: Math.max(
          1,
          Math.trunc(parsed.config?.startingSequence ?? DEFAULT_NUMBERING_CONFIG.startingSequence),
        ),
        revisionSuffix: sanitizeRevisionSuffix(
          parsed.config?.revisionSuffix ?? DEFAULT_NUMBERING_CONFIG.revisionSuffix,
        ),
      },
      sequences:
        parsed.sequences && typeof parsed.sequences === "object"
          ? parsed.sequences
          : {},
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { config: { ...DEFAULT_NUMBERING_CONFIG }, sequences: {} };
    }
    throw new Error("Could not read numbering settings.");
  }
}

function requireDb() {
  if (!getSupabaseSecretKey()) {
    throw new Error("Supabase configuration is required for hosted Quotations.");
  }
  return createSupabaseAdminClient();
}

function toSanitizedSnapshotAndTotals(rawDoc: QuotationDocument): {
  snapshot: QuotationDocument;
  totals: QuotationTotalsSnapshot;
} {
  const snapshot = quotationDocumentSchema.parse(rawDoc);
  const calc = calculateQuotationTotals(snapshot);
  return {
    snapshot,
    totals: {
      subtotal: calc.subtotal,
      asfAmount: calc.asfAmount,
      totalAfterAsf: calc.totalAfterAsf,
      vatAmount: calc.vatAmount,
      grandTotal: calc.grandTotal,
    },
  };
}

function toSummaryRecord(record: QuotationRecord): QuotationSummaryRecord {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    ownerUserId: record.ownerUserId,
    revision: record.revision,
    revisionNumber: record.revisionNumber,
    parentQuotationId: record.parentQuotationId,
    rootQuotationId: record.rootQuotationId || record.id,
    baseQuoteNumber: record.baseQuoteNumber,
    numberingMode: record.numberingMode,
    projectCode: record.projectCode,
    revisionReason: record.revisionReason,
    sequenceYear: record.sequenceYear,
    sequenceNumber: record.sequenceNumber,
    status: record.status,
    previousStatus: record.previousStatus,
    templateVersion: record.templateVersion,
    quoteNumber: record.quoteNumber,
    clientName: record.clientName,
    attention: record.attention,
    projectName: record.projectName,
    quotationDate: record.quotationDate,
    totals: record.totals,
    createdBy: record.createdBy,
    updatedBy: record.updatedBy,
    finalizedAt: record.finalizedAt,
    sentAt: record.sentAt,
    approvedAt: record.approvedAt,
    rejectedAt: record.rejectedAt,
    archivedAt: record.archivedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

// Explicit lightweight projection for list endpoints so full snapshots & embedded logos stay out of list payloads.
const SUMMARY_COLUMNS =
  "id,workspace_id,owner_user_id,revision,revision_number,parent_quotation_id,root_quotation_id,base_quote_number,numbering_mode,project_code,revision_reason,sequence_year,sequence_number,status,previous_status,template_version,quote_number,client_name,attention,project_name,quotation_date,subtotal,asf_amount,total_after_asf,vat_amount,grand_total,created_by,updated_by,finalized_at,sent_at,approved_at,rejected_at,archived_at,created_at,updated_at";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapSupabaseSummaryRow(row: Record<string, unknown>): QuotationSummaryRecord {
  const id = String(row.id);
  const quoteNumber = String(row.quote_number ?? "");
  return {
    id,
    workspaceId: String(row.workspace_id ?? WORKSPACE_ID),
    ownerUserId: String(row.owner_user_id),
    revision: Math.max(1, Math.trunc(Number(row.revision ?? 1))),
    revisionNumber: Math.max(0, Math.trunc(Number(row.revision_number ?? 0))),
    parentQuotationId: (row.parent_quotation_id as string | null) ?? null,
    rootQuotationId: String(row.root_quotation_id ?? id),
    baseQuoteNumber: String(row.base_quote_number ?? quoteNumber),
    numberingMode: row.numbering_mode === "automatic" ? "automatic" : "manual",
    projectCode: String(row.project_code ?? ""),
    revisionReason: String(row.revision_reason ?? ""),
    sequenceYear:
      row.sequence_year === null || row.sequence_year === undefined
        ? null
        : Math.trunc(Number(row.sequence_year)),
    sequenceNumber:
      row.sequence_number === null || row.sequence_number === undefined
        ? null
        : Math.trunc(Number(row.sequence_number)),
    status: String(row.status) as QuotationStatus,
    previousStatus: (row.previous_status as NonArchivedQuotationStatus | null) ?? null,
    templateVersion: String(row.template_version ?? QUOTATION_TEMPLATE_VERSION),
    quoteNumber,
    clientName: String(row.client_name ?? ""),
    attention: String(row.attention ?? ""),
    projectName: String(row.project_name ?? ""),
    quotationDate: String(row.quotation_date ?? ""),
    totals: {
      subtotal: Number(row.subtotal ?? 0),
      asfAmount: Number(row.asf_amount ?? 0),
      totalAfterAsf: Number(row.total_after_asf ?? 0),
      vatAmount: Number(row.vat_amount ?? 0),
      grandTotal: Number(row.grand_total ?? 0),
    },
    createdBy: (row.created_by as string | null) ?? null,
    updatedBy: (row.updated_by as string | null) ?? null,
    finalizedAt: (row.finalized_at as string | null) ?? null,
    sentAt: (row.sent_at as string | null) ?? null,
    approvedAt: (row.approved_at as string | null) ?? null,
    rejectedAt: (row.rejected_at as string | null) ?? null,
    archivedAt: (row.archived_at as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSupabaseRow(row: Record<string, unknown>): QuotationRecord {
  const summary = mapSupabaseSummaryRow(row);
  const parsedSnapshot = quotationDocumentSchema.parse(row.snapshot);
  const templateSnapshot =
    parsedSnapshot.templateSnapshot ??
    ((row.template_snapshot as QuotationDocument["templateSnapshot"]) ?? undefined);
  const templateId =
    parsedSnapshot.templateId ?? ((row.template_id as string | null) ?? undefined);
  return {
    ...summary,
    snapshot: {
      ...parsedSnapshot,
      ...(templateId ? { templateId } : {}),
      ...(templateSnapshot ? { templateSnapshot } : {}),
    },
  };
}

function isOfficialStatus(status: QuotationStatus): boolean {
  return (
    status === "finalized" ||
    status === "sent" ||
    status === "approved" ||
    status === "rejected"
  );
}

function matchesSearch(rec: QuotationSummaryRecord, needle: string): boolean {
  if (!needle) return true;
  const hay = [
    rec.quoteNumber,
    rec.baseQuoteNumber,
    rec.clientName,
    rec.projectName,
    rec.attention,
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

function sortRecords<T extends QuotationSummaryRecord>(records: T[], sort: QuotationSort): T[] {
  const copy = [...records];
  switch (sort) {
    case "updated_asc":
      return copy.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    case "date_desc":
      return copy.sort(
        (a, b) =>
          b.quotationDate.localeCompare(a.quotationDate) ||
          Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
      );
    case "grand_total_desc":
      return copy.sort(
        (a, b) =>
          b.totals.grandTotal - a.totals.grandTotal ||
          Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
      );
    case "updated_desc":
    default:
      return copy.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }
}

export async function getQuotationNumberingSettings(
  ctx: QuotationStoreContext,
  yearOverride?: number,
): Promise<{ config: QuotationNumberingConfig; nextSequence: number; year: number }> {
  const year = yearOverride ?? parseQuotationDateParts().year;

  if (ctx.isLocal) {
    const state = await readLocalNumbering(localSettingsPath(ctx.rootOverride));
    const last = state.sequences[String(year)] ?? 0;
    return {
      config: state.config,
      nextSequence: Math.max(last + 1, state.config.startingSequence),
      year,
    };
  }

  const db = requireDb();
  const [{ data: cfgRow }, { data: seqRow }] = await Promise.all([
    db
      .from(SETTINGS_TABLE)
      .select("*")
      .eq("workspace_id", WORKSPACE_ID)
      .maybeSingle(),
    db
      .from(SEQUENCES_TABLE)
      .select("last_sequence")
      .eq("workspace_id", WORKSPACE_ID)
      .eq("sequence_year", year)
      .maybeSingle(),
  ]);

  const config: QuotationNumberingConfig = cfgRow
    ? {
        defaultMode:
          (cfgRow as Record<string, unknown>).default_mode === "automatic"
            ? "automatic"
            : "manual",
        prefix: sanitizePrefix(String((cfgRow as Record<string, unknown>).prefix ?? "Quo.Proj")),
        startingSequence: Math.max(
          1,
          Math.trunc(Number((cfgRow as Record<string, unknown>).starting_sequence ?? 1)),
        ),
        revisionSuffix: sanitizeRevisionSuffix(
          String((cfgRow as Record<string, unknown>).revision_suffix ?? "R"),
        ),
      }
    : { ...DEFAULT_NUMBERING_CONFIG };

  const lastSeq = Number((seqRow as { last_sequence?: number } | null)?.last_sequence ?? 0);
  return {
    config,
    nextSequence: Math.max(lastSeq + 1, config.startingSequence),
    year,
  };
}

export async function updateQuotationNumberingSettings(
  config: QuotationNumberingConfig,
  ctx: QuotationStoreContext,
): Promise<QuotationNumberingConfig> {
  const normalized: QuotationNumberingConfig = {
    defaultMode: config.defaultMode,
    prefix: sanitizePrefix(config.prefix),
    startingSequence: Math.max(1, Math.trunc(config.startingSequence)),
    revisionSuffix: sanitizeRevisionSuffix(config.revisionSuffix),
  };

  if (ctx.isLocal) {
    const file = localSettingsPath(ctx.rootOverride);
    return withLocalMutex(file, async () => {
      const curr = await readLocalNumbering(file);
      await writePrivateJson(file, { ...curr, config: normalized });
      return normalized;
    });
  }

  const db = requireDb();
  const { error } = await db.from(SETTINGS_TABLE).upsert(
    {
      workspace_id: WORKSPACE_ID,
      default_mode: normalized.defaultMode,
      prefix: normalized.prefix,
      starting_sequence: normalized.startingSequence,
      revision_suffix: normalized.revisionSuffix,
      updated_by: ctx.actorUserId,
    },
    { onConflict: "workspace_id" },
  );
  if (error) throw new Error("Could not save numbering settings.");
  return normalized;
}

function buildGroupedSummaries(
  allAccessible: QuotationSummaryRecord[],
  filter: ListQuotationsFilter,
  searchNeedle: string,
): QuotationSummaryRecord[] {
  const families = new Map<string, QuotationSummaryRecord[]>();
  for (const rec of allAccessible) {
    const rootId = rec.rootQuotationId || rec.id;
    const list = families.get(rootId) ?? [];
    list.push(rec);
    families.set(rootId, list);
  }

  const summaries: QuotationSummaryRecord[] = [];
  for (const members of families.values()) {
    const orderedAsc = [...members].sort((a, b) => a.revisionNumber - b.revisionNumber);
    const latest = orderedAsc[orderedAsc.length - 1]!;

    // Match search against ANY revision in the family (original OR revision number!).
    const anyMatchesSearch = members.some((m) => matchesSearch(m, searchNeedle));
    if (!anyMatchesSearch) continue;

    // Status filter applies to the latest revision (or archived filter checks latest).
    if (filter.status === "active" && latest.status === "archived") continue;
    if (
      filter.status !== "active" &&
      filter.status !== "all" &&
      latest.status !== filter.status
    ) {
      continue;
    }

    if (filter.dateFrom && (!latest.quotationDate || latest.quotationDate < filter.dateFrom)) {
      continue;
    }
    if (filter.dateTo && (!latest.quotationDate || latest.quotationDate > filter.dateTo)) {
      continue;
    }

    const latestSummary: QuotationSummaryRecord = {
      ...latest,
      revisionCount: orderedAsc.length,
      isLatestRevision: true,
      familyRevisions: orderedAsc.map((m, idx) => ({
        ...m,
        isLatestRevision: idx === orderedAsc.length - 1,
      })),
    };
    summaries.push(latestSummary);
  }

  return sortRecords(summaries, filter.sort);
}

export async function listQuotations(
  filter: ListQuotationsFilter,
  ctx: QuotationStoreContext,
): Promise<QuotationListResponse> {
  const searchNeedle = (filter.search ?? "").trim().toLowerCase();
  const useGrouped = filter.grouped !== false;

  let accessible: QuotationSummaryRecord[];
  if (ctx.isLocal) {
    const all = await readLocalQuotations(localQuotationsPath(ctx.rootOverride));
    accessible = all
      .filter((r) => ctx.actorIsAdmin || r.ownerUserId === ctx.actorUserId)
      .map(toSummaryRecord);
  } else {
    const db = requireDb();
    let query = db.from(TABLE).select(SUMMARY_COLUMNS).eq("workspace_id", WORKSPACE_ID);
    if (!ctx.actorIsAdmin) query = query.eq("owner_user_id", ctx.actorUserId);
    const { data, error } = await query;
    if (error) throw new Error("Could not load quotations.");
    accessible = ((data ?? []) as unknown as Record<string, unknown>[]).map(mapSupabaseSummaryRow);
  }

  const ordered = useGrouped
    ? buildGroupedSummaries(accessible, filter, searchNeedle)
    : sortRecords(
        accessible.filter((rec) => {
          if (filter.status === "active" && rec.status === "archived") return false;
          if (
            filter.status !== "active" &&
            filter.status !== "all" &&
            rec.status !== filter.status
          ) {
            return false;
          }
          if (filter.dateFrom && (!rec.quotationDate || rec.quotationDate < filter.dateFrom)) {
            return false;
          }
          if (filter.dateTo && (!rec.quotationDate || rec.quotationDate > filter.dateTo)) {
            return false;
          }
          return matchesSearch(rec, searchNeedle);
        }),
        filter.sort,
      );

  const total = ordered.length;
  const totalPages = Math.max(1, Math.ceil(total / filter.pageSize));
  const safePage = Math.min(Math.max(1, filter.page), totalPages);
  const start = (safePage - 1) * filter.pageSize;

  return {
    quotations: ordered.slice(start, start + filter.pageSize),
    total,
    page: safePage,
    pageSize: filter.pageSize,
    totalPages,
  };
}

export async function getQuotationById(
  quotationId: string,
  ctx: QuotationStoreContext,
): Promise<QuotationRecord | null> {
  if (ctx.isLocal) {
    const all = await readLocalQuotations(localQuotationsPath(ctx.rootOverride));
    const found = all.find((q) => q.id === quotationId);
    if (!found) return null;
    if (!ctx.actorIsAdmin && found.ownerUserId !== ctx.actorUserId) {
      throw new QuotationForbiddenError();
    }
    return found;
  }

  const db = requireDb();
  const { data, error } = await db
    .from(TABLE)
    .select("*")
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", quotationId)
    .maybeSingle();

  if (error) throw new Error("Could not load quotation.");
  if (!data) return null;

  const record = mapSupabaseRow(data as Record<string, unknown>);
  if (!ctx.actorIsAdmin && record.ownerUserId !== ctx.actorUserId) {
    throw new QuotationForbiddenError();
  }
  return record;
}

export async function listQuotationRevisions(
  quotationId: string,
  ctx: QuotationStoreContext,
): Promise<QuotationRecord[]> {
  const target = await getQuotationById(quotationId, ctx);
  if (!target) throw new QuotationNotFoundError();
  const rootId = target.rootQuotationId || target.id;

  let members: QuotationRecord[];
  if (ctx.isLocal) {
    const all = await readLocalQuotations(localQuotationsPath(ctx.rootOverride));
    members = all.filter((q) => (q.rootQuotationId || q.id) === rootId);
  } else {
    const db = requireDb();
    const { data, error } = await db
      .from(TABLE)
      .select("*")
      .eq("workspace_id", WORKSPACE_ID)
      .eq("root_quotation_id", rootId)
      .order("revision_number", { ascending: true });
    if (error) throw new Error("Could not load revision history.");
    members = ((data ?? []) as Record<string, unknown>[]).map(mapSupabaseRow);
  }

  const ordered = members.sort((a, b) => a.revisionNumber - b.revisionNumber);
  return ordered.map((rec, idx) => ({
    ...rec,
    isLatestRevision: idx === ordered.length - 1,
  }));
}

export async function createQuotation(
  document: QuotationDocument,
  ctx: QuotationStoreContext,
  opts?: { numberingMode?: QuotationNumberingMode; projectCode?: string },
): Promise<QuotationRecord> {
  const { snapshot, totals } = toSanitizedSnapshotAndTotals(document);
  const nowIso = new Date().toISOString();
  const newId = randomUUID();
  const quoteNumber = snapshot.header.quoteNumber.trim();
  const numberingMode: QuotationNumberingMode =
    opts?.numberingMode === "automatic" ? "automatic" : "manual";
  const projectCode = sanitizeProjectCode(opts?.projectCode ?? "");

  if (ctx.isLocal) {
    const file = localQuotationsPath(ctx.rootOverride);
    return withLocalMutex(file, async () => {
      const current = await readLocalQuotations(file);
      const record: QuotationRecord = {
        id: newId,
        workspaceId: WORKSPACE_ID,
        ownerUserId: ctx.actorUserId,
        revision: 1,
        revisionNumber: 0,
        parentQuotationId: null,
        rootQuotationId: newId,
        baseQuoteNumber: quoteNumber,
        numberingMode,
        projectCode,
        revisionReason: "",
        sequenceYear: null,
        sequenceNumber: null,
        status: "draft",
        previousStatus: null,
        templateVersion: QUOTATION_TEMPLATE_VERSION,
        quoteNumber,
        clientName: snapshot.header.company.trim(),
        attention: snapshot.header.attention.trim(),
        projectName: snapshot.header.projectName.trim(),
        quotationDate: snapshot.header.quotationDate.trim(),
        totals,
        snapshot,
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
        finalizedAt: null,
        sentAt: null,
        approvedAt: null,
        rejectedAt: null,
        archivedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await writePrivateJson(file, [record, ...current]);
      return record;
    });
  }

  const db = requireDb();
  const { data, error } = await db.rpc("save_quotation", {
    p_workspace_id: WORKSPACE_ID,
    p_actor_user_id: ctx.actorUserId,
    p_actor_is_admin: ctx.actorIsAdmin,
    p_quotation_id: null,
    p_expected_revision: null,
    p_template_version: QUOTATION_TEMPLATE_VERSION,
    p_quote_number: quoteNumber,
    p_client_name: snapshot.header.company.trim(),
    p_attention: snapshot.header.attention.trim(),
    p_project_name: snapshot.header.projectName.trim(),
    p_quotation_date: snapshot.header.quotationDate.trim(),
    p_subtotal: totals.subtotal,
    p_asf_amount: totals.asfAmount,
    p_total_after_asf: totals.totalAfterAsf,
    p_vat_amount: totals.vatAmount,
    p_grand_total: totals.grandTotal,
    p_snapshot: snapshot,
  });

  if (error || !data) throw new Error(error?.message ?? "Could not save quotation.");
  const createdId = String((data as { id: string }).id);
  const safeTemplateId =
    snapshot.templateId && UUID_REGEX.test(snapshot.templateId) ? snapshot.templateId : null;
  await db
    .from(TABLE)
    .update({
      root_quotation_id: createdId,
      base_quote_number: quoteNumber,
      numbering_mode: numberingMode,
      project_code: projectCode,
      revision_number: 0,
      template_id: safeTemplateId,
      template_snapshot: snapshot.templateSnapshot ?? null,
    })
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", createdId);

  const reloaded = await getQuotationById(createdId, ctx);
  if (!reloaded) throw new Error("Saved quotation could not be reloaded.");
  return reloaded;
}

export async function updateQuotationDraft(
  quotationId: string,
  expectedRevision: number,
  document: QuotationDocument,
  ctx: QuotationStoreContext,
  opts?: { numberingMode?: QuotationNumberingMode; projectCode?: string },
): Promise<QuotationRecord> {
  const { snapshot, totals } = toSanitizedSnapshotAndTotals(document);
  const nowIso = new Date().toISOString();

  if (ctx.isLocal) {
    const file = localQuotationsPath(ctx.rootOverride);
    return withLocalMutex(file, async () => {
      const current = await readLocalQuotations(file);
      const idx = current.findIndex((q) => q.id === quotationId);
      if (idx < 0) throw new QuotationNotFoundError();
      const existing = current[idx]!;
      if (!ctx.actorIsAdmin && existing.ownerUserId !== ctx.actorUserId) {
        throw new QuotationForbiddenError();
      }
      if (existing.status !== "draft") {
        throw new QuotationStateError(
          `Cannot edit a ${existing.status} quotation directly. Create a revision instead.`,
        );
      }
      if (existing.revision !== expectedRevision) {
        throw new QuotationConflictError(existing.revision);
      }

      // Revision drafts preserve their locked business revision quote number (/R1, /R2...).
      const effectiveQuoteNumber =
        existing.revisionNumber > 0 && existing.quoteNumber
          ? existing.quoteNumber
          : snapshot.header.quoteNumber.trim();
      const effectiveSnapshot: QuotationDocument =
        effectiveQuoteNumber === snapshot.header.quoteNumber
          ? snapshot
          : {
              ...snapshot,
              header: { ...snapshot.header, quoteNumber: effectiveQuoteNumber },
            };

      const updated: QuotationRecord = {
        ...existing,
        revision: existing.revision + 1,
        quoteNumber: effectiveQuoteNumber,
        baseQuoteNumber:
          existing.revisionNumber > 0 ? existing.baseQuoteNumber : effectiveQuoteNumber,
        numberingMode:
          existing.revisionNumber > 0
            ? existing.numberingMode
            : (opts?.numberingMode ?? existing.numberingMode),
        projectCode:
          opts?.projectCode !== undefined
            ? sanitizeProjectCode(opts.projectCode)
            : existing.projectCode,
        clientName: effectiveSnapshot.header.company.trim(),
        attention: effectiveSnapshot.header.attention.trim(),
        projectName: effectiveSnapshot.header.projectName.trim(),
        quotationDate: effectiveSnapshot.header.quotationDate.trim(),
        totals,
        snapshot: effectiveSnapshot,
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
  const { data, error } = await db.rpc("save_quotation", {
    p_workspace_id: WORKSPACE_ID,
    p_actor_user_id: ctx.actorUserId,
    p_actor_is_admin: ctx.actorIsAdmin,
    p_quotation_id: quotationId,
    p_expected_revision: expectedRevision,
    p_template_version: QUOTATION_TEMPLATE_VERSION,
    p_quote_number: snapshot.header.quoteNumber.trim(),
    p_client_name: snapshot.header.company.trim(),
    p_attention: snapshot.header.attention.trim(),
    p_project_name: snapshot.header.projectName.trim(),
    p_quotation_date: snapshot.header.quotationDate.trim(),
    p_subtotal: totals.subtotal,
    p_asf_amount: totals.asfAmount,
    p_total_after_asf: totals.totalAfterAsf,
    p_vat_amount: totals.vatAmount,
    p_grand_total: totals.grandTotal,
    p_snapshot: snapshot,
  });

  if (error || !data) throw new Error(error?.message ?? "Could not update quotation.");
  const res = data as { status: string; currentRevision?: number; currentStatus?: string };
  if (res.status === "not_found") throw new QuotationNotFoundError();
  if (res.status === "forbidden") throw new QuotationForbiddenError();
  if (res.status === "locked") {
    throw new QuotationStateError(
      `Cannot edit a ${res.currentStatus ?? "locked"} quotation directly. Create a revision instead.`,
    );
  }
  if (res.status === "conflict") {
    throw new QuotationConflictError(Number(res.currentRevision ?? expectedRevision));
  }

  const safeTemplateId =
    snapshot.templateId && UUID_REGEX.test(snapshot.templateId) ? snapshot.templateId : null;
  const metaPatch: Record<string, unknown> = {};
  if (opts?.numberingMode) metaPatch.numbering_mode = opts.numberingMode;
  if (opts?.projectCode !== undefined) metaPatch.project_code = sanitizeProjectCode(opts.projectCode);
  if (snapshot.templateId !== undefined) metaPatch.template_id = safeTemplateId;
  if (snapshot.templateSnapshot !== undefined) metaPatch.template_snapshot = snapshot.templateSnapshot;
  if (Object.keys(metaPatch).length > 0) {
    await db.from(TABLE).update(metaPatch).eq("workspace_id", WORKSPACE_ID).eq("id", quotationId);
  }

  const reloaded = await getQuotationById(quotationId, ctx);
  if (!reloaded) throw new QuotationNotFoundError();
  return reloaded;
}

export async function transitionQuotationStatus(
  quotationId: string,
  expectedRevision: number,
  action: QuotationStatusAction,
  ctx: QuotationStoreContext,
  finalizeInput?: FinalizeNumberingInput,
): Promise<QuotationRecord> {
  const nowIso = new Date().toISOString();

  if (action === "finalize") {
    if (ctx.isLocal) {
      const file = localQuotationsPath(ctx.rootOverride);
      const settingsFile = localSettingsPath(ctx.rootOverride);
      return withLocalMutex(file, async () =>
        withLocalMutex(settingsFile, async () => {
          const current = await readLocalQuotations(file);
          const idx = current.findIndex((q) => q.id === quotationId);
          if (idx < 0) throw new QuotationNotFoundError();
          const existing = current[idx]!;
          if (!ctx.actorIsAdmin && existing.ownerUserId !== ctx.actorUserId) {
            throw new QuotationForbiddenError();
          }
          if (existing.status !== "draft") {
            throw new QuotationStateError(
              `Action "finalize" is not allowed when status is "${existing.status}".`,
            );
          }
          if (existing.revision !== expectedRevision) {
            throw new QuotationConflictError(existing.revision);
          }

          const numState = await readLocalNumbering(settingsFile);
          const mode = finalizeInput?.numberingMode ?? existing.numberingMode;
          const prefix = sanitizePrefix(finalizeInput?.prefix ?? numState.config.prefix);
          const projectCode = sanitizeProjectCode(
            finalizeInput?.projectCode ?? existing.projectCode,
          );
          const manualRaw = (finalizeInput?.manualQuoteNumber ?? existing.quoteNumber).trim();

          let quoteNumber = manualRaw;
          let baseQuoteNumber = existing.baseQuoteNumber || manualRaw;
          let seqYear = existing.sequenceYear;
          let seqNum = existing.sequenceNumber;

          if (existing.revisionNumber > 0 && existing.quoteNumber) {
            // Revision draft preserves pre-assigned revision number (/R1, /R2...).
            quoteNumber = existing.quoteNumber;
            baseQuoteNumber = existing.baseQuoteNumber || existing.quoteNumber;
          } else if (mode === "automatic" && !manualRaw) {
            const { year } = parseQuotationDateParts(existing.quotationDate);
            const last = numState.sequences[String(year)] ?? 0;
            const allocated = Math.max(last + 1, numState.config.startingSequence);
            numState.sequences[String(year)] = allocated;
            await writePrivateJson(settingsFile, numState);

            quoteNumber = formatQuotationNumber({
              sequence: allocated,
              prefix,
              projectCode,
              quotationDate: existing.quotationDate,
            });
            baseQuoteNumber = quoteNumber;
            seqYear = year;
            seqNum = allocated;
          }

          if (quoteNumber) {
            const duplicate = current.find(
              (other) =>
                other.id !== quotationId &&
                isOfficialStatus(other.status) &&
                other.quoteNumber.trim().toLowerCase() === quoteNumber.toLowerCase(),
            );
            if (duplicate) {
              throw new QuotationDuplicateNumberError(quoteNumber);
            }
          }

          const updatedSnapshot: QuotationDocument = {
            ...existing.snapshot,
            header: { ...existing.snapshot.header, quoteNumber },
          };

          const updated: QuotationRecord = {
            ...existing,
            revision: existing.revision + 1,
            status: "finalized",
            previousStatus: null,
            quoteNumber,
            baseQuoteNumber,
            numberingMode: mode,
            projectCode,
            sequenceYear: seqYear,
            sequenceNumber: seqNum,
            snapshot: updatedSnapshot,
            finalizedAt: nowIso,
            updatedBy: ctx.actorUserId,
            updatedAt: nowIso,
          };
          const next = [...current];
          next[idx] = updated;
          await writePrivateJson(file, next);
          return updated;
        }),
      );
    }

    const db = requireDb();
    const existing = await getQuotationById(quotationId, ctx);
    if (!existing) throw new QuotationNotFoundError();
    const { config } = await getQuotationNumberingSettings(ctx);
    const { year, romanMonth } = parseQuotationDateParts(existing.quotationDate);
    const mode = finalizeInput?.numberingMode ?? existing.numberingMode;
    const prefix = sanitizePrefix(finalizeInput?.prefix ?? config.prefix);
    const projectCode = sanitizeProjectCode(
      finalizeInput?.projectCode ?? existing.projectCode,
    );

    const { data, error } = await db.rpc("finalize_quotation", {
      p_workspace_id: WORKSPACE_ID,
      p_actor_user_id: ctx.actorUserId,
      p_actor_is_admin: ctx.actorIsAdmin,
      p_quotation_id: quotationId,
      p_expected_revision: expectedRevision,
      p_mode: mode,
      p_prefix: prefix,
      p_project_code: projectCode,
      p_manual_quote_number: (finalizeInput?.manualQuoteNumber ?? existing.quoteNumber).trim(),
      p_sequence_year: year,
      p_roman_month: romanMonth,
      p_starting_sequence: config.startingSequence,
    });
    if (error || !data) throw new Error(error?.message ?? "Could not finalize quotation.");
    const res = data as {
      status: string;
      currentRevision?: number;
      currentStatus?: string;
      quoteNumber?: string;
    };
    if (res.status === "not_found") throw new QuotationNotFoundError();
    if (res.status === "forbidden") throw new QuotationForbiddenError();
    if (res.status === "conflict") {
      throw new QuotationConflictError(Number(res.currentRevision ?? expectedRevision));
    }
    if (res.status === "locked") {
      throw new QuotationStateError(
        `Action "finalize" is not allowed when status is "${res.currentStatus ?? "locked"}".`,
      );
    }
    if (res.status === "duplicate_number") {
      throw new QuotationDuplicateNumberError(String(res.quoteNumber ?? ""));
    }

    const reloaded = await getQuotationById(quotationId, ctx);
    if (!reloaded) throw new QuotationNotFoundError();
    return reloaded;
  }

  // Non-finalize transitions (mark_sent, mark_approved, mark_rejected, archive, restore)
  if (ctx.isLocal) {
    const file = localQuotationsPath(ctx.rootOverride);
    return withLocalMutex(file, async () => {
      const current = await readLocalQuotations(file);
      const idx = current.findIndex((q) => q.id === quotationId);
      if (idx < 0) throw new QuotationNotFoundError();
      const existing = current[idx]!;
      if (!ctx.actorIsAdmin && existing.ownerUserId !== ctx.actorUserId) {
        throw new QuotationForbiddenError();
      }
      if (existing.revision !== expectedRevision) {
        throw new QuotationConflictError(existing.revision);
      }
      const transition = resolveNextQuotationStatus(
        existing.status,
        existing.previousStatus,
        action,
      );
      if (!transition) {
        throw new QuotationStateError(
          `Action "${action}" is not allowed when status is "${existing.status}".`,
        );
      }

      const updated: QuotationRecord = {
        ...existing,
        revision: existing.revision + 1,
        status: transition.nextStatus,
        previousStatus: transition.nextPreviousStatus,
        sentAt: action === "mark_sent" ? nowIso : existing.sentAt,
        approvedAt: action === "mark_approved" ? nowIso : existing.approvedAt,
        rejectedAt: action === "mark_rejected" ? nowIso : existing.rejectedAt,
        archivedAt:
          action === "archive"
            ? nowIso
            : action === "restore"
              ? null
              : existing.archivedAt,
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
  const existing = await getQuotationById(quotationId, ctx);
  if (!existing) throw new QuotationNotFoundError();
  if (existing.revision !== expectedRevision) {
    throw new QuotationConflictError(existing.revision);
  }
  const transition = resolveNextQuotationStatus(
    existing.status,
    existing.previousStatus,
    action,
  );
  if (!transition) {
    throw new QuotationStateError(
      `Action "${action}" is not allowed when status is "${existing.status}".`,
    );
  }

  const patch: Record<string, unknown> = {
    status: transition.nextStatus,
    previous_status: transition.nextPreviousStatus,
    revision: existing.revision + 1,
    updated_by: ctx.actorUserId,
    updated_at: nowIso,
  };
  if (action === "mark_sent") patch.sent_at = nowIso;
  if (action === "mark_approved") patch.approved_at = nowIso;
  if (action === "mark_rejected") patch.rejected_at = nowIso;
  if (action === "archive") patch.archived_at = nowIso;
  if (action === "restore") patch.archived_at = null;

  const { data, error } = await db
    .from(TABLE)
    .update(patch)
    .eq("workspace_id", WORKSPACE_ID)
    .eq("id", quotationId)
    .eq("revision", expectedRevision)
    .select("*")
    .maybeSingle();

  if (error) throw new Error("Could not update quotation status.");
  if (!data) {
    const latest = await getQuotationById(quotationId, ctx);
    throw new QuotationConflictError(latest?.revision ?? expectedRevision);
  }
  return mapSupabaseRow(data as Record<string, unknown>);
}

/**
 * Creates an independent draft copy resetting quote number, status, revisions, approvals, and timestamps.
 * Never modifies the original document.
 */
export async function duplicateQuotation(
  sourceId: string,
  keepClientInfo: boolean,
  ctx: QuotationStoreContext,
): Promise<QuotationRecord> {
  const source = await getQuotationById(sourceId, ctx);
  if (!source) throw new QuotationNotFoundError();

  const todayIso = todayJakartaIso();
  const clonedDoc: QuotationDocument = {
    header: {
      ...source.snapshot.header,
      quoteNumber: "",
      quotationDate: todayIso,
      attention: keepClientInfo ? source.snapshot.header.attention : "",
      company: keepClientInfo ? source.snapshot.header.company : "",
    },
    items: source.snapshot.items.map((item) => ({
      ...item,
      id: randomUUID(),
      scopeItems: item.scopeItems.map((s) => ({ ...s, id: randomUUID() })),
    })),
    financial: { ...source.snapshot.financial },
    paymentTerms: source.snapshot.paymentTerms.map((t) => ({ ...t, id: randomUUID() })),
    approval: {
      ...source.snapshot.approval,
      clientCompany: keepClientInfo ? source.snapshot.approval.clientCompany : "",
      clientRepresentative: "",
      clientPosition: "",
    },
    footerText: source.snapshot.footerText,
  };

  return createQuotation(clonedDoc, ctx, {
    numberingMode: source.numberingMode,
    projectCode: source.projectCode,
  });
}

/**
 * Creates a linked business revision draft (`/R1`, `/R2`...) from an eligible
 * finalized, sent, approved, or rejected quotation without modifying the source snapshot.
 */
export async function createQuotationRevision(
  sourceId: string,
  reason: string,
  ctx: QuotationStoreContext,
): Promise<QuotationRecord> {
  const cleanReason = reason.trim().slice(0, 500);
  const { config } = await getQuotationNumberingSettings(ctx);

  if (ctx.isLocal) {
    const file = localQuotationsPath(ctx.rootOverride);
    return withLocalMutex(file, async () => {
      const current = await readLocalQuotations(file);
      const src = current.find((q) => q.id === sourceId);
      if (!src) throw new QuotationNotFoundError();
      if (!ctx.actorIsAdmin && src.ownerUserId !== ctx.actorUserId) {
        throw new QuotationForbiddenError();
      }
      if (!canCreateRevisionFromStatus(src.status)) {
        throw new QuotationStateError(
          `Cannot create a revision from a "${src.status}" quotation.`,
        );
      }

      const rootId = src.rootQuotationId || src.id;
      const family = current.filter((q) => (q.rootQuotationId || q.id) === rootId);
      const maxRev = family.reduce((max, q) => Math.max(max, q.revisionNumber), 0);
      const nextRev = maxRev + 1;
      const baseNum = (src.baseQuoteNumber || src.quoteNumber).trim();
      const revQuoteNumber = baseNum
        ? formatRevisionNumber(baseNum, nextRev, config.revisionSuffix)
        : "";
      const nowIso = new Date().toISOString();

      const revSnapshot: QuotationDocument = {
        ...src.snapshot,
        header: {
          ...src.snapshot.header,
          quoteNumber: revQuoteNumber,
        },
        items: src.snapshot.items.map((item) => ({
          ...item,
          scopeItems: item.scopeItems.map((s) => ({ ...s })),
        })),
        paymentTerms: src.snapshot.paymentTerms.map((t) => ({ ...t })),
        approval: { ...src.snapshot.approval },
        financial: { ...src.snapshot.financial },
      };

      const { snapshot, totals } = toSanitizedSnapshotAndTotals(revSnapshot);

      const created: QuotationRecord = {
        id: randomUUID(),
        workspaceId: WORKSPACE_ID,
        ownerUserId: src.ownerUserId,
        revision: 1,
        revisionNumber: nextRev,
        parentQuotationId: src.id,
        rootQuotationId: rootId,
        baseQuoteNumber: baseNum,
        numberingMode: src.numberingMode,
        projectCode: src.projectCode,
        revisionReason: cleanReason,
        sequenceYear: src.sequenceYear,
        sequenceNumber: src.sequenceNumber,
        status: "draft",
        previousStatus: null,
        templateVersion: src.templateVersion,
        quoteNumber: revQuoteNumber,
        clientName: snapshot.header.company.trim(),
        attention: snapshot.header.attention.trim(),
        projectName: snapshot.header.projectName.trim(),
        quotationDate: snapshot.header.quotationDate.trim(),
        totals,
        snapshot,
        createdBy: ctx.actorUserId,
        updatedBy: ctx.actorUserId,
        finalizedAt: null,
        sentAt: null,
        approvedAt: null,
        rejectedAt: null,
        archivedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await writePrivateJson(file, [created, ...current]);
      return created;
    });
  }

  const db = requireDb();
  const { data, error } = await db.rpc("create_quotation_revision", {
    p_workspace_id: WORKSPACE_ID,
    p_actor_user_id: ctx.actorUserId,
    p_actor_is_admin: ctx.actorIsAdmin,
    p_source_quotation_id: sourceId,
    p_reason: cleanReason,
    p_revision_suffix: config.revisionSuffix,
  });
  if (error || !data) throw new Error(error?.message ?? "Could not create revision.");
  const res = data as { status: string; id?: string; currentStatus?: string };
  if (res.status === "not_found") throw new QuotationNotFoundError();
  if (res.status === "forbidden") throw new QuotationForbiddenError();
  if (res.status === "ineligible_status") {
    throw new QuotationStateError(
      `Cannot create a revision from a "${res.currentStatus ?? "unknown"}" quotation.`,
    );
  }
  const reloaded = await getQuotationById(String(res.id), ctx);
  if (!reloaded) throw new QuotationNotFoundError();
  return reloaded;
}
