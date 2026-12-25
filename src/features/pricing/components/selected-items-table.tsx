"use client";

import { useState } from "react";
import { Info, MoreHorizontal, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";
import {
  calculateLinePricing,
  type LinePricingResult,
  type PricingFrequency,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import { FrequencySelector } from "./frequency-selector";
import { InlineCurrencyEditor } from "./inline-currency-editor";
import { MarkupPopoverEditor } from "./markup-popover-editor";
import {
  formatCompactIdr,
  formatMarkupPct,
  getLineDisplayText,
} from "./pricing-format";
import { QuantityStepper } from "./quantity-stepper";

interface SelectedItemsTableProps {
  lines: readonly SelectedPricingLine[];
  lineResults: Readonly<Record<string, LinePricingResult>>;
  highlightedIds: ReadonlySet<string>;
  onOpenAddItems: () => void;
  onOpenCustomItem: () => void;
  onEditCustomItem: (line: SelectedPricingLine) => void;
  onChangeQuantity: (id: string, qty: number) => void;
  onChangeFrequency: (id: string, frequency: PricingFrequency) => void;
  onChangeUnitPrice: (id: string, price: number) => void;
  onChangeMarkup: (id: string, markupPct: number) => void;
  onResetUnitPrice: (id: string) => void;
  onRemoveLine: (id: string) => void;
}

/**
 * Selected Items table (Phase 10.7.4 + readability refinements).
 * Columns: Item · Qty · Freq · Unit Price · Markup · Subtotal · Actions.
 */
export function SelectedItemsTable({
  lines,
  lineResults,
  highlightedIds,
  onOpenAddItems,
  onOpenCustomItem,
  onEditCustomItem,
  onChangeQuantity,
  onChangeFrequency,
  onChangeUnitPrice,
  onChangeMarkup,
  onResetUnitPrice,
  onRemoveLine,
}: SelectedItemsTableProps) {
  const [editPriceSignals, setEditPriceSignals] = useState<Record<string, number>>({});

  function triggerInlinePriceEdit(id: string) {
    setEditPriceSignals((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  }

  function resolveResult(line: SelectedPricingLine): LinePricingResult {
    return (
      lineResults[line.id] ??
      calculateLinePricing({
        masterUnitPrice: line.masterUnitPrice,
        overrideUnitPrice: line.overrideUnitPrice,
        quantity: line.quantity,
        masterBillingBucket: line.billingBucket,
        frequency: line.frequency,
        markupPct: line.markupPct,
      })
    );
  }

  return (
    <section aria-labelledby="selected-items-heading" className="min-w-0">
      {/* Header Toolbar */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2
            id="selected-items-heading"
            className="text-[16px] font-medium text-foreground"
          >
            Selected Items
          </h2>
          <Badge variant="neutral" className="tabular-nums">
            {lines.length}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={onOpenCustomItem}>
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Custom Item</span>
          </Button>
          <Button size="sm" onClick={onOpenAddItems}>
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add Items</span>
          </Button>
        </div>
      </div>

      {lines.length === 0 ? (
        <div className="rounded-panel border border-dashed border-border-strong bg-card px-4 py-8 text-center">
          <p className="text-[13.5px] font-medium text-foreground">
            No items added yet
          </p>
          <p className="mt-1 text-[12px] text-text-secondary">
            Click <strong className="font-medium text-foreground">Add Items</strong> to pick services from Master Pricing or create a custom item.
          </p>
        </div>
      ) : (
        <div className="@container/items overflow-hidden rounded-panel border border-border bg-card shadow-panel">
          {/* Desktop Dynamic Table (>= lg) */}
          <div className="hidden overflow-x-auto @min-[740px]/items:block">
            <table aria-label="Selected pricing items" className="ff-table w-full min-w-[740px] table-fixed border-collapse">
              <thead>
                <tr className="border-b border-border bg-table-heading text-support font-medium text-text-secondary">
                  <th scope="col" className="px-3 py-2.5 text-left">
                    Item
                  </th>
                  <th scope="col" className="w-[100px] px-1.5 py-2.5 text-center">
                    Qty
                  </th>
                  <th scope="col" className="w-[102px] px-1.5 py-2.5 text-left">
                    Freq
                  </th>
                  <th scope="col" className="w-[132px] px-1.5 py-2.5 text-right">
                    Unit Price
                  </th>
                  <th scope="col" className="w-[68px] px-1.5 py-2.5 text-right">
                    Markup
                  </th>
                  <th scope="col" className="w-[128px] px-2 py-2.5 text-right">
                    Subtotal
                  </th>
                  <th scope="col" className="w-[38px] px-1 py-2.5 text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {lines.map((line) => {
                  const res = resolveResult(line);
                  const isOverridden =
                    !line.isCustom &&
                    line.overrideUnitPrice !== null &&
                    line.overrideUnitPrice !== line.masterUnitPrice;
                  const isHighlighted = highlightedIds.has(line.id);
                  const { title, description } = getLineDisplayText(line);
                  const showBreakdownTrigger =
                    res.markupPct > 0 || res.frequencyInfo.isConverted;

                  return (
                    <tr
                      key={line.id}
                      className={cn(
                        "group transition-colors duration-200 motion-reduce:transition-none",
                        isHighlighted
                          ? "bg-primary-subtle/75"
                          : "hover:bg-surface/85",
                      )}
                    >
                      <td className="min-w-0 px-3 py-2.5 align-middle">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13.5px] font-medium leading-snug text-foreground">
                            {title}
                          </span>
                          {line.isCustom ? (
                            <Badge variant="discovery">Custom</Badge>
                          ) : null}
                          {line.masterUnavailable ? (
                            <Badge
                              variant="error"
                              title="This catalog item is no longer in Master Pricing. Keeping last saved snapshot price for review."
                            >
                              Unavailable in Master Pricing
                            </Badge>
                          ) : null}
                          {isOverridden ? (
                            <Badge
                              variant="warning"
                              title={`Master price: ${formatCompactIdr(line.masterUnitPrice)}`}
                            >
                              Modified
                            </Badge>
                          ) : null}
                        </div>
                        {description ? (
                          <div className="mt-0.5 flex items-center gap-1">
                            <p className="truncate text-[12px] leading-snug text-text-secondary">
                              {description}
                            </p>
                            {description.length > 26 ? (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <button
                                    type="button"
                                    aria-label={`View full description for ${title}`}
                                    title="View full description"
                                    className="shrink-0 cursor-pointer rounded-compact p-0.5 text-text-secondary transition-colors hover:bg-hover-surface hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                  >
                                    <Info className="size-3.5" aria-hidden="true" />
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent align="start" className="w-80 text-[12.5px] leading-relaxed">
                                  <p className="font-semibold text-foreground">{title}</p>
                                  <p className="mt-1 text-text-secondary">{description}</p>
                                  {!line.isCustom ? (
                                    <p className="mt-2 border-t border-border pt-1.5 text-[11.5px] text-text-secondary">
                                      Section: {line.section} · Master billing: {line.billingModel} · Reference price:{" "}
                                      <span className="font-medium tabular-nums text-foreground">
                                        {formatCompactIdr(line.masterUnitPrice)}
                                      </span>
                                    </p>
                                  ) : (
                                    <p className="mt-2 border-t border-border pt-1.5 text-[11.5px] text-text-secondary">
                                      Custom item (local to this estimate)
                                    </p>
                                  )}
                                </PopoverContent>
                              </Popover>
                            ) : null}
                          </div>
                        ) : null}
                      </td>

                      <td className="px-1.5 py-2.5 text-center align-middle">
                        <QuantityStepper
                          value={line.quantity}
                          label={title}
                          onChange={(qty) => onChangeQuantity(line.id, qty)}
                        />
                      </td>

                      <td className="px-1.5 py-2.5 align-middle">
                        <FrequencySelector
                          value={line.frequency}
                          masterBillingBucket={line.billingBucket}
                          unitPrice={res.effectiveUnitPrice}
                          ariaLabel={`Frequency for ${title}`}
                          onChange={(nextFreq) => onChangeFrequency(line.id, nextFreq)}
                        />
                      </td>

                      <td className="px-1.5 py-2.5 text-right align-middle">
                        <div className="flex flex-col items-end">
                          <InlineCurrencyEditor
                            value={res.effectiveUnitPrice}
                            ariaLabel={`Unit price for ${title}`}
                            editSignal={editPriceSignals[line.id]}
                            onCommit={(nextPrice) => onChangeUnitPrice(line.id, nextPrice)}
                          />
                          {isOverridden ? (
                            <span className="whitespace-nowrap pr-1.5 text-[11px] font-medium text-text-secondary tabular-nums">
                              Master: {formatCompactIdr(line.masterUnitPrice)}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-1.5 py-2.5 text-right align-middle">
                        <MarkupPopoverEditor
                          value={line.markupPct}
                          baseCost={res.baseCost}
                          ariaLabel={`Markup for ${title}`}
                          onCommit={(nextPct) => onChangeMarkup(line.id, nextPct)}
                        />
                      </td>

                      <td className="whitespace-nowrap px-2 py-2.5 text-right align-middle">
                        {showBreakdownTrigger ? (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                aria-label={`Subtotal breakdown for ${title}: ${formatCompactIdr(res.finalSubtotal)}`}
                                title="Click to view subtotal breakdown"
                                className="inline-flex cursor-pointer items-center justify-end gap-1 rounded-control px-1 py-0.5 text-[13px] font-medium text-foreground tabular-nums transition-colors hover:bg-hover-surface focus-visible:outline-2 focus-visible:outline-ring"
                              >
                                <span>{formatCompactIdr(res.finalSubtotal)}</span>
                              </button>
                            </PopoverTrigger>
                            <PopoverContent align="end" sideOffset={6} className="w-64 p-3 text-[12px] tabular-nums">
                              <p className="mb-2 font-medium text-foreground">{title}</p>
                              <dl className="space-y-1">
                                <div className="flex justify-between text-text-secondary">
                                  <dt>Unit Price</dt>
                                  <dd className="text-foreground">{formatCompactIdr(res.effectiveUnitPrice)}</dd>
                                </div>
                                <div className="flex justify-between text-text-secondary">
                                  <dt>Quantity</dt>
                                  <dd className="text-foreground">{res.quantity}</dd>
                                </div>
                                <div className="flex justify-between text-text-secondary">
                                  <dt>Frequency</dt>
                                  <dd className="text-foreground">{res.frequencyInfo.periodLabel}</dd>
                                </div>
                                {res.frequencyInfo.conversionNote ? (
                                  <p className="rounded-compact bg-surface px-2 py-1 text-[11px] text-text-secondary">
                                    {res.frequencyInfo.conversionNote}
                                  </p>
                                ) : null}
                                <div className="flex justify-between border-t border-border/70 pt-1 text-text-secondary">
                                  <dt>Base Cost</dt>
                                  <dd className="font-medium text-foreground">{formatCompactIdr(res.baseCost)}</dd>
                                </div>
                                <div className="flex justify-between text-text-secondary">
                                  <dt>Markup ({formatMarkupPct(res.markupPct)})</dt>
                                  <dd className="font-medium text-status-success-foreground">
                                    +{formatCompactIdr(res.markupAmount)}
                                  </dd>
                                </div>
                                <div className="flex justify-between border-t border-border pt-1.5 font-medium text-foreground">
                                  <dt>Final Subtotal</dt>
                                  <dd>{formatCompactIdr(res.finalSubtotal)}</dd>
                                </div>
                              </dl>
                            </PopoverContent>
                          </Popover>
                        ) : (
                          <span className="text-[13px] font-medium text-foreground tabular-nums">
                            {formatCompactIdr(res.finalSubtotal)}
                          </span>
                        )}
                      </td>

                      <td className="px-1 py-2.5 text-right align-middle">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <IconButton label={`Actions for ${title}`} tooltip="Item actions">
                              <MoreHorizontal className="size-4 text-text-secondary" aria-hidden="true" />
                            </IconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {line.isCustom ? (
                              <DropdownMenuItem onSelect={() => onEditCustomItem(line)}>
                                <Pencil className="size-3.5" aria-hidden="true" />
                                <span>Edit item</span>
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem onSelect={() => triggerInlinePriceEdit(line.id)}>
                              <Pencil className="size-3.5" aria-hidden="true" />
                              <span>Edit unit price</span>
                            </DropdownMenuItem>
                            {isOverridden && !line.masterUnavailable ? (
                              <DropdownMenuItem onSelect={() => onResetUnitPrice(line.id)}>
                                <RotateCcw className="size-3.5" aria-hidden="true" />
                                <span>Reset to master price</span>
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onSelect={() => onRemoveLine(line.id)}
                              className="text-status-danger-foreground data-[highlighted]:bg-status-danger-surface"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              <span>Remove item</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Compact Tablet & Mobile List (< lg) */}
          <ul className="divide-y divide-border/70 @min-[740px]/items:hidden">
            {lines.map((line) => {
              const res = resolveResult(line);
              const isOverridden =
                !line.isCustom &&
                line.overrideUnitPrice !== null &&
                line.overrideUnitPrice !== line.masterUnitPrice;
              const isHighlighted = highlightedIds.has(line.id);
              const { title, description } = getLineDisplayText(line);

              return (
                <li
                  key={line.id}
                  className={cn(
                    "space-y-2.5 px-3.5 py-3 transition-colors duration-200 motion-reduce:transition-none",
                    isHighlighted ? "bg-primary-subtle/75" : "",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[14px] font-medium text-foreground">
                          {title}
                        </span>
                        {line.isCustom ? <Badge variant="discovery">Custom</Badge> : null}
                        {line.masterUnavailable ? (
                          <Badge variant="error">Unavailable in Master Pricing</Badge>
                        ) : null}
                        {isOverridden ? <Badge variant="warning">Modified</Badge> : null}
                      </div>
                      {description ? (
                        <p className="text-[12.5px] leading-snug text-text-secondary">
                          {description}
                        </p>
                      ) : null}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton label={`Actions for ${title}`}>
                          <MoreHorizontal className="size-4 text-text-secondary" aria-hidden="true" />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {line.isCustom ? (
                          <DropdownMenuItem onSelect={() => onEditCustomItem(line)}>
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span>Edit item</span>
                          </DropdownMenuItem>
                        ) : null}
                        {isOverridden && !line.masterUnavailable ? (
                          <DropdownMenuItem onSelect={() => onResetUnitPrice(line.id)}>
                            <RotateCcw className="size-3.5" aria-hidden="true" />
                            <span>Reset to master price</span>
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem
                          onSelect={() => onRemoveLine(line.id)}
                          className="text-status-danger-foreground data-[highlighted]:bg-status-danger-surface"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          <span>Remove item</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <QuantityStepper
                        value={line.quantity}
                        label={title}
                        onChange={(qty) => onChangeQuantity(line.id, qty)}
                      />
                      <FrequencySelector
                        value={line.frequency}
                        masterBillingBucket={line.billingBucket}
                        unitPrice={res.effectiveUnitPrice}
                        ariaLabel={`Frequency for ${title}`}
                        onChange={(nextFreq) => onChangeFrequency(line.id, nextFreq)}
                      />
                    </div>
                    <div className="flex flex-col items-end gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <InlineCurrencyEditor
                          value={res.effectiveUnitPrice}
                          ariaLabel={`Unit price for ${title}`}
                          editSignal={editPriceSignals[line.id]}
                          onCommit={(nextPrice) => onChangeUnitPrice(line.id, nextPrice)}
                        />
                        <MarkupPopoverEditor
                          value={line.markupPct}
                          baseCost={res.baseCost}
                          ariaLabel={`Markup for ${title}`}
                          onCommit={(nextPct) => onChangeMarkup(line.id, nextPct)}
                        />
                      </div>
                      {isOverridden ? (
                        <span className="pr-1.5 text-[11px] text-text-secondary tabular-nums">
                          Master: {formatCompactIdr(line.masterUnitPrice)}
                        </span>
                      ) : null}
                      <span className="pr-1.5 text-[13px] font-medium text-foreground tabular-nums">
                        Subtotal: {formatCompactIdr(res.finalSubtotal)}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
