"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookmarkPlus,
  Calculator,
  CheckCircle2,
  FilePlus,
  FileSpreadsheet,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
  frequencyToBreakdownBucket,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import {
  hydratePackageLines,
  linesToPackageItems,
  type CustomPackageRecord,
  type PackagePriceChange,
  type PackageUnavailableItem,
} from "./packages-model";
import { AddItemsModal } from "./components/add-items-modal";
import {
  CustomItemDialog,
  type CustomItemDraft,
} from "./components/custom-item-dialog";
import { formatCompactIdr, getLineDisplayText } from "./components/pricing-format";
import { MobilePricingSummary, PricingSummary } from "./components/pricing-summary";
import { SavePackageDialog } from "./components/save-package-dialog";
import { SelectedItemsTable } from "./components/selected-items-table";
import { StartingScreen } from "./components/starting-screen";
import { UsePackageDialog } from "./components/use-package-dialog";
import {
  buildQuotationFromCalculator,
  QUOTATION_TRANSFER_STORAGE_KEY,
} from "@/features/quotation/model";

const BASE_PACKAGE_SECTION: PricingSection = "Website Development Package";
const ADDON_SECTIONS = PRICING_SECTIONS.filter((s) => s !== BASE_PACKAGE_SECTION);

interface ToastNotice {
  id: number;
  text: string;
  undo?: () => void;
}

/**
 * Website Pricing Calculator (Phase 10.7.4).
 * Replaces built-in Excel base packages with Start from Scratch / Reusable Custom Packages
 * and a centered Add Items modal.
 */
