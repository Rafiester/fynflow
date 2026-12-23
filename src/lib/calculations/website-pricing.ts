import type { PricingCatalogItem, PricingSection } from "@/features/pricing/model";

export type PricingBillingBucket = "one_time" | "monthly" | "yearly";

export type PricingFrequency =
  | { kind: "one_time" }
  | { kind: "monthly"; months: number }
  | { kind: "yearly" };

export const FREQUENCY_MONTH_PRESETS = [1, 2, 3, 6, 12] as const;

export const MARKUP_PRESETS = [0, 3, 5, 10, 15, 20, 30] as const;

export const MAX_MARKUP_PCT = 1000;
export const MAX_CUSTOM_MONTHS = 120;
export const MAX_PRICING_QUANTITY = 10_000;

export interface SelectedPricingLine {
  id: string;
  itemKey: string | null; // null for custom ad-hoc items
  isCustom: boolean;
  section: PricingSection | "Custom Item";
  category: string;
  name: string;
  /** Optional custom item description (does not affect calculation). */
  description?: string;
  /** Original billing model string from Master Pricing (kept immutable). */
  billingModel: string;
  /** Original billing bucket classified from Master Pricing (kept immutable). */
  billingBucket: PricingBillingBucket;
  /** Active independent frequency for this simulation line. */
  frequency: PricingFrequency;
  /** Authoritative price from Master Pricing (never mutated by override). */
  masterUnitPrice: number;
  /** Active override price, or null when using masterUnitPrice. */
  overrideUnitPrice: number | null;
  /** Independent item quantity (separate from frequency). */
  quantity: number;
  /** Independent item markup percentage (0–1000, up to 2 decimal places). */
  markupPct: number;
  /** Reference price snapshot from when a custom package was saved. */
  snapshotUnitPrice?: number;
  /** True when a catalog item referenced by a custom package is no longer in Master Pricing. */
  masterUnavailable?: boolean;
}

export interface FrequencyRateInfo {
  /** Human-readable short table label (e.g. "One-Time", "3 mo", "Yearly"). */
  shortLabel: string;
  /** Full period label for dropdown / breakdowns (e.g. "3 Months"). */
  periodLabel: string;
  /** Number of periods applied when not pro-rated. */
  multiplier: number;
  /** True when a yearly master price is converted to monthly or monthly to yearly. */
  isConverted: boolean;
  /** Transparent explanation of any price basis conversion. */
  conversionNote: string | null;
  /** Exact base cost for 1 unit (before quantity) in integer IDR. */
  unitPeriodCost: number;
}

export interface LinePricingResult {
  effectiveUnitPrice: number;
  quantity: number;
  frequency: PricingFrequency;
  frequencyInfo: FrequencyRateInfo;
  baseCost: number;
  markupPct: number;
  markupAmount: number;
  finalSubtotal: number;
}

export interface BucketSummary {
  bucket: PricingBillingBucket;
  label: string;
  baseCost: number;
  markupAmount: number;
  finalTotal: number;
  itemCount: number;
}

export interface WebsitePricingSummary {
  catalogItemsCost: number;
  customItemsCost: number;
  totalCost: number;
  totalMarkup: number;
  finalPrice: number;
  itemCount: number;
  lineResults: Record<string, LinePricingResult>;
  buckets: {
    one_time: BucketSummary;
    monthly: BucketSummary;
    yearly: BucketSummary;
  };
}

const BUCKET_LABELS: Record<PricingBillingBucket, string> = {
  one_time: "One-Time",
  monthly: "Monthly",
  yearly: "Yearly",
};

/**
 * Classifies free-text Excel billing model into deterministic billing buckets.
 */
export function classifyBillingBucket(billingModel: string): PricingBillingBucket {
  const lower = billingModel.trim().toLowerCase();
  if (lower.includes("year") || lower.includes("annual")) return "yearly";
  if (lower.includes("month") || lower.includes("/mo")) return "monthly";
  return "one_time";
}

