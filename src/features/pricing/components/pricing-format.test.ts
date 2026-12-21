import { describe, expect, it } from "vitest";
import type { PricingCatalogItem } from "@/features/pricing/model";
import {
  calculateWebsitePricing,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import {
  caretAfterDigitCount,
  computeDrawerSelectionPreview,
  formatCompactIdr,
  formatGroupedIdr,
  formatMarkupPct,
  formatShortSectionLabel,
  getActiveBuckets,
  getBillingLozengeMeta,
  parseIdrInput,
} from "./pricing-format";

describe("Pricing UI formatting & parsing helpers (Phase 10.7.4)", () => {
  it("formats IDR, markup percentages, and category dropdown labels cleanly", () => {
    expect(formatGroupedIdr(14_000_000)).toBe("14.000.000");
    expect(formatCompactIdr(14_000_000)).toBe("Rp14.000.000");
    expect(formatCompactIdr(0)).toBe("Rp0");
    expect(formatCompactIdr(null)).toBe("—");
    expect(formatMarkupPct(0)).toBe("0%");
    expect(formatMarkupPct(2.5)).toBe("2.5%");
    expect(formatMarkupPct(12.75)).toBe("12.75%");
    expect(formatShortSectionLabel("Website Server Hosting & 3rd Party")).toBe(
      "Server & Third Party",
    );
  });

  it("parses raw digits and formatted IDR pastes safely and rejects invalid strings", () => {
    expect(parseIdrInput("14000000")).toBe(14_000_000);
    expect(parseIdrInput("14.000.000")).toBe(14_000_000);
    expect(parseIdrInput("Rp 14.000.000")).toBe(14_000_000);
    expect(parseIdrInput("Rp14,000,000")).toBe(14_000_000);
    expect(parseIdrInput("0")).toBe(0);
    expect(parseIdrInput("")).toBeNull();
    expect(parseIdrInput("-5000")).toBeNull();
    expect(parseIdrInput("abc")).toBeNull();
    expect(parseIdrInput("14000abc")).toBeNull();
  });

  it("tracks caret position across thousand separator insertion", () => {
    expect(caretAfterDigitCount("14.000.000", 2)).toBe(2);
    expect(caretAfterDigitCount("14.000.000", 3)).toBe(4);
    expect(caretAfterDigitCount("14.000.000", 0)).toBe(0);
    expect(caretAfterDigitCount("14.000.000", 9)).toBe(10);
  });

  it("assigns restrained ADS lozenge metadata while preserving non-standard billing labels", () => {
    expect(getBillingLozengeMeta("One-Time", "one_time")).toMatchObject({
      label: "One-Time",
      variant: "neutral",
      isStandardBucket: true,
    });
    expect(getBillingLozengeMeta("Monthly", "monthly")).toMatchObject({
      label: "Monthly",
      variant: "info",
      suffix: "/ month",
    });
    expect(getBillingLozengeMeta("Yearly", "yearly")).toMatchObject({
      label: "Yearly",
      variant: "teal",
      suffix: "/ year",
    });
    expect(getBillingLozengeMeta("Add-On (per model)", "one_time")).toMatchObject({
      label: "Add-On (per model)",
      variant: "neutral",
      isStandardBucket: false,
    });
  });

  it("filters out empty billing buckets so Rp0 sections stay hidden", () => {
    const monthlyOnlyLine: SelectedPricingLine = {
      id: "m1",
      itemKey: "mp::pm",
      isCustom: false,
      section: "Man Power Pricing",
      category: "Project Manager",
      name: "PM",
      billingModel: "Monthly",
      billingBucket: "monthly",
      frequency: { kind: "monthly", months: 3 },
      masterUnitPrice: 14_000_000,
      overrideUnitPrice: null,
      quantity: 1,
      markupPct: 5,
    };
    const summary = calculateWebsitePricing({ lines: [monthlyOnlyLine] });
    const active = getActiveBuckets(summary);
    expect(active).toHaveLength(1);
    expect(active[0]?.bucket).toBe("monthly");
    expect(active[0]?.finalTotal).toBe(44_100_000);
  });

  it("computes multi-selection preview separated by billing bucket", () => {
    const catalog: PricingCatalogItem[] = [
      {
        itemKey: "a",
        section: "Website Development Breakdown",
        category: "SEO",
        scope: "Technical SEO",
        billingModel: "One-Time",
        costBasis: "low",
        currency: "IDR",
        modalPrice: 8_400_000,
        modalUsd: null,
        lowPrice: 8_400_000,
        mediumPrice: null,
        highPrice: null,
        sourceSheet: "Website Package",
        sourceRow: 1,
      },
      {
        itemKey: "b",
        section: "Man Power Pricing",
        category: "PM",
        scope: "Project Manager",
        billingModel: "Monthly",
        costBasis: "low",
        currency: "IDR",
        modalPrice: 14_000_000,
        modalUsd: null,
        lowPrice: 14_000_000,
        mediumPrice: null,
        highPrice: null,
        sourceSheet: "Website Package",
        sourceRow: 2,
      },
    ];
    const selected = new Map<string, number>([
      ["a", 1],
      ["b", 2],
    ]);
    expect(computeDrawerSelectionPreview(selected, catalog)).toEqual({
      count: 2,
      one_time: 8_400_000,
      monthly: 28_000_000,
      yearly: 0,
    });
  });
});
