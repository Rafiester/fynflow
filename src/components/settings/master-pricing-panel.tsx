"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileSpreadsheet, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Skeleton, Toast } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable } from "@/components/ui/table";
import { ReportEmptyState } from "@/components/shared/reporting-tools";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  formatIdrPrice,
  formatUsdPrice,
  PRICING_SECTIONS,
  type PricingCatalogResponse,
  type PricingImportDiff,
  type PricingSection,
} from "@/features/pricing/model";

interface PreviewPayload {
  mode: "preview";
  fileName: string;
  sheetName: string;
  foundSections: PricingSection[];
  missingSections: PricingSection[];
  totalValid: number;
  diff: PricingImportDiff;
}

export function MasterPricingPanel({ isAdmin }: { isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState("");
  const [sectionFilter, setSectionFilter] = useState<string>("all");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [toast, setToast] = useState<{ kind: "success" | "danger"; text: string } | null>(null);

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

  const filteredItems = useMemo(() => {
    const items = catalogQuery.data?.items ?? [];
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (sectionFilter !== "all" && item.section !== sectionFilter) return false;
      if (!needle) return true;
      return (
        item.section.toLowerCase().includes(needle) ||
        item.category.toLowerCase().includes(needle) ||
        item.scope.toLowerCase().includes(needle) ||
        item.billingModel.toLowerCase().includes(needle)
      );
    });
  }, [catalogQuery.data?.items, search, sectionFilter]);

  function notify(kind: "success" | "danger", text: string) {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4000);
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setSelectedFile(file);
    setPreviewing(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("mode", "preview");
      const res = await fetch("/api/workspace/pricing/import", {
        method: "POST",
        body: form,
      });
      const body = (await res.json().catch(() => null)) as
        | (PreviewPayload & { error?: string })
        | null;
      if (!res.ok || !body) {
        notify("danger", body?.error ?? "Could not parse the Excel workbook.");
        setSelectedFile(null);
        return;
      }
      setPreview(body);
    } catch {
      notify("danger", "Network error while reading workbook preview.");
      setSelectedFile(null);
    } finally {
      setPreviewing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleConfirmImport() {
    if (!selectedFile || !preview || preview.totalValid === 0 || committing) return;
    setCommitting(true);
    try {
      const form = new FormData();
      form.append("file", selectedFile);
      form.append("mode", "commit");
      const res = await fetch("/api/workspace/pricing/import", {
        method: "POST",
        body: form,
      });
      const body = (await res.json().catch(() => null)) as {
        totalItems?: number;
        error?: string;
      } | null;
      if (!res.ok) {
        notify("danger", body?.error ?? "Could not save Master Pricing import.");
        return;
      }
      setPreview(null);
      setSelectedFile(null);
      await queryClient.invalidateQueries({ queryKey: ["master-pricing-catalog"] });
      notify(
        "success",
        `Imported ${body?.totalItems ?? preview.totalValid} pricing items from ${preview.sheetName}.`,
      );
    } catch {
      notify("danger", "Network error while saving Master Pricing import.");
    } finally {
      setCommitting(false);
    }
  }

  const lastUpdated = catalogQuery.data?.lastUpdatedAt
    ? formatTimestampJakarta(catalogQuery.data.lastUpdatedAt)
    : null;

  return (
    <div className="space-y-5">
      {toast ? (
        <Toast tone={toast.kind} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      <Card className="min-w-0 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-subsection font-semibold text-foreground">
                Master Pricing
              </h2>
              <Badge variant="neutral">
                {catalogQuery.data?.items.length ?? 0} items
              </Badge>
            </div>
            <p className="text-table text-muted-foreground">
              Authoritative modal cost catalog imported from sheet{" "}
              <code className="font-mono text-foreground">Website Package</code>{" "}
              (Low = modal, Third-party = Modal IDR without markup).
            </p>
            {lastUpdated ? (
              <p className="text-xs text-muted-foreground">
                Last updated: {lastUpdated} WIB
                {catalogQuery.data?.lastBatch?.fileName
                  ? ` · ${catalogQuery.data.lastBatch.fileName}`
                  : ""}
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => void handleFileSelected(e.target.files?.[0])}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={!isAdmin || previewing}
              loading={previewing}
              title={!isAdmin ? "Only Administrators can import Master Pricing." : undefined}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              <span>{previewing ? "Reading…" : "Import Website Package (.xlsx)"}</span>
            </Button>
          </div>
        </div>

        {/* Section filter & search toolbar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
          <SearchInput
            aria-label="Search pricing catalog"
            placeholder="Search category, scope, or billing model…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch("")}
            wrapperClassName="min-w-[220px] flex-1 max-w-sm"
          />
          <Select value={sectionFilter} onValueChange={setSectionFilter}>
            <SelectTrigger aria-label="Filter by pricing section" className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                All Categories ({catalogQuery.data?.items.length ?? 0})
              </SelectItem>
              {PRICING_SECTIONS.map((sec) => (
                <SelectItem key={sec} value={sec}>
                  {sec} ({catalogQuery.data?.countsBySection[sec] ?? 0})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {catalogQuery.isError ? (
          <div className="mt-4">
            <SectionMessage tone="danger" role="alert">
              {catalogQuery.error instanceof Error
                ? catalogQuery.error.message
                : "Could not load Master Pricing catalog."}
            </SectionMessage>
          </div>
        ) : catalogQuery.isLoading ? (
          <div className="mt-4 space-y-2">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        ) : filteredItems.length === 0 ? (
          <ReportEmptyState
            icon={FileSpreadsheet}
            title={
              (catalogQuery.data?.items.length ?? 0) === 0
                ? "No Master Pricing imported yet"
                : "No matching pricing items"
            }
            description={
              (catalogQuery.data?.items.length ?? 0) === 0
                ? "Import an .xlsx workbook containing the Website Package sheet to populate your modal price baseline."
                : "Try adjusting your search or category filter."
            }
            className="mt-4"
          />
        ) : (
          <div
            role="region"
            aria-label="Master Pricing catalog table"
            className="mt-4 max-h-[60dvh] overflow-auto overscroll-contain rounded-panel border border-border focus-visible:outline-offset-[-2px]"
            tabIndex={0}
            data-lenis-prevent
          >
            <DataTable
              caption="Imported Master Pricing modal catalog"
              className="w-full min-w-[760px] table-fixed border-separate border-spacing-0"
            >
              <thead className="sticky top-0 z-10 bg-table-heading text-support font-medium text-text-secondary">
                <tr className="h-row">
                  <th scope="col" className="w-[22%] border-b border-border px-2.5 text-left">
                    Section
                  </th>
                  <th scope="col" className="w-[18%] border-b border-border px-2.5 text-left">
                    Category
                  </th>
                  <th scope="col" className="w-[28%] border-b border-border px-2.5 text-left">
                    Item / Scope
                  </th>
                  <th scope="col" className="w-[12%] border-b border-border px-2.5 text-left">
                    Billing
                  </th>
                  <th scope="col" className="w-[12%] border-b border-border px-2.5 text-right">
                    Modal Price
                  </th>
                  <th scope="col" className="w-[8%] border-b border-border px-2.5 text-center">
                    Basis
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => (
                  <tr key={item.id} className="hover:bg-table-row-hover">
                    <td className="border-b border-border/70 px-2.5 py-2 text-xs text-muted-foreground">
                      {item.section}
                    </td>
                    <td className="border-b border-l border-border/70 px-2.5 py-2 text-xs font-medium text-foreground">
                      {item.category}
                    </td>
                    <td className="border-b border-l border-border/70 px-2.5 py-2 text-xs text-muted-foreground">
                      {item.scope}
                    </td>
                    <td className="border-b border-l border-border/70 px-2.5 py-2 text-xs text-muted-foreground">
                      {item.billingModel}
                    </td>
                    <td className="border-b border-l border-border/70 px-2.5 py-2 text-right text-xs font-semibold text-foreground tabular-nums">
                      <div>{formatIdrPrice(item.modalPrice)}</div>
                      {item.modalUsd !== null ? (
                        <div className="text-support font-normal text-muted-foreground">
                          Ref: {formatUsdPrice(item.modalUsd)}
                        </div>
                      ) : null}
                    </td>
                    <td className="border-b border-l border-border/70 px-2.5 py-2 text-center">
                      <Badge variant={item.costBasis === "modal_idr" ? "info" : "neutral"}>
                        {item.costBasis === "modal_idr" ? "Modal IDR" : "Low"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        )}
      </Card>

      {/* Import Preview Dialog */}
      <Dialog
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open && !committing) {
            setPreview(null);
            setSelectedFile(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Preview Master Pricing Import</DialogTitle>
            <DialogDescription>
              {preview?.fileName} · Sheet: {preview?.sheetName} · Review changes before replacing the catalog atomically.
            </DialogDescription>
          </DialogHeader>

          {preview ? (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-panel border border-border bg-surface p-3">
                  <p className="text-[11px] text-muted-foreground">Added</p>
                  <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                    {preview.diff.added.length}
                  </p>
                </div>
                <div className="rounded-panel border border-border bg-surface p-3">
                  <p className="text-[11px] text-muted-foreground">Updated</p>
                  <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                    {preview.diff.updated.length}
                  </p>
                </div>
                <div className="rounded-panel border border-border bg-surface p-3">
                  <p className="text-[11px] text-muted-foreground">Removed</p>
                  <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                    {preview.diff.removed.length}
                  </p>
                </div>
                <div className="rounded-panel border border-border bg-surface p-3">
                  <p className="text-[11px] text-muted-foreground">Invalid</p>
                  <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                    {preview.diff.invalid.length}
                  </p>
                </div>
              </div>

              <div className="rounded-panel border border-border bg-surface p-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Parsed Items by Section ({preview.totalValid} valid)
                </p>
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {PRICING_SECTIONS.map((sec) => (
                    <div
                      key={sec}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate text-muted-foreground">{sec}</span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {preview.diff.countsBySection[sec]}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {preview.missingSections.length > 0 ? (
                <SectionMessage tone="warning">
                  Missing sections: {preview.missingSections.join(", ")}.
                </SectionMessage>
              ) : null}

              {preview.diff.invalid.length > 0 ? (
                <div className="space-y-1.5 rounded-panel border border-status-warning-border/70 bg-status-warning-surface/40 p-3">
                  <div className="flex items-center gap-1.5 font-semibold text-status-warning-foreground">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{preview.diff.invalid.length} invalid item(s) skipped</span>
                  </div>
                  <ul className="max-h-32 space-y-1 overflow-auto text-[11px] text-status-warning-foreground">
                    {preview.diff.invalid.slice(0, 15).map((inv, idx) => (
                      <li key={idx}>
                        Row {inv.row}
                        {inv.cell ? ` (${inv.cell})` : ""} — {inv.section}: {inv.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={committing}
              onClick={() => {
                setPreview(null);
                setSelectedFile(null);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={!preview || preview.totalValid === 0 || committing}
              loading={committing}
              onClick={() => void handleConfirmImport()}
            >
              {committing ? "Importing…" : `Confirm Import (${preview?.totalValid ?? 0} items)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
