import { describe, expect, it } from "vitest";
import type { PricingCatalogItem } from "@/features/pricing/model";
import {
  addCatalogItemToLines,
  calculateLinePricing,
  calculateWebsitePricing,
  classifyBillingBucket,
  computeMarkupAmount,
  defaultFrequencyForBillingBucket,
  MAX_CUSTOM_MONTHS,
  MAX_PRICING_QUANTITY,
  normalizeFrequency,
  normalizeQuantity,
  parseMarkupPctInput,
  resolveFrequencyRate,
  toSafeIdr,
  type SelectedPricingLine,
} from "./website-pricing";

function makeCatalogItem(
  overrides: Partial<PricingCatalogItem> = {},
): PricingCatalogItem {
  return {
    itemKey: "website-development-breakdown::qa::cross-browser",
    section: "Website Development Breakdown",
    category: "QA & UAT Testing",
    scope: "Cross-Browser, Mobile Responsive QA",
    billingModel: "One-Time",
    costBasis: "low",
    currency: "IDR",
    modalPrice: 7_000_000,
    modalUsd: null,
    lowPrice: 7_000_000,
    mediumPrice: 10_000_000,
    highPrice: 13_000_000,
    sourceSheet: "Website Package",
    sourceRow: 12,
    ...overrides,
  };
}

