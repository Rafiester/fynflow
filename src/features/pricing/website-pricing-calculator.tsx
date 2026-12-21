"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calculator, CheckCircle2, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { ReportEmptyState } from "@/components/shared/reporting-tools";
import {
  PRICING_SECTIONS,
  type PricingCatalogItem,
  type PricingCatalogResponse,
  type PricingSection,
} from "@/features/pricing/model";
import {
  addCatalogItemToLines,
  calculateWebsitePricing,
  classifyBillingBucket,
  EMPTY_BASE_SELECTION,
  findBasePackageOverlaps,
  toSafeIdr,
  type CalculatorBaseSelection,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import { AddItemsDrawer } from "./components/add-items-drawer";
import { BasePackageSelector } from "./components/base-package-selector";
import {
  CustomItemDialog,
  type CustomItemDraft,
} from "./components/custom-item-dialog";
import { PricingEmptyState } from "./components/pricing-empty-state";
import { getLineDisplayText } from "./components/pricing-format";
import { MobilePricingSummary, PricingSummary } from "./components/pricing-summary";
import { SelectedItemsTable } from "./components/selected-items-table";

const BASE_PACKAGE_SECTION: PricingSection = "Website Development Package";
const ADDON_SECTIONS = PRICING_SECTIONS.filter((s) => s !== BASE_PACKAGE_SECTION);

interface ToastNotice {
  id: number;
  text: string;
  undo?: () => void;
}

/**
 * Redesigned Website Pricing Calculator workspace (Phase 10.7).
 * Atlassian-inspired 70/30 layout with searchable base package picker, dynamic selected items
 * table, slide-over Add Items drawer, Custom Item modal, and single sticky Pricing Summary.
 */
export function WebsitePricingCalculator() {
  const [base, setBase] = useState<CalculatorBaseSelection>(EMPTY_BASE_SELECTION);
  const [lines, setLines] = useState<SelectedPricingLine[]>([]);
  const [markupPctInput, setMarkupPctInput] = useState("0");

  // Transient UI states
  const [packagePickerOpen, setPackagePickerOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [editingCustomLine, setEditingCustomLine] = useState<SelectedPricingLine | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const highlightTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((text: string, undo?: () => void) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastSeqRef.current += 1;
    const id = toastSeqRef.current;
    setToast({ id, text, undo });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, undo ? 6000 : 3500);
  }, []);

  const flashRows = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    setHighlightedIds(new Set(ids));
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedIds(new Set());
    }, 1600);
  }, []);

  const catalogQuery = useQuery<PricingCatalogResponse>({
    queryKey: ["master-pricing-catalog"],
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/workspace/pricing", {
        signal,
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as
        | (PricingCatalogResponse & { error?: string })
        | null;
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Could not load Master Pricing catalog.");
      }
      return body;
    },
  });

  const allItems = useMemo(
    () => catalogQuery.data?.items ?? [],
    [catalogQuery.data?.items],
  );
  const packageItems = useMemo(
    () => allItems.filter((i) => i.section === BASE_PACKAGE_SECTION),
    [allItems],
  );
  const catalogAddOnItems = useMemo(
    () => allItems.filter((i) => i.section !== BASE_PACKAGE_SECTION),
    [allItems],
  );

  const parsedMarkupPct = useMemo(() => {
    const n = Number(markupPctInput);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [markupPctInput]);

  const summary = useMemo(
    () => calculateWebsitePricing({ base, lines, markupPct: parsedMarkupPct }),
    [base, lines, parsedMarkupPct],
  );

  const overlappingLines = useMemo(
    () => findBasePackageOverlaps(base, lines),
    [base, lines],
  );
  const overlapIds = useMemo(
    () => new Set(overlappingLines.map((l) => l.id)),
    [overlappingLines],
  );

  const existingQtyByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of lines) {
      if (!line.isCustom && line.itemKey) {
        map.set(line.itemKey, line.quantity);
      }
    }
    return map;
  }, [lines]);

  function handleSelectBasePackage(pkg: PricingCatalogItem) {
    setBase({
      mode: "package",
      itemKey: pkg.itemKey,
      category: pkg.category,
      name: `${pkg.category} — ${pkg.scope}`,
      masterUnitPrice: toSafeIdr(pkg.modalPrice),
      overrideUnitPrice: null,
      billingBucket: classifyBillingBucket(pkg.billingModel),
    });
  }

  function handleSelectCustomBase() {
    setBase({
      mode: "custom",
      itemKey: null,
      category: "Custom Development",
      name: "Custom Website Development",
      masterUnitPrice: 0,
      overrideUnitPrice: 0,
      billingBucket: "one_time",
    });
  }

  function handleAddSelectedFromDrawer(
    selections: { item: PricingCatalogItem; quantity: number }[],
  ) {
    if (selections.length === 0) return;
    const touchedIds: string[] = [];

    setLines((prev) => {
      let next = prev;
      for (const { item, quantity } of selections) {
        const beforeExisting = next.find(
          (l) => !l.isCustom && l.itemKey === item.itemKey,
        );
        if (beforeExisting) {
          touchedIds.push(beforeExisting.id);
          for (let q = 0; q < Math.max(1, quantity); q += 1) {
            next = addCatalogItemToLines(next, item, () => crypto.randomUUID());
          }
        } else {
          const newId = crypto.randomUUID();
          touchedIds.push(newId);
          next = addCatalogItemToLines(next, item, () => newId);
          if (quantity > 1) {
            next = next.map((l) => (l.id === newId ? { ...l, quantity } : l));
          }
        }
      }
      return next;
    });

    flashRows(touchedIds);
    showToast(
      `Added ${selections.length} ${selections.length === 1 ? "item" : "items"} to estimate.`,
    );
  }

  function handleSaveCustomItem(draft: CustomItemDraft, editingId: string | null) {
    const billingModel =
      draft.billingBucket === "monthly"
        ? "Monthly"
        : draft.billingBucket === "yearly"
          ? "Yearly"
          : "One-Time";

    if (editingId) {
      setLines((prev) =>
        prev.map((l) =>
          l.id === editingId
            ? {
                ...l,
                name: draft.name,
                description: draft.description,
                billingBucket: draft.billingBucket,
                billingModel,
                masterUnitPrice: draft.unitPrice,
                overrideUnitPrice: null,
                quantity: draft.quantity,
              }
            : l,
        ),
      );
      flashRows([editingId]);
      showToast(`Updated "${draft.name}".`);
      return;
    }

    const newId = crypto.randomUUID();
    setLines((prev) => [
      ...prev,
      {
        id: newId,
        itemKey: null,
        isCustom: true,
        section: "Custom Item",
        category: "Custom",
        name: draft.name,
        description: draft.description,
        billingModel,
        billingBucket: draft.billingBucket,
        masterUnitPrice: draft.unitPrice,
        overrideUnitPrice: null,
        quantity: draft.quantity,
      },
    ]);
    flashRows([newId]);
    showToast(`Added custom item "${draft.name}".`);
  }

  function handleRemoveLine(id: string) {
    const index = lines.findIndex((l) => l.id === id);
    if (index < 0) return;
    const removed = lines[index];
    if (!removed) return;
    const { title } = getLineDisplayText(removed);

    setLines((prev) => prev.filter((l) => l.id !== id));
    showToast(`Removed "${title}".`, () => {
      setLines((curr) => {
        if (curr.some((l) => l.id === removed.id)) return curr;
        const copy = [...curr];
        copy.splice(Math.min(index, copy.length), 0, removed);
        return copy;
      });
      flashRows([removed.id]);
    });
  }

  function handleReset() {
    setBase(EMPTY_BASE_SELECTION);
    setLines([]);
    setMarkupPctInput("0");
    setConfirmReset(false);
    setToast(null);
  }

  // State 1: Loading skeleton matching 70/30 layout
  if (catalogQuery.isLoading) {
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_348px]">
        <div className="space-y-5">
          <Skeleton className="h-20" />
          <Skeleton className="h-64" />
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  // State 2: Load error with Retry action
  if (catalogQuery.isError) {
    return (
      <SectionMessage tone="danger" role="alert">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {catalogQuery.error instanceof Error
              ? catalogQuery.error.message
              : "Could not load Master Pricing catalog."}
          </span>
          <Button
            variant="outline"
            size="xs"
            onClick={() => void catalogQuery.refetch()}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </div>
      </SectionMessage>
    );
  }

  // State 3: Master Pricing catalog empty
  if (allItems.length === 0) {
    return (
      <div className="rounded-panel border border-border bg-background p-6">
        <ReportEmptyState
          icon={Calculator}
          title="No Master Pricing catalog available"
          description="Import the Website Package Excel sheet in Settings → Master Pricing to start estimating website prices."
          action={
            <Link
              href="/settings?tab=pricing"
              className="inline-flex min-h-control items-center justify-center gap-2 rounded-control border border-input bg-field-surface px-3 text-body font-medium text-foreground transition-colors hover:bg-muted"
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>Open Master Pricing</span>
            </Link>
          }
        />
      </div>
    );
  }

  const isEstimateEmpty = base.mode === "none" && lines.length === 0;
  const isResetDisabled = isEstimateEmpty && parsedMarkupPct === 0;

  return (
    <div className="w-full min-w-0 max-w-full pb-24 lg:pb-6">
      <div className="grid w-full min-w-0 max-w-full grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_328px] xl:grid-cols-[minmax(0,1fr)_356px] xl:gap-6">
        {/* MAIN WORKSPACE (~70%) */}
        <div className="min-w-0 max-w-full space-y-6">
          <BasePackageSelector
            packages={packageItems}
            base={base}
            open={packagePickerOpen}
            onOpenChange={setPackagePickerOpen}
            onSelectPackage={handleSelectBasePackage}
            onSelectCustom={handleSelectCustomBase}
            onClear={() => setBase(EMPTY_BASE_SELECTION)}
            onChangeName={(name) => setBase((prev) => ({ ...prev, name }))}
            onOverridePrice={(price) =>
              setBase((prev) =>
                prev.mode === "custom"
                  ? { ...prev, masterUnitPrice: price, overrideUnitPrice: price }
                  : { ...prev, overrideUnitPrice: price },
              )
            }
            onResetPrice={() =>
              setBase((prev) => ({ ...prev, overrideUnitPrice: null }))
            }
          />

          {isEstimateEmpty ? (
            <PricingEmptyState
              onChoosePackage={() => setPackagePickerOpen(true)}
              onAddItems={() => setDrawerOpen(true)}
              onAddCustomItem={() => {
                setEditingCustomLine(null);
                setCustomModalOpen(true);
              }}
            />
          ) : (
            <SelectedItemsTable
              lines={lines}
              overlapIds={overlapIds}
              overlapBaseCategory={base.category}
              highlightedIds={highlightedIds}
              onOpenAddItems={() => setDrawerOpen(true)}
              onOpenCustomItem={() => {
                setEditingCustomLine(null);
                setCustomModalOpen(true);
              }}
              onEditCustomItem={(line) => {
                setEditingCustomLine(line);
                setCustomModalOpen(true);
              }}
              onChangeQuantity={(id, qty) =>
                setLines((prev) =>
                  prev.map((l) => (l.id === id ? { ...l, quantity: qty } : l)),
                )
              }
              onChangeUnitPrice={(id, price) =>
                setLines((prev) =>
                  prev.map((l) =>
                    l.id === id
                      ? l.isCustom
                        ? { ...l, masterUnitPrice: price, overrideUnitPrice: null }
                        : { ...l, overrideUnitPrice: price }
                      : l,
                  ),
                )
              }
              onResetUnitPrice={(id) =>
                setLines((prev) =>
                  prev.map((l) =>
                    l.id === id ? { ...l, overrideUnitPrice: null } : l,
                  ),
                )
              }
              onRemoveLine={handleRemoveLine}
            />
          )}
        </div>

        {/* RIGHT STICKY SIDEBAR (~30% Desktop) */}
        <aside className="hidden min-w-0 max-w-full lg:sticky lg:top-4 lg:block">
          <PricingSummary
            summary={summary}
            base={base}
            lines={lines}
            markupPctInput={markupPctInput}
            onChangeMarkupInput={setMarkupPctInput}
            onResetClick={() => setConfirmReset(true)}
            isResetDisabled={isResetDisabled}
          />
        </aside>
      </div>

      {/* Mobile Sticky Bottom Bar & Bottom Sheet (< lg) */}
      <MobilePricingSummary
        open={mobileSummaryOpen}
        onOpenChange={setMobileSummaryOpen}
        summary={summary}
        base={base}
        lines={lines}
        markupPctInput={markupPctInput}
        onChangeMarkupInput={setMarkupPctInput}
        onResetClick={() => setConfirmReset(true)}
        isResetDisabled={isResetDisabled}
      />

      {/* Slide-Over Add Items Drawer */}
      <AddItemsDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        items={catalogAddOnItems}
        sections={ADDON_SECTIONS}
        existingQtyByKey={existingQtyByKey}
        onAddSelected={handleAddSelectedFromDrawer}
      />

      {/* Add / Edit Custom Item Modal */}
      <CustomItemDialog
        open={customModalOpen}
        editingLine={editingCustomLine}
        onOpenChange={(open) => {
          setCustomModalOpen(open);
          if (!open) setEditingCustomLine(null);
        }}
        onSave={handleSaveCustomItem}
      />

      {/* Reset Confirmation Dialog */}
      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset pricing simulation?</DialogTitle>
            <DialogDescription>
              This clears the selected base package, items, custom entries, and markup percentage. Master Pricing data is unaffected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmReset(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleReset}>
              Reset Simulation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Action Feedback Toast (with optional Undo) */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-panel border border-border bg-popover px-3.5 py-2.5 text-[13px] text-popover-foreground shadow-overlay lg:bottom-5"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2
              className="size-4 shrink-0 text-status-success-icon"
              aria-hidden="true"
            />
            <span className="truncate">{toast.text}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {toast.undo ? (
              <button
                type="button"
                onClick={() => {
                  toast.undo?.();
                  setToast(null);
                }}
                className="cursor-pointer rounded-compact px-2 py-1 text-[12px] font-semibold text-link transition-colors hover:bg-hover-surface focus-visible:outline-2 focus-visible:outline-ring"
              >
                Undo
              </button>
            ) : null}
            <IconButton
              label="Dismiss notification"
              tooltip="Dismiss"
              onClick={() => setToast(null)}
            >
              <X className="size-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
