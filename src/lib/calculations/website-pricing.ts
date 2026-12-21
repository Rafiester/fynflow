import type { PricingCatalogItem, PricingSection } from "@/features/pricing/model";

export type PricingBillingBucket = "one_time" | "monthly" | "yearly";

export interface SelectedPricingLine {
  id: string;
  itemKey: string | null; // null for custom ad-hoc items
  isCustom: boolean;
  section: PricingSection | "Custom Item";
  category: string;
  name: string;
  /** Optional custom item description (does not affect calculation). */
  description?: string;
  billingModel: string;
  billingBucket: PricingBillingBucket;
  /** Authoritative price from Master Pricing (never mutated by override). */
  masterUnitPrice: number;
  /** Active override price, or null when using masterUnitPrice. */
  overrideUnitPrice: number | null;
  quantity: number;
}

export interface CalculatorBaseSelection {
  mode: "none" | "package" | "custom";
  itemKey: string | null;
  category: string;
  name: string;
  masterUnitPrice: number;
  overrideUnitPrice: number | null;
  billingBucket: PricingBillingBucket;
}

export interface BucketSummary {
  bucket: PricingBillingBucket;
  label: string;
  modalSubtotal: number;
  markupAmount: number;
  finalTotal: number;
  itemCount: number;
}

export interface WebsitePricingSummary {
  baseModal: number;
  addOnsModal: number;
  totalModal: number;
  markupPct: number;
  markupAmount: number;
  finalPrice: number;
  itemCount: number;
  buckets: {
    one_time: BucketSummary;
    monthly: BucketSummary;
    yearly: BucketSummary;
  };
}

export const EMPTY_BASE_SELECTION: CalculatorBaseSelection = {
  mode: "none",
  itemKey: null,
  category: "",
  name: "",
  masterUnitPrice: 0,
  overrideUnitPrice: null,
  billingBucket: "one_time",
};

const BUCKET_LABELS: Record<PricingBillingBucket, string> = {
  one_time: "One-Time",
  monthly: "Monthly",
  yearly: "Yearly",
};

/**
 * Classifies free-text Excel billing model into deterministic recurring buckets.
 */
export function classifyBillingBucket(billingModel: string): PricingBillingBucket {
  const lower = billingModel.trim().toLowerCase();
  if (lower.includes("year") || lower.includes("annual")) return "yearly";
  if (lower.includes("month") || lower.includes("/mo")) return "monthly";
  return "one_time";
}

/**
 * Rounds to nearest integer IDR safely.
 */
export function toSafeIdr(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value);
}

/**
 * Applies markup percentage using basis points (0.01% precision) to avoid floating-point drift.
 */
export function computeMarkupAmount(modalIdr: number, markupPct: number): number {
  const safeModal = toSafeIdr(modalIdr);
  const safePct = Number.isFinite(markupPct) && markupPct > 0 ? markupPct : 0;
  const bps = Math.round(safePct * 100);
  if (bps === 0 || safeModal === 0) return 0;
  return Math.round((safeModal * bps) / 10_000);
}

export function getEffectiveUnitPrice(
  masterUnitPrice: number,
  overrideUnitPrice: number | null,
): number {
  return toSafeIdr(overrideUnitPrice !== null ? overrideUnitPrice : masterUnitPrice);
}

/**
 * Adds a Master Pricing catalog item to the selected list without creating duplicates.
 * If the itemKey already exists, increments its quantity by 1.
 */
export function addCatalogItemToLines(
  lines: readonly SelectedPricingLine[],
  item: PricingCatalogItem,
  generateId: () => string,
): SelectedPricingLine[] {
  const existingIdx = lines.findIndex(
    (l) => !l.isCustom && l.itemKey === item.itemKey,
  );
  if (existingIdx >= 0) {
    return lines.map((line, idx) =>
      idx === existingIdx ? { ...line, quantity: line.quantity + 1 } : line,
    );
  }
  return [
    ...lines,
    {
      id: generateId(),
      itemKey: item.itemKey,
      isCustom: false,
      section: item.section,
      category: item.category,
      name: item.scope,
      billingModel: item.billingModel,
      billingBucket: classifyBillingBucket(item.billingModel),
      masterUnitPrice: toSafeIdr(item.modalPrice),
      overrideUnitPrice: null,
      quantity: 1,
    },
  ];
}

