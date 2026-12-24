import { z } from "zod";
import {
  computeMarkupAmount,
  normalizeMarkupPct,
  toSafeIdr,
  type SelectedPricingLine,
  type WebsitePricingSummary,
} from "@/lib/calculations/website-pricing";
import {
  quotationTemplateConfigSchema,
  type QuotationTemplateConfig,
} from "./template-model";

export const QUOTATION_TRANSFER_STORAGE_KEY = "fynflow:quotation-draft-transfer:v1";

export const QUOTATION_UNIT_PRESETS = [
  "Pckg",
  "Mo",
  "Year",
  "Unit",
  "Person",
] as const;

export const DEFAULT_PAYMENT_TERMS: readonly string[] = [
  "This offer only applies to related jobs",
  "Payment to be made on a monthly basis.",
  "Full payment by due 14 days after invoicing complete receive",
  "All payment include Tax based on regulation",
  "All payment are free from bank adm",
  "Project cancelation only valid before sign project",
  "Cancelation fee are 50%",
  "Subject not mentions above, will be charged as additional cost",
  "Please email this quotations after being signed and stamped",
];

export const DEFAULT_QUOTATION_INTRO =
  "Along with this, We Floothink 360 Agency please to send offers for jobs as directed :";

export const DEFAULT_APPROVAL_INTRO =
  "Should the above quotation meet your approval, please kindly sign below as an acknowledgment to proceed with the project initiation.";

export const DEFAULT_FOOTER_TEXT = "www.floothink.com // admin@floothink.com";

export interface QuotationScopeItem {
  id: string;
  text: string;
}

/**
 * Client-facing quotation item.
 * NEVER stores internal costs, markup percentages, or profit calculations.
 */
export interface QuotationItem {
  id: string;
  kind: "individual" | "package";
  title: string;
  description: string;
  scopeIntro: string;
  scopeItems: QuotationScopeItem[];
  qty: number;
  qtyUnit: string;
  freq: number;
  freqUnit: string;
  /** Final client selling price per unit (after individual markup). */
  pricePerUnit: number;
  remarks: string;
  /**
   * In-memory only snapshot of original items before grouping, used solely
   * so users can click Ungroup in the editor. Stripped before Excel export.
   */
  groupedFrom?: QuotationItem[];
}

export interface QuotationHeader {
  title: string;
  year: string;
  agencyName: string;
  attention: string;
  company: string;
  projectName: string;
  quotationDate: string; // YYYY-MM-DD
  quoteNumber: string;
  introText: string;
}

export interface QuotationFinancialSettings {
  asfEnabled: boolean;
  asfPct: number;
  vatEnabled: boolean;
  vatPct: number;
}

export interface QuotationApproval {
  introText: string;
  agencyCompany: string;
  agencyRepresentative: string;
  agencyPosition: string;
  clientCompany: string;
  clientLabel: string;
  clientRepresentative: string;
  clientPosition: string;
  includeProcurement: boolean;
  procurementLabel: string;
}

export interface QuotationDocument {
  header: QuotationHeader;
  items: QuotationItem[];
  financial: QuotationFinancialSettings;
  paymentTerms: { id: string; text: string }[];
  approval: QuotationApproval;
  footerText: string;
  templateId?: string;
  templateSnapshot?: QuotationTemplateConfig;
}

export interface QuotationFinancialSummary {
  itemTotals: Record<string, number>;
  subtotal: number;
  asfEnabled: boolean;
  asfPct: number;
  asfAmount: number;
  totalAfterAsf: number;
  vatEnabled: boolean;
  vatPct: number;
  vatAmount: number;
  grandTotal: number;
}