/**
 * Maps Master Pricing billing bucket to the safe default simulation frequency.
 * Yearly items default to native "yearly" (1× annual price, NEVER ×12).
 */
export function defaultFrequencyForBillingBucket(
  bucket: PricingBillingBucket,
): PricingFrequency {
  if (bucket === "monthly") return { kind: "monthly", months: 1 };
  if (bucket === "yearly") return { kind: "yearly" };
  return { kind: "one_time" };
}

/**
 * Rounds to nearest integer IDR safely, clamping to JS safe integer bounds.
 */
export function toSafeIdr(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value));
}

/**
 * Clamps quantity to a safe positive integer (minimum 1, max 10,000).
 */
export function normalizeQuantity(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 1) return 1;
  return Math.min(MAX_PRICING_QUANTITY, Math.trunc(value));
}

/**
 * Normalizes a markup percentage to 2 decimal places (basis point precision).
 */
export function normalizeMarkupPct(markupPct: number): number {
  if (!Number.isFinite(markupPct) || markupPct <= 0) return 0;
  const clamped = Math.min(markupPct, MAX_MARKUP_PCT);
  return Math.round(clamped * 100) / 100;
}

/**
 * Parses a raw percentage input string safely ("10", "2.5", "12.75").
 * Returns null when empty or invalid.
 */
export function parseMarkupPctInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > MAX_MARKUP_PCT) return null;
  return Math.round(num * 100) / 100;
}

/**
 * Applies markup percentage using basis points (0.01% precision) to avoid floating-point drift.
 */
export function computeMarkupAmount(modalIdr: number, markupPct: number): number {
  const safeModal = toSafeIdr(modalIdr);
  const safePct = normalizeMarkupPct(markupPct);
  const bps = Math.round(safePct * 100);
  if (bps === 0 || safeModal === 0) return 0;
  const raw = (safeModal * bps) / 10_000;
  return Number.isFinite(raw) ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(raw)) : 0;
}

export function getEffectiveUnitPrice(
  masterUnitPrice: number,
  overrideUnitPrice: number | null,
): number {
  return toSafeIdr(overrideUnitPrice !== null ? overrideUnitPrice : masterUnitPrice);
}

export function normalizeFrequency(frequency: PricingFrequency): PricingFrequency {
  if (frequency.kind === "monthly") {
    const months = Math.max(
      1,
      Math.min(
        MAX_CUSTOM_MONTHS,
        Math.trunc(Number.isFinite(frequency.months) ? frequency.months : 1),
      ),
    );
    return { kind: "monthly", months };
  }
  return frequency;
}

export function getFrequencyShortLabel(frequency: PricingFrequency): string {
  const norm = normalizeFrequency(frequency);
  if (norm.kind === "one_time") return "One-Time";
  if (norm.kind === "yearly") return "Yearly";
  return `${norm.months} mo`;
}

export function getFrequencyPeriodLabel(frequency: PricingFrequency): string {
  const norm = normalizeFrequency(frequency);
  if (norm.kind === "one_time") return "One-Time";
  if (norm.kind === "yearly") return "Yearly (12 mo)";
  return norm.months === 1 ? "1 Month" : `${norm.months} Months`;
}

export function frequencyEquals(a: PricingFrequency, b: PricingFrequency): boolean {
  const na = normalizeFrequency(a);
  const nb = normalizeFrequency(b);
  if (na.kind !== nb.kind) return false;
  if (na.kind === "monthly" && nb.kind === "monthly") return na.months === nb.months;
  return true;
}

/**
 * Resolves the effective period cost and transparent conversion note for a given
 * unit price, original Master Pricing bucket, and active simulation frequency.
 * Prevents double multiplication (e.g. yearly price × 12) and silent conversions.
 */
