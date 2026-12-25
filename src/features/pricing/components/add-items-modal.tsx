"use client";

import { useMemo, useRef, useState } from "react";
import { Check, Info, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils/cn";
import type { PricingCatalogItem, PricingSection } from "@/features/pricing/model";
import { classifyBillingBucket } from "@/lib/calculations/website-pricing";
import {
  computeDrawerSelectionPreview,
  formatCompactIdr,
  formatShortSectionLabel,
  getBillingLozengeMeta,
} from "./pricing-format";

interface AddItemsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly PricingCatalogItem[];
  sections: readonly PricingSection[];
  existingQtyByKey: ReadonlyMap<string, number>;
  onAddSelected: (selections: { item: PricingCatalogItem; quantity: number }[]) => void;
}

/**
 * Centered compact Add Items modal (Phase 10.7.4).
 * Replaces the right-side slide-over drawer with a focused 760–840px dialog,
 * single-row search + dynamic category dropdown, compact rows, and sticky footer.
 */
export function AddItemsModal({
  open,
  onOpenChange,
  items,
  sections,
  existingQtyByKey,
  onAddSelected,
}: AddItemsModalProps) {
  const [activeSection, setActiveSection] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedMap, setSelectedMap] = useState<Map<string, number>>(() => new Map());
  const searchRef = useRef<HTMLInputElement | null>(null);

  const sectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.section, (counts.get(item.section) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const availableSections = useMemo(
    () => sections.filter((section) => (sectionCounts.get(section) ?? 0) > 0),
    [sections, sectionCounts],
  );

  const filteredItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activeSection !== "all" && item.section !== activeSection) return false;
      if (!needle) return true;
      return (
        item.category.toLowerCase().includes(needle) ||
        item.scope.toLowerCase().includes(needle) ||
        item.section.toLowerCase().includes(needle) ||
        item.billingModel.toLowerCase().includes(needle)
      );
    });
  }, [activeSection, items, search]);

  const preview = useMemo(
    () => computeDrawerSelectionPreview(selectedMap, items),
    [items, selectedMap],
  );

  const estimatedDefaultSubtotal = preview.one_time + preview.monthly + preview.yearly;

  function resetModalState() {
    setSearch("");
    setActiveSection("all");
    setSelectedMap(new Map());
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      resetModalState();
    }
    onOpenChange(nextOpen);
  }

  function toggleItem(itemKey: string) {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(itemKey)) {
        next.delete(itemKey);
      } else {
        next.set(itemKey, 1);
      }
      return next;
    });
  }

  function handleCommitSelection() {
    if (selectedMap.size === 0) return;
    const byKey = new Map(items.map((i) => [i.itemKey, i]));
    const committed: { item: PricingCatalogItem; quantity: number }[] = [];
    for (const [key, qty] of selectedMap.entries()) {
      const found = byKey.get(key);
      if (found) committed.push({ item: found, quantity: qty });
    }
    resetModalState();
    onOpenChange(false);
    onAddSelected(committed);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          searchRef.current?.focus();
        }}
        className="flex max-h-[calc(100dvh-1.5rem)] w-[min(820px,calc(100vw-1.5rem))] max-w-[820px] flex-col gap-0 overflow-hidden p-0 sm:max-h-[88dvh] sm:p-0"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <DialogTitle className="text-section font-semibold text-foreground">
            Add Items
          </DialogTitle>
          <IconButton
            label="Close Add Items modal"
            tooltip="Close"
            onClick={() => handleOpenChange(false)}
          >
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>

        {/* Single Horizontal Search & Category Toolbar */}
        <div className="flex shrink-0 flex-col gap-2 border-b border-border/80 bg-surface/50 px-4 py-2.5 sm:flex-row sm:items-center sm:px-5">
          <SearchInput
            ref={searchRef}
            aria-label="Search catalog items"
            placeholder="Search services…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => {
              setSearch("");
              searchRef.current?.focus();
            }}
            fieldSize="compact"
            wrapperClassName="w-full sm:flex-1"
            className="text-table"
          />

          <div className="flex items-center gap-2">
            <Select value={activeSection} onValueChange={setActiveSection}>
              <SelectTrigger
                aria-label="Filter by category"
                fieldSize="compact"
                className="w-full text-table sm:w-52"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Items ({items.length})</SelectItem>
                {availableSections.map((section) => (
                  <SelectItem key={section} value={section}>
                    {formatShortSectionLabel(section)} ({sectionCounts.get(section) ?? 0})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {preview.count > 0 ? (
              <Badge variant="info" className="shrink-0 tabular-nums">
                {preview.count} selected
              </Badge>
            ) : null}
          </div>
        </div>

        {/* Compact Selectable Item List */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-lenis-prevent>
          {filteredItems.length === 0 ? (
            <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
              <p className="text-[13.5px] font-semibold text-foreground">
                No matching items found
              </p>
              <p className="mt-1 text-support text-muted-foreground">
                Try a different keyword or select All Items.
              </p>
              <Button
                variant="outline"
                size="xs"
                className="mt-3"
                onClick={() => {
                  setSearch("");
                  setActiveSection("all");
                  searchRef.current?.focus();
                }}
              >
                Clear filters
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border/70">
              {filteredItems.map((item) => {
                const isChecked = selectedMap.has(item.itemKey);
                const existingQty = existingQtyByKey.get(item.itemKey) ?? 0;
                const bucket = classifyBillingBucket(item.billingModel);
                const billingMeta = getBillingLozengeMeta(item.billingModel, bucket);

                return (
                  <li
                    key={item.itemKey}
                    className={cn(
                      "flex items-center gap-2 pr-3 transition-colors duration-(--motion-control) sm:pr-4",
                      isChecked
                        ? "bg-primary-subtle/55 hover:bg-primary-subtle/75"
                        : "hover:bg-surface/90",
                    )}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      onClick={() => toggleItem(item.itemKey)}
                      className="flex min-h-[58px] min-w-0 flex-1 cursor-pointer items-center gap-3 px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded-compact border transition-colors",
                          isChecked
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input bg-field-surface",
                        )}
                      >
                        {isChecked ? <Check className="size-3 stroke-[3]" /> : null}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-medium text-foreground">
                            {item.category}
                          </span>
                          <Badge variant={billingMeta.variant}>
                            {billingMeta.label}
                          </Badge>
                          {existingQty > 0 ? (
                            <Badge variant="success" className="tabular-nums">
                              Already Added{existingQty > 1 ? ` (${existingQty})` : ""}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-support leading-snug text-text-secondary">
                          {item.scope}
                        </p>
                      </div>

                      <div className="shrink-0 pl-2 text-right tabular-nums">
                        <span className="text-table font-semibold text-foreground">
                          {formatCompactIdr(item.modalPrice)}
                        </span>
                      </div>
                    </button>

                    <div className="flex w-6 shrink-0 items-center justify-center">
                      {item.scope.length > 50 ? (
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              aria-label={`View full description for ${item.category}`}
                              title="Full description"
                              className="cursor-pointer rounded-compact p-1 text-text-secondary transition-colors hover:bg-hover-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Info className="size-3.5" aria-hidden="true" />
                            </button>
                          </PopoverTrigger>
                          <PopoverContent align="end" className="w-72 text-[12.5px] leading-relaxed">
                            <p className="font-semibold text-foreground">{item.category}</p>
                            <p className="mt-1 text-text-secondary">{item.scope}</p>
                            <p className="mt-2 border-t border-border pt-1.5 text-support text-text-secondary">
                              {formatShortSectionLabel(item.section)} · {item.billingModel}
                            </p>
                          </PopoverContent>
                        </Popover>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-border bg-dialog-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
          <div className="min-w-0 text-[12.5px] tabular-nums">
            {preview.count === 0 ? (
              <span className="text-text-secondary">No items selected</span>
            ) : (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-foreground">
                  {preview.count} {preview.count === 1 ? "item" : "items"} selected
                </span>
                <span className="text-text-secondary">
                  · Est. {formatCompactIdr(estimatedDefaultSubtotal)}
                </span>
              </div>
            )}
          </div>

          <div className="flex max-w-full flex-wrap items-center justify-end gap-2 max-sm:w-full max-sm:[&>button]:px-2 max-sm:[&>button]:text-support">
            {preview.count > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedMap(new Map())}
              >
                Clear<span className="sr-only sm:not-sr-only"> Selection</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={preview.count === 0}
              onClick={handleCommitSelection}
            >
              Add Selected ({preview.count})
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
