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
import { SectionMessage } from "@/components/ui/feedback";
import { cn } from "@/lib/utils/cn";
import {
  getEffectiveUnitPrice,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import { InlineCurrencyEditor } from "./inline-currency-editor";
import {
  formatCompactIdr,
  getBillingLozengeMeta,
  getLineDisplayText,
} from "./pricing-format";
import { QuantityStepper } from "./quantity-stepper";

interface SelectedItemsTableProps {
  lines: readonly SelectedPricingLine[];
  overlapIds: ReadonlySet<string>;
  overlapBaseCategory: string;
  highlightedIds: ReadonlySet<string>;
  onOpenAddItems: () => void;
  onOpenCustomItem: () => void;
  onEditCustomItem: (line: SelectedPricingLine) => void;
  onChangeQuantity: (id: string, qty: number) => void;
  onChangeUnitPrice: (id: string, price: number) => void;
  onResetUnitPrice: (id: string) => void;
  onRemoveLine: (id: string) => void;
}

/**
 * Jira / ADS-inspired dynamic table for selected estimate line items.
 * Clean single surface with thin horizontal dividers on desktop; compact list on mobile.
 */
export function SelectedItemsTable({
  lines,
  overlapIds,
  overlapBaseCategory,
  highlightedIds,
  onOpenAddItems,
  onOpenCustomItem,
  onEditCustomItem,
  onChangeQuantity,
  onChangeUnitPrice,
  onResetUnitPrice,
  onRemoveLine,
}: SelectedItemsTableProps) {
  const [editPriceSignals, setEditPriceSignals] = useState<Record<string, number>>({});

  function triggerInlinePriceEdit(id: string) {
    setEditPriceSignals((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  }

  const overlapCount = overlapIds.size;

  return (
    <section aria-labelledby="selected-items-heading" className="min-w-0">
      {/* Header Toolbar */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2
            id="selected-items-heading"
            className="text-[16px] font-semibold text-foreground"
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

      {overlapCount > 0 ? (
        <SectionMessage tone="warning" className="mb-3">
          {overlapCount} {overlapCount === 1 ? "item overlaps" : "items overlap"} with the
          selected base package ({overlapBaseCategory}). Review to avoid double counting.
        </SectionMessage>
      ) : null}

      {lines.length === 0 ? (
        <div className="rounded-panel border border-dashed border-border bg-surface/40 px-4 py-7 text-center">
          <p className="text-[13px] font-medium text-foreground">
            No additional items yet
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Click <strong className="font-medium text-foreground">+ Add Items</strong> to pick services from Master Pricing or add a custom item.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-panel border border-border bg-background">
          {/* Desktop Dynamic Table (>= lg) */}
          <div className="hidden lg:block">
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr className="border-b border-border bg-surface/80 text-[12px] font-semibold text-text-secondary">
                  <th scope="col" className="px-3.5 py-2.5 text-left">
                    Item
                  </th>
                  <th scope="col" className="w-[90px] px-2 py-2.5 text-left">
                    Billing
                  </th>
                  <th scope="col" className="w-[106px] px-2 py-2.5 text-center">
                    Qty
                  </th>
                  <th scope="col" className="w-[132px] px-2 py-2.5 text-right">
                    Unit Price
                  </th>
                  <th scope="col" className="w-[122px] px-2 py-2.5 text-right">
                    Subtotal
                  </th>
                  <th scope="col" className="w-[44px] px-1.5 py-2.5 text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {lines.map((line) => {
                  const effUnit = getEffectiveUnitPrice(
                    line.masterUnitPrice,
                    line.overrideUnitPrice,
                  );
                  const subtotal = effUnit * Math.max(1, line.quantity);
                  const isOverridden =
                    !line.isCustom &&
                    line.overrideUnitPrice !== null &&
                    line.overrideUnitPrice !== line.masterUnitPrice;
                  const isOverlap = overlapIds.has(line.id);
                  const isHighlighted = highlightedIds.has(line.id);
                  const { title, description } = getLineDisplayText(line);
                  const billingMeta = getBillingLozengeMeta(
                    line.billingModel,
                    line.billingBucket,
                  );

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
                      {/* Item Title + Concise Scope */}
                      <td className="min-w-0 px-3.5 py-2.5 align-middle">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[14px] font-medium leading-snug text-foreground">
                            {title}
                          </span>
                          {line.isCustom ? (
                            <Badge variant="discovery">Custom</Badge>
                          ) : null}
                          {isOverridden ? (
                            <Badge
                              variant="warning"
                              title={`Master price: ${formatCompactIdr(line.masterUnitPrice)}`}
                            >
                              Modified
                            </Badge>
                          ) : null}
                          {isOverlap ? (
                            <Badge variant="warning">Overlap</Badge>
                          ) : null}
                        </div>
                        {description ? (
                          <div className="mt-0.5 flex items-center gap-1">
                            <p className="truncate text-[12.5px] leading-snug text-text-secondary">
                              {description}
                            </p>
                            {description.length > 28 ? (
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
                                <PopoverContent align="start" className="w-80 text-[13px] leading-relaxed">
                                  <p className="font-semibold text-foreground">{title}</p>
                                  <p className="mt-1 text-text-secondary">{description}</p>
                                  {!line.isCustom ? (
                                    <p className="mt-2 border-t border-border pt-1.5 text-[12px] text-text-secondary">
                                      Section: {line.section} · Master price:{" "}
                                      <span className="font-medium tabular-nums text-foreground">
                                        {formatCompactIdr(line.masterUnitPrice)}
                                      </span>
                                    </p>
                                  ) : (
                                    <p className="mt-2 border-t border-border pt-1.5 text-[12px] text-text-secondary">
                                      Custom item (local to this estimate)
                                    </p>
                                  )}
                                </PopoverContent>
                              </Popover>
                            ) : null}
                          </div>
                        ) : null}
                      </td>

                      {/* Billing Lozenge */}
                      <td className="px-2 py-2.5 align-middle">
                        <Badge
                          variant={billingMeta.variant}
                          title={line.billingModel}
                          className="max-w-full truncate"
                        >
                          {billingMeta.isStandardBucket
                            ? billingMeta.label
                            : line.billingBucket === "monthly"
                              ? "Monthly"
                              : line.billingBucket === "yearly"
                                ? "Yearly"
                                : "One-Time"}
                        </Badge>
                        {!billingMeta.isStandardBucket ? (
                          <p className="mt-0.5 truncate text-[12px] text-text-secondary" title={line.billingModel}>
                            {line.billingModel}
                          </p>
                        ) : null}
                      </td>

                      {/* Quantity Stepper */}
                      <td className="px-2 py-2.5 text-center align-middle">
                        <QuantityStepper
                          value={line.quantity}
                          label={title}
                          onChange={(qty) => onChangeQuantity(line.id, qty)}
                        />
                      </td>

                      {/* Inline Unit Price Editor */}
                      <td className="px-2 py-2.5 text-right align-middle">
                        <div className="flex flex-col items-end">
                          <InlineCurrencyEditor
                            value={effUnit}
                            ariaLabel={`Unit price for ${title}`}
                            editSignal={editPriceSignals[line.id]}
                            onCommit={(nextPrice) => onChangeUnitPrice(line.id, nextPrice)}
                          />
                          {isOverridden ? (
                            <span className="whitespace-nowrap pr-1.5 text-[11.5px] font-medium text-text-secondary tabular-nums">
                              Master: {formatCompactIdr(line.masterUnitPrice)}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      {/* Read-only Subtotal */}
                      <td className="whitespace-nowrap px-2 py-2.5 text-right align-middle text-[13px] font-semibold text-foreground tabular-nums">
                        {formatCompactIdr(subtotal)}
                      </td>

                      {/* Row Actions */}
                      <td className="px-2 py-2.5 text-right align-middle">
                        <div className="inline-flex items-center justify-end gap-0.5">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton label={`Actions for ${title}`} tooltip="Item actions">
                                <MoreHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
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
                              {isOverridden ? (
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
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Compact Tablet & Mobile List (< lg) */}
          <ul className="divide-y divide-border/70 lg:hidden">
            {lines.map((line) => {
              const effUnit = getEffectiveUnitPrice(
                line.masterUnitPrice,
                line.overrideUnitPrice,
              );
              const subtotal = effUnit * Math.max(1, line.quantity);
              const isOverridden =
                !line.isCustom &&
                line.overrideUnitPrice !== null &&
                line.overrideUnitPrice !== line.masterUnitPrice;
              const isOverlap = overlapIds.has(line.id);
              const isHighlighted = highlightedIds.has(line.id);
              const { title, description } = getLineDisplayText(line);
              const billingMeta = getBillingLozengeMeta(
                line.billingModel,
                line.billingBucket,
              );

              return (
                <li
                  key={line.id}
                  className={cn(
                    "space-y-2.5 px-3.5 py-3 transition-colors duration-200 motion-reduce:transition-none",
                    isHighlighted ? "bg-primary-subtle/75" : "",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[14px] font-medium text-foreground">
                          {title}
                        </span>
                        <Badge variant={billingMeta.variant}>
                          {billingMeta.isStandardBucket ? billingMeta.label : line.billingModel}
                        </Badge>
                        {line.isCustom ? <Badge variant="discovery">Custom</Badge> : null}
                        {isOverridden ? <Badge variant="warning">Modified</Badge> : null}
                        {isOverlap ? <Badge variant="warning">Overlap</Badge> : null}
                      </div>
                      {description ? (
                        <p className="mt-0.5 text-[12.5px] leading-snug text-text-secondary">
                          {description}
                        </p>
                      ) : null}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton label={`Actions for ${title}`}>
                          <MoreHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {line.isCustom ? (
                          <DropdownMenuItem onSelect={() => onEditCustomItem(line)}>
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span>Edit item</span>
                          </DropdownMenuItem>
                        ) : null}
                        {isOverridden ? (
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
                    <QuantityStepper
                      value={line.quantity}
                      label={title}
                      onChange={(qty) => onChangeQuantity(line.id, qty)}
                    />
                    <div className="flex flex-col items-end gap-0.5">
                      <InlineCurrencyEditor
                        value={effUnit}
                        ariaLabel={`Unit price for ${title}`}
                        editSignal={editPriceSignals[line.id]}
                        onCommit={(nextPrice) => onChangeUnitPrice(line.id, nextPrice)}
                      />
                      {isOverridden ? (
                        <span className="pr-1.5 text-[11.5px] text-text-secondary tabular-nums">
                          Master: {formatCompactIdr(line.masterUnitPrice)}
                        </span>
                      ) : null}
                      <span className="pr-1.5 text-[13px] font-semibold text-foreground tabular-nums">
                        Subtotal: {formatCompactIdr(subtotal)}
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