export function resolveFrequencyRate(input: {
  masterBillingBucket: PricingBillingBucket;
  unitPrice: number;
  frequency: PricingFrequency;
}): FrequencyRateInfo {
  const unitPrice = toSafeIdr(input.unitPrice);
  const freq = normalizeFrequency(input.frequency);

  if (freq.kind === "one_time") {
    return {
      shortLabel: "One-Time",
      periodLabel: "One-Time",
      multiplier: 1,
      isConverted: false,
      conversionNote: null,
      unitPeriodCost: unitPrice,
    };
  }

  if (freq.kind === "yearly") {
    if (input.masterBillingBucket === "yearly") {
      return {
        shortLabel: "Yearly",
        periodLabel: "Yearly (12 mo)",
        multiplier: 1,
        isConverted: false,
        conversionNote: null,
        unitPeriodCost: unitPrice,
      };
    }
    if (input.masterBillingBucket === "monthly") {
      return {
        shortLabel: "Yearly",
        periodLabel: "Yearly (12 mo)",
        multiplier: 12,
        isConverted: true,
        conversionNote: "Monthly rate × 12 months",
        unitPeriodCost: toSafeIdr(unitPrice * 12),
      };
    }
    return {
      shortLabel: "Yearly",
      periodLabel: "Yearly (12 mo)",
      multiplier: 1,
      isConverted: false,
      conversionNote: null,
      unitPeriodCost: unitPrice,
    };
  }

  const months = freq.months;
  const shortLabel = `${months} mo`;
  const periodLabel = months === 1 ? "1 Month" : `${months} Months`;

  if (input.masterBillingBucket === "yearly") {
    if (months === 12) {
      return {
        shortLabel,
        periodLabel,
        multiplier: 1,
        isConverted: true,
        conversionNote: "12 mo equals 1× annual rate (no ×12 multiplication).",
        unitPeriodCost: unitPrice,
      };
    }
    const proRated = toSafeIdr((unitPrice * months) / 12);
    return {
      shortLabel,
      periodLabel,
      multiplier: 1,
      isConverted: true,
      conversionNote: `Pro-rated from yearly rate: (annual price ÷ 12) × ${months} mo`,
      unitPeriodCost: proRated,
    };
  }

  return {
    shortLabel,
    periodLabel,
    multiplier: months,
    isConverted: false,
    conversionNote: null,
    unitPeriodCost: toSafeIdr(unitPrice * months),
  };
}

/**
 * Computes exact integer-IDR pricing for a single item.
 * - Base Cost = effective unit-period cost × quantity
 * - Markup Amount = round(Base Cost × markupPct)
 * - Final Subtotal = Base Cost + Markup Amount
 */
export function calculateLinePricing(input: {
  masterUnitPrice: number;
  overrideUnitPrice: number | null;
  quantity: number;
  masterBillingBucket: PricingBillingBucket;
  frequency: PricingFrequency;
  markupPct: number;
}): LinePricingResult {
  const effectiveUnitPrice = getEffectiveUnitPrice(
    input.masterUnitPrice,
    input.overrideUnitPrice,
  );
  const quantity = normalizeQuantity(input.quantity);
  const frequency = normalizeFrequency(input.frequency);
  const frequencyInfo = resolveFrequencyRate({
    masterBillingBucket: input.masterBillingBucket,
    unitPrice: effectiveUnitPrice,
    frequency,
  });
  const baseCost = toSafeIdr(frequencyInfo.unitPeriodCost * quantity);
  const markupPct = normalizeMarkupPct(input.markupPct);
  const markupAmount = computeMarkupAmount(baseCost, markupPct);

  return {
    effectiveUnitPrice,
    quantity,
    frequency,
    frequencyInfo,
    baseCost,
    markupPct,
    markupAmount,
    finalSubtotal: toSafeIdr(baseCost + markupAmount),
  };
}

/**
 * Maps active frequency into display breakdown bucket (one_time / monthly / yearly).
 */
