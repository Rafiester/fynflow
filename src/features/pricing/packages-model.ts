import { z } from "zod";
import type { PricingCatalogItem, PricingSection } from "@/features/pricing/model";
import {
  calculateWebsitePricing,
  MAX_CUSTOM_MONTHS,
  MAX_MARKUP_PCT,
  normalizeFrequency,
  normalizeMarkupPct,
  toSafeIdr,
  type PricingBillingBucket,
  type PricingFrequency,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";

export const PACKAGE_NAME_MAX = 120;
export const PACKAGE_DESCRIPTION_MAX = 500;
export const MAX_PACKAGE_ITEMS = 100;

export interface CustomPackageItem {
  itemKey: string | null;
  isCustom: boolean;
  section: PricingSection | "Custom Item";
  category: string;
  name: string;
  description?: string;
  billingModel: string;
  billingBucket: PricingBillingBucket;
  frequency: PricingFrequency;
  /** Original reference unit price captured when the package was saved. */
  snapshotUnitPrice: number;
  /** Manual unit price override, or null to follow Master Pricing updates. */
  overrideUnitPrice: number | null;
  quantity: number;
  markupPct: number;
}

export interface CustomPackageRecord {
  id: string;
  workspaceId: string;
  ownerUserId: string;
  name: string;
  description: string | null;
  items: CustomPackageItem[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PackagePriceChange {
  itemKey: string;
  name: string;
  previousPrice: number;
  currentPrice: number;
  delta: number;
}

export interface PackageUnavailableItem {
  itemKey: string;
  name: string;
  snapshotUnitPrice: number;
}

export interface HydratedPackageResult {
  lines: SelectedPricingLine[];
  priceChanges: PackagePriceChange[];
  unavailableItems: PackageUnavailableItem[];
}

export const frequencySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("one_time") }).strict(),
  z.object({ kind: z.literal("yearly") }).strict(),
  z
    .object({
      kind: z.literal("monthly"),
      months: z.number().int().min(1).max(MAX_CUSTOM_MONTHS),
    })
    .strict(),
]);

export const customPackageItemSchema = z
  .object({
    itemKey: z.string().min(1).max(300).nullable(),
    isCustom: z.boolean(),
    section: z.string().min(1).max(120),
    category: z.string().min(1).max(200),
    name: z.string().min(1).max(500),
    description: z.string().max(1000).optional(),
    billingModel: z.string().min(1).max(120),
    billingBucket: z.enum(["one_time", "monthly", "yearly"]),
    frequency: frequencySchema,
    snapshotUnitPrice: z.number().finite().nonnegative(),
    overrideUnitPrice: z.number().finite().nonnegative().nullable(),
    quantity: z.number().int().min(1).max(10000),
    markupPct: z.number().finite().min(0).max(MAX_MARKUP_PCT),
  })
  .strict();

export const createPackageSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Package name is required.")
      .max(PACKAGE_NAME_MAX, `Package name must be ${PACKAGE_NAME_MAX} characters or fewer.`),
    description: z
      .string()
      .trim()
      .max(PACKAGE_DESCRIPTION_MAX)
      .optional()
      .nullable(),
    items: z
      .array(customPackageItemSchema)
      .min(1, "Add at least one item before saving a package.")
      .max(MAX_PACKAGE_ITEMS),
  })
  .strict();

export const packageMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("update"),
      name: z
        .string()
        .trim()
        .min(1, "Package name is required.")
        .max(PACKAGE_NAME_MAX),
      description: z
        .string()
        .trim()
        .max(PACKAGE_DESCRIPTION_MAX)
        .optional()
        .nullable(),
      items: z
        .array(customPackageItemSchema)
        .min(1, "Package must contain at least one item.")
        .max(MAX_PACKAGE_ITEMS),
    })
    .strict(),
  z
    .object({
      action: z.literal("rename"),
      name: z
        .string()
        .trim()
        .min(1, "Package name is required.")
        .max(PACKAGE_NAME_MAX),
      description: z
        .string()
        .trim()
        .max(PACKAGE_DESCRIPTION_MAX)
        .optional()
        .nullable(),
    })
    .strict(),
  z
    .object({
      action: z.literal("duplicate"),
      name: z
        .string()
        .trim()
        .min(1)
        .max(PACKAGE_NAME_MAX)
        .optional(),
    })
    .strict(),
]);

/**
 * Converts active calculator lines into persistent custom package item snapshots.
 */
export function linesToPackageItems(
  lines: readonly SelectedPricingLine[],
): CustomPackageItem[] {
  return lines.map((line) => ({
    itemKey: line.isCustom ? null : line.itemKey,
    isCustom: line.isCustom,
    section: line.section,
    category: line.category,
    name: line.name,
    ...(line.description ? { description: line.description } : {}),
    billingModel: line.billingModel,
    billingBucket: line.billingBucket,
    frequency: normalizeFrequency(line.frequency),
    snapshotUnitPrice: toSafeIdr(line.masterUnitPrice),
    overrideUnitPrice:
      line.overrideUnitPrice !== null ? toSafeIdr(line.overrideUnitPrice) : null,
    quantity: Math.max(1, Math.trunc(line.quantity)),
    markupPct: normalizeMarkupPct(line.markupPct),
  }));
}

