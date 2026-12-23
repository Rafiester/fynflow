import type { PricingCatalogItem, PricingSection } from "@/features/pricing/model";
import {
  classifyBillingBucket,
  type BucketSummary,
  type PricingBillingBucket,
  type SelectedPricingLine,
  type WebsitePricingSummary,
} from "@/lib/calculations/website-pricing";

const groupedNumberFormatter = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 0,
});

/**
 * Formats an integer IDR amount without currency prefix (e.g., "14.000.000").
 */
export function formatGroupedIdr(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0";
  return groupedNumberFormatter.format(Math.round(value));
}

/**
 * Formats currency consistently without an awkward gap after "Rp" (e.g., "Rp14.000.000").
 */
export function formatCompactIdr(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `Rp${formatGroupedIdr(value)}`;
}

/**
 * Parses raw digits or formatted IDR strings ("Rp14.000.000", "14.000.000", "14,000,000", "14000000").
 * Returns null if empty or invalid (prevents overwriting previous valid price).
 */
export function parseIdrInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("-")) return null;
  // Strip currency prefix, whitespace, and thousand separators (. or ,).
  const stripped = trimmed
    .replace(/rp/gi, "")
    .replace(/idr/gi, "")
    .replace(/\s+/g, "");
  // Reject non-numeric garbage (allow digits, dots, commas only).
  if (!/^[\d.,]+$/.test(stripped)) return null;
  const digits = stripped.replace(/[.,]/g, "");
  if (!digits) return null;
  const parsed = Number(digits);
  if (!Number.isFinite(parsed) || !Number.isSafeInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

/**
 * Computes adjusted caret position after inserting/removing thousand separators.
 */
export function caretAfterDigitCount(formatted: string, digitsBeforeCaret: number): number {
  if (digitsBeforeCaret <= 0) return 0;
  let count = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (/\d/.test(formatted[i] ?? "")) {
      count += 1;
      if (count === digitsBeforeCaret) return i + 1;
    }
  }
  return formatted.length;
}

export interface BillingLozengeMeta {
  label: string;
  variant: "neutral" | "info" | "teal";
  isStandardBucket: boolean;
  suffix: string;
}

/**
 * Maps billing model to restrained ADS-style lozenge styling.
 * Keeps original billing wording for custom units (e.g. "Add-On (per model)").
 */
export function getBillingLozengeMeta(
  billingModel: string,
  bucket: PricingBillingBucket,
): BillingLozengeMeta {
  const normalized = billingModel.trim().toLowerCase();
  if (bucket === "monthly" && (normalized === "monthly" || normalized === "per month" || normalized === "/mo")) {
    return { label: "Monthly", variant: "info", isStandardBucket: true, suffix: "/ month" };
  }
  if (bucket === "yearly" && (normalized === "yearly" || normalized === "annual" || normalized === "per year" || normalized === "/yr")) {
    return { label: "Yearly", variant: "teal", isStandardBucket: true, suffix: "/ year" };
  }
  if (bucket === "one_time" && (normalized === "one-time" || normalized === "one time" || normalized === "onetime")) {
    return { label: "One-Time", variant: "neutral", isStandardBucket: true, suffix: "" };
  }
  return {
    label: billingModel.trim() || (bucket === "monthly" ? "Monthly" : bucket === "yearly" ? "Yearly" : "One-Time"),
    variant: bucket === "monthly" ? "info" : bucket === "yearly" ? "teal" : "neutral",
    isStandardBucket: false,
    suffix: bucket === "monthly" ? "/ month" : bucket === "yearly" ? "/ year" : "",
  };
}

export function getBucketSuffix(bucket: PricingBillingBucket): string {
  if (bucket === "monthly") return "/ month";
  if (bucket === "yearly") return "/ year";
  return "";
}

export function getBucketShortSuffix(bucket: PricingBillingBucket): string {
  if (bucket === "monthly") return "/mo";
  if (bucket === "yearly") return "/yr";
  return "";
}

export const MONTHLY_FREQUENCY_PRESETS = [1, 3, 6, 9, 12, 24, 36] as const;
export const YEARLY_FREQUENCY_PRESETS = [1, 2, 3, 5] as const;

