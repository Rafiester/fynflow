import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PricingCatalogItem } from "@/features/pricing/model";
import {
  calculatePackageTotals,
  hydratePackageLines,
  linesToPackageItems,
} from "@/features/pricing/packages-model";
import {
  createCustomPackage,
  deleteCustomPackage,
  duplicateCustomPackage,
  getCustomPackageById,
  listCustomPackages,
  renameCustomPackage,
  updateCustomPackage,
} from "@/services/pricing/packages-store";
import {
  calculateWebsitePricing,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";

const baseCatalog: PricingCatalogItem[] = [
  {
    itemKey: "dev::uiux",
    section: "Website Development Breakdown",
    category: "Website UI/UX Design",
    scope: "Wireframe & UI",
    billingModel: "One-Time",
    costBasis: "low",
    currency: "IDR",
    modalPrice: 10_500_000,
    modalUsd: null,
    lowPrice: 10_500_000,
    mediumPrice: null,
    highPrice: null,
    sourceSheet: "Website Package",
    sourceRow: 1,
  },
  {
    itemKey: "dev::fe",
    section: "Website Development Breakdown",
    category: "Front-End Development",
    scope: "Responsive Frontend",
    billingModel: "Monthly",
    costBasis: "low",
    currency: "IDR",
    modalPrice: 12_500_000,
    modalUsd: null,
    lowPrice: 12_500_000,
    mediumPrice: null,
    highPrice: null,
    sourceSheet: "Website Package",
    sourceRow: 2,
  },
  {
    itemKey: "dev::qa",
    section: "Website Development Breakdown",
    category: "QA & UAT Testing",
    scope: "Cross-browser QA",
    billingModel: "One-Time",
    costBasis: "low",
    currency: "IDR",
    modalPrice: 7_000_000,
    modalUsd: null,
    lowPrice: 7_000_000,
    mediumPrice: null,
    highPrice: null,
    sourceSheet: "Website Package",
    sourceRow: 3,
  },
];

let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("Phase 10.7.4 reusable Custom Packages & Master Pricing sync", () => {
  it("persists, reloads, renames, duplicates, isolates owners, and deletes custom packages locally", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-pkgs-"));
    const ownerOpts = { isLocal: true, actorUserId: "user-a", rootOverride: tempDir };
    const otherOpts = { isLocal: true, actorUserId: "user-b", rootOverride: tempDir };

    const workingLines: SelectedPricingLine[] = [
      {
        id: "l1",
        itemKey: "dev::uiux",
        isCustom: false,
        section: "Website Development Breakdown",
        category: "Website UI/UX Design",
        name: "Wireframe & UI",
        billingModel: "One-Time",
        billingBucket: "one_time",
        frequency: { kind: "one_time" },
        masterUnitPrice: 10_500_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 10,
      },
      {
        id: "l2",
        itemKey: "dev::fe",
        isCustom: false,
        section: "Website Development Breakdown",
        category: "Front-End Development",
        name: "Responsive Frontend",
        billingModel: "Monthly",
        billingBucket: "monthly",
        frequency: { kind: "monthly", months: 3 },
        masterUnitPrice: 12_500_000,
        overrideUnitPrice: 11_000_000, // override!
        quantity: 2,
        markupPct: 5,
      },
      {
        id: "l3",
        itemKey: null,
        isCustom: true,
        section: "Custom Item",
        category: "Custom",
        name: "Legacy Integration",
        billingModel: "One-Time",
        billingBucket: "one_time",
        frequency: { kind: "one_time" },
        masterUnitPrice: 4_000_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 15,
      },
    ];

    const created = await createCustomPackage(
      {
        name: "Company Profile Standard",
        description: "Core corporate package",
        items: linesToPackageItems(workingLines),
      },
      ownerOpts,
    );

    // Ownership isolation: user-b cannot view/update/delete user-a's package
    expect(await listCustomPackages(otherOpts)).toEqual([]);
    expect(await getCustomPackageById(created.id, otherOpts)).toBeNull();
    expect(await deleteCustomPackage(created.id, otherOpts)).toBe(false);

    // Reload for user-a
    const list = await listCustomPackages(ownerOpts);
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe("Company Profile Standard");

    // Rename & duplicate
    const renamed = await renameCustomPackage(
      created.id,
      { name: "Company Profile Pro" },
      ownerOpts,
    );
    expect(renamed?.name).toBe("Company Profile Pro");

    const dup = await duplicateCustomPackage(created.id, undefined, ownerOpts);
    expect(dup?.name).toBe("Company Profile Pro (Copy)");
    expect(dup?.id).not.toBe(created.id);

    // Update existing explicitly
    const updated = await updateCustomPackage(
      created.id,
      {
        name: "Company Profile Pro",
        description: "Updated scope",
        items: linesToPackageItems(workingLines.slice(0, 2)),
      },
      ownerOpts,
    );
    expect(updated?.items).toHaveLength(2);
    // Duplicate remains untouched
    const reloadedDup = await getCustomPackageById(dup!.id, ownerOpts);
    expect(reloadedDup?.items).toHaveLength(3);

    // Delete
    expect(await deleteCustomPackage(dup!.id, ownerOpts)).toBe(true);
    expect(await listCustomPackages(ownerOpts)).toHaveLength(1);
  });

  it("synchronizes Master Pricing updates, preserves overrides & custom items, and never zeroes missing catalog items", () => {
    const savedPkg = {
      items: linesToPackageItems([
        {
          id: "1",
          itemKey: "dev::uiux",
          isCustom: false,
          section: "Website Development Breakdown",
          category: "Website UI/UX Design",
          name: "Wireframe & UI",
          billingModel: "One-Time",
          billingBucket: "one_time",
          frequency: { kind: "one_time" },
          masterUnitPrice: 10_500_000,
          overrideUnitPrice: null, // follows Master Pricing!
          quantity: 1,
          markupPct: 10,
        },
        {
          id: "2",
          itemKey: "dev::fe",
          isCustom: false,
          section: "Website Development Breakdown",
          category: "Front-End Development",
          name: "Responsive Frontend",
          billingModel: "Monthly",
          billingBucket: "monthly",
          frequency: { kind: "monthly", months: 2 },
          masterUnitPrice: 12_500_000,
          overrideUnitPrice: 11_000_000, // override must stay!
          quantity: 1,
          markupPct: 5,
        },
        {
          id: "3",
          itemKey: "dev::qa",
          isCustom: false,
          section: "Website Development Breakdown",
          category: "QA & UAT Testing",
          name: "Cross-browser QA",
          billingModel: "One-Time",
          billingBucket: "one_time",
          frequency: { kind: "one_time" },
          masterUnitPrice: 7_000_000,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 0,
        },
        {
          id: "4",
          itemKey: null,
          isCustom: true,
          section: "Custom Item",
          category: "Custom",
          name: "Custom Migration",
          billingModel: "One-Time",
          billingBucket: "one_time",
          frequency: { kind: "one_time" },
          masterUnitPrice: 3_000_000,
          overrideUnitPrice: null,
          quantity: 1,
          markupPct: 0,
        },
      ]),
    };

    // Simulate Master Pricing re-import: uiux raised to 12M, fe raised to 15M, qa removed!
    const updatedCatalog: PricingCatalogItem[] = [
      { ...baseCatalog[0]!, modalPrice: 12_000_000 },
      { ...baseCatalog[1]!, modalPrice: 15_000_000 },
    ];

    let seq = 0;
    const hydrated = hydratePackageLines(savedPkg, updatedCatalog, () => `h-${(seq += 1)}`);

    // uiux updated automatically & reported in priceChanges
    expect(hydrated.priceChanges).toHaveLength(1);
    expect(hydrated.priceChanges[0]).toMatchObject({
      itemKey: "dev::uiux",
      previousPrice: 10_500_000,
      currentPrice: 12_000_000,
      delta: 1_500_000,
    });
    expect(hydrated.lines[0]?.masterUnitPrice).toBe(12_000_000);

    // fe keeps manual override of 11M (not overwritten!)
    expect(hydrated.lines[1]?.overrideUnitPrice).toBe(11_000_000);
    expect(hydrated.lines[1]?.masterUnitPrice).toBe(15_000_000);

    // qa is missing from catalog -> flagged unavailable, keeps 7M snapshot (NEVER Rp0!)
    expect(hydrated.unavailableItems).toHaveLength(1);
    expect(hydrated.lines[2]?.masterUnavailable).toBe(true);
    expect(hydrated.lines[2]?.masterUnitPrice).toBe(7_000_000);

    // custom item preserved
    expect(hydrated.lines[3]?.isCustom).toBe(true);
    expect(hydrated.lines[3]?.masterUnitPrice).toBe(3_000_000);

    // Totals match exact sum of hydrated lines
    const direct = calculateWebsitePricing({ lines: hydrated.lines });
    const viaHelper = calculatePackageTotals(savedPkg, updatedCatalog);
    expect(viaHelper.summary.finalPrice).toBe(direct.finalPrice);
  });
});
