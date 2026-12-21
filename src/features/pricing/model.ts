import { z } from "zod";

export const PRICING_SECTIONS = [
  "Website Development Package",
  "Website Development Breakdown",
  "Website Server Hosting & 3rd Party",
  "Website Maintenance",
  "Website Maintenance Breakdown",
  "Man Power Pricing",
] as const;

export type PricingSection = (typeof PRICING_SECTIONS)[number];
export type PricingCostBasis = "low" | "modal_idr";
export type PricingCurrency = "IDR" | "USD";

export const WEBSITE_PACKAGE_SHEET_NAME = "Website Package";
export const THIRD_PARTY_SECTION: PricingSection =
  "Website Server Hosting & 3rd Party";

export interface PricingCatalogItem {
  itemKey: string;
  section: PricingSection;
  category: string;
  scope: string;
  billingModel: string;
  costBasis: PricingCostBasis;
  currency: PricingCurrency;
  /** Authoritative modal cost in IDR (Low for standard sections, Modal IDR for 3rd Party without markup). */
  modalPrice: number;
  /** Optional USD reference cost for 3rd-party items. */
  modalUsd: number | null;
  lowPrice: number | null;
  mediumPrice: number | null;
  highPrice: number | null;
  sourceSheet: string;
  sourceRow: number;
}

export interface StoredPricingCatalogItem extends PricingCatalogItem {
  id: string;
  updatedAt: string;
}

export interface PricingImportBatchSummary {
  id: string;
  fileName: string;
  sheetName: string;
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  invalidCount: number;
  totalValidCount: number;
  importedAt: string;
}

export interface PricingInvalidItem {
  section: string;
  row: number;
  cell?: string;
  category?: string;
  scope?: string;
  reason: string;
}

export interface PricingImportDiff {
  added: PricingCatalogItem[];
  updated: { previous: PricingCatalogItem; next: PricingCatalogItem }[];
  removed: PricingCatalogItem[];
  unchanged: PricingCatalogItem[];
  invalid: PricingInvalidItem[];
  countsBySection: Record<PricingSection, number>;
}

export interface PricingCatalogResponse {
  items: StoredPricingCatalogItem[];
  lastUpdatedAt: string | null;
  lastBatch: PricingImportBatchSummary | null;
  countsBySection: Record<PricingSection, number>;
}

export const pricingItemSchema = z.object({
  itemKey: z.string().min(1).max(300),
  section: z.enum(PRICING_SECTIONS),
  category: z.string().min(1).max(200),
  scope: z.string().min(1).max(500),
  billingModel: z.string().min(1).max(120),
  costBasis: z.enum(["low", "modal_idr"]),
  currency: z.enum(["IDR", "USD"]),
  modalPrice: z.number().finite().nonnegative(),
  modalUsd: z.number().finite().nonnegative().nullable(),
  lowPrice: z.number().finite().nonnegative().nullable(),
  mediumPrice: z.number().finite().nonnegative().nullable(),
  highPrice: z.number().finite().nonnegative().nullable(),
  sourceSheet: z.string().min(1).max(120),
  sourceRow: z.number().int().positive(),
});

function slugPart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Deterministic key enabling duplicate-safe reimports across edits/row moves.
 */
export function buildPricingItemKey(
  section: PricingSection,
  category: string,
  scope: string,
): string {
  return `${slugPart(section)}::${slugPart(category)}::${slugPart(scope)}`;
}

export function emptySectionCounts(): Record<PricingSection, number> {
  return {
    "Website Development Package": 0,
    "Website Development Breakdown": 0,
    "Website Server Hosting & 3rd Party": 0,
    "Website Maintenance": 0,
    "Website Maintenance Breakdown": 0,
    "Man Power Pricing": 0,
  };
}

export function countItemsBySection(
  items: readonly Pick<PricingCatalogItem, "section">[],
): Record<PricingSection, number> {
  const counts = emptySectionCounts();
  for (const item of items) {
    counts[item.section] += 1;
  }
  return counts;
}

function itemsEqual(a: PricingCatalogItem, b: PricingCatalogItem): boolean {
  return (
    a.section === b.section &&
    a.category === b.category &&
    a.scope === b.scope &&
    a.billingModel === b.billingModel &&
    a.costBasis === b.costBasis &&
    a.currency === b.currency &&
    a.modalPrice === b.modalPrice &&
    a.modalUsd === b.modalUsd &&
    a.lowPrice === b.lowPrice &&
    a.mediumPrice === b.mediumPrice &&
    a.highPrice === b.highPrice
  );
}

/**
 * Pure deterministic diff between existing catalog and newly parsed Excel rows.
 */
export function diffPricingCatalog(
  existing: readonly PricingCatalogItem[],
  incoming: readonly PricingCatalogItem[],
  invalid: readonly PricingInvalidItem[] = [],
): PricingImportDiff {
  const existingMap = new Map(existing.map((i) => [i.itemKey, i]));
  const incomingMap = new Map(incoming.map((i) => [i.itemKey, i]));

  const added: PricingCatalogItem[] = [];
  const updated: { previous: PricingCatalogItem; next: PricingCatalogItem }[] = [];
  const unchanged: PricingCatalogItem[] = [];
  const removed: PricingCatalogItem[] = [];

  for (const next of incoming) {
    const prev = existingMap.get(next.itemKey);
    if (!prev) {
      added.push(next);
    } else if (!itemsEqual(prev, next)) {
      updated.push({ previous: prev, next });
    } else {
      unchanged.push(next);
    }
  }
  for (const prev of existing) {
    if (!incomingMap.has(prev.itemKey)) {
      removed.push(prev);
    }
  }

  return {
    added,
    updated,
    removed,
    unchanged,
    invalid: [...invalid],
    countsBySection: countItemsBySection(incoming),
  };
}

const idrFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

export function formatIdrPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return idrFormatter.format(value);
}

export function formatUsdPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return usdFormatter.format(value);
}
