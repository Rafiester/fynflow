"use client";

import { useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogDescription,
  DialogTitle,
  SheetContent,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";
import type { PricingCatalogItem, PricingSection } from "@/features/pricing/model";
import { classifyBillingBucket } from "@/lib/calculations/website-pricing";
import {
  computeDrawerSelectionPreview,
  formatCompactIdr,
  formatShortSectionLabel,
  getBillingLozengeMeta,
} from "./pricing-format";

interface AddItemsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly PricingCatalogItem[];
  sections: readonly PricingSection[];
  existingQtyByKey: ReadonlyMap<string, number>;
  onAddSelected: (selections: { item: PricingCatalogItem; quantity: number }[]) => void;
}

/**
 * Large ADS-inspired slide-over drawer for browsing, filtering, and multi-selecting
 * Master Pricing catalog items. Selections remain isolated until "Add Selected (X)".
 */
export function AddItemsDrawer({
  open,
  onOpenChange,
  items,
  sections,
  existingQtyByKey,
  onAddSelected,
}: AddItemsDrawerProps) {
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

  const selectedCountBySection = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (selectedMap.has(item.itemKey)) {
        counts.set(item.section, (counts.get(item.section) ?? 0) + 1);
      }
    }
    return counts;
  }, [items, selectedMap]);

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

  function resetDrawerState() {
    setSearch("");
    setActiveSection("all");
    setSelectedMap(new Map());
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      resetDrawerState();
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
    resetDrawerState();
    onOpenChange(false);
    onAddSelected(committed);
  }

  const previewParts: string[] = [];
  if (preview.one_time > 0) previewParts.push(`${formatCompactIdr(preview.one_time)} one-time`);
  if (preview.monthly > 0) previewParts.push(`${formatCompactIdr(preview.monthly)}/mo`);
  if (preview.yearly > 0) previewParts.push(`${formatCompactIdr(preview.yearly)}/yr`);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        aria-describedby="add-items-drawer-desc"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          searchRef.current?.focus();
        }}
        className="w-full max-w-full sm:max-w-[856px]"
      >
        {/* Sticky Header */}
        <div className="shrink-0 border-b border-border bg-dialog-surface px-4 py-3.5 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle className="text-[18px] font-semibold text-foreground">
                Add Items
              </DialogTitle>
              <DialogDescription
                id="add-items-drawer-desc"
                className="mt-0.5 text-[13px] text-text-secondary"
              >
                Browse Master Pricing services and select multiple items to add to your estimate.
              </DialogDescription>
            </div>
            <IconButton
              label="Close Add Items drawer"
              tooltip="Close"
              onClick={() => handleOpenChange(false)}
            >
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                ref={searchRef}
                type="text"
                aria-label="Search catalog items"
                placeholder="Search by item name, scope, category, or billing…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 pl-9 pr-9 text-[13px]"
              />
              {search ? (
                <button
                  type="button"
                  aria-label="Clear catalog search"
                  onClick={() => {
                    setSearch("");
                    searchRef.current?.focus();
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {preview.count > 0 ? (
              <div className="flex items-center gap-2">
                <Badge variant="info" className="tabular-nums">
                  {preview.count} selected
                </Badge>
                <button
                  type="button"
                  onClick={() => setSelectedMap(new Map())}
                  className="cursor-pointer text-[12px] font-medium text-muted-foreground hover:text-foreground hover:underline"
                >
                  Clear
                </button>
              </div>
            ) : null}
          </div>

          {/* Mobile Horizontal Category Filter Pills */}
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5 md:hidden">
            <button
              type="button"
              onClick={() => setActiveSection("all")}
              className={cn(
                "shrink-0 cursor-pointer rounded-control border px-2.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors",
                activeSection === "all"
                  ? "border-primary-soft bg-primary-subtle text-primary-deep"
                  : "border-border bg-surface text-text-secondary hover:bg-hover-surface",
              )}
            >
              All ({items.length})
            </button>
            {sections.map((section) => {
              const count = sectionCounts.get(section) ?? 0;
              if (count === 0) return null;
              const isActive = activeSection === section;
              const selCount = selectedCountBySection.get(section) ?? 0;
              return (
                <button
                  key={section}
                  type="button"
                  onClick={() => setActiveSection(section)}
                  className={cn(
                    "shrink-0 cursor-pointer rounded-control border px-2.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors",
                    isActive
                      ? "border-primary-soft bg-primary-subtle text-primary-deep"
                      : "border-border bg-surface text-text-secondary hover:bg-hover-surface",
                  )}
                >
                  {formatShortSectionLabel(section)} ({count})
                  {selCount > 0 ? ` · ${selCount}` : ""}
                </button>
              );
            })}
          </div>
        </div>

        {/* Two-Column Catalog Content */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[248px_minmax(0,1fr)]">
          {/* Desktop Left Category Nav */}
          <nav
            aria-label="Catalog categories"
            className="hidden overflow-y-auto border-r border-border bg-surface/50 p-2.5 md:block"
            data-lenis-prevent
          >
            <button
              type="button"
              onClick={() => setActiveSection("all")}
              className={cn(
                "flex w-full cursor-pointer items-center justify-between gap-2 rounded-control border px-2.5 py-2 text-left text-[13px] transition-colors duration-(--motion-control)",
                activeSection === "all"
                  ? "border-primary-soft bg-primary-subtle font-semibold text-primary-deep"
                  : "border-transparent text-text-secondary hover:bg-hover-surface/80 hover:text-foreground",
              )}
            >
              <span>All Items</span>
              <span className="grid shrink-0 grid-cols-[20px_24px] items-center gap-1 text-[12px] tabular-nums">
                <span />
                <span
                  className={cn(
                    "text-right",
                    activeSection === "all" ? "text-primary-deep/80" : "text-text-secondary",
                  )}
                >
                  {items.length}
                </span>
              </span>
            </button>

            <div className="mt-1 space-y-0.5">
              {sections.map((section) => {
                const count = sectionCounts.get(section) ?? 0;
                if (count === 0) return null;
                const isActive = activeSection === section;
                const selCount = selectedCountBySection.get(section) ?? 0;
                return (
                  <button
                    key={section}
                    type="button"
                    title={section}
                    onClick={() => setActiveSection(section)}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-control border px-2.5 py-2 text-left text-[13px] transition-colors duration-(--motion-control)",
                      isActive
                        ? "border-primary-soft bg-primary-subtle font-semibold text-primary-deep"
                        : "border-transparent text-text-secondary hover:bg-hover-surface/80 hover:text-foreground",
                    )}
                  >
                    <span className="min-w-0 truncate">
                      {formatShortSectionLabel(section)}
                    </span>
                    <span className="grid shrink-0 grid-cols-[20px_24px] items-center gap-1 text-[12px] tabular-nums">
                      <span className="flex justify-center">
                        {selCount > 0 ? (
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
                            {selCount}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          "text-right",
                          isActive ? "text-primary-deep/80" : "text-text-secondary",
                        )}
                      >
                        {count}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Right Catalog Items List */}
          <div className="min-h-0 overflow-y-auto" data-lenis-prevent>
            {filteredItems.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 py-10 text-center">
                <p className="text-[14px] font-semibold text-foreground">
                  No matching items found
                </p>
                <p className="mt-1 max-w-xs text-[12px] text-muted-foreground">
                  Try another keyword or switch back to all categories.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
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
                  const showCategoryMeta =
                    activeSection === "all" || search.trim().length > 0;

                  return (
                    <li key={item.itemKey}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        onClick={() => toggleItem(item.itemKey)}
                        className={cn(
                          "flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors duration-(--motion-control) sm:px-5",
                          isChecked
                            ? "bg-primary-subtle/55 hover:bg-primary-subtle/75"
                            : "hover:bg-surface/90",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-compact border transition-colors duration-(--motion-control)",
                            isChecked
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input bg-field-surface",
                          )}
                        >
                          {isChecked ? <Check className="size-3 stroke-[3]" /> : null}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[14px] font-semibold text-foreground">
                              {item.category}
                            </span>
                            <Badge variant={billingMeta.variant}>
                              {billingMeta.label}
                            </Badge>
                            {item.costBasis === "modal_idr" ? (
                              <Badge variant="neutral">3rd Party</Badge>
                            ) : null}
                            {existingQty > 0 ? (
                              <Badge variant="success">
                                Already added ({existingQty})
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-[12.5px] leading-snug text-text-secondary">
                            {item.scope}
                          </p>
                          {showCategoryMeta || (isChecked && existingQty > 0) ? (
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-text-secondary">
                              {showCategoryMeta ? (
                                <span>{formatShortSectionLabel(item.section)}</span>
                              ) : null}
                              {isChecked && existingQty > 0 ? (
                                <span className="font-medium text-status-success-foreground">
                                  Will add +1 to existing quantity
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="text-[13.5px] font-semibold text-foreground tabular-nums">
                            {formatCompactIdr(item.modalPrice)}
                          </span>
                          {!billingMeta.isStandardBucket && billingMeta.suffix ? (
                            <p className="text-[12px] text-text-secondary">
                              {billingMeta.suffix}
                            </p>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-border bg-dialog-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              {preview.count === 0 ? (
                <p className="text-[13px] text-text-secondary">
                  Select one or more items to add to your estimate.
                </p>
              ) : (
                <div className="space-y-0.5">
                  <p className="text-[13px] font-semibold text-foreground tabular-nums">
                    {preview.count} {preview.count === 1 ? "item" : "items"} selected
                  </p>
                  <p className="truncate text-[12.5px] font-medium text-text-secondary tabular-nums">
                    {previewParts.join(" · ")}
                  </p>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={preview.count === 0}
                onClick={handleCommitSelection}
              >
                Add Selected ({preview.count})
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Dialog>
  );
}