export function WebsitePricingCalculator() {
  const router = useRouter();
  const queryClient = useQueryClient();

  // Workspace mode: null shows the compact two-option starting screen (no Pricing Summary yet).
  const [workspaceMode, setWorkspaceMode] = useState<"none" | "scratch" | "package">("none");
  const [estimateName, setEstimateName] = useState("Untitled Estimate");
  const [activePackage, setActivePackage] = useState<CustomPackageRecord | null>(null);
  const [lines, setLines] = useState<SelectedPricingLine[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  // Master Pricing sync notices when loading a saved package
  const [priceChanges, setPriceChanges] = useState<PackagePriceChange[]>([]);
  const [unavailableItems, setUnavailableItems] = useState<PackageUnavailableItem[]>([]);

  // Transient UI states
  const [addItemsOpen, setAddItemsOpen] = useState(false);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [editingCustomLine, setEditingCustomLine] = useState<SelectedPricingLine | null>(null);
  const [usePackageOpen, setUsePackageOpen] = useState(false);
  const [savePackageOpen, setSavePackageOpen] = useState(false);
  const [savePackageBusy, setSavePackageBusy] = useState(false);
  const [savePackageError, setSavePackageError] = useState<string | null>(null);
  const [pkgActionBusy, setPkgActionBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<"new" | "change_package" | null>(null);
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

  const packagesQuery = useQuery<{ packages: CustomPackageRecord[] }>({
    queryKey: ["pricing-custom-packages"],
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/workspace/pricing/packages", {
        signal,
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as
        | { packages?: CustomPackageRecord[]; error?: string }
        | null;
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Could not load saved custom packages.");
      }
      return { packages: body.packages ?? [] };
    },
  });

  const allItems = useMemo(
    () => catalogQuery.data?.items ?? [],
    [catalogQuery.data?.items],
  );
  // Keep only the 49 individual catalog items (exclude the 9 default Excel packages).
  const catalogAddOnItems = useMemo(
    () => allItems.filter((i) => i.section !== BASE_PACKAGE_SECTION),
    [allItems],
  );

  const summary = useMemo(
    () => calculateWebsitePricing({ lines }),
    [lines],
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

  function startScratchWorkspace() {
    setWorkspaceMode("scratch");
    setActivePackage(null);
    setEstimateName("Untitled Estimate");
    setLines([]);
    setPriceChanges([]);
    setUnavailableItems([]);
    setIsDirty(false);
  }

  function applyLoadedPackage(pkg: CustomPackageRecord) {
    const hydrated = hydratePackageLines(
      pkg,
      catalogAddOnItems,
      () => crypto.randomUUID(),
    );
    setWorkspaceMode("package");
    setActivePackage(pkg);
    setEstimateName(pkg.name);
    setLines(hydrated.lines);
    setPriceChanges(hydrated.priceChanges);
    setUnavailableItems(hydrated.unavailableItems);
    setIsDirty(false);
    showToast(`Loaded package "${pkg.name}".`);
  }

  function requestLeaveWorkspace(action: "new" | "change_package") {
    if (isDirty && lines.length > 0) {
      setPendingLeaveAction(action);
      return;
    }
    if (action === "new") {
      setWorkspaceMode("none");
      setActivePackage(null);
      setLines([]);
      setPriceChanges([]);
      setUnavailableItems([]);
      setIsDirty(false);
    } else {
      setUsePackageOpen(true);
    }
  }

  function handleAddSelectedFromModal(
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

    setIsDirty(true);
    flashRows(touchedIds);
    showToast(
      `Added ${selections.length} ${selections.length === 1 ? "item" : "items"} to estimate.`,
    );
  }

  function handleSaveCustomItem(draft: CustomItemDraft, editingId: string | null) {
    const bucket = frequencyToBreakdownBucket(draft.frequency);
    const billingModel =
      draft.frequency.kind === "yearly"
        ? "Yearly"
        : draft.frequency.kind === "monthly"
          ? "Monthly"
          : "One-Time";

    if (editingId) {
      setLines((prev) =>
        prev.map((l) =>
          l.id === editingId
            ? {
                ...l,
                name: draft.name,
                description: draft.description,
                billingBucket: bucket,
                billingModel,
                frequency: draft.frequency,
                masterUnitPrice: draft.unitPrice,
                overrideUnitPrice: null,
                quantity: draft.quantity,
                markupPct: draft.markupPct,
              }
            : l,
        ),
      );
      setIsDirty(true);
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
        billingBucket: bucket,
        frequency: draft.frequency,
        masterUnitPrice: draft.unitPrice,
        overrideUnitPrice: null,
        quantity: draft.quantity,
        markupPct: draft.markupPct,
      },
    ]);
    setIsDirty(true);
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
    setIsDirty(true);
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
    setLines([]);
    setPriceChanges([]);
    setUnavailableItems([]);
    setIsDirty(false);
    setConfirmReset(false);
    setToast(null);
  }

  async function handleSavePackageSubmit(payload: {
    mode: "create" | "update";
    name: string;
    description: string;
  }): Promise<boolean> {
    setSavePackageBusy(true);
    setSavePackageError(null);
    const items = linesToPackageItems(lines);
    try {
      if (payload.mode === "update" && activePackage) {
        const res = await fetch(
          `/api/workspace/pricing/packages/${activePackage.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "update",
              name: payload.name,
              description: payload.description || null,
              items,
            }),
          },
        );
        const body = (await res.json().catch(() => null)) as {
          package?: CustomPackageRecord;
          error?: string;
        } | null;
        if (!res.ok || !body?.package) {
          setSavePackageError(body?.error ?? "Could not update package.");
          return false;
        }
        setActivePackage(body.package);
        setWorkspaceMode("package");
        setIsDirty(false);
        await queryClient.invalidateQueries({ queryKey: ["pricing-custom-packages"] });
        showToast(`Updated package "${body.package.name}".`);
        return true;
      }

      const res = await fetch("/api/workspace/pricing/packages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: payload.name,
          description: payload.description || null,
          items,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        package?: CustomPackageRecord;
        error?: string;
      } | null;
      if (!res.ok || !body?.package) {
        setSavePackageError(body?.error ?? "Could not save package.");
        return false;
      }
      setActivePackage(body.package);
      setWorkspaceMode("package");
      setIsDirty(false);
      await queryClient.invalidateQueries({ queryKey: ["pricing-custom-packages"] });
      showToast(`Saved package "${body.package.name}".`);
      return true;
    } catch {
      setSavePackageError("Could not reach the server to save package.");
      return false;
    } finally {
      setSavePackageBusy(false);
    }
  }

  async function handleRenamePackage(
    pkg: CustomPackageRecord,
    nextName: string,
  ): Promise<boolean> {
    setPkgActionBusy(true);
    try {
      const res = await fetch(`/api/workspace/pricing/packages/${pkg.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rename", name: nextName }),
      });
      const body = (await res.json().catch(() => null)) as {
        package?: CustomPackageRecord;
      } | null;
      if (!res.ok || !body?.package) return false;
      if (activePackage?.id === pkg.id) setActivePackage(body.package);
      await queryClient.invalidateQueries({ queryKey: ["pricing-custom-packages"] });
      showToast(`Renamed package to "${body.package.name}".`);
      return true;
    } finally {
      setPkgActionBusy(false);
    }
  }

  async function handleDuplicatePackage(pkg: CustomPackageRecord): Promise<boolean> {
    setPkgActionBusy(true);
    try {
      const res = await fetch(`/api/workspace/pricing/packages/${pkg.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "duplicate" }),
      });
      const body = (await res.json().catch(() => null)) as {
        package?: CustomPackageRecord;
      } | null;
      if (!res.ok || !body?.package) return false;
      await queryClient.invalidateQueries({ queryKey: ["pricing-custom-packages"] });
      showToast(`Duplicated "${pkg.name}".`);
      return true;
    } finally {
      setPkgActionBusy(false);
    }
  }

  async function handleDeletePackage(pkg: CustomPackageRecord): Promise<boolean> {
    setPkgActionBusy(true);
    try {
      const res = await fetch(`/api/workspace/pricing/packages/${pkg.id}`, {
        method: "DELETE",
      });
      if (!res.ok) return false;
      if (activePackage?.id === pkg.id) {
        setActivePackage(null);
        setWorkspaceMode("scratch");
      }
      await queryClient.invalidateQueries({ queryKey: ["pricing-custom-packages"] });
      showToast(`Deleted package "${pkg.name}".`);
      return true;
    } finally {
      setPkgActionBusy(false);
    }
  }

  if (catalogQuery.isLoading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-8">
        <Skeleton className="mx-auto h-7 w-56" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      </div>
    );
  }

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

  if (catalogAddOnItems.length === 0) {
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

  return (
    <div className="@container/estimate w-full min-w-0 max-w-full">
      {workspaceMode === "none" ? (
        <StartingScreen
          onStartFromScratch={startScratchWorkspace}
          onUsePackage={() => setUsePackageOpen(true)}
        />
      ) : (
        <div className="space-y-4 pb-24 @min-[780px]/estimate:pb-6">
          {/* Compact Workspace Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div className="flex min-w-0 flex-[1_1_22rem] flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Estimate name"
                value={estimateName}
                onChange={(e) => {
                  setEstimateName(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Untitled Estimate"
                className="min-w-0 flex-[1_1_12rem] max-w-xs rounded-control border border-transparent bg-transparent px-1.5 py-1 text-subsection font-semibold text-foreground transition-colors hover:border-border-strong focus:border-link focus:bg-field-surface focus:outline-none focus:ring-2 focus:ring-ring/20"
              />
              {workspaceMode === "package" && activePackage ? (
                <Badge variant="info" className="gap-1">
                  <Layers className="size-3" aria-hidden="true" />
                  <span>{activePackage.name}</span>
                </Badge>
              ) : (
                <Badge variant="neutral">From Scratch</Badge>
              )}
              {isDirty && lines.length > 0 ? (
                <span className="text-[11.5px] text-text-secondary">
                  Unsaved changes
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="xs"
                disabled={lines.length === 0}
                onClick={() => {
                  try {
                    const draft = buildQuotationFromCalculator(
                      lines,
                      summary,
                      estimateName,
                    );
                    window.sessionStorage.setItem(
                      QUOTATION_TRANSFER_STORAGE_KEY,
                      JSON.stringify(draft),
                    );
                    router.push("/tools/quotation?from=calculator");
                  } catch {
                    showToast("Could not transfer estimate to Quotation.");
                  }
                }}
              >
                <FileSpreadsheet className="size-3.5" aria-hidden="true" />
                <span>Create Quotation</span>
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={lines.length === 0}
                onClick={() => {
                  setSavePackageError(null);
                  setSavePackageOpen(true);
                }}
              >
                <BookmarkPlus className="size-3.5" aria-hidden="true" />
                <span>Save as Package</span>
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => requestLeaveWorkspace("change_package")}
              >
                <Layers className="size-3.5" aria-hidden="true" />
                <span>Change Package</span>
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => requestLeaveWorkspace("new")}
              >
                <FilePlus className="size-3.5" aria-hidden="true" />
                <span>New Estimate</span>
              </Button>
            </div>
          </div>

          {/* Master Pricing Sync Notifications */}
          {priceChanges.length > 0 ? (
            <SectionMessage tone="info">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5 text-[12px]">
                  <p className="font-semibold">
                    {priceChanges.length}{" "}
                    {priceChanges.length === 1 ? "item price" : "item prices"} updated from Master Pricing
                  </p>
                  <p className="text-text-secondary">
                    {priceChanges
                      .slice(0, 3)
                      .map(
                        (c) =>
                          `${c.name}: ${formatCompactIdr(c.previousPrice)} → ${formatCompactIdr(c.currentPrice)}`,
                      )
                      .join(" · ")}
                    {priceChanges.length > 3 ? ` · +${priceChanges.length - 3} more` : ""}
                  </p>
                </div>
                <Button variant="ghost" size="xs" onClick={() => setPriceChanges([])}>
                  Dismiss
                </Button>
              </div>
            </SectionMessage>
          ) : null}

          {unavailableItems.length > 0 ? (
            <SectionMessage tone="warning">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-[12px]">
                  {unavailableItems.length}{" "}
                  {unavailableItems.length === 1 ? "item is" : "items are"} no longer available in Master Pricing ({unavailableItems.map((u) => u.name).join(", ")}). Last saved snapshot prices were kept for review.
                </p>
                <Button variant="ghost" size="xs" onClick={() => setUnavailableItems([])}>
                  Dismiss
                </Button>
              </div>
            </SectionMessage>
          ) : null}

          {/* Two-Column Active Workspace */}
          <div className="grid w-full min-w-0 max-w-full grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[780px]/estimate:grid-cols-[minmax(0,1fr)_minmax(280px,28%)] @min-[1200px]/estimate:gap-6">
            <div className="min-w-0 max-w-full">
              <SelectedItemsTable
                lines={lines}
                lineResults={summary.lineResults}
                highlightedIds={highlightedIds}
                onOpenAddItems={() => setAddItemsOpen(true)}
                onOpenCustomItem={() => {
                  setEditingCustomLine(null);
                  setCustomModalOpen(true);
                }}
                onEditCustomItem={(line) => {
                  setEditingCustomLine(line);
                  setCustomModalOpen(true);
                }}
                onChangeQuantity={(id, qty) => {
                  setIsDirty(true);
                  setLines((prev) =>
                    prev.map((l) => (l.id === id ? { ...l, quantity: qty } : l)),
                  );
                }}
                onChangeFrequency={(id, frequency) => {
                  setIsDirty(true);
                  setLines((prev) =>
                    prev.map((l) => (l.id === id ? { ...l, frequency } : l)),
                  );
                }}
                onChangeUnitPrice={(id, price) => {
                  setIsDirty(true);
                  setLines((prev) =>
                    prev.map((l) =>
                      l.id === id
                        ? l.isCustom
                          ? { ...l, masterUnitPrice: price, overrideUnitPrice: null }
                          : { ...l, overrideUnitPrice: price }
                        : l,
                    ),
                  );
                }}
                onChangeMarkup={(id, markupPct) => {
                  setIsDirty(true);
                  setLines((prev) =>
                    prev.map((l) => (l.id === id ? { ...l, markupPct } : l)),
                  );
                }}
                onResetUnitPrice={(id) => {
                  setIsDirty(true);
                  setLines((prev) =>
                    prev.map((l) =>
                      l.id === id ? { ...l, overrideUnitPrice: null } : l,
                    ),
                  );
                }}
                onRemoveLine={handleRemoveLine}
              />
            </div>

            <aside className="hidden min-w-0 max-w-full @min-[780px]/estimate:sticky @min-[780px]/estimate:top-4 @min-[780px]/estimate:block">
              <PricingSummary
                summary={summary}
                lines={lines}
                activePackageName={activePackage?.name ?? null}
                onResetClick={() => setConfirmReset(true)}
                isResetDisabled={lines.length === 0}
              />
            </aside>
          </div>
        </div>
      )}

      {/* Mobile Sticky Bottom Bar & Sheet (only when workspace is active) */}
      {workspaceMode !== "none" ? (
        <MobilePricingSummary
          open={mobileSummaryOpen}
          onOpenChange={setMobileSummaryOpen}
          summary={summary}
          lines={lines}
          activePackageName={activePackage?.name ?? null}
          onResetClick={() => setConfirmReset(true)}
          isResetDisabled={lines.length === 0}
        />
      ) : null}

      {/* Centered Add Items Modal */}
      <AddItemsModal
        open={addItemsOpen}
        onOpenChange={setAddItemsOpen}
        items={catalogAddOnItems}
        sections={ADDON_SECTIONS}
        existingQtyByKey={existingQtyByKey}
        onAddSelected={handleAddSelectedFromModal}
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

      {/* Save as Package Modal */}
      <SavePackageDialog
        open={savePackageOpen}
        onOpenChange={setSavePackageOpen}
        lines={lines}
        summary={summary}
        activePackage={activePackage}
        saving={savePackageBusy}
        error={savePackageError}
        onSubmit={handleSavePackageSubmit}
      />

      {/* Saved Custom Packages Selection Modal */}
      <UsePackageDialog
        open={usePackageOpen}
        onOpenChange={setUsePackageOpen}
        packages={packagesQuery.data?.packages ?? []}
        catalogItems={catalogAddOnItems}
        loading={packagesQuery.isLoading}
        error={
          packagesQuery.isError
            ? packagesQuery.error instanceof Error
              ? packagesQuery.error.message
              : "Could not load saved packages."
            : null
        }
        busy={pkgActionBusy}
        onUsePackage={applyLoadedPackage}
        onStartFromScratch={startScratchWorkspace}
        onRename={handleRenamePackage}
        onDuplicate={handleDuplicatePackage}
        onDelete={handleDeletePackage}
      />

      {/* Unsaved Leave / Switch Confirmation */}
      <Dialog
        open={pendingLeaveAction !== null}
        onOpenChange={(next) => {
          if (!next) setPendingLeaveAction(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              Your active estimate has unsaved changes. Save as a package first or continue to discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingLeaveAction(null)}>
              Keep Editing
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const action = pendingLeaveAction;
                setPendingLeaveAction(null);
                if (action === "new") {
                  setWorkspaceMode("none");
                  setActivePackage(null);
                  setLines([]);
                  setPriceChanges([]);
                  setUnavailableItems([]);
                  setIsDirty(false);
                } else {
                  setUsePackageOpen(true);
                }
              }}
            >
              Discard &amp; Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Confirmation Dialog */}
      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset pricing simulation?</DialogTitle>
            <DialogDescription>
              This clears all selected items, custom entries, frequencies, and individual markup percentages. Saved packages and Master Pricing data are unaffected.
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
          className="fixed bottom-20 left-1/2 z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-panel border border-border bg-popover px-3.5 py-2.5 text-[13px] text-popover-foreground shadow-overlay @min-[780px]/estimate:bottom-5"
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
