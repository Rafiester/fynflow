"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DropdownMenu } from "radix-ui";
import {
  Archive,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FilePlus,
  FileText,
  GitBranch,
  GitCompare,
  Hash,
  History,
  MoreHorizontal,
  RotateCcw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Toast } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import {
  buildQuotationFilename,
  buildQuotationPdfFilename,
  calculateQuotationTotals,
  formatQuotationDateDisplay,
  formatQuotationIdr,
  toExportPayload,
} from "./model";
import { formatRevisionNumber } from "./numbering";
import {
  canCreateRevisionFromStatus,
  QUOTATION_STATUS_META,
  QUOTATION_STATUSES,
  type QuotationListResponse,
  type QuotationRecord,
  type QuotationSort,
  type QuotationStatus,
  type QuotationStatusAction,
  type QuotationSummaryRecord,
} from "./persistence-model";
import { QuotationPreview } from "./components/quotation-preview";
import {
  CreateRevisionDialog,
  DuplicateQuotationDialog,
  NumberingSettingsDialog,
  RevisionComparisonDialog,
  RevisionHistoryDialog,
} from "./components/quotation-dialogs";

function formatUpdatedAt(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(new Date(ts));
}

const menuItemCls =
  "flex cursor-pointer select-none items-center gap-2 rounded-control px-2.5 py-1.5 text-[12.5px] text-foreground outline-none transition-colors hover:bg-muted focus:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