/**
 * Synchronizes a saved custom package against the latest Master Pricing catalog.
 * - Custom items: keep saved price unchanged.
 * - Catalog items with manual override: keep override unchanged.
 * - Catalog items without override: use latest Master Pricing modalPrice and report changes.
 * - Missing catalog items: preserve snapshot price (never Rp0!) and flag unavailable.
 */
export function hydratePackageLines(
  pkg: Pick<CustomPackageRecord, "items">,
  catalogItems: readonly PricingCatalogItem[],
  generateId: () => string,
): HydratedPackageResult {
  const byKey = new Map(catalogItems.map((c) => [c.itemKey, c]));
  const lines: SelectedPricingLine[] = [];
  const priceChanges: PackagePriceChange[] = [];
  const unavailableItems: PackageUnavailableItem[] = [];

  for (const item of pkg.items) {
    const safeSnapshot = toSafeIdr(item.snapshotUnitPrice);
    const freq = normalizeFrequency(item.frequency);
    const markupPct = normalizeMarkupPct(item.markupPct);

    if (item.isCustom || !item.itemKey) {
      lines.push({
        id: generateId(),
        itemKey: null,
        isCustom: true,
        section: "Custom Item",
        category: item.category || "Custom",
        name: item.name,
        description: item.description,
        billingModel: item.billingModel,
        billingBucket: item.billingBucket,
        frequency: freq,
        masterUnitPrice: safeSnapshot,
        overrideUnitPrice: null,
        quantity: Math.max(1, Math.trunc(item.quantity)),
        markupPct,
        snapshotUnitPrice: safeSnapshot,
      });
      continue;
    }

    const latest = byKey.get(item.itemKey);
    if (!latest) {
      unavailableItems.push({
        itemKey: item.itemKey,
        name: item.category || item.name,
        snapshotUnitPrice: safeSnapshot,
      });
      lines.push({
        id: generateId(),
        itemKey: item.itemKey,
        isCustom: false,
        section: item.section,
        category: item.category,
        name: item.name,
        description: item.description,
        billingModel: item.billingModel,
        billingBucket: item.billingBucket,
        frequency: freq,
        masterUnitPrice: safeSnapshot,
        overrideUnitPrice: item.overrideUnitPrice !== null ? toSafeIdr(item.overrideUnitPrice) : null,
        quantity: Math.max(1, Math.trunc(item.quantity)),
        markupPct,
        snapshotUnitPrice: safeSnapshot,
        masterUnavailable: true,
      });
      continue;
    }

    const latestPrice = toSafeIdr(latest.modalPrice);
    if (item.overrideUnitPrice === null && latestPrice !== safeSnapshot) {
      priceChanges.push({
        itemKey: item.itemKey,
        name: latest.category || item.category,
        previousPrice: safeSnapshot,
        currentPrice: latestPrice,
        delta: latestPrice - safeSnapshot,
      });
    }

    lines.push({
      id: generateId(),
      itemKey: latest.itemKey,
      isCustom: false,
      section: latest.section,
      category: latest.category,
      name: latest.scope,
      billingModel: latest.billingModel,
      billingBucket: item.billingBucket,
      frequency: freq,
      masterUnitPrice: latestPrice,
      overrideUnitPrice:
        item.overrideUnitPrice !== null ? toSafeIdr(item.overrideUnitPrice) : null,
      quantity: Math.max(1, Math.trunc(item.quantity)),
      markupPct,
      snapshotUnitPrice: safeSnapshot,
    });
  }

  return { lines, priceChanges, unavailableItems };
}

/**
 * Dynamically calculates total cost, total markup, and final price for a saved package
 * directly from its constituent items (synced to catalog when provided).
 */
export function calculatePackageTotals(
  pkg: Pick<CustomPackageRecord, "items">,
  catalogItems?: readonly PricingCatalogItem[],
) {
  let seq = 0;
  const { lines, priceChanges, unavailableItems } = hydratePackageLines(
    pkg,
    catalogItems ?? [],
    () => `preview-${(seq += 1)}`,
  );
  // When no catalogItems passed, avoid falsely flagging every catalog item unavailable.
  const effectiveLines = catalogItems
    ? lines
    : lines.map((l) => ({ ...l, masterUnavailable: false }));
  const summary = calculateWebsitePricing({ lines: effectiveLines });
  return {
    summary,
    priceChanges: catalogItems ? priceChanges : [],
    unavailableItems: catalogItems ? unavailableItems : [],
  };
}
