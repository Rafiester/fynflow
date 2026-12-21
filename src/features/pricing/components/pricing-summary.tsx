"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Info, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/controls";
import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Dialog as RadixDialog } from "radix-ui";
import { cn } from "@/lib/utils/cn";
import {
  getEffectiveUnitPrice,
  type CalculatorBaseSelection,
  type SelectedPricingLine,
  type WebsitePricingSummary,
} from "@/lib/calculations/website-pricing";
import {
  formatCompactIdr,
  getActiveBuckets,
  getBucketShortSuffix,
  getBucketSuffix,
} from "./pricing-format";

const MARKUP_PRESETS = [0, 3, 5, 10, 15, 20, 30] as const;

interface PricingSummaryProps {
  summary: WebsitePricingSummary;
  base: CalculatorBaseSelection;
  lines: readonly SelectedPricingLine[];
  markupPctInput: string;
  onChangeMarkupInput: (raw: string) => void;
  onResetClick: () => void;
  isResetDisabled: boolean;
  /** Render flat without outer panel border when embedded inside mobile sheet. */
  embedded?: boolean;
}

/**
 * Single cohesive ADS-style Pricing Summary panel.
 * Displays ONLY active billing periods (never Rp0 walls) and uses progressive disclosure
 * for secondary base/add-on/custom breakdown and mixed-billing initial estimate.
 */