export function todayJakartaIso(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function createEmptyQuotation(
  generateId: () => string = () => crypto.randomUUID(),
): QuotationDocument {
  const today = todayJakartaIso();
  const year = today.slice(0, 4);
  return {
    header: {
      title: "Quotation Project",
      year,
      agencyName: "Floothink 360 Agency",
      attention: "",
      company: "",
      projectName: "",
      quotationDate: today,
      quoteNumber: "",
      introText: DEFAULT_QUOTATION_INTRO,
    },
    items: [],
    financial: {
      asfEnabled: true,
      asfPct: 5,
      vatEnabled: true,
      vatPct: 11,
    },
    paymentTerms: DEFAULT_PAYMENT_TERMS.map((text) => ({
      id: generateId(),
      text,
    })),
    approval: {
      introText: DEFAULT_APPROVAL_INTRO,
      agencyCompany: "PT Flo Digital Indonesia",
      agencyRepresentative: "",
      agencyPosition: "",
      clientCompany: "",
      clientLabel: "Approved By",
      clientRepresentative: "",
      clientPosition: "",
      includeProcurement: true,
      procurementLabel: "Procurement",
    },
    footerText: DEFAULT_FOOTER_TEXT,
  };
}

export function computeQuotationItemTotal(item: QuotationItem): number {
  const qty = Math.max(1, Math.trunc(Number.isFinite(item.qty) ? item.qty : 1));
  const freq = Math.max(1, Math.trunc(Number.isFinite(item.freq) ? item.freq : 1));
  return toSafeIdr(toSafeIdr(item.pricePerUnit) * qty * freq);
}

/**
 * Integer-safe quotation financial calculation reusing `computeMarkupAmount`
 * from the existing Price Calculator engine (basis-point precision).
 *
 * VAT is ALWAYS calculated from Total after ASF.
 */
export function calculateQuotationTotals(
  doc: Pick<QuotationDocument, "items" | "financial">,
): QuotationFinancialSummary {
  const itemTotals: Record<string, number> = {};
  let subtotal = 0;

  for (const item of doc.items) {
    const lineTotal = computeQuotationItemTotal(item);
    itemTotals[item.id] = lineTotal;
    subtotal += lineTotal;
  }

  const asfPct = normalizeMarkupPct(Math.min(100, Math.max(0, doc.financial.asfPct)));
  const vatPct = normalizeMarkupPct(Math.min(100, Math.max(0, doc.financial.vatPct)));

  const asfAmount = doc.financial.asfEnabled
    ? computeMarkupAmount(subtotal, asfPct)
    : 0;
  const totalAfterAsf = subtotal + asfAmount;
  const vatAmount = doc.financial.vatEnabled
    ? computeMarkupAmount(totalAfterAsf, vatPct)
    : 0;
  const grandTotal = totalAfterAsf + vatAmount;

  return {
    itemTotals,
    subtotal,
    asfEnabled: doc.financial.asfEnabled,
    asfPct,
    asfAmount,
    totalAfterAsf,
    vatEnabled: doc.financial.vatEnabled,
    vatPct,
    vatAmount,
    grandTotal,
  };
}

/**
 * Converts Price Calculator lines into client-facing QuotationItems using ONLY
 * final selling prices after individual markup. NEVER copies masterUnitPrice,
 * overrideUnitPrice, markupPct, or internal cost fields.
 *
 * Guarantees exact reconciliation: Σ lineTotal === summary.finalPrice.
 */
export function buildQuotationFromCalculator(
  lines: readonly SelectedPricingLine[],
  summary: WebsitePricingSummary,
  estimateName: string,
  generateId: () => string = () => crypto.randomUUID(),
): QuotationDocument {
  const doc = createEmptyQuotation(generateId);
  doc.header.projectName =
    estimateName.trim() && estimateName.trim() !== "Untitled Estimate"
      ? estimateName.trim()
      : "";

  doc.items = lines.map((line) => {
    const res = summary.lineResults[line.id];
    const finalTotal = toSafeIdr(res?.finalSubtotal ?? 0);
    const title = line.isCustom ? line.name : line.category;
    const description = line.isCustom ? (line.description ?? "") : line.name;

    let qty = Math.max(1, Math.trunc(line.quantity || 1));
    let qtyUnit = line.frequency.kind === "monthly" ? "Unit" : "Pckg";
    let freq =
      line.frequency.kind === "monthly"
        ? Math.max(1, Math.trunc(line.frequency.months || 1))
        : 1;
    let freqUnit =
      line.frequency.kind === "monthly"
        ? "Mo"
        : line.frequency.kind === "yearly"
          ? "Year"
          : "Pckg";

    const divisor = qty * freq;
    let pricePerUnit = finalTotal;

    if (divisor > 1 && finalTotal % divisor === 0) {
      pricePerUnit = finalTotal / divisor;
    } else if (qty > 1 && finalTotal % qty === 0) {
      pricePerUnit = finalTotal / qty;
      freq = 1;
      freqUnit = line.frequency.kind === "monthly" ? `${line.frequency.months} Mo` : freqUnit;
    } else {
      // Preserve exact integer Rupiah reconciliation when rounding prevents clean division.
      qty = 1;
      qtyUnit = "Pckg";
      freq = 1;
      freqUnit = "Pckg";
      pricePerUnit = finalTotal;
    }

    return {
      id: generateId(),
      kind: "individual",
      title,
      description,
      scopeIntro: "are include :",
      scopeItems: [],
      qty,
      qtyUnit,
      freq,
      freqUnit,
      pricePerUnit,
      remarks: "",
    };
  });

  return doc;
}

/**
 * Combines selected quotation items into a single grouped package with ONE
 * combined selling price and included scope descriptions underneath.
 * Replaces selected items in place so double counting is impossible.
 */
export function groupQuotationItems(
  items: readonly QuotationItem[],
  selectedIds: readonly string[],
  packageTitle: string,
  generateId: () => string = () => crypto.randomUUID(),
): QuotationItem[] {
  const idSet = new Set(selectedIds);
  const picked = items.filter((i) => idSet.has(i.id));
  if (picked.length === 0) return [...items];

  const firstIdx = items.findIndex((i) => idSet.has(i.id));
  const combinedTotal = picked.reduce(
    (sum, item) => sum + computeQuotationItemTotal(item),
    0,
  );

  const scopeItems: QuotationScopeItem[] = [];
  for (const item of picked) {
    if (item.kind === "package" && item.scopeItems.length > 0) {
      for (const s of item.scopeItems) {
        scopeItems.push({ id: generateId(), text: s.text });
      }
    } else {
      scopeItems.push({
        id: generateId(),
        text: item.title.trim() || item.description.trim() || "Included scope",
      });
    }
  }

  const pkgItem: QuotationItem = {
    id: generateId(),
    kind: "package",
    title: packageTitle.trim() || "Bundled Package",
    description: "",
    scopeIntro: "are include :",
    scopeItems,
    qty: 1,
    qtyUnit: "Pckg",
    freq: 1,
    freqUnit: "Pckg",
    pricePerUnit: combinedTotal,
    remarks: "",
    groupedFrom: picked.map((item) => {
      const rest = { ...item };
      delete rest.groupedFrom;
      return rest;
    }),
  };

  const next: QuotationItem[] = [];
  items.forEach((item, idx) => {
    if (idx === firstIdx) next.push(pkgItem);
    if (!idSet.has(item.id)) next.push(item);
  });
  return next;
}

/**
 * Restores a grouped package back into individual items (exact combined price preserved).
 */
export function ungroupQuotationItem(
  items: readonly QuotationItem[],
  packageId: string,
  generateId: () => string = () => crypto.randomUUID(),
): QuotationItem[] {
  const idx = items.findIndex((i) => i.id === packageId);
  if (idx === -1) return [...items];
  const pkg = items[idx]!;
  if (pkg.kind !== "package") return [...items];

  let restored: QuotationItem[];
  if (pkg.groupedFrom && pkg.groupedFrom.length > 0) {
    restored = pkg.groupedFrom.map((orig) => ({ ...orig, id: generateId() }));
  } else {
    // Fallback when ungrouping a manually authored package: keep total on first line to avoid inventing prices.
    const total = computeQuotationItemTotal(pkg);
    const scopeList =
      pkg.scopeItems.length > 0
        ? pkg.scopeItems
        : [{ id: generateId(), text: pkg.title }];
    restored = scopeList.map((s, sIdx) => ({
      id: generateId(),
      kind: "individual" as const,
      title: s.text,
      description: "",
      scopeIntro: "are include :",
      scopeItems: [],
      qty: 1,
      qtyUnit: "Pckg",
      freq: 1,
      freqUnit: "Pckg",
      pricePerUnit: sIdx === 0 ? total : 0,
      remarks: "",
    }));
  }

  return [...items.slice(0, idx), ...restored, ...items.slice(idx + 1)];
}

/**
 * Strips any in-memory-only fields before sending to the Excel export API.
 */
export function toExportPayload(doc: QuotationDocument): QuotationDocument {
  return {
    ...doc,
    items: doc.items.map((item) => {
      const rest = { ...item };
      delete rest.groupedFrom;
      return rest;
    }),
  };
}

/**
 * Formats integer IDR using exact Rp prefix with thousand separators.
 */
export function formatQuotationIdr(value: number, withSpace = false): string {
  const safe = toSafeIdr(value);
  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(safe);
  return withSpace ? `Rp ${formatted}` : `Rp${formatted}`;
}

export function formatQuotationDateDisplay(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Zod schema for validating export payloads strictly on the server.
 * Explicitly strips unknown properties so no internal cost/markup metadata can leak.
 */
export const quotationScopeItemSchema = z.object({
  id: z.string().max(120),
  text: z.string().max(500),
});

export const quotationItemSchema = z.object({
  id: z.string().max(120),
  kind: z.enum(["individual", "package"]),
  title: z.string().max(300),
  description: z.string().max(2000).default(""),
  scopeIntro: z.string().max(120).default("are include :"),
  scopeItems: z.array(quotationScopeItemSchema).max(200).default([]),
  qty: z.number().finite().min(1).max(1_000_000),
  qtyUnit: z.string().max(40).default("Pckg"),
  freq: z.number().finite().min(1).max(1_000_000),
  freqUnit: z.string().max(40).default("Pckg"),
  pricePerUnit: z.number().finite().min(0).max(1_000_000_000_000),
  remarks: z.string().max(1000).default(""),
});

export const quotationDocumentSchema = z.object({
  header: z.object({
    title: z.string().max(120).default("Quotation Project"),
    year: z.string().max(10).default("2026"),
    agencyName: z.string().max(120).default("Floothink 360 Agency"),
    attention: z.string().max(160).default(""),
    company: z.string().max(200).default(""),
    projectName: z.string().max(200).default(""),
    quotationDate: z.string().max(20).default(""),
    quoteNumber: z.string().max(120).default(""),
    introText: z.string().max(500).default(DEFAULT_QUOTATION_INTRO),
  }),
  items: z.array(quotationItemSchema).max(200),
  financial: z.object({
    asfEnabled: z.boolean().default(true),
    asfPct: z.number().finite().min(0).max(100).default(5),
    vatEnabled: z.boolean().default(true),
    vatPct: z.number().finite().min(0).max(100).default(11),
  }),
  paymentTerms: z
    .array(z.object({ id: z.string().max(120), text: z.string().max(500) }))
    .max(50),
  approval: z.object({
    introText: z.string().max(500).default(DEFAULT_APPROVAL_INTRO),
    agencyCompany: z.string().max(200).default(""),
    agencyRepresentative: z.string().max(160).default(""),
    agencyPosition: z.string().max(160).default(""),
    clientCompany: z.string().max(200).default(""),
    clientLabel: z.string().max(120).default("Approved By"),
    clientRepresentative: z.string().max(160).default(""),
    clientPosition: z.string().max(160).default(""),
    includeProcurement: z.boolean().default(true),
    procurementLabel: z.string().max(120).default("Procurement"),
  }),
  footerText: z.string().max(240).default(DEFAULT_FOOTER_TEXT),
  templateId: z.string().max(120).optional(),
  templateSnapshot: quotationTemplateConfigSchema.optional(),
});

export function buildQuotationFilename(doc: Pick<QuotationDocument, "header">): string {
  const base =
    doc.header.projectName.trim() ||
    doc.header.quoteNumber.trim() ||
    "Quotation";
  const slug = base
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(doc.header.quotationDate)
    ? doc.header.quotationDate
    : todayJakartaIso();
  return `Quotation-${slug || "Draft"}-${datePart}.xlsx`;
}

/**
 * Generates a sanitized PDF filename incorporating quotation number, client, and project.
 */
export function buildQuotationPdfFilename(doc: Pick<QuotationDocument, "header">): string {
  const sanitizePart = (raw: string, maxLen: number) =>
    raw
      .trim()
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, maxLen);

  const parts = [
    sanitizePart(doc.header.quoteNumber, 28),
    sanitizePart(doc.header.company, 28),
    sanitizePart(doc.header.projectName, 36),
  ].filter(Boolean);

  const slug = (parts.length > 0 ? parts.join("_") : "Draft").slice(0, 96);
  return `Quotation-${slug}.pdf`;
}
