"use client";

import { useMemo, useState } from "react";
import {
  Copy,
  Eye,
  Layers,
  MoreHorizontal,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import type { PricingCatalogItem } from "@/features/pricing/model";
import {
  calculatePackageTotals,
  PACKAGE_NAME_MAX,
  type CustomPackageRecord,
} from "../packages-model";
import {
  formatCompactIdr,
  formatMarkupPct,
  getLineDisplayText,
} from "./pricing-format";

interface UsePackageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  packages: readonly CustomPackageRecord[];
  catalogItems: readonly PricingCatalogItem[];
  loading: boolean;
  error: string | null;
  busy: boolean;
  onUsePackage: (pkg: CustomPackageRecord) => void;
  onStartFromScratch: () => void;
  onRename: (pkg: CustomPackageRecord, nextName: string) => Promise<boolean>;
  onDuplicate: (pkg: CustomPackageRecord) => Promise<boolean>;
  onDelete: (pkg: CustomPackageRecord) => Promise<boolean>;
}

/**
 * Compact centered modal for choosing & managing saved Custom Packages ONLY.
 * Never displays default Excel Website Development Package entries.
 */
export function UsePackageDialog({
  open,
  onOpenChange,
  packages,
  catalogItems,
  loading,
  error,
  busy,
  onUsePackage,
  onStartFromScratch,
  onRename,
  onDuplicate,
  onDelete,
}: UsePackageDialogProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewPkg, setPreviewPkg] = useState<CustomPackageRecord | null>(null);
  const [renameTarget, setRenameTarget] = useState<CustomPackageRecord | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<CustomPackageRecord | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description?.toLowerCase().includes(q) ?? false),
    );
  }, [packages, search]);

  const effectiveSelected =
    filtered.find((p) => p.id === selectedId) ?? filtered[0] ?? null;

  const totalsById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculatePackageTotals>>();
    for (const pkg of packages) {
      map.set(pkg.id, calculatePackageTotals(pkg, catalogItems));
    }
    return map;
  }, [packages, catalogItems]);

  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    const ok = await onRename(renameTarget, renameValue.trim());
    if (ok) {
      setRenameTarget(null);
      setRenameValue("");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const ok = await onDelete(deleteTarget);
    if (ok) {
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            setSearch("");
            setPreviewPkg(null);
          }
          onOpenChange(next);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[82vh] w-[min(680px,calc(100vw-1.5rem))] max-w-[680px] flex-col gap-0 overflow-hidden p-0"
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
            <DialogTitle className="text-[16px] font-semibold text-foreground">
              Use Saved Package
            </DialogTitle>
            <IconButton label="Close packages modal" onClick={() => onOpenChange(false)}>
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>

          {packages.length > 0 ? (
            <div className="shrink-0 border-b border-border/80 bg-surface/50 px-5 py-2.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="text"
                  aria-label="Search saved packages"
                  placeholder="Search saved packages…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-9 pl-9 pr-8 text-[13px]"
                />
              </div>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto" data-lenis-prevent>
            {error ? (
              <div className="p-4">
                <SectionMessage tone="danger">{error}</SectionMessage>
              </div>
            ) : loading ? (
              <div className="space-y-2 p-5" role="status">
                <span className="sr-only">Loading saved packages…</span>
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : packages.length === 0 ? (
              <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
                <span className="mb-3 flex size-10 items-center justify-center rounded-panel border border-border bg-surface text-text-secondary">
                  <Layers className="size-5" aria-hidden="true" />
                </span>
                <p className="text-[14px] font-semibold text-foreground">
                  No saved packages yet.
                </p>
                <p className="mt-1 max-w-xs text-[12.5px] text-text-secondary">
                  Create an estimate and save it as a reusable package.
                </p>
                <Button
                  size="sm"
                  className="mt-4"
                  onClick={() => {
                    onOpenChange(false);
                    onStartFromScratch();
                  }}
                >
                  Start from Scratch
                </Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-10 text-center text-[12.5px] text-muted-foreground">
                No packages match &ldquo;{search}&rdquo;.
              </div>
            ) : (
              <ul className="divide-y divide-border/70">
                {filtered.map((pkg) => {
                  const isSelected = effectiveSelected?.id === pkg.id;
                  const totals = totalsById.get(pkg.id);
                  const hasSyncNotes =
                    (totals?.priceChanges.length ?? 0) > 0 ||
                    (totals?.unavailableItems.length ?? 0) > 0;
                  return (
                    <li
                      key={pkg.id}
                      className={cn(
                        "flex items-center gap-2 pr-3 transition-colors",
                        isSelected
                          ? "bg-primary-subtle/55"
                          : "hover:bg-surface/85",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(pkg.id)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-3 px-5 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-semibold text-foreground">
                              {pkg.name}
                            </span>
                            <Badge variant="neutral" className="tabular-nums">
                              {pkg.items.length} {pkg.items.length === 1 ? "item" : "items"}
                            </Badge>
                            {hasSyncNotes ? (
                              <Badge variant="warning">Price updated</Badge>
                            ) : null}
                          </div>
                          {pkg.description ? (
                            <p className="mt-0.5 line-clamp-1 text-support text-text-secondary">
                              {pkg.description}
                            </p>
                          ) : null}
                          <p
                            className="mt-0.5 text-[11px] text-muted-foreground"
                            suppressHydrationWarning
                          >
                            Updated {formatTimestampJakarta(pkg.updatedAt)}
                          </p>
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          <p className="text-[13.5px] font-semibold text-foreground">
                            {formatCompactIdr(totals?.summary.finalPrice ?? 0)}
                          </p>
                        </div>
                      </button>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton label={`Actions for ${pkg.name}`} tooltip="Package actions">
                            <MoreHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
                          </IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setPreviewPkg(pkg)}>
                            <Eye className="size-3.5" aria-hidden="true" />
                            <span>Preview</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              setRenameTarget(pkg);
                              setRenameValue(pkg.name);
                            }}
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span>Rename</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() => void onDuplicate(pkg)}
                          >
                            <Copy className="size-3.5" aria-hidden="true" />
                            <span>Duplicate</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() => setDeleteTarget(pkg)}
                            className="text-status-danger-foreground data-[highlighted]:bg-status-danger-surface"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <DialogFooter className="shrink-0 border-t border-border bg-dialog-surface px-5 py-3">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {packages.length > 0 ? (
              <Button
                size="sm"
                disabled={!effectiveSelected || busy}
                onClick={() => {
                  if (effectiveSelected) {
                    onUsePackage(effectiveSelected);
                    onOpenChange(false);
                  }
                }}
              >
                Use Package
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview Package Details */}
      <Dialog
        open={previewPkg !== null}
        onOpenChange={(next) => {
          if (!next) setPreviewPkg(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{previewPkg?.name}</DialogTitle>
            {previewPkg?.description ? (
              <DialogDescription>{previewPkg.description}</DialogDescription>
            ) : (
              <DialogDescription className="sr-only">
                Package item details
              </DialogDescription>
            )}
          </DialogHeader>
          {previewPkg ? (() => {
            const totals = totalsById.get(previewPkg.id);
            return (
              <div className="space-y-3 text-xs">
                <ul className="max-h-60 divide-y divide-border/70 overflow-y-auto rounded-panel border border-border">
                  {previewPkg.items.map((item, idx) => {
                    const { title } = getLineDisplayText({
                      id: String(idx),
                      itemKey: item.itemKey,
                      isCustom: item.isCustom,
                      section: item.section,
                      category: item.category,
                      name: item.name,
                      description: item.description,
                      billingModel: item.billingModel,
                      billingBucket: item.billingBucket,
                      frequency: item.frequency,
                      masterUnitPrice: item.snapshotUnitPrice,
                      overrideUnitPrice: item.overrideUnitPrice,
                      quantity: item.quantity,
                      markupPct: item.markupPct,
                    });
                    return (
                      <li key={idx} className="flex items-center justify-between gap-2 px-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{title}</p>
                          <p className="text-[11px] text-text-secondary">
                            Qty {item.quantity} ·{" "}
                            {item.frequency.kind === "one_time"
                              ? "One-Time"
                              : item.frequency.kind === "yearly"
                                ? "Yearly"
                                : `${item.frequency.months} mo`}
                            {item.markupPct > 0 ? ` · Markup ${formatMarkupPct(item.markupPct)}` : ""}
                          </p>
                        </div>
                        <span className="shrink-0 font-medium tabular-nums">
                          {formatCompactIdr(item.overrideUnitPrice ?? item.snapshotUnitPrice)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex items-center justify-between rounded-panel border border-border bg-surface px-3 py-2 font-semibold tabular-nums">
                  <span>Calculated Package Price</span>
                  <span>{formatCompactIdr(totals?.summary.finalPrice ?? 0)}</span>
                </div>
              </div>
            );
          })() : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPreviewPkg(null)}>
              Close
            </Button>
            {previewPkg ? (
              <Button
                size="sm"
                onClick={() => {
                  const chosen = previewPkg;
                  setPreviewPkg(null);
                  onUsePackage(chosen);
                  onOpenChange(false);
                }}
              >
                Use Package
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename Package Dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(next) => {
          if (!next) setRenameTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename Package</DialogTitle>
            <DialogDescription className="sr-only">
              Enter a new name for this saved custom package.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitRename(e)} className="space-y-3">
            <Input
              aria-label="New package name"
              maxLength={PACKAGE_NAME_MAX}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              autoFocus
            />
            <DialogFooter>
              <Button variant="outline" size="sm" type="button" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button size="sm" type="submit" disabled={!renameValue.trim() || busy}>
                Save Name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Package Confirmation */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete saved package?</DialogTitle>
            <DialogDescription>
              &ldquo;{deleteTarget?.name}&rdquo; will be permanently deleted. Active estimates already using it will not be affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void confirmDelete()}
            >
              Delete Package
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
