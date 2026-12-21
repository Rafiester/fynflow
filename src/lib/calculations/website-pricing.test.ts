import { describe, expect, it } from "vitest";
import type { PricingCatalogItem } from "@/features/pricing/model";
import {
  addCatalogItemToLines,
  calculateWebsitePricing,
  classifyBillingBucket,
  computeMarkupAmount,
  EMPTY_BASE_SELECTION,
  findBasePackageOverlaps,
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

describe("Phase 10.2 Website Pricing calculation engine", () => {
  it("classifies billing buckets accurately", () => {
    expect(classifyBillingBucket("One-Time")).toBe("one_time");
    expect(classifyBillingBucket("One-Time Setup")).toBe("one_time");
    expect(classifyBillingBucket("Per Integration")).toBe("one_time");
    expect(classifyBillingBucket("Add-On (per language)")).toBe("one_time");
    expect(classifyBillingBucket("Monthly")).toBe("monthly");
    expect(classifyBillingBucket("Monthly (Est.)")).toBe("monthly");
    expect(classifyBillingBucket("Yearly")).toBe("yearly");
    expect(classifyBillingBucket("Annual Retainer")).toBe("yearly");
  });

  it("returns zero totals for empty simulation with default 0% markup", () => {
    const res = calculateWebsitePricing({
      base: EMPTY_BASE_SELECTION,
      lines: [],
      markupPct: 0,
    });
    expect(res.totalModal).toBe(0);
    expect(res.markupAmount).toBe(0);
    expect(res.finalPrice).toBe(0);
    expect(res.itemCount).toBe(0);
  });

  it("prevents duplicate catalog items by incrementing quantity and keeps master price immutable", () => {
    const item = makeCatalogItem();
    const first = addCatalogItemToLines([], item, () => "line-1");
    expect(first).toHaveLength(1);
    expect(first[0]?.quantity).toBe(1);

    const second = addCatalogItemToLines(first, item, () => "line-2");
    expect(second).toHaveLength(1);
    expect(second[0]?.quantity).toBe(2);
    expect(second[0]?.masterUnitPrice).toBe(7_000_000);
    expect(item.modalPrice).toBe(7_000_000);
  });

  it("separates one-time, monthly, and yearly totals with exact integer markup and overrides", () => {
    const lines: SelectedPricingLine[] = [
      {
        id: "l1",
        itemKey: "dev::seo",
        isCustom: false,
        section: "Website Development Breakdown",
        category: "Technical SEO",
        name: "On-page SEO",
        billingModel: "One-Time",
        billingBucket: "one_time",
        masterUnitPrice: 8_400_000,
        overrideUnitPrice: 8_000_000, // Overridden!
        quantity: 2,
      },
      {
        id: "l2",
        itemKey: "3rd::aws",
        isCustom: false,
        section: "Website Server Hosting & 3rd Party",
        category: "AWS Storage",
        name: "(ST) 128 GB",
        billingModel: "Monthly",
        billingBucket: "monthly",
        masterUnitPrice: 220_686,
        overrideUnitPrice: null,
        quantity: 3,
      },
      {
        id: "l3",
        itemKey: null,
        isCustom: true,
        section: "Custom Item",
        category: "Custom",
        name: "SSL Domain Bundle",
        billingModel: "Yearly",
        billingBucket: "yearly",
        masterUnitPrice: 1_500_000,
        overrideUnitPrice: null,
        quantity: 1,
      },
    ];

    const res = calculateWebsitePricing({
      base: {
        mode: "package",
        itemKey: "pkg::landing",
        category: "Landing Page",
        name: "Landing Page",
        masterUnitPrice: 10_500_000,
        overrideUnitPrice: null,
        billingBucket: "one_time",
      },
      lines,
      markupPct: 12.5,
    });

    // One-Time modal: 10,500,000 + (8,000,000 * 2) = 26,500,000
    expect(res.buckets.one_time.modalSubtotal).toBe(26_500_000);
    expect(res.buckets.one_time.markupAmount).toBe(3_312_500);
    expect(res.buckets.one_time.finalTotal).toBe(29_812_500);

    // Monthly modal: 220,686 * 3 = 662,058
    expect(res.buckets.monthly.modalSubtotal).toBe(662_058);
    expect(res.buckets.monthly.markupAmount).toBe(Math.round((662_058 * 1250) / 10_000));

    // Yearly modal: 1,500,000
    expect(res.buckets.yearly.modalSubtotal).toBe(1_500_000);
    expect(res.buckets.yearly.markupAmount).toBe(187_500);

    expect(res.baseModal).toBe(10_500_000);
    expect(res.addOnsModal).toBe(18_162_058);
    expect(res.totalModal).toBe(28_662_058);
    expect(res.finalPrice).toBe(res.totalModal + res.markupAmount);
  });

  it("avoids floating-point drift on decimal markup percentages (0%, 3%, 10%, 30%, decimals)", () => {
    expect(computeMarkupAmount(10_500_000, 0)).toBe(0);
    expect(computeMarkupAmount(10_500_000, 3)).toBe(315_000);
    expect(computeMarkupAmount(10_500_000, 10)).toBe(1_050_000);
    expect(computeMarkupAmount(10_500_000, 30)).toBe(3_150_000);
    expect(computeMarkupAmount(100, 30)).toBe(30);
    expect(computeMarkupAmount(10_500_000, 15.75)).toBe(1_653_750);
    expect(computeMarkupAmount(220_686, 12.5)).toBe(27_586);
    expect(computeMarkupAmount(1_000_000, -10)).toBe(0);
  });

  it("detects potential double counting between base package and development breakdown add-ons", () => {
    const base = {
      mode: "package" as const,
      itemKey: "website-development-package::landing-page::one-page-website",
      category: "Landing Page",
      name: "Landing Page — One Page Website (Campaign, Event, Product Launch)",
      masterUnitPrice: 10_500_000,
      overrideUnitPrice: null,
      billingBucket: "one_time" as const,
    };
    const breakdownLp = makeCatalogItem({
      itemKey: "website-development-breakdown::landing-page::one-page-website",
      section: "Website Development Breakdown",
      category: "Landing Page",
      scope: "One Page Website (Campaign, Event, Product Launch)",
      modalPrice: 10_500_000,
    });
    const seo = makeCatalogItem({
      itemKey: "website-development-breakdown::technical-seo::on-page",
      category: "Technical SEO Setup",
      scope: "On-page SEO",
      modalPrice: 8_400_000,
    });
    let lines = addCatalogItemToLines([], breakdownLp, () => "o1");
    lines = addCatalogItemToLines(lines, seo, () => "o2");

    const overlaps = findBasePackageOverlaps(base, lines);
    expect(overlaps.map((o) => o.id)).toEqual(["o1"]);
  });

  it("matches Phase 10.7 acceptance scenario: two monthly manpower items at 0% and 3% markup", () => {
    const pm: SelectedPricingLine = {
      id: "mp-pm",
      itemKey: "man-power-pricing::project-manager::pm",
      isCustom: false,
      section: "Man Power Pricing",
      category: "Project Manager",
      name: "Project Manager allocation",
      billingModel: "Monthly",
      billingBucket: "monthly",
      masterUnitPrice: 14_000_000,
      overrideUnitPrice: null,
      quantity: 1,
    };
    const uiux: SelectedPricingLine = {
      id: "mp-uiux",
      itemKey: "man-power-pricing::ui-ux::uiux",
      isCustom: false,
      section: "Man Power Pricing",
      category: "UI/UX",
      name: "UI/UX Designer allocation",
      billingModel: "Monthly",
      billingBucket: "monthly",
      masterUnitPrice: 10_500_000,
      overrideUnitPrice: null,
      quantity: 1,
    };

    const atZero = calculateWebsitePricing({
      base: EMPTY_BASE_SELECTION,
      lines: [pm, uiux],
      markupPct: 0,
    });
    expect(atZero.buckets.one_time.itemCount).toBe(0);
    expect(atZero.buckets.yearly.itemCount).toBe(0);
    expect(atZero.buckets.monthly.modalSubtotal).toBe(24_500_000);
    expect(atZero.buckets.monthly.markupAmount).toBe(0);
    expect(atZero.buckets.monthly.finalTotal).toBe(24_500_000);

    const atThree = calculateWebsitePricing({
      base: EMPTY_BASE_SELECTION,
      lines: [pm, uiux],
      markupPct: 3,
    });
    expect(atThree.buckets.monthly.modalSubtotal).toBe(24_500_000);
    expect(atThree.buckets.monthly.markupAmount).toBe(735_000);
    expect(atThree.buckets.monthly.finalTotal).toBe(25_235_000);
  });

  it("keeps mixed billing periods strictly separated (Company Profile, PM, UI/UX, Domain)", () => {
    const res = calculateWebsitePricing({
      base: {
        mode: "package",
        itemKey: "pkg::company-profile",
        category: "Company Profile",
        name: "Company Profile — Multi-page corporate website with CMS",
        masterUnitPrice: 35_000_000,
        overrideUnitPrice: null,
        billingBucket: "one_time",
      },
      lines: [
        {
          id: "pm",
          itemKey: "mp::pm",
          isCustom: false,
          section: "Man Power Pricing",
          category: "Project Manager",
          name: "PM",
          billingModel: "Monthly",
          billingBucket: "monthly",
          masterUnitPrice: 14_000_000,
          overrideUnitPrice: null,
          quantity: 1,
        },
        {
          id: "uiux",
          itemKey: "mp::uiux",
          isCustom: false,
          section: "Man Power Pricing",
          category: "UI/UX",
          name: "UI/UX",
          billingModel: "Monthly",
          billingBucket: "monthly",
          masterUnitPrice: 10_500_000,
          overrideUnitPrice: null,
          quantity: 1,
        },
        {
          id: "domain",
          itemKey: "3rd::domain",
          isCustom: false,
          section: "Website Server Hosting & 3rd Party",
          category: "Domain (.com / .co.id)",
          name: "Domain Registration & Annual Renewal",
          billingModel: "Yearly",
          billingBucket: "yearly",
          masterUnitPrice: 350_000,
          overrideUnitPrice: null,
          quantity: 1,
        },
      ],
      markupPct: 3,
    });

    expect(res.buckets.one_time.finalTotal).toBe(36_050_000);
    expect(res.buckets.monthly.finalTotal).toBe(25_235_000);
    expect(res.buckets.yearly.finalTotal).toBe(360_500);
    expect(res.finalPrice).toBe(36_050_000 + 25_235_000 + 360_500);
  });
});