export function PricingSummary({
  summary,
  base,
  lines,
  markupPctInput,
  onChangeMarkupInput,
  onResetClick,
  isResetDisabled,
  embedded = false,
}: PricingSummaryProps) {
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const activeBuckets = getActiveBuckets(summary);
  const isEmpty = summary.itemCount === 0;
  const isMixedBilling = activeBuckets.length > 1;

  const customItemsModal = lines
    .filter((l) => l.isCustom)
    .reduce(
      (acc, l) =>
        acc +
        getEffectiveUnitPrice(l.masterUnitPrice, l.overrideUnitPrice) *
          Math.max(1, l.quantity),
      0,
    );
  const catalogAddOnsModal = Math.max(0, summary.addOnsModal - customItemsModal);
  const summarySubtitle =
    base.mode !== "none"
      ? lines.length > 0
        ? `1 base package + ${lines.length} ${lines.length === 1 ? "item" : "items"}`
        : "1 base package"
      : lines.length > 0
        ? `${lines.length} ${lines.length === 1 ? "item" : "items"}`
        : null;

  function handleMarkupInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    // Allow empty string, digits, and single decimal point (up to 2 decimal places).
    if (raw === "" || /^\d{0,4}(\.\d{0,2})?$/.test(raw)) {
      const numeric = Number(raw);
      if (raw === "" || (Number.isFinite(numeric) && numeric <= 1000)) {
        onChangeMarkupInput(raw);
      }
    }
  }

  return (
    <div
      className={cn(
        "min-w-0",
        embedded
          ? ""
          : "rounded-panel border border-border bg-background",
      )}
    >
      {/* Header */}
      <div
        className={cn(
          "flex items-start justify-between gap-2 border-b border-border/80",
          embedded ? "pb-3" : "px-4 py-3.5",
        )}
      >
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold leading-snug text-foreground">
            Pricing Summary
          </h2>
          {summarySubtitle ? (
            <p className="mt-0.5 text-[12px] text-text-secondary tabular-nums">
              {summarySubtitle}
            </p>
          ) : null}
        </div>
        <Button
          variant="ghost"
          size="xs"
          disabled={isResetDisabled}
          onClick={onResetClick}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span>Reset</span>
        </Button>
      </div>

      <div className={cn(embedded ? "pt-4" : "p-4")}>
        {isEmpty ? (
          <div className="py-6 text-center">
            <p className="text-[14px] font-medium text-foreground">
              No items estimated yet
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              Pricing updates automatically once you choose a package or add items.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Markup Configuration */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor={embedded ? "mobile-markup-pct" : "calc-markup-pct"}
                  className="text-[13px] font-medium text-foreground"
                >
                  Markup
                </label>
                <div className="flex h-8 w-24 items-center rounded-control border border-border-strong bg-field-surface transition-colors focus-within:border-link focus-within:ring-2 focus-within:ring-ring/20">
                  <input
                    id={embedded ? "mobile-markup-pct" : "calc-markup-pct"}
                    type="text"
                    inputMode="decimal"
                    aria-label="Custom markup percentage"
                    value={markupPctInput}
                    onChange={handleMarkupInputChange}
                    placeholder="0"
                    className="h-full w-full min-w-0 bg-transparent pl-2.5 pr-1 text-right text-[13px] font-semibold text-foreground tabular-nums focus:outline-none"
                  />
                  <span className="select-none pr-2.5 text-[12px] font-medium text-text-secondary">
                    %
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1" role="group" aria-label="Markup presets">
                {MARKUP_PRESETS.map((preset) => {
                  const active = summary.markupPct === preset && markupPctInput !== "";
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeMarkupInput(String(preset))}
                      className={cn(
                        "flex min-h-7 cursor-pointer items-center justify-center rounded-control border px-1 text-[11.5px] tabular-nums transition-colors duration-(--motion-control) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                        active
                          ? "border-primary bg-primary-subtle font-semibold text-primary-deep"
                          : "border-border bg-surface font-medium text-text-secondary hover:border-border-strong hover:bg-hover-surface hover:text-foreground",
                      )}
                    >
                      {preset}%
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Billing Periods ONLY (subtle neutral surface, no error-like red bar) */}
            <div className="divide-y divide-border/80 rounded-panel border border-border bg-surface/80 px-3.5 py-1">
              {activeBuckets.map((bucket) => {
                const suffix = getBucketSuffix(bucket.bucket);
                const badgeVariant =
                  bucket.bucket === "monthly"
                    ? "info"
                    : bucket.bucket === "yearly"
                      ? "teal"
                      : "neutral";

                return (
                  <div key={bucket.bucket} className="py-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-text-secondary">
                        {isMixedBilling
                          ? bucket.label
                          : `Final ${bucket.label} Price`}
                      </span>
                      <Badge variant={badgeVariant} className="tabular-nums">
                        {bucket.itemCount} {bucket.itemCount === 1 ? "item" : "items"}
                      </Badge>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 tabular-nums">
                      <span
                        className={cn(
                          "font-semibold tracking-tight text-foreground",
                          isMixedBilling ? "text-[22px] leading-7" : "text-[27px] leading-8",
                        )}
                      >
                        {formatCompactIdr(bucket.finalTotal)}
                      </span>
                      {suffix ? (
                        <span className="text-[13px] font-medium text-text-secondary">
                          {suffix}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2.5 space-y-1 text-[12.5px] tabular-nums">
                      <div className="flex items-center justify-between text-text-secondary">
                        <span>Total Cost</span>
                        <span className="font-medium text-foreground">
                          {formatCompactIdr(bucket.modalSubtotal)}
                        </span>
                      </div>
                      {summary.markupPct > 0 || bucket.markupAmount > 0 ? (
                        <div className="flex items-center justify-between text-text-secondary">
                          <span>Markup ({summary.markupPct}%)</span>
                          <span className="font-semibold text-status-success-foreground">
                            +{formatCompactIdr(bucket.markupAmount)}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Expandable Cost Breakdown (Progressive Disclosure) */}
            <div className="border-t border-border/80 pt-3">
              <button
                type="button"
                aria-expanded={breakdownOpen}
                onClick={() => setBreakdownOpen((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between rounded-control py-1 text-[13px] font-medium text-text-secondary transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span>{breakdownOpen ? "Hide cost breakdown" : "Show cost breakdown"}</span>
                {breakdownOpen ? (
                  <ChevronUp className="size-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-4" aria-hidden="true" />
                )}
              </button>

              {breakdownOpen ? (
                <div className="mt-2.5 space-y-2 text-[12.5px] tabular-nums">
                  <div className="space-y-1.5">
                    {base.mode !== "none" ? (
                      <div className="flex items-center justify-between text-text-secondary">
                        <span>Base Package</span>
                        <span className="font-medium text-foreground">
                          {formatCompactIdr(summary.baseModal)}
                        </span>
                      </div>
                    ) : null}
                    {catalogAddOnsModal > 0 ? (
                      <div className="flex items-center justify-between text-text-secondary">
                        <span>Catalog Items</span>
                        <span className="font-medium text-foreground">
                          {formatCompactIdr(catalogAddOnsModal)}
                        </span>
                      </div>
                    ) : null}
                    {customItemsModal > 0 ? (
                      <div className="flex items-center justify-between text-text-secondary">
                        <span>Custom Items</span>
                        <span className="font-medium text-foreground">
                          {formatCompactIdr(customItemsModal)}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {isMixedBilling ? (
                    <div className="border-t border-border/70 pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          <span>Combined Initial Estimate</span>
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                aria-label="About Combined Initial Estimate"
                                className="cursor-pointer rounded-compact p-0.5 text-text-secondary hover:bg-hover-surface hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                              >
                                <Info className="size-3.5" aria-hidden="true" />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent align="end" className="w-72 text-[12.5px] leading-relaxed">
                              <p className="font-semibold text-foreground">
                                Combined Initial Estimate
                              </p>
                              <p className="mt-1 text-text-secondary">
                                Reference sum of 1× each active billing period (One-Time + 1× Monthly + 1× Yearly). This is not a single contract total.
                              </p>
                              <div className="mt-2 space-y-1 border-t border-border pt-2 tabular-nums">
                                <div className="flex justify-between text-text-secondary">
                                  <span>Total Cost</span>
                                  <span className="font-medium text-foreground">
                                    {formatCompactIdr(summary.totalModal)}
                                  </span>
                                </div>
                                <div className="flex justify-between text-text-secondary">
                                  <span>Total Markup ({summary.markupPct}%)</span>
                                  <span className="font-semibold text-status-success-foreground">
                                    +{formatCompactIdr(summary.markupAmount)}
                                  </span>
                                </div>
                              </div>
                            </PopoverContent>
                          </Popover>
                        </span>
                        <span className="font-semibold text-foreground">
                          {formatCompactIdr(summary.finalPrice)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-text-secondary">
                        1× each active billing period
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface MobilePricingSummaryProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: WebsitePricingSummary;
  base: CalculatorBaseSelection;
  lines: readonly SelectedPricingLine[];
  markupPctInput: string;
  onChangeMarkupInput: (raw: string) => void;
  onResetClick: () => void;
  isResetDisabled: boolean;
}

/**
 * Sticky mobile bottom summary bar + expandable bottom sheet (< lg).
 */
export function MobilePricingSummary({
  open,
  onOpenChange,
  summary,
  base,
  lines,
  markupPctInput,
  onChangeMarkupInput,
  onResetClick,
  isResetDisabled,
}: MobilePricingSummaryProps) {
  const activeBuckets = getActiveBuckets(summary);
  const firstBucket = activeBuckets[0];

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-overlay backdrop-blur-xs lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            {summary.itemCount === 0 ? (
              <>
                <p className="text-[11px] font-medium text-muted-foreground">
                  Pricing Summary
                </p>
                <p className="text-[14px] font-semibold text-foreground">
                  No items yet
                </p>
              </>
            ) : activeBuckets.length === 1 && firstBucket ? (
              <>
                <p className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  {firstBucket.label} · {summary.itemCount}{" "}
                  {summary.itemCount === 1 ? "item" : "items"}
                  {summary.markupPct > 0 ? ` · +${summary.markupPct}%` : ""}
                </p>
                <p className="truncate text-[16px] font-semibold text-foreground tabular-nums">
                  {formatCompactIdr(firstBucket.finalTotal)}
                  <span className="ml-0.5 text-[12px] font-normal text-muted-foreground">
                    {getBucketShortSuffix(firstBucket.bucket)}
                  </span>
                </p>
              </>
            ) : (
              <>
                <p className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  {activeBuckets.length} billing periods · {summary.itemCount} items
                </p>
                <p className="truncate text-[14px] font-semibold text-foreground tabular-nums">
                  {formatCompactIdr(firstBucket?.finalTotal ?? 0)}
                  {firstBucket ? getBucketShortSuffix(firstBucket.bucket) : ""}
                  <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                    + {activeBuckets.length - 1} other{" "}
                    {activeBuckets.length - 1 === 1 ? "period" : "periods"}
                  </span>
                </p>
              </>
            )}
          </div>
          <Button size="sm" onClick={() => onOpenChange(true)} className="shrink-0">
            View Summary
          </Button>
        </div>
      </div>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-50 bg-(--scrim)" />
          <RadixDialog.Content
            data-lenis-prevent
            className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-dialog border-t border-border bg-dialog-surface px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 text-foreground shadow-overlay focus-visible:outline-none"
          >
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border-strong" aria-hidden="true" />
            <DialogTitle className="sr-only">Pricing Summary</DialogTitle>
            <DialogDescription className="sr-only">
              View markup configuration and final pricing breakdown by billing period.
            </DialogDescription>
            <PricingSummary
              summary={summary}
              base={base}
              lines={lines}
              markupPctInput={markupPctInput}
              onChangeMarkupInput={onChangeMarkupInput}
              onResetClick={() => {
                onOpenChange(false);
                onResetClick();
              }}
              isResetDisabled={isResetDisabled}
              embedded
            />
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </Dialog>
    </>
  );
}
