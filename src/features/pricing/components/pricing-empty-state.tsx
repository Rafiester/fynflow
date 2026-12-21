"use client";

import { Calculator, Layers, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PricingEmptyStateProps {
  onChoosePackage: () => void;
  onAddItems: () => void;
  onAddCustomItem: () => void;
}

/**
 * Clean ADS-style first-time empty state for the pricing workspace.
 */
export function PricingEmptyState({
  onChoosePackage,
  onAddItems,
  onAddCustomItem,
}: PricingEmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-border-strong bg-surface/50 px-6 py-12 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-panel border border-border bg-background text-text-secondary">
        <Calculator className="size-5" aria-hidden="true" />
      </div>
      <h3 className="text-[16px] font-semibold text-foreground">
        Start your website estimate
      </h3>
      <p className="mt-1.5 max-w-md text-[14px] text-text-secondary">
        Choose a website package or add individual services to build your estimate.
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" onClick={onChoosePackage}>
          <Layers className="size-3.5" aria-hidden="true" />
          <span>Choose Package</span>
        </Button>
        <Button size="sm" variant="outline" onClick={onAddItems}>
          <Plus className="size-3.5" aria-hidden="true" />
          <span>Add Items</span>
        </Button>
      </div>
      <button
        type="button"
        onClick={onAddCustomItem}
        className="mt-3 cursor-pointer text-[12px] font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        + Add custom item
      </button>
    </div>
  );
}