describe("Website Pricing calculation engine (Phase 10.7.4)", () => {
  it("passes the exact per-item acceptance test with zero base package", () => {
    const lines: SelectedPricingLine[] = [
      {
        id: "uiux",
        itemKey: "dev::uiux",
        isCustom: false,
        section: "Website Development Breakdown",
        category: "Website UI/UX Design",
        name: "UI/UX Design",
        billingModel: "One-Time",
        billingBucket: "one_time",
        frequency: { kind: "one_time" },
        masterUnitPrice: 10_500_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 10,
      },
      {
        id: "3d",
        itemKey: "dev::3d",
        isCustom: false,
        section: "Website Development Breakdown",
        category: "3D / 360 Web Experience",
        name: "3D Experience",
        billingModel: "One-Time",
        billingBucket: "one_time",
        frequency: { kind: "one_time" },
        masterUnitPrice: 24_500_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 15,
      },
      {
        id: "fe",
        itemKey: "mp::fe",
        isCustom: false,
        section: "Man Power Pricing",
        category: "Front End",
        name: "Front End Developer",
        billingModel: "Monthly",
        billingBucket: "monthly",
        frequency: { kind: "monthly", months: 3 },
        masterUnitPrice: 12_500_000,
        overrideUnitPrice: null,
        quantity: 2,
        markupPct: 5,
      },
      {
        id: "maint",
        itemKey: "maint::std",
        isCustom: false,
        section: "Website Maintenance",
        category: "Maintenance Standard",
        name: "Standard Maintenance",
        billingModel: "Monthly",
        billingBucket: "monthly",
        frequency: { kind: "monthly", months: 6 },
        masterUnitPrice: 7_000_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 3,
      },
    ];

    const summary = calculateWebsitePricing({ lines });

    expect(summary.lineResults.uiux?.finalSubtotal).toBe(11_550_000);
    expect(summary.lineResults["3d"]?.finalSubtotal).toBe(28_175_000);
    expect(summary.lineResults.fe?.finalSubtotal).toBe(78_750_000);
    expect(summary.lineResults.maint?.finalSubtotal).toBe(43_260_000);

    expect(summary.totalCost).toBe(152_000_000);
    expect(summary.totalMarkup).toBe(9_735_000);
    expect(summary.finalPrice).toBe(161_735_000);

    const sumOfDisplayed = lines.reduce(
      (acc, l) => acc + (summary.lineResults[l.id]?.finalSubtotal ?? 0),
      0,
    );
    expect(summary.finalPrice).toBe(sumOfDisplayed);
  });

  it("classifies billing buckets and prevents multiplying yearly prices by 12", () => {
    expect(classifyBillingBucket("One-Time")).toBe("one_time");
    expect(classifyBillingBucket("Per Integration")).toBe("one_time");
    expect(classifyBillingBucket("Add-On (per model)")).toBe("one_time");
    expect(classifyBillingBucket("Monthly")).toBe("monthly");
    expect(classifyBillingBucket("Yearly")).toBe("yearly");

    expect(defaultFrequencyForBillingBucket("one_time")).toEqual({ kind: "one_time" });
    expect(defaultFrequencyForBillingBucket("monthly")).toEqual({ kind: "monthly", months: 1 });
    expect(defaultFrequencyForBillingBucket("yearly")).toEqual({ kind: "yearly" });

    const yearlyDefault = resolveFrequencyRate({
      masterBillingBucket: "yearly",
      unitPrice: 350_000,
      frequency: { kind: "yearly" },
    });
    expect(yearlyDefault.unitPeriodCost).toBe(350_000);
    expect(yearlyDefault.isConverted).toBe(false);

    const yearlyAs12Mo = resolveFrequencyRate({
      masterBillingBucket: "yearly",
      unitPrice: 350_000,
      frequency: { kind: "monthly", months: 12 },
    });
    expect(yearlyAs12Mo.unitPeriodCost).toBe(350_000);
    expect(yearlyAs12Mo.isConverted).toBe(true);

    const yearlyAs6Mo = resolveFrequencyRate({
      masterBillingBucket: "yearly",
      unitPrice: 350_000,
      frequency: { kind: "monthly", months: 6 },
    });
    expect(yearlyAs6Mo.unitPeriodCost).toBe(175_000);
    expect(yearlyAs6Mo.isConverted).toBe(true);
  });

  it("supports decimal markup percentages and custom month durations with basis-point precision", () => {
    expect(parseMarkupPctInput("0")).toBe(0);
    expect(parseMarkupPctInput("2.5")).toBe(2.5);
    expect(parseMarkupPctInput("12.75")).toBe(12.75);
    expect(parseMarkupPctInput("")).toBeNull();
    expect(parseMarkupPctInput("-5")).toBeNull();
    expect(parseMarkupPctInput("12.345")).toBeNull();

    expect(computeMarkupAmount(10_500_000, 12.75)).toBe(1_338_750);
    expect(computeMarkupAmount(220_686, 12.5)).toBe(27_586);

    for (const months of [4, 5, 7, 8, 9, 18, 24, 36]) {
      const res = calculateLinePricing({
        masterUnitPrice: 1_000_000,
        overrideUnitPrice: null,
        quantity: 2,
        masterBillingBucket: "monthly",
        frequency: { kind: "monthly", months },
        markupPct: 2.5,
      });
      expect(res.baseCost).toBe(1_000_000 * 2 * months);
      expect(res.markupAmount).toBe(Math.round((res.baseCost * 250) / 10_000));
    }
  });

  it("separates custom items and catalog items accurately with zero double counting", () => {
    const summary = calculateWebsitePricing({
      lines: [
        {
          id: "c1",
          itemKey: null,
          isCustom: true,
          section: "Custom Item",
          category: "Custom",
          name: "API Integration",
          billingModel: "Monthly",
          billingBucket: "monthly",
          frequency: { kind: "monthly", months: 4 },
          masterUnitPrice: 3_333_333,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 7.5,
        },
        {
          id: "aws",
          itemKey: "3rd::aws",
          isCustom: false,
          section: "Website Server Hosting & 3rd Party",
          category: "AWS Server",
          name: "Production instance",
          billingModel: "Monthly",
          billingBucket: "monthly",
          frequency: { kind: "monthly", months: 12 },
          masterUnitPrice: 500_000,
          overrideUnitPrice: null,
          quantity: 2,
          markupPct: 20,
        },
      ],
    });

    expect(summary.customItemsCost).toBe(13_333_332);
    expect(summary.catalogItemsCost).toBe(12_000_000);
    expect(summary.totalCost).toBe(25_333_332);
    expect(summary.finalPrice).toBe(summary.totalCost + summary.totalMarkup);
    expect(
      summary.buckets.one_time.finalTotal +
        summary.buckets.monthly.finalTotal +
        summary.buckets.yearly.finalTotal,
    ).toBe(summary.finalPrice);
  });

  it("preserves existing frequency, markup, and price override on duplicate catalog add", () => {
    const item = makeCatalogItem({ billingModel: "Monthly", modalPrice: 5_000_000 });
    let lines = addCatalogItemToLines([], item, () => "line-1");
    lines = lines.map((l) => ({
      ...l,
      frequency: { kind: "monthly" as const, months: 6 },
      overrideUnitPrice: 4_500_000,
      markupPct: 12.5,
    }));

    lines = addCatalogItemToLines(lines, item, () => "line-2");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantity).toBe(2);
    expect(lines[0]?.frequency).toEqual({ kind: "monthly", months: 6 });
    expect(lines[0]?.overrideUnitPrice).toBe(4_500_000);
    expect(lines[0]?.markupPct).toBe(12.5);
  });

  it("clamps invalid quantities, frequencies, and unsafe integer amounts safely", () => {
    expect(normalizeQuantity(undefined)).toBe(1);
    expect(normalizeQuantity(0)).toBe(1);
    expect(normalizeQuantity(-3)).toBe(1);
    expect(normalizeQuantity(Number.NaN)).toBe(1);
    expect(normalizeQuantity(999_999)).toBe(MAX_PRICING_QUANTITY);
    expect(normalizeQuantity(2.9)).toBe(2);

    expect(normalizeFrequency({ kind: "monthly", months: 0 })).toEqual({ kind: "monthly", months: 1 });
    expect(normalizeFrequency({ kind: "monthly", months: -5 })).toEqual({ kind: "monthly", months: 1 });
    expect(normalizeFrequency({ kind: "monthly", months: Number.NaN })).toEqual({ kind: "monthly", months: 1 });
    expect(normalizeFrequency({ kind: "monthly", months: 9999 })).toEqual({ kind: "monthly", months: MAX_CUSTOM_MONTHS });
    expect(normalizeFrequency({ kind: "monthly", months: 3.9 })).toEqual({ kind: "monthly", months: 3 });

    expect(toSafeIdr(-100)).toBe(0);
    expect(toSafeIdr(Number.POSITIVE_INFINITY)).toBe(0);
    expect(toSafeIdr(Number.MAX_SAFE_INTEGER * 2)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("computes the mixed-duration project scenario accurately with consistent rounding", () => {
    const summary = calculateWebsitePricing({
      lines: [
        {
          id: "cp",
          itemKey: "pkg::company-profile",
          isCustom: true,
          section: "Custom Item",
          category: "Custom",
          name: "Company Profile",
          billingModel: "One-Time",
          billingBucket: "one_time",
          frequency: { kind: "one_time" },
          masterUnitPrice: 35_000_000,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 3,
        },
        {
          id: "maint",
          itemKey: "maint::std",
          isCustom: false,
          section: "Website Maintenance",
          category: "Maintenance Standard",
          name: "Maintenance Standard",
          billingModel: "Monthly",
          billingBucket: "monthly",
          frequency: { kind: "monthly", months: 12 },
          masterUnitPrice: 7_000_000,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 3,
        },
        {
          id: "aws",
          itemKey: "3rd::lightsail",
          isCustom: false,
          section: "Website Server Hosting & 3rd Party",
          category: "AWS Lightsail",
          name: "AWS Lightsail",
          billingModel: "Monthly",
          billingBucket: "monthly",
          frequency: { kind: "monthly", months: 12 },
          masterUnitPrice: 809_182,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 3,
        },
        {
          id: "domain",
          itemKey: "3rd::domain",
          isCustom: false,
          section: "Website Server Hosting & 3rd Party",
          category: "Domain",
          name: "Domain",
          billingModel: "Yearly",
          billingBucket: "yearly",
          frequency: { kind: "yearly" },
          masterUnitPrice: 350_000,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 3,
        },
        {
          id: "fe",
          itemKey: "mp::fe",
          isCustom: false,
          section: "Man Power Pricing",
          category: "Front End",
          name: "Front End",
          billingModel: "Monthly",
          billingBucket: "monthly",
          frequency: { kind: "monthly", months: 3 },
          masterUnitPrice: 12_500_000,
          overrideUnitPrice: null,
          quantity: 2,
          markupPct: 3,
        },
      ],
    });

    expect(summary.totalCost).toBe(204_060_184);
    expect(summary.totalMarkup).toBe(6_121_806);
    expect(summary.finalPrice).toBe(210_181_990);
    expect(
      summary.buckets.one_time.baseCost +
        summary.buckets.monthly.baseCost +
        summary.buckets.yearly.baseCost,
    ).toBe(summary.totalCost);
  });

  it("returns zero totals for an empty Start from Scratch estimate", () => {
    const empty = calculateWebsitePricing({ lines: [] });
    expect(empty.totalCost).toBe(0);
    expect(empty.totalMarkup).toBe(0);
    expect(empty.finalPrice).toBe(0);
    expect(empty.itemCount).toBe(0);
  });
});