export function getFrequencyPresets(bucket: PricingBillingBucket): readonly number[] {
  if (bucket === "monthly") return MONTHLY_FREQUENCY_PRESETS;
  if (bucket === "yearly") return YEARLY_FREQUENCY_PRESETS;
  return [];
}

/**
 * Compact frequency display label for Selected Items table ("1×", "3 mo", "2 yrs").
 */
export function formatFrequencyLabel(
  frequency: number | undefined,
  bucket: PricingBillingBucket,
): string {
  if (bucket === "one_time") return "1×";
  const safe = frequency && Number.isFinite(frequency) && frequency >= 1 ? Math.trunc(frequency) : 1;
  if (bucket === "monthly") return `${safe} mo`;
  return `${safe} ${safe === 1 ? "yr" : "yrs"}`;
}

/**
 * Verbose duration label for breakdown & tooltips ("3 months", "2 years", "1×").
 */
export function formatFrequencyLong(
  frequency: number | undefined,
  bucket: PricingBillingBucket,
): string {
  if (bucket === "one_time") return "1×";
  const safe = frequency && Number.isFinite(frequency) && frequency >= 1 ? Math.trunc(frequency) : 1;
  if (bucket === "monthly") return `${safe} ${safe === 1 ? "month" : "months"}`;
  return `${safe} ${safe === 1 ? "year" : "years"}`;
}

export function getFrequencyUnitLabel(bucket: PricingBillingBucket): string {
  if (bucket === "monthly") return "months";
  if (bucket === "yearly") return "years";
  return "fixed";
}

/**
 * Compact category navigation label derived from actual Master Pricing section name.
 */
export function formatShortSectionLabel(section: PricingSection): string {
  switch (section) {
    case "Website Development Package":
      return "Packages";
    case "Website Development Breakdown":
      return "Website Development";
    case "Website Server Hosting & 3rd Party":
      return "Server & Third Party";
    case "Website Maintenance":
      return "Website Maintenance";
    case "Website Maintenance Breakdown":
      return "Maintenance Breakdown";
    case "Man Power Pricing":
      return "Man Power";
    default:
      return section;
  }
}

/**
 * Formats a markup percentage cleanly (e.g. 0 -> "0%", 2.5 -> "2.5%", 12.75 -> "12.75%").
 */
export function formatMarkupPct(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  const rounded = Math.round(pct * 100) / 100;
  return `${Number(rounded.toFixed(2))}%`;
}

/**
 * Returns only billing buckets that currently contain at least one selected item.
 */
export function getActiveBuckets(summary: WebsitePricingSummary): BucketSummary[] {
  const ordered: BucketSummary[] = [
    summary.buckets.one_time,
    summary.buckets.monthly,
    summary.buckets.yearly,
  ];
  return ordered.filter((b) => b.itemCount > 0);
}

/**
 * Returns display title and concise description for any SelectedPricingLine.
 */
export function getLineDisplayText(line: SelectedPricingLine): {
  title: string;
  description: string;
} {
  if (line.isCustom) {
    return {
      title: line.name,
      description: line.description?.trim() ?? "",
    };
  }
  return {
    title: line.category,
    description: line.name,
  };
}

export interface DrawerSelectionPreview {
  count: number;
  one_time: number;
  monthly: number;
  yearly: number;
}

/**
 * Calculates live bucket subtotals for pending selections inside Add Items drawer.
 */
export function computeDrawerSelectionPreview(
  selectedMap: ReadonlyMap<string, number>,
  items: readonly PricingCatalogItem[],
): DrawerSelectionPreview {
  const byKey = new Map(items.map((item) => [item.itemKey, item]));
  const preview: DrawerSelectionPreview = { count: 0, one_time: 0, monthly: 0, yearly: 0 };

  for (const [itemKey, qty] of selectedMap.entries()) {
    const item = byKey.get(itemKey);
    if (!item || qty <= 0) continue;
    const bucket = classifyBillingBucket(item.billingModel);
    preview[bucket] += Math.round(item.modalPrice) * Math.max(1, Math.trunc(qty));
    preview.count += 1;
  }
  return preview;
}
