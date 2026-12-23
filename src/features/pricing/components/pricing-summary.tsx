"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Dialog as RadixDialog } from "radix-ui";
import { cn } from "@/lib/utils/cn";
import type {
  SelectedPricingLine,
  WebsitePricingSummary,
} from "@/lib/calculations/website-pricing";
import {
  formatCompactIdr,
  formatMarkupPct,
  getActiveBuckets,
  getLineDisplayText,
} from "./pricing-format";

interface PricingSummaryProps {
  summary: WebsitePricingSummary;
  lines: readonly SelectedPricingLine[];
  activePackageName?: string | null;
  onResetClick: () => void;
  isResetDisabled: boolean;
  embedded?: boolean;
}

/**
 * Clean read-only financial summary (Phase 10.7.4 — no base package cost, no global markup).
 * Displays Final Project Price, Total Cost, Total Markup, and expandable per-item breakdown.
 */
export function PricingSummary({
  summary,
  lines,
  activePackageName = null,
  onResetClick,
  isResetDisabled,
  embedded = false,
}: PricingSummaryProps) {
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const activeBuckets = getActiveBuckets(summary);
  const isEmpty = summary.itemCount === 0;
  const isMixedBilling = activeBuckets.length > 1;

  return (
    <div
      className={cn(
        "min-w-0",
        embedded ? "" : "rounded-panel border border-border bg-background",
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
          <h2 className="text-[16px] font-medium leading-snug text-foreground">
            Pricing Summary
          </h2>
          {activePackageName ? (
            <p className="mt-0.5 truncate text-[12px] text-text-secondary">
              Package: {activePackageName}
            </p>
          ) : summary.itemCount > 0 ? (
            <p className="mt-0.5 text-[12px] text-text-secondary tabular-nums">
              {summary.itemCount} {summary.itemCount === 1 ? "item" : "items"}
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
          <div className="py-5 text-center">
            <p className="text-[13.5px] font-medium text-foreground">
              No items selected
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-text-secondary">
              Add services or custom items to see cost, markup, and final project price.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Final Project Price Highlight */}
            <div className="rounded-panel border border-border bg-surface/80 p-3.5">
              <p className="text-[12.5px] font-medium text-text-secondary">
                Final Project Price
              </p>
              <p className="mt-1 text-[27px] font-semibold leading-8 tracking-tight text-foreground tabular-nums">
                {formatCompactIdr(summary.finalPrice)}
              </p>

              <dl className="mt-3 space-y-1.5 border-t border-border/70 pt-2.5 text-[12.5px] tabular-nums">
                <div className="flex items-center justify-between text-text-secondary">
                  <dt>Total Cost</dt>
                  <dd className="font-medium text-foreground">
                    {formatCompactIdr(summary.totalCost)}
                  </dd>
                </div>
                <div className="flex items-center justify-between text-text-secondary">
                  <dt>Total Markup</dt>
                  <dd
                    className={cn(
                      "font-medium",
                      summary.totalMarkup > 0
                        ? "text-status-success-foreground"
                        : "text-text-secondary",
                    )}
                  >
                    {summary.totalMarkup > 0
                      ? `+${formatCompactIdr(summary.totalMarkup)}`
                      : formatCompactIdr(0)}
                  </dd>
                </div>
                <div className="flex items-center justify-between text-text-secondary">
                  <dt>Selected Items</dt>
                  <dd className="font-medium text-foreground">
                    {summary.itemCount}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Expandable Cost Breakdown */}
            <div className="border-t border-border/80 pt-3">
              <button
                type="button"
                aria-expanded={breakdownOpen}
                onClick={() => setBreakdownOpen((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between rounded-control py-1 text-[13px] font-medium text-text-secondary transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span>{breakdownOpen ? "Hide cost breakdown" : "Cost Breakdown"}</span>
                {breakdownOpen ? (
                  <ChevronUp className="size-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-4" aria-hidden="true" />
                )}
              </button>

              {breakdownOpen ? (
                <div className="mt-2.5 space-y-3 text-[12px] tabular-nums">
                  <ul
                    className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-panel border border-border bg-card px-2.5"
                    data-lenis-prevent
                  >
                    {lines.map((line) => {
                      const res = summary.lineResults[line.id];
                      if (!res) return null;
                      const { title } = getLineDisplayText(line);
                      return (
                        <li key={line.id} className="py-2">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate font-medium text-foreground">
                              {title}
                              <span className="ml-1 font-normal text-text-secondary">
                                · {res.quantity}× {res.frequencyInfo.shortLabel}
                              </span>
                            </span>
                            <span className="shrink-0 font-medium text-foreground">
                              {formatCompactIdr(res.finalSubtotal)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between text-[11px] text-text-secondary">
                            <span>Cost {formatCompactIdr(res.baseCost)}</span>
                            {res.markupAmount > 0 ? (
                              <span className="text-status-success-foreground">
                                +{formatCompactIdr(res.markupAmount)} ({formatMarkupPct(res.markupPct)})
                              </span>
                            ) : (
                              <span>0% markup</span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {isMixedBilling ? (
                    <dl className="space-y-1 border-t border-border/70 pt-2">
                      {activeBuckets.map((bucket) => (
                        <div
                          key={bucket.bucket}
                          className="flex items-center justify-between text-text-secondary"
                        >
                          <dt>
                            {bucket.label} ({bucket.itemCount})
                          </dt>
                          <dd className="font-medium text-foreground">
                            {formatCompactIdr(bucket.finalTotal)}
                          </dd>
                        </div>
                      ))}
                    </dl>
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
  lines: readonly SelectedPricingLine[];
  activePackageName?: string | null;
  onResetClick: () => void;
  isResetDisabled: boolean;
}

/**
 * Sticky mobile bottom summary bar + expandable bottom sheet (< lg).
 * Always surfaces Final Project Price including all item durations and markups.
 */
export function MobilePricingSummary({
  open,
  onOpenChange,
  summary,
  lines,
  activePackageName,
  onResetClick,
  isResetDisabled,
}: MobilePricingSummaryProps) {
  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-overlay backdrop-blur-xs lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            {summary.itemCount === 0 ? (
              <>
                <p className="text-[11.5px] font-medium text-text-secondary">
                  Final Project Price
                </p>
                <p className="text-[14px] font-medium text-foreground">
                  No items yet
                </p>
              </>
            ) : (
              <>
                <p className="text-[11.5px] font-medium text-text-secondary tabular-nums">
                  Final Project Price · {summary.itemCount}{" "}
                  {summary.itemCount === 1 ? "item" : "items"}
                  {summary.totalMarkup > 0 ? (
                    <span className="ml-1 text-status-success-foreground">
                      (+{formatCompactIdr(summary.totalMarkup)})
                    </span>
                  ) : null}
                </p>
                <p className="truncate text-[17px] font-semibold text-foreground tabular-nums">
                  {formatCompactIdr(summary.finalPrice)}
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
              View final project price and per-item cost breakdown.
            </DialogDescription>
            <PricingSummary
              summary={summary}
              lines={lines}
              activePackageName={activePackageName}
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