export function QuotationManagement() {
  const router = useRouter();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | QuotationStatus>("active");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<QuotationSort>("updated_desc");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [data, setData] = useState<QuotationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedRoots, setExpandedRoots] = useState<Set<string>>(() => new Set());
  const [previewRecord, setPreviewRecord] = useState<QuotationRecord | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [revisionSuffix, setRevisionSuffix] = useState("R");
  const [duplicateTarget, setDuplicateTarget] = useState<QuotationSummaryRecord | null>(null);
  const [revisionTarget, setRevisionTarget] = useState<QuotationSummaryRecord | null>(null);
  const [historyTargetId, setHistoryTargetId] = useState<string | null>(null);
  const [comparePair, setComparePair] = useState<{
    previous: QuotationRecord;
    current: QuotationRecord;
  } | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const notify = useCallback((tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      try {
        const res = await fetch("/api/workspace/quotations/settings", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as {
          config?: { revisionSuffix?: string };
        } | null;
        if (!cancelled && body?.config?.revisionSuffix) {
          setRevisionSuffix(body.config.revisionSuffix);
        }
      } catch {
        // Fallback default suffix 'R'
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      status: statusFilter,
      sort,
      grouped: "true",
      page: String(page),
      pageSize: String(pageSize),
    });
    if (search) params.set("search", search);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);

    try {
      const res = await fetch(`/api/workspace/quotations?${params.toString()}`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as
        | (QuotationListResponse & { error?: string })
        | null;
      if (!res.ok || !body) throw new Error(body?.error ?? "Could not load quotations.");
      setData(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load quotations.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, sort, page, pageSize, search, dateFrom, dateTo]);

  useEffect(() => {
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (!cancelled) void fetchList();
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [fetchList]);

  async function fetchSingle(id: string): Promise<QuotationRecord> {
    const res = await fetch(`/api/workspace/quotations/${id}`, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as
      | { quotation?: QuotationRecord; error?: string }
      | null;
    if (!res.ok || !body?.quotation) {
      throw new Error(body?.error ?? "Could not load quotation details.");
    }
    return body.quotation;
  }

  async function handleExportSnapshot(rec: QuotationRecord, kind: "xlsx" | "pdf") {
    const endpoint =
      kind === "pdf"
        ? "/api/workspace/quotation/export-pdf"
        : "/api/workspace/quotation/export";
    const downloadName =
      kind === "pdf"
        ? buildQuotationPdfFilename(rec.snapshot)
        : buildQuotationFilename(rec.snapshot);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toExportPayload(rec.snapshot)),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? `Could not export ${kind.toUpperCase()}.`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    const substitutedCount =
      kind === "pdf"
        ? Number(res.headers.get("X-Quotation-Pdf-Substituted-Chars") ?? 0)
        : 0;
    const substitutedFields =
      res.headers.get("X-Quotation-Pdf-Substituted-Fields") ?? "";
    notify(
      "success",
      substitutedCount > 0
        ? `Exported ${downloadName} (${substitutedCount} unsupported PDF char${substitutedCount === 1 ? "" : "s"} rendered as ?${substitutedFields ? ` in ${substitutedFields}` : ""}).`
        : `Exported ${downloadName}`,
    );
  }

  async function handleExportRow(row: QuotationSummaryRecord, kind: "xlsx" | "pdf") {
    setBusyId(row.id);
    try {
      const rec = await fetchSingle(row.id);
      await handleExportSnapshot(rec, kind);
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handlePreview(row: QuotationSummaryRecord) {
    setBusyId(row.id);
    try {
      const rec = await fetchSingle(row.id);
      setPreviewRecord(rec);
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Could not preview quotation.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleCompareWithPrevious(row: QuotationSummaryRecord) {
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/workspace/quotations/${row.id}/revisions`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as {
        revisions?: QuotationRecord[];
        error?: string;
      } | null;
      if (!res.ok || !body?.revisions) throw new Error(body?.error ?? "Could not load revisions.");
      const idx = body.revisions.findIndex((r) => r.id === row.id);
      if (idx <= 0) {
        notify("danger", "No previous revision available to compare.");
        return;
      }
      setComparePair({ previous: body.revisions[idx - 1]!, current: body.revisions[idx]! });
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Comparison failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleStatusAction(row: QuotationSummaryRecord, action: QuotationStatusAction) {
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/workspace/quotations/${row.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: row.revision, action }),
      });
      const body = (await res.json().catch(() => null)) as
        | { quotation?: QuotationRecord; error?: string }
        | null;
      if (!res.ok || !body?.quotation) {
        throw new Error(body?.error ?? "Could not update quotation status.");
      }
      notify(
        "success",
        action === "archive"
          ? "Quotation archived."
          : `Quotation restored as ${QUOTATION_STATUS_META[body.quotation.status].label}.`,
      );
      await fetchList();
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDuplicate(keepClientInfo: boolean) {
    if (!duplicateTarget) return;
    setDialogBusy(true);
    try {
      const res = await fetch(`/api/workspace/quotations/${duplicateTarget.id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keepClientInfo }),
      });
      const body = (await res.json().catch(() => null)) as
        | { quotation?: QuotationRecord; error?: string }
        | null;
      if (!res.ok || !body?.quotation) {
        throw new Error(body?.error ?? "Could not duplicate quotation.");
      }
      setDuplicateTarget(null);
      notify("success", "Independent duplicate draft created.");
      router.push(`/tools/quotation?id=${body.quotation.id}`);
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Duplicate failed.");
    } finally {
      setDialogBusy(false);
    }
  }

  async function handleConfirmRevision(reason: string) {
    if (!revisionTarget) return;
    setDialogBusy(true);
    try {
      const res = await fetch(`/api/workspace/quotations/${revisionTarget.id}/revisions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const body = (await res.json().catch(() => null)) as
        | { quotation?: QuotationRecord; error?: string }
        | null;
      if (!res.ok || !body?.quotation) {
        throw new Error(body?.error ?? "Could not create revision.");
      }
      setRevisionTarget(null);
      notify(
        "success",
        `Revision draft ${body.quotation.quoteNumber || `R${body.quotation.revisionNumber}`} created.`,
      );
      router.push(`/tools/quotation?id=${body.quotation.id}`);
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Revision creation failed.");
    } finally {
      setDialogBusy(false);
    }
  }

  function toggleExpand(rootId: string) {
    setExpandedRoots((prev) => {
      const next = new Set(prev);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });
  }

  function renderActionMenu(row: QuotationSummaryRecord) {
    const isBusy = busyId === row.id;
    const isArchived = row.status === "archived";
    const canRevise = canCreateRevisionFromStatus(row.status);
    return (
      <div className="flex items-center justify-end gap-0.5">
        <IconButton
          label={row.status === "draft" ? "Open & Edit" : "Open & View"}
          onClick={() => router.push(`/tools/quotation?id=${row.id}`)}
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </IconButton>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton label="More actions" disabled={isBusy}>
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={4}
              className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain min-w-[186px] rounded-dropdown border border-border bg-popover p-1 shadow-overlay"
            >
              <DropdownMenu.Item
                className={menuItemCls}
                onSelect={() => void handlePreview(row)}
              >
                <Eye className="size-3.5" aria-hidden="true" />
                <span>Preview</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItemCls}
                onSelect={() => setDuplicateTarget(row)}
              >
                <Copy className="size-3.5" aria-hidden="true" />
                <span>Duplicate</span>
              </DropdownMenu.Item>
              {canRevise ? (
                <DropdownMenu.Item
                  className={menuItemCls}
                  onSelect={() => setRevisionTarget(row)}
                >
                  <GitBranch className="size-3.5" aria-hidden="true" />
                  <span>Create Revision</span>
                </DropdownMenu.Item>
              ) : null}
              {(row.revisionCount ?? 1) > 1 || row.revisionNumber > 0 ? (
                <DropdownMenu.Item
                  className={menuItemCls}
                  onSelect={() => setHistoryTargetId(row.id)}
                >
                  <History className="size-3.5" aria-hidden="true" />
                  <span>Revision History</span>
                </DropdownMenu.Item>
              ) : null}
              {row.revisionNumber > 0 ? (
                <DropdownMenu.Item
                  className={menuItemCls}
                  onSelect={() => void handleCompareWithPrevious(row)}
                >
                  <GitCompare className="size-3.5" aria-hidden="true" />
                  <span>Compare Previous</span>
                </DropdownMenu.Item>
              ) : null}

              <DropdownMenu.Separator className="my-1 h-px bg-border" />

              <DropdownMenu.Item
                className={menuItemCls}
                onSelect={() => void handleExportRow(row, "xlsx")}
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Export Excel</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItemCls}
                onSelect={() => void handleExportRow(row, "pdf")}
              >
                <FileText className="size-3.5" aria-hidden="true" />
                <span>Export PDF</span>
              </DropdownMenu.Item>

              <DropdownMenu.Separator className="my-1 h-px bg-border" />

              {isArchived ? (
                <DropdownMenu.Item
                  className={menuItemCls}
                  onSelect={() => void handleStatusAction(row, "restore")}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Restore</span>
                </DropdownMenu.Item>
              ) : (
                <DropdownMenu.Item
                  className={menuItemCls}
                  onSelect={() => void handleStatusAction(row, "archive")}
                >
                  <Archive className="size-3.5" aria-hidden="true" />
                  <span>Archive</span>
                </DropdownMenu.Item>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    );
  }

  const rows = data?.quotations ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 1;
  const startIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(total, page * pageSize);

  return (
    <div className="w-full min-w-0 space-y-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {/* Compact Management Toolbar */}
      <div className="ff-toolbar">
        <div className="flex flex-[1_1_36rem] flex-wrap items-center gap-2">
          <SearchInput
            wrapperClassName="w-full sm:w-64"
            fieldSize="compact"
            placeholder="Search quote #, client, project…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search quotations"
          />
          <NativeSelect
            fieldSize="compact"
            className="w-32"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as "active" | "all" | QuotationStatus);
              setPage(1);
            }}
            aria-label="Filter by status"
          >
            <option value="active">Active</option>
            <option value="all">All statuses</option>
            {QUOTATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {QUOTATION_STATUS_META[s].label}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            fieldSize="compact"
            className="w-40"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as QuotationSort);
              setPage(1);
            }}
            aria-label="Sort quotations"
          >
            <option value="updated_desc">Newest updated</option>
            <option value="updated_asc">Oldest updated</option>
            <option value="date_desc">Quotation date</option>
            <option value="grand_total_desc">Highest total</option>
          </NativeSelect>
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              fieldSize="compact"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              aria-label="Date from"
              className="w-[min(144px,38vw)] [color-scheme:light] dark:[color-scheme:dark]"
            />
            <span className="text-[12px] text-helper-text">–</span>
            <Input
              type="date"
              fieldSize="compact"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              aria-label="Date to"
              className="w-[min(144px,38vw)] [color-scheme:light] dark:[color-scheme:dark]"
            />
          </div>
          {(searchInput || dateFrom || dateTo || statusFilter !== "active") ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setSearchInput("");
                setSearch("");
                setDateFrom("");
                setDateTo("");
                setStatusFilter("active");
                setPage(1);
              }}
            >
              Reset
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          <Button variant="outline" size="xs" onClick={() => setSettingsOpen(true)}>
            <Hash className="size-3.5" aria-hidden="true" />
            <span>Numbering</span>
          </Button>
          <Link
            href="/tools/website-pricing-calculator"
            className="inline-flex min-h-control-compact items-center gap-1.5 rounded-control border border-input-border bg-input-bg px-2.5 text-support font-medium text-foreground transition-colors hover:border-input-border-hover hover:bg-muted/70"
          >
            <Calculator className="size-3.5" aria-hidden="true" />
            <span>Calculator</span>
          </Link>
          <Button size="sm" onClick={() => router.push("/tools/quotation?mode=new")}>
            <FilePlus className="size-4" aria-hidden="true" />
            <span>New Quotation</span>
          </Button>
        </div>
      </div>

      {/* Table Container */}
      <div className="overflow-hidden rounded-panel border border-border bg-card shadow-panel">
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3 p-6 text-table text-status-danger-foreground">
            <span>{error}</span>
            <Button variant="outline" size="xs" onClick={() => void fetchList()}>
              Retry
            </Button>
          </div>
        ) : loading && !data ? (
          <div className="p-8 text-center text-table text-helper-text">
            Loading quotations…
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <FileText className="size-8 text-helper-text" aria-hidden="true" />
            <div>
              <div className="text-[14px] font-medium text-foreground">
                {search || dateFrom || dateTo || statusFilter !== "active"
                  ? "No quotations match your filters"
                  : "No saved quotations yet"}
              </div>
              <p className="mt-1 text-table font-light text-helper-text">
                {search || dateFrom || dateTo || statusFilter !== "active"
                  ? "Adjust or reset filters to see other quotations."
                  : "Create a new blank quotation or transfer an estimate from Price Calculator."}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button size="sm" onClick={() => router.push("/tools/quotation?mode=new")}>
                <FilePlus className="size-4" aria-hidden="true" />
                <span>New Quotation</span>
              </Button>
              <Link
                href="/tools/website-pricing-calculator"
                className="inline-flex min-h-control items-center gap-1.5 rounded-control border border-input-border bg-input-bg px-3 text-table font-medium text-foreground transition-colors hover:bg-muted/70"
              >
                <Calculator className="size-4" aria-hidden="true" />
                <span>Open Price Calculator</span>
              </Link>
            </div>
          </div>
        ) : (
          <div role="region" aria-label="Quotation list" tabIndex={0} className="overflow-x-auto focus-visible:outline-offset-[-2px]">
            <table aria-label="Quotations" className="ff-table w-full min-w-[880px] border-collapse text-left text-table tabular-nums">
              <thead>
                <tr className="border-b border-border bg-table-heading text-support font-medium text-text-secondary">
                  <th scope="col" className="px-2.5 py-2.5">Quote #</th>
                  <th scope="col" className="px-2 py-2.5">Client</th>
                  <th scope="col" className="px-2 py-2.5">Project</th>
                  <th scope="col" className="px-2 py-2.5">Date</th>
                  <th scope="col" className="px-2 py-2.5 text-right">Grand Total</th>
                  <th scope="col" className="px-2 py-2.5">Status</th>
                  <th scope="col" className="px-2 py-2.5">Updated</th>
                  <th scope="col" className="px-2.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => {
                  const meta = QUOTATION_STATUS_META[row.status];
                  const revCount = row.revisionCount ?? 1;
                  const hasHistory = revCount > 1;
                  const isExpanded = expandedRoots.has(row.rootQuotationId);
                  const historyRows = (row.familyRevisions ?? []).filter((r) => r.id !== row.id).reverse();

                  return (
                    <Fragment key={row.id}>
                      <tr className="transition-colors hover:bg-muted/40">
                        <td className="max-w-[235px] px-2.5 py-2 font-mono text-[11px] text-foreground">
                          <div className="flex min-w-0 items-center gap-1">
                            {hasHistory ? (
                              <button
                                type="button"
                                aria-label={isExpanded ? "Collapse revision history" : "Expand revision history"}
                                onClick={() => toggleExpand(row.rootQuotationId)}
                                className="shrink-0 rounded p-0.5 text-helper-text hover:bg-muted hover:text-foreground"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="size-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="size-3.5" aria-hidden="true" />
                                )}
                              </button>
                            ) : (
                              <span className="inline-block w-4 shrink-0" aria-hidden="true" />
                            )}
                            <Link
                              href={`/tools/quotation?id=${row.id}`}
                              title={row.quoteNumber || undefined}
                              className="truncate hover:text-brand hover:underline"
                            >
                              {row.quoteNumber || "—"}
                            </Link>
                            {row.revisionNumber > 0 ? (
                              <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-sans text-[10px] text-text-secondary">
                                Latest
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="max-w-[125px] truncate px-2 py-2 text-foreground">
                          {row.clientName || "—"}
                        </td>
                        <td className="max-w-[155px] truncate px-2 py-2 font-medium text-foreground">
                          <Link
                            href={`/tools/quotation?id=${row.id}`}
                            className="hover:text-brand hover:underline"
                          >
                            {row.projectName || "Untitled Quotation"}
                          </Link>
                          {hasHistory ? (
                            <span className="ml-1 text-[11px] font-normal text-helper-text">
                              ({revCount})
                            </span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-[11.5px] text-text-secondary tabular-nums">
                          {row.quotationDate
                            ? formatQuotationDateDisplay(row.quotationDate)
                            : "—"}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-medium text-foreground tabular-nums">
                          {formatQuotationIdr(row.totals.grandTotal, true)}
                        </td>
                        <td className="px-2 py-2">
                          <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-[11px] text-helper-text tabular-nums">
                          {formatUpdatedAt(row.updatedAt)}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2">
                          {renderActionMenu(row)}
                        </td>
                      </tr>

                      {/* Expanded immutable revision history rows */}
                      {isExpanded
                        ? historyRows.map((hist) => {
                            const hMeta = QUOTATION_STATUS_META[hist.status];
                            return (
                              <tr
                                key={hist.id}
                                className="bg-surface/60 text-[12px] transition-colors hover:bg-muted/40"
                              >
                                <td className="max-w-[235px] truncate px-2.5 py-1.5 pl-8 font-mono text-[10.5px] text-text-secondary">
                                  <Link
                                    href={`/tools/quotation?id=${hist.id}`}
                                    title={hist.quoteNumber || undefined}
                                    className="hover:text-brand hover:underline"
                                  >
                                    {hist.quoteNumber ||
                                      (hist.revisionNumber === 0
                                        ? "Original"
                                        : `R${hist.revisionNumber}`)}
                                  </Link>
                                </td>
                                <td className="max-w-[125px] truncate px-2 py-1.5 text-text-secondary">
                                  {hist.clientName || "—"}
                                </td>
                                <td className="max-w-[155px] truncate px-2 py-1.5 text-text-secondary">
                                  <span>
                                    {hist.revisionNumber === 0
                                      ? "Original"
                                      : `Rev ${hist.revisionNumber}`}
                                  </span>
                                  {hist.revisionReason ? (
                                    <span className="ml-1 text-helper-text">
                                      — {hist.revisionReason}
                                    </span>
                                  ) : null}
                                </td>
                                <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-helper-text tabular-nums">
                                  {hist.quotationDate
                                    ? formatQuotationDateDisplay(hist.quotationDate)
                                    : "—"}
                                </td>
                                <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-text-secondary">
                                  {formatQuotationIdr(hist.totals.grandTotal, true)}
                                </td>
                                <td className="px-2 py-1.5">
                                  <Badge variant={hMeta.badgeVariant}>{hMeta.label}</Badge>
                                </td>
                                <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-helper-text tabular-nums">
                                  {formatUpdatedAt(hist.updatedAt)}
                                </td>
                                <td className="whitespace-nowrap px-2.5 py-1.5">
                                  {renderActionMenu(hist)}
                                </td>
                              </tr>
                            );
                          })
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {total > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface/40 px-3.5 py-2 text-[12px] text-helper-text">
            <span className="tabular-nums">
              Showing {startIdx}–{endIdx} of {total}{" "}
              {total === 1 ? "quotation family" : "quotation families"}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="xs"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
                <span>Previous</span>
              </Button>
              <span className="px-2 tabular-nums text-foreground">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="xs"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>Next</span>
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Dialogs */}
      <NumberingSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onSaved={(cfg) => {
          setRevisionSuffix(cfg.revisionSuffix);
          notify("success", "Numbering settings saved.");
        }}
      />

      <DuplicateQuotationDialog
        open={duplicateTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDuplicateTarget(null);
        }}
        sourceLabel={duplicateTarget?.quoteNumber || duplicateTarget?.projectName || "Quotation"}
        busy={dialogBusy}
        onConfirm={(keepClientInfo) => void handleConfirmDuplicate(keepClientInfo)}
      />

      <CreateRevisionDialog
        open={revisionTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevisionTarget(null);
        }}
        sourceLabel={revisionTarget?.quoteNumber || revisionTarget?.projectName || "Quotation"}
        nextRevLabel={
          revisionTarget
            ? formatRevisionNumber(
                revisionTarget.baseQuoteNumber || revisionTarget.quoteNumber,
                Math.max(
                  ...(revisionTarget.familyRevisions?.map((r) => r.revisionNumber) ?? [
                    revisionTarget.revisionNumber,
                  ]),
                ) + 1,
                revisionSuffix,
              ) || `R${revisionTarget.revisionNumber + 1}`
            : "R1"
        }
        busy={dialogBusy}
        onConfirm={(reason) => void handleConfirmRevision(reason)}
      />

      <RevisionHistoryDialog
        open={historyTargetId !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryTargetId(null);
        }}
        quotationId={historyTargetId}
        onOpenRecord={(id) => router.push(`/tools/quotation?id=${id}`)}
        onCompare={(previous, current) => {
          setHistoryTargetId(null);
          setComparePair({ previous, current });
        }}
        onExportRecord={(rec, kind) => {
          void handleExportSnapshot(rec, kind).catch((err) =>
            notify("danger", err instanceof Error ? err.message : "Export failed."),
          );
        }}
      />

      <RevisionComparisonDialog
        open={comparePair !== null}
        onOpenChange={(open) => {
          if (!open) setComparePair(null);
        }}
        previous={comparePair?.previous ?? null}
        current={comparePair?.current ?? null}
      />

      {/* Quick Preview Dialog */}
      <Dialog
        open={previewRecord !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewRecord(null);
        }}
      >
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span>{previewRecord?.projectName || "Untitled Quotation"}</span>
              {previewRecord ? (
                <Badge variant={QUOTATION_STATUS_META[previewRecord.status].badgeVariant}>
                  {QUOTATION_STATUS_META[previewRecord.status].label}
                </Badge>
              ) : null}
            </DialogTitle>
            <DialogDescription>
              {previewRecord?.quoteNumber || "No quote number"} ·{" "}
              {previewRecord ? formatQuotationIdr(previewRecord.totals.grandTotal, true) : ""}
            </DialogDescription>
          </DialogHeader>
          {previewRecord ? (
            <QuotationPreview
              doc={previewRecord.snapshot}
              summary={calculateQuotationTotals(previewRecord.snapshot)}
              zoom="fit"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