function normalizeOverlapText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Detects selected add-ons that may duplicate the selected Base Website Package
 * (e.g., selecting "Landing Page" as base AND adding "Landing Page" from Development Breakdown).
 */
export function findBasePackageOverlaps(
  base: CalculatorBaseSelection,
  lines: readonly SelectedPricingLine[],
): SelectedPricingLine[] {
  if (base.mode !== "package") return [];
  const baseCat = normalizeOverlapText(base.category);
  const baseName = normalizeOverlapText(base.name);
  if (!baseCat) return [];

  return lines.filter((line) => {
    if (line.isCustom) return false;
    const lineCat = normalizeOverlapText(line.category);
    const lineName = normalizeOverlapText(line.name);
    if (lineCat === baseCat) return true;
    // Also detect exact scope match between Development Package and Development Breakdown.
    if (
      line.section === "Website Development Breakdown" &&
      lineName.length > 0 &&
      baseName.includes(lineName)
    ) {
      return true;
    }
    return false;
  });
}

/**
 * Pure realtime pricing calculation engine.
 * - Total Modal = Base Package + Σ (Effective Item Price × Quantity)
 * - Markup Amount = Total Modal × Markup % (integer basis points)
 * - Final Price = Total Modal + Markup Amount
 * Separates One-Time, Monthly, and Yearly buckets accurately.
 */
export function calculateWebsitePricing(input: {
  base: CalculatorBaseSelection;
  lines: readonly SelectedPricingLine[];
  markupPct: number;
}): WebsitePricingSummary {
  const safeMarkupPct =
    Number.isFinite(input.markupPct) && input.markupPct >= 0
      ? Math.round(input.markupPct * 100) / 100
      : 0;

  const bucketModal: Record<PricingBillingBucket, number> = {
    one_time: 0,
    monthly: 0,
    yearly: 0,
  };
  const bucketCount: Record<PricingBillingBucket, number> = {
    one_time: 0,
    monthly: 0,
    yearly: 0,
  };

  let baseModal = 0;
  if (input.base.mode !== "none") {
    baseModal = getEffectiveUnitPrice(
      input.base.masterUnitPrice,
      input.base.overrideUnitPrice,
    );
    bucketModal[input.base.billingBucket] += baseModal;
    bucketCount[input.base.billingBucket] += 1;
  }

  let addOnsModal = 0;
  for (const line of input.lines) {
    const qty = Math.max(1, Math.trunc(Number.isFinite(line.quantity) ? line.quantity : 1));
    const unit = getEffectiveUnitPrice(line.masterUnitPrice, line.overrideUnitPrice);
    const subtotal = unit * qty;
    addOnsModal += subtotal;
    bucketModal[line.billingBucket] += subtotal;
    bucketCount[line.billingBucket] += 1;
  }

  const makeBucket = (bucket: PricingBillingBucket): BucketSummary => {
    const modalSubtotal = toSafeIdr(bucketModal[bucket]);
    const markupAmount = computeMarkupAmount(modalSubtotal, safeMarkupPct);
    return {
      bucket,
      label: BUCKET_LABELS[bucket],
      modalSubtotal,
      markupAmount,
      finalTotal: modalSubtotal + markupAmount,
      itemCount: bucketCount[bucket],
    };
  };

  const buckets = {
    one_time: makeBucket("one_time"),
    monthly: makeBucket("monthly"),
    yearly: makeBucket("yearly"),
  };

  const totalModal = baseModal + addOnsModal;
  const markupAmount =
    buckets.one_time.markupAmount +
    buckets.monthly.markupAmount +
    buckets.yearly.markupAmount;

  return {
    baseModal,
    addOnsModal,
    totalModal,
    markupPct: safeMarkupPct,
    markupAmount,
    finalPrice: totalModal + markupAmount,
    itemCount: (input.base.mode !== "none" ? 1 : 0) + input.lines.length,
    buckets,
  };
}