export function frequencyToBreakdownBucket(
  frequency: PricingFrequency,
): PricingBillingBucket {
  if (frequency.kind === "monthly") return "monthly";
  if (frequency.kind === "yearly") return "yearly";
  return "one_time";
}

/**
 * Adds a Master Pricing catalog item to the selected list without creating duplicates.
 * If the itemKey already exists, increments its quantity by 1 and preserves existing
 * frequency, price override, and markup configuration.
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
      idx === existingIdx
        ? { ...line, quantity: normalizeQuantity(line.quantity + 1) }
        : line,
    );
  }
  const billingBucket = classifyBillingBucket(item.billingModel);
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
      billingBucket,
      frequency: defaultFrequencyForBillingBucket(billingBucket),
      masterUnitPrice: toSafeIdr(item.modalPrice),
      overrideUnitPrice: null,
      quantity: 1,
      markupPct: 0,
    },
  ];
}

/**
 * Pure realtime per-item pricing calculation engine (NO base package, NO global markup).
 * - Total Cost = Σ Line Base Cost
 * - Total Markup = Σ Line Markup (integer rounded per line first)
 * - Final Project Price = Total Cost + Total Markup === Σ displayed Final Subtotals
 */
export function calculateWebsitePricing(input: {
  lines: readonly SelectedPricingLine[];
}): WebsitePricingSummary {
  const bucketCost: Record<PricingBillingBucket, number> = {
    one_time: 0,
    monthly: 0,
    yearly: 0,
  };
  const bucketMarkup: Record<PricingBillingBucket, number> = {
    one_time: 0,
    monthly: 0,
    yearly: 0,
  };
  const bucketCount: Record<PricingBillingBucket, number> = {
    one_time: 0,
    monthly: 0,
    yearly: 0,
  };

  const lineResults: Record<string, LinePricingResult> = {};
  let catalogItemsCost = 0;
  let customItemsCost = 0;
  let totalMarkup = 0;

  for (const line of input.lines) {
    const res = calculateLinePricing({
      masterUnitPrice: line.masterUnitPrice,
      overrideUnitPrice: line.overrideUnitPrice,
      quantity: line.quantity,
      masterBillingBucket: line.billingBucket,
      frequency: line.frequency,
      markupPct: line.markupPct,
    });
    lineResults[line.id] = res;

    if (line.isCustom) {
      customItemsCost = toSafeIdr(customItemsCost + res.baseCost);
    } else {
      catalogItemsCost = toSafeIdr(catalogItemsCost + res.baseCost);
    }
    totalMarkup = toSafeIdr(totalMarkup + res.markupAmount);

    const bucket = frequencyToBreakdownBucket(res.frequency);
    bucketCost[bucket] = toSafeIdr(bucketCost[bucket] + res.baseCost);
    bucketMarkup[bucket] = toSafeIdr(bucketMarkup[bucket] + res.markupAmount);
    bucketCount[bucket] += 1;
  }

  const makeBucket = (bucket: PricingBillingBucket): BucketSummary => {
    const cost = toSafeIdr(bucketCost[bucket]);
    const markup = toSafeIdr(bucketMarkup[bucket]);
    return {
      bucket,
      label: BUCKET_LABELS[bucket],
      baseCost: cost,
      markupAmount: markup,
      finalTotal: toSafeIdr(cost + markup),
      itemCount: bucketCount[bucket],
    };
  };

  const buckets = {
    one_time: makeBucket("one_time"),
    monthly: makeBucket("monthly"),
    yearly: makeBucket("yearly"),
  };

  const totalCost = toSafeIdr(catalogItemsCost + customItemsCost);

  return {
    catalogItemsCost,
    customItemsCost,
    totalCost,
    totalMarkup,
    finalPrice: toSafeIdr(totalCost + totalMarkup),
    itemCount: input.lines.length,
    lineResults,
    buckets,
  };
}
