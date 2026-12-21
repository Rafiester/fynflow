"use client";

import { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Layers, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";
import type { PricingCatalogItem } from "@/features/pricing/model";
import {
  getEffectiveUnitPrice,
  type CalculatorBaseSelection,
} from "@/lib/calculations/website-pricing";
import { InlineCurrencyEditor } from "./inline-currency-editor";
import { formatCompactIdr, getBillingLozengeMeta } from "./pricing-format";

interface BasePackageSelectorProps {
  packages: readonly PricingCatalogItem[];
  base: CalculatorBaseSelection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectPackage: (item: PricingCatalogItem) => void;
  onSelectCustom: () => void;
  onClear: () => void;
  onChangeName: (name: string) => void;
  onOverridePrice: (price: number) => void;
  onResetPrice: () => void;
}

/**
 * Searchable ADS-style base website package selector.
 * Collapses into a compact selected strip once a package or custom base is chosen.
 */
export function BasePackageSelector({
  packages,
  base,
  open,
  onOpenChange,
  onSelectPackage,
  onSelectCustom,
  onClear,
  onChangeName,
  onOverridePrice,
  onResetPrice,
}: BasePackageSelectorProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPkg = useMemo(
    () =>
      base.mode === "package" && base.itemKey
        ? packages.find((p) => p.itemKey === base.itemKey) ?? null
        : null,
    [base.itemKey, base.mode, packages],
  );

  const filteredPackages = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return packages;
    return packages.filter(
      (pkg) =>
        pkg.category.toLowerCase().includes(needle) ||
        pkg.scope.toLowerCase().includes(needle) ||
        pkg.billingModel.toLowerCase().includes(needle),
    );
  }, [packages, query]);

  const effectivePrice = getEffectiveUnitPrice(
    base.masterUnitPrice,
    base.overrideUnitPrice,
  );
  const isOverridden =
    base.mode === "package" &&
    base.overrideUnitPrice !== null &&
    base.overrideUnitPrice !== base.masterUnitPrice;

  const billingMeta = getBillingLozengeMeta(
    selectedPkg?.billingModel ??
      (base.billingBucket === "monthly"
        ? "Monthly"
        : base.billingBucket === "yearly"
          ? "Yearly"
          : "One-Time"),
    base.billingBucket,
  );

  const totalOptions = filteredPackages.length + 1; // +1 for Custom Development

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, totalOptions));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + Math.max(1, totalOptions)) % Math.max(1, totalOptions));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex < filteredPackages.length) {
        const picked = filteredPackages[activeIndex];
        if (picked) {
          onSelectPackage(picked);
          onOpenChange(false);
          setQuery("");
        }
      } else {
        onSelectCustom();
        onOpenChange(false);
        setQuery("");
      }
    }
  }

  function handleOpenChange(nextOpen: boolean) {
    onOpenChange(nextOpen);
    if (nextOpen) {
      setQuery("");
      setActiveIndex(0);
    }
  }

  const popoverBody = (
    <PopoverContent
      align="start"
      sideOffset={6}
      className="w-[min(460px,calc(100vw-2rem))] p-0"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        searchInputRef.current?.focus();
      }}
    >
      <div className="border-b border-border p-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={searchInputRef}
            type="text"
            aria-label="Search base website packages"
            placeholder="Search packages…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            className="h-8 pl-8 pr-8 text-[13px]"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear package search"
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div
        role="listbox"
        aria-label="Base website packages"
        className="max-h-[340px] overflow-y-auto p-1.5"
      >
        {filteredPackages.length === 0 ? (
          <div className="px-3 py-5 text-center text-[12px] text-muted-foreground">
            No packages match &ldquo;{query}&rdquo;.
          </div>
        ) : (
          filteredPackages.map((pkg, idx) => {
            const isSelected = base.mode === "package" && base.itemKey === pkg.itemKey;
            const isHighlighted = idx === activeIndex;
            return (
              <button
                key={pkg.itemKey}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onSelectPackage(pkg);
                  handleOpenChange(false);
                }}
                className={cn(
                  "flex w-full cursor-pointer items-start gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors duration-(--motion-control)",
                  isSelected
                    ? "bg-primary-subtle/70"
                    : isHighlighted
                      ? "bg-hover-surface/70"
                      : "hover:bg-hover-surface/60",
                )}
              >
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                  {isSelected ? (
                    <Check className="size-4 text-primary" aria-hidden="true" />
                  ) : null}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-semibold text-foreground">
                      {pkg.category}
                    </span>
                    <span className="shrink-0 text-[13px] font-semibold text-foreground tabular-nums">
                      {formatCompactIdr(pkg.modalPrice)}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground">
                    {pkg.scope}
                  </p>
                </div>
              </button>
            );
          })
        )}

        <div className="my-1.5 h-px bg-border" />

        <button
          type="button"
          role="option"
          aria-selected={base.mode === "custom"}
          onMouseEnter={() => setActiveIndex(filteredPackages.length)}
          onClick={() => {
            onSelectCustom();
            handleOpenChange(false);
          }}
          className={cn(
            "flex w-full cursor-pointer items-start gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors duration-(--motion-control)",
            base.mode === "custom"
              ? "bg-primary-subtle/70"
              : activeIndex === filteredPackages.length
                ? "bg-hover-surface/70"
                : "hover:bg-hover-surface/60",
          )}
        >
          <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
            {base.mode === "custom" ? (
              <Check className="size-4 text-primary" aria-hidden="true" />
            ) : (
              <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <span className="text-[13px] font-semibold text-foreground">
              Custom Development
            </span>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Define a custom website scope and base price manually.
            </p>
          </div>
        </button>

        {base.mode !== "none" ? (
          <button
            type="button"
            onClick={() => {
              onClear();
              handleOpenChange(false);
            }}
            className="mt-1 flex w-full cursor-pointer items-center justify-center rounded-control px-2.5 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-hover-surface/70 hover:text-foreground"
          >
            Start without a base package
          </button>
        ) : null}
      </div>
    </PopoverContent>
  );

  return (
    <section aria-labelledby="base-package-heading" className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2
          id="base-package-heading"
          className="text-[12px] font-semibold uppercase tracking-wide text-text-secondary"
        >
          Base Website Package
        </h2>
      </div>

      <Popover open={open} onOpenChange={handleOpenChange}>
        {base.mode === "none" ? (
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Select base website package"
              className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-panel border border-border bg-surface px-3.5 py-2.5 text-left transition-colors duration-(--motion-control) hover:border-border-strong hover:bg-hover-surface/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-control border border-border bg-background text-text-secondary">
                  <Layers className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-medium text-foreground">
                    No base package selected
                  </p>
                  <p className="truncate text-[12px] text-text-secondary">
                    Optional — choose a package or build from individual items.
                  </p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-text-secondary">
                Choose
                <ChevronDown className="size-4" aria-hidden="true" />
              </span>
            </button>
          </PopoverTrigger>
        ) : (
          <div className="flex flex-col gap-3 rounded-panel border border-border bg-surface px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-control border border-border bg-background text-text-secondary">
                <Layers className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {base.mode === "custom" ? (
                    <Input
                      aria-label="Custom base package name"
                      value={base.name}
                      onChange={(e) => onChangeName(e.target.value)}
                      className="h-8 max-w-xs text-[14px] font-semibold"
                    />
                  ) : (
                    <span className="text-[15px] font-semibold leading-snug text-foreground">
                      {base.category}
                    </span>
                  )}
                  <Badge variant={billingMeta.variant}>{billingMeta.label}</Badge>
                  {base.mode === "custom" ? (
                    <Badge variant="discovery">Custom</Badge>
                  ) : isOverridden ? (
                    <Badge
                      variant="warning"
                      title={`Master price: ${formatCompactIdr(base.masterUnitPrice)}`}
                    >
                      Modified
                    </Badge>
                  ) : null}
                </div>

                {selectedPkg?.scope ? (
                  <p className="text-[13px] leading-snug text-text-secondary">
                    {selectedPkg.scope}
                  </p>
                ) : base.mode === "custom" ? (
                  <p className="text-[13px] text-text-secondary">
                    Custom baseline scope — edit the name and price directly.
                  </p>
                ) : null}

                {isOverridden ? (
                  <div className="flex items-center gap-2 text-[12px] text-text-secondary">
                    <span className="tabular-nums">
                      Master: {formatCompactIdr(base.masterUnitPrice)}
                    </span>
                    <button
                      type="button"
                      onClick={onResetPrice}
                      className="cursor-pointer font-medium text-link hover:underline"
                    >
                      Reset price
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 pt-2 sm:justify-end sm:border-t-0 sm:pl-2 sm:pt-0">
              <InlineCurrencyEditor
                value={effectivePrice}
                ariaLabel="Base package unit price"
                onCommit={onOverridePrice}
                size="md"
                align="left"
                className="sm:justify-end"
              />
              <div className="flex items-center gap-1">
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="xs"
                    title="Change base package"
                    className="text-text-secondary hover:text-foreground"
                  >
                    Change
                  </Button>
                </PopoverTrigger>
                <IconButton
                  label="Remove base package"
                  tooltip="Remove base package"
                  onClick={onClear}
                >
                  <X className="size-4 text-text-secondary" aria-hidden="true" />
                </IconButton>
              </div>
            </div>
          </div>
        )}
        {popoverBody}
      </Popover>
    </section>
  );
}
