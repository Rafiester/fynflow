"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  Columns3,
  ExternalLink,
  Eye,
  ImageIcon,
  ImagePlus,
  Redo2,
  RotateCcw,
  Undo2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import { Input, NativeSelect, SearchInput, Textarea } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import { cn } from "@/lib/utils/cn";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
} from "../campaigns/calendar-utils";
import {
  CampaignImagePreviewDialog,
  type ImagePreviewTarget,
} from "../campaigns/campaign-image-preview";
import {
  ImagePickerDialog,
  type ImagePickerOption,
  type ImagePickerSuggestion,
} from "../matching/image-picker-dialog";
import {
  PROVIDER_MESSAGE_MAX,
  PROVIDER_TITLE_MAX,
  SUZUKI_EDITORIAL_MESSAGE_MAX,
  SUZUKI_EDITORIAL_TITLE_MAX,
} from "../import/import-model";
import { BulkEditToolbar } from "./bulk-edit-toolbar";
import {
  buildSingleRowPatch,
  pushHistoryEntry,
  redoReviewHistory,
  undoReviewHistory,
  type ReviewHistoryState,
  type RowValuePatch,
} from "./review-history";
import {
  EDITABLE_FIELD_ORDER,
  loadColumnVisibilityPrefs,
  OPTIONAL_COLUMN_DEFS,
  saveColumnVisibilityPrefs,
  type ColumnVisibilityState,
  type EditableReviewField,
  type ReviewMode,
  type ReviewRow,
  type ReviewValidationStatus,
} from "./review-model";
import {
  computeResetRowsPatches,
  planSpreadsheetPaste,
  type PastePlanResult,
} from "./review-operations";
import { ReviewPreviewDialog } from "./review-preview-dialog";
import { computeAllRowValidations } from "./review-validation";

function statusBadge(status: ReviewValidationStatus) {
  switch (status) {
    case "ready":
      return {
        label: "Import Ready",
        variant: "success" as const,
        title: "Ready to import as draft. Check approval and delivery date before scheduling.",
      };
    case "warning":
      return {
        label: "Warning",
        variant: "warning" as const,
        title: "Draft can be imported, but review warnings (e.g. past date or length guideline) before scheduling.",
      };
    case "needs_review":
      return {
        label: "Needs Review",
        variant: "warning" as const,
        title: "Requires review before scheduling (approval or image confidence).",
      };
    case "duplicate":
      return {
        label: "Duplicate",
        variant: "neutral" as const,
        title: "Possible duplicate campaign detected.",
      };
    case "blocked":
      return {
        label: "Blocked",
        variant: "error" as const,
        title: "Fix required errors before importing this draft.",
      };
  }
}

function approvalBadge(status: ReviewRow["sourceApprovalStatus"]) {
  switch (status) {
    case "approved":
      return { label: "Approved", variant: "success" as const };
    case "pending":
      return { label: "Pending", variant: "warning" as const };
    case "rejected":
      return { label: "Rejected", variant: "error" as const };
    case "missing":
      return { label: "Missing", variant: "neutral" as const };
    default:
      return { label: "Unknown", variant: "warning" as const };
  }
}

function shortDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
  } catch {
    return urlStr;
  }
}

type ActiveCell = { rowId: string; field: EditableReviewField };

export function CampaignReviewGrid({
  mode,
  rows,
  onChangeRows,
  history,
  onChangeHistory,
  selectedIds,
  onChangeSelectedIds,
  defaultDeliveryTime,
  websiteName,
  websiteDomain,
  headerMeta,
  onRequestChangeImage,
  imageOptions,
  imageSuggestionsByRowId,
  onImageAssigned,
  onNotify,
}: {
  mode: ReviewMode;
  rows: readonly ReviewRow[];
  onChangeRows: (next: ReviewRow[]) => void;
  history: ReviewHistoryState;
  onChangeHistory: (next: ReviewHistoryState) => void;
  selectedIds: Set<string>;
  onChangeSelectedIds: (next: Set<string>) => void;
  defaultDeliveryTime: string;
  websiteName?: string | null;
  websiteDomain?: string | null;
  headerMeta?: {
    worksheet?: string | null;
    period?: string | null;
    timezone?: string | null;
  };
  onRequestChangeImage?: (rowId: string) => void;
  imageOptions?: readonly ImagePickerOption[];
  imageSuggestionsByRowId?: ReadonlyMap<string, ReadonlyMap<string, ImagePickerSuggestion>>;
  onImageAssigned?: (rowId: string, imageId: string | null, allowSharedReuse: boolean) => void;
  onNotify?: (text: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [colVis, setColVis] = useState<ColumnVisibilityState>(() =>
    loadColumnVisibilityPrefs(),
  );
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<
    | "all"
    | "selected"
    | "ready"
    | "warning"
    | "needs_review"
    | "blocked"
    | "duplicate"
    | "missing_image"
    | "modified"
  >("all");
  const [approvalFilter, setApprovalFilter] = useState("all");

  const [activeCell, setActiveCell] = useState<ActiveCell | null>(null);
  const [editingCell, setEditingCell] = useState<ActiveCell | null>(null);
  const [draftValue, setDraftValue] = useState("");
  const [issuesRowId, setIssuesRowId] = useState<string | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [previewImageTarget, setPreviewImageTarget] =
    useState<ImagePreviewTarget | null>(null);
  const [pickerRowId, setPickerRowId] = useState<string | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [density, setDensity] = useState<"compact" | "comfortable">("compact");

  const hasImagePicker = Boolean(imageOptions && imageOptions.length > 0);

  const assignedCountByImage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      const id =
        r.values.image.kind === "temp"
          ? r.values.image.tempImageId
          : r.values.image.kind === "asset"
            ? r.values.image.assetId
            : null;
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [rows]);

  const pickerRow = useMemo(
    () => (pickerRowId ? rows.find((r) => r.rowId === pickerRowId) ?? null : null),
    [pickerRowId, rows],
  );

  const pickerCurrentImageId = pickerRow
    ? pickerRow.values.image.kind === "temp"
      ? pickerRow.values.image.tempImageId
      : pickerRow.values.image.kind === "asset"
        ? pickerRow.values.image.assetId
        : null
    : null;

  function openImageChooser(rowId: string) {
    if (hasImagePicker) {
      setPickerRowId(rowId);
      return;
    }
    onRequestChangeImage?.(rowId);
  }
  const [pendingPaste, setPendingPaste] = useState<PastePlanResult | null>(null);

  const { byRowId, summary } = useMemo(() => computeAllRowValidations(rows), [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      const val = byRowId.get(row.rowId);
      if (filter === "selected" && !selectedIds.has(row.rowId)) return false;
      if (filter === "ready" && val?.status !== "ready") return false;
      if (filter === "warning" && val?.status !== "warning") return false;
      if (filter === "needs_review" && val?.status !== "needs_review") return false;
      if (filter === "blocked" && val?.status !== "blocked") return false;
      if (filter === "duplicate" && val?.status !== "duplicate") return false;
      if (filter === "missing_image" && !val?.missingImage) return false;
      if (filter === "modified" && !val?.modified) return false;
      if (approvalFilter !== "all" && row.sourceApprovalStatus !== approvalFilter) {
        return false;
      }
      if (!q) return true;
      const v = row.values;
      return (
        v.campaignName.toLowerCase().includes(q) ||
        v.notificationTitle.toLowerCase().includes(q) ||
        v.notificationMessage.toLowerCase().includes(q) ||
        v.targetUrl.toLowerCase().includes(q) ||
        v.remarks.toLowerCase().includes(q) ||
        (v.image.kind !== "none" && v.image.fileName.toLowerCase().includes(q))
      );
    });
  }, [rows, byRowId, filter, approvalFilter, search, selectedIds]);

  const visibleRowIdSet = useMemo(
    () => new Set(filteredRows.map((r) => r.rowId)),
    [filteredRows],
  );
  const hiddenSelectedCount = useMemo(() => {
    let count = 0;
    for (const id of selectedIds) {
      if (!visibleRowIdSet.has(id)) count += 1;
    }
    return count;
  }, [selectedIds, visibleRowIdSet]);

  const applyPatches = useCallback(
    (label: string, patches: RowValuePatch[]) => {
      if (patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.rowId, p.after]));
      const nextRows = rows.map((row) => {
        const delta = byId.get(row.rowId);
        return delta ? { ...row, values: { ...row.values, ...delta } } : row;
      });
      onChangeRows(nextRows);
      onChangeHistory(pushHistoryEntry(history, { label, patches }));
      onNotify?.(label);
    },
    [rows, history, onChangeRows, onChangeHistory, onNotify],
  );

  const handleUndo = useCallback(() => {
    const res = undoReviewHistory(rows, history);
    if (!res.label) return;
    onChangeRows(res.rows);
    onChangeHistory(res.history);
    onNotify?.(`Undid: ${res.label}`);
  }, [rows, history, onChangeRows, onChangeHistory, onNotify]);

  const handleRedo = useCallback(() => {
    const res = redoReviewHistory(rows, history);
    if (!res.label) return;
    onChangeRows(res.rows);
    onChangeHistory(res.history);
    onNotify?.(`Redid: ${res.label}`);
  }, [rows, history, onChangeRows, onChangeHistory, onNotify]);

  function startEdit(row: ReviewRow, field: EditableReviewField) {
    setActiveCell({ rowId: row.rowId, field });
    setEditingCell({ rowId: row.rowId, field });
    setDraftValue(String(row.values[field] ?? ""));
  }

  function commitEdit(moveNext?: { rowDelta: number; colDelta: number }) {
    if (!editingCell) return;
    const row = rows.find((r) => r.rowId === editingCell.rowId);
    if (row) {
      const patch = buildSingleRowPatch(row, { [editingCell.field]: draftValue });
      if (patch) {
        applyPatches(`Edit ${editingCell.field}`, [patch]);
      }
    }
    const prevCell = editingCell;
    setEditingCell(null);
    if (moveNext) {
      moveActiveCell(prevCell, moveNext.rowDelta, moveNext.colDelta);
    }
  }

  function moveActiveCell(from: ActiveCell, rowDelta: number, colDelta: number) {
    const rIdx = filteredRows.findIndex((r) => r.rowId === from.rowId);
    const cIdx = EDITABLE_FIELD_ORDER.indexOf(from.field);
    if (rIdx < 0 || cIdx < 0) return;
    let nextR = rIdx + rowDelta;
    let nextC = cIdx + colDelta;
    if (nextC >= EDITABLE_FIELD_ORDER.length) {
      nextC = 0;
      nextR += 1;
    } else if (nextC < 0) {
      nextC = EDITABLE_FIELD_ORDER.length - 1;
      nextR -= 1;
    }
    if (nextR < 0) nextR = 0;
    if (nextR >= filteredRows.length) nextR = filteredRows.length - 1;
    const targetRow = filteredRows[nextR];
    const targetField = EDITABLE_FIELD_ORDER[nextC];
    if (targetRow && targetField) {
      setActiveCell({ rowId: targetRow.rowId, field: targetField });
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    const inInput =
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT";

    const mod = e.ctrlKey || e.metaKey;
    if (mod && !inInput) {
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key.toLowerCase() === "a") {
        e.preventDefault();
        const eligible = filteredRows
          .filter((r) => byRowId.get(r.rowId)?.status !== "blocked")
          .map((r) => r.rowId);
        onChangeSelectedIds(new Set(eligible));
        return;
      }
      if (e.key.toLowerCase() === "c" && activeCell) {
        const row = rows.find((r) => r.rowId === activeCell.rowId);
        if (row) {
          void navigator.clipboard?.writeText(String(row.values[activeCell.field] ?? ""));
        }
        return;
      }
    }

    if (inInput || editingCell || !activeCell) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActiveCell(activeCell, 1, 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActiveCell(activeCell, -1, 0);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      moveActiveCell(activeCell, 0, 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      moveActiveCell(activeCell, 0, -1);
    } else if (e.key === "Tab") {
      e.preventDefault();
      moveActiveCell(activeCell, 0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows.find((r) => r.rowId === activeCell.rowId);
      if (row) startEdit(row, activeCell.field);
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      editingCell ||
      !activeCell
    ) {
      return;
    }
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const plan = planSpreadsheetPaste(
      text,
      filteredRows,
      activeCell.rowId,
      activeCell.field,
    );
    if (plan.patches.length === 0) return;
    if (plan.affectedRows > 1 || plan.overflowRows > 0) {
      setPendingPaste(plan);
    } else {
      applyPatches(`Paste ${plan.affectedCells} cell(s)`, plan.patches);
    }
  }

  // Persist non-sensitive column visibility preferences.
  useEffect(() => {
    saveColumnVisibilityPrefs(colVis);
  }, [colVis]);

  const selectableFilteredIds = useMemo(
    () =>
      filteredRows
        .filter((r) => (mode === "import" ? byRowId.get(r.rowId)?.status !== "blocked" : true))
        .map((r) => r.rowId),
    [filteredRows, byRowId, mode],
  );
  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedIds.has(id));

  const issuesRow = issuesRowId ? rows.find((r) => r.rowId === issuesRowId) ?? null : null;
  const issuesVal = issuesRowId ? byRowId.get(issuesRowId) ?? null : null;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      className="flex min-h-0 flex-1 flex-col gap-2.5 outline-none"
    >
      {/* Compact Header Metadata & Clickable Quick-Filter Summary Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-support text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          {headerMeta?.worksheet ? <span>Sheet: <strong className="text-foreground">{headerMeta.worksheet}</strong></span> : null}
          {headerMeta?.period ? <span>· <strong className="text-foreground">{headerMeta.period}</strong></span> : null}
          {headerMeta?.timezone ? <span>· <strong className="text-foreground">{headerMeta.timezone}</strong></span> : null}
          {websiteName ? <span>· <strong className="text-foreground">{websiteName}</strong></span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {([
            { id: "all" as const, label: "Total", value: summary.total, variant: "neutral" as const, always: true },
            { id: "ready" as const, label: "Import Ready", value: summary.ready, variant: "success" as const, always: true },
            { id: "warning" as const, label: "Warning", value: summary.warning, variant: "warning" as const, always: true },
            { id: "needs_review" as const, label: "Needs Review", value: summary.needsReview, variant: "warning" as const, always: true },
            { id: "blocked" as const, label: "Blocked", value: summary.blocked, variant: "error" as const, always: true },
            { id: "duplicate" as const, label: "Duplicate", value: summary.duplicate, variant: "neutral" as const, always: false },
            { id: "missing_image" as const, label: "Missing Image", value: summary.missingImage, variant: "neutral" as const, always: false },
            { id: "modified" as const, label: "Modified", value: summary.modified, variant: "info" as const, always: false },
          ]).filter((s) => s.always || s.value > 0).map((s) => {
            const active = filter === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter((prev) => (prev === s.id && s.id !== "all" ? "all" : s.id))}
                className={cn(
                  "rounded-control transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "ring-2 ring-ring" : "hover:opacity-90",
                )}
              >
                <Badge variant={s.variant} className="cursor-pointer gap-1 tabular-nums">
                  <span>{s.label}</span>
                  <span className="font-semibold">{s.value}</span>
                </Badge>
              </button>
            );
          })}
        </div>
      </div>

      {/* Compact Toolbar: Search, Filter, Undo/Redo, View/Columns, Reset All */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, message, URL, filename…"
            className="h-8 w-56 text-xs"
          />
          <NativeSelect
            aria-label="Filter campaigns"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
            className="h-8 w-36 text-xs"
          >
            <option value="all">All Campaigns</option>
            <option value="selected">Selected ({selectedIds.size})</option>
            <option value="ready">Import Ready</option>
            <option value="warning">Warning</option>
            <option value="needs_review">Needs Review</option>
            <option value="blocked">Blocked</option>
            <option value="duplicate">Duplicate</option>
            <option value="missing_image">Missing Images</option>
            <option value="modified">Modified</option>
          </NativeSelect>
          <NativeSelect
            aria-label="Filter approval"
            value={approvalFilter}
            onChange={(e) => setApprovalFilter(e.target.value)}
            className="h-8 w-32 text-xs"
          >
            <option value="all">All Approval</option>
            <option value="approved">Approved</option>
            <option value="pending">Pending</option>
            <option value="rejected">Rejected</option>
            <option value="missing">Missing</option>
          </NativeSelect>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={history.undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            <span>Undo</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={history.redoStack.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 className="size-3.5" aria-hidden="true" />
            <span>Redo</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="xs">
                <Columns3 className="size-3.5" aria-hidden="true" />
                <span>View</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <div className="border-b border-border px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Row Density
              </div>
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault();
                  setDensity("compact");
                }}
                className="justify-between text-xs"
              >
                <span>Compact</span>
                {density === "compact" ? <span className="text-[10px] font-semibold text-primary">Active</span> : null}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault();
                  setDensity("comfortable");
                }}
                className="justify-between text-xs"
              >
                <span>Comfortable</span>
                {density === "comfortable" ? <span className="text-[10px] font-semibold text-primary">Active</span> : null}
              </DropdownMenuItem>
              <div className="my-1 border-t border-border px-2 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Optional Columns
              </div>
              {OPTIONAL_COLUMN_DEFS.map((def) => (
                <DropdownMenuItem
                  key={def.id}
                  onSelect={(e) => {
                    e.preventDefault();
                    setColVis((prev) => ({ ...prev, [def.id]: !prev[def.id] }));
                  }}
                  className="gap-2 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={colVis[def.id]}
                    readOnly
                    className="size-3.5 accent-primary"
                  />
                  <span>{def.label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={summary.modified === 0}
            onClick={() => setConfirmResetAll(true)}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reset All</span>
          </Button>
        </div>
      </div>

      {/* Bulk Action Toolbar */}
      <BulkEditToolbar
        mode={mode}
        allRows={rows}
        orderedVisibleRows={filteredRows}
        selectedIds={selectedIds}
        hiddenSelectedCount={hiddenSelectedCount}
        defaultDeliveryTime={defaultDeliveryTime}
        onApplyPatches={applyPatches}
        onClearSelection={() => onChangeSelectedIds(new Set())}
      />

      {/* Editable Spreadsheet Grid */}
      <div className="min-h-0 flex-1 overflow-hidden rounded-panel border border-border bg-card">
        <TableViewport label="Editable campaign review grid" className="h-full max-h-full">
          <table className="w-full min-w-[1160px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20 border-b border-border bg-surface text-support font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="sticky left-0 z-30 w-9 bg-surface px-2.5 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all eligible visible rows"
                    checked={allFilteredSelected}
                    onChange={(e) => {
                      const next = new Set(selectedIds);
                      for (const id of selectableFilteredIds) {
                        if (e.target.checked) next.add(id);
                        else next.delete(id);
                      }
                      onChangeSelectedIds(next);
                    }}
                    className="size-3.5 accent-primary"
                  />
                </th>
                <th className="sticky left-9 z-30 w-10 bg-surface px-2 py-2">No.</th>
                {colVis.sourceRow ? <th className="w-12 px-2 py-2">Src</th> : null}
                <th className="w-24 px-1.5 py-1.5">Date</th>
                <th className="w-[74px] px-1.5 py-1.5">Time</th>
                {colVis.timezone ? <th className="w-24 px-2 py-1.5">TZ</th> : null}
                <th className={density === "comfortable" ? "w-[126px] px-2 py-1.5" : "w-[108px] px-1.5 py-1.5"}>Image</th>
                {colVis.imageReference ? <th className="w-32 px-2 py-1.5">Img Ref</th> : null}
                {colVis.imageFilename ? <th className="w-36 px-2 py-1.5">Img File</th> : null}
                {colVis.campaignName ? <th className="w-40 px-2 py-1.5">Campaign Name</th> : null}
                <th className="min-w-[230px] px-2 py-1.5">Notification Title</th>
                {colVis.titleChars ? <th className="w-12 px-1.5 py-1.5">T#</th> : null}
                <th className="min-w-[270px] px-2 py-1.5">Notification Message</th>
                {colVis.messageChars ? <th className="w-12 px-1.5 py-1.5">M#</th> : null}
                <th className="min-w-[130px] px-2 py-1.5">Destination</th>
                {colVis.remarks ? <th className="w-36 px-2 py-1.5">Remarks</th> : null}
                <th className="w-24 px-1.5 py-1.5">Approval</th>
                {colVis.matchConfidence ? <th className="w-16 px-1.5 py-1.5">Match</th> : null}
                {colVis.modificationStatus ? <th className="w-20 px-1.5 py-1.5">Edit</th> : null}
                <th className="w-28 px-1.5 py-1.5">Validation</th>
                <th className="w-16 px-1.5 py-1.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {filteredRows.map((row, idx) => {
                const v = row.values;
                const val = byRowId.get(row.rowId)!;
                const badge = statusBadge(val.status);
                const ap = approvalBadge(row.sourceApprovalStatus);
                const isSelected = selectedIds.has(row.rowId);

                const isEditing = (f: EditableReviewField) =>
                  editingCell?.rowId === row.rowId && editingCell.field === f;
                const isActive = (f: EditableReviewField) =>
                  activeCell?.rowId === row.rowId && activeCell.field === f;
                const isMod = (f: EditableReviewField) =>
                  val.modifiedFields.includes(f);

                const cellCls = (f: EditableReviewField) =>
                  cn(
                    "cursor-text px-2 py-1.5 align-middle",
                    isActive(f) && "ring-2 ring-inset ring-ring",
                    isMod(f) && "bg-status-info-surface/35",
                  );

                return (
                  <tr
                    key={row.rowId}
                    className={cn(
                      "transition-colors hover:bg-muted/30",
                      density === "comfortable" ? "h-[68px]" : "h-[50px]",
                      isSelected && "bg-status-info-surface/25",
                      v.excluded && "opacity-50",
                    )}
                  >
                    <td className="sticky left-0 z-10 bg-inherit px-2.5 py-1.5 align-middle">
                      <input
                        type="checkbox"
                        aria-label={`Select row ${idx + 1}`}
                        checked={isSelected}
                        onChange={() => {
                          const next = new Set(selectedIds);
                          if (next.has(row.rowId)) next.delete(row.rowId);
                          else next.add(row.rowId);
                          onChangeSelectedIds(next);
                        }}
                        className="size-3.5 accent-primary"
                      />
                    </td>
                    <td className="sticky left-9 z-10 bg-inherit px-2 py-1.5 align-middle tabular-nums text-muted-foreground">
                      {idx + 1}
                    </td>
                    {colVis.sourceRow ? (
                      <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                        {row.sourceRowNumber ?? "—"}
                      </td>
                    ) : null}

                    {/* DATE */}
                    <td
                      className={cellCls("plannedDate")}
                      onClick={() => setActiveCell({ rowId: row.rowId, field: "plannedDate" })}
                      onDoubleClick={() => startEdit(row, "plannedDate")}
                    >
                      {isEditing("plannedDate") ? (
                        <Input
                          autoFocus
                          type="date"
                          value={draftValue}
                          onChange={(e) => setDraftValue(e.target.value)}
                          onBlur={() => commitEdit()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); commitEdit({ rowDelta: 1, colDelta: 0 }); }
                            else if (e.key === "Escape") { e.preventDefault(); setEditingCell(null); }
                            else if (e.key === "Tab") { e.preventDefault(); commitEdit({ rowDelta: 0, colDelta: e.shiftKey ? -1 : 1 }); }
                          }}
                          className="h-8 text-xs"
                        />
                      ) : (
                        <span className="whitespace-nowrap tabular-nums">
                          {v.plannedDate ? formatPlannedDateLabel(v.plannedDate) : "Invalid"}
                        </span>
                      )}
                    </td>

                    {/* TIME */}
                    <td
                      className={cellCls("plannedTime")}
                      onClick={() => setActiveCell({ rowId: row.rowId, field: "plannedTime" })}
                      onDoubleClick={() => startEdit(row, "plannedTime")}
                    >
                      {isEditing("plannedTime") ? (
                        <Input
                          autoFocus
                          type="time"
                          value={draftValue}
                          onChange={(e) => setDraftValue(e.target.value)}
                          onBlur={() => commitEdit()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); commitEdit({ rowDelta: 1, colDelta: 0 }); }
                            else if (e.key === "Escape") { e.preventDefault(); setEditingCell(null); }
                            else if (e.key === "Tab") { e.preventDefault(); commitEdit({ rowDelta: 0, colDelta: e.shiftKey ? -1 : 1 }); }
                          }}
                          className="h-8 text-xs"
                        />
                      ) : (
                        <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                          {v.plannedTime || "—"} {timezoneShortLabel(v.timezone)}
                        </span>
                      )}
                    </td>

                    {colVis.timezone ? (
                      <td className="whitespace-nowrap px-2 py-1.5 text-support text-muted-foreground">
                        {v.timezone}
                      </td>
                    ) : null}

                    {/* IMAGE */}
                    <td className="px-2 py-1.5 align-middle">
                      <div className="flex items-center gap-1">
                        {v.image.kind !== "none" ? (
                          <>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImageTarget({
                                previewUrl: v.image.kind !== "none" ? v.image.previewUrl : "",
                                fileName: v.image.kind !== "none" ? v.image.fileName : "",
                                width: v.image.kind !== "none" ? v.image.width : 0,
                                height: v.image.kind !== "none" ? v.image.height : 0,
                                sizeBytes: v.image.kind !== "none" ? v.image.sizeBytes : 0,
                              })
                            }
                            aria-label="Preview campaign image"
                            className={cn(
                              "block shrink-0 overflow-hidden rounded-compact border border-border bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              density === "comfortable" ? "h-10 w-16" : "h-8 w-12",
                            )}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={v.image.previewUrl}
                              alt={v.image.fileName}
                              loading="lazy"
                              className="size-full object-contain"
                            />
                          </button>
                          <div className="flex items-center gap-0.5">
                            {hasImagePicker || onRequestChangeImage ? (
                              <button
                                type="button"
                                onClick={() => openImageChooser(row.rowId)}
                                aria-label="Change image"
                                title="Change image"
                                className="inline-flex size-6 items-center justify-center rounded-compact border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <ImagePlus className="size-3.5" aria-hidden="true" />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => {
                                const patch = buildSingleRowPatch(row, { image: { kind: "none" } });
                                if (patch) applyPatches("Remove image", [patch]);
                                onImageAssigned?.(row.rowId, null, false);
                              }}
                              aria-label="Remove image"
                              title="Remove image"
                              className="inline-flex size-6 items-center justify-center rounded-compact border border-border bg-card text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <X className="size-3.5" aria-hidden="true" />
                            </button>
                          </div>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={!hasImagePicker && !onRequestChangeImage}
                            onClick={() => openImageChooser(row.rowId)}
                            className={cn(
                              "flex shrink-0 items-center justify-center rounded-compact border border-dashed border-border bg-muted/30 text-muted-foreground hover:bg-muted/50 disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              density === "comfortable" ? "h-10 w-16" : "h-8 w-12",
                            )}
                            title={hasImagePicker || onRequestChangeImage ? "Assign image" : "No image"}
                          >
                            <ImageIcon className="size-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>

                    {colVis.imageReference ? (
                      <td className="max-w-[140px] truncate px-2 py-1.5 text-support text-muted-foreground" title={row.imageReference?.raw ?? ""}>
                        {row.imageReference?.label || row.imageReference?.filename || "—"}
                      </td>
                    ) : null}

                    {colVis.imageFilename ? (
                      <td className="max-w-[150px] truncate px-2 py-1.5 text-support text-muted-foreground">
                        {v.image.kind !== "none" ? v.image.fileName : "—"}
                      </td>
                    ) : null}

                    {colVis.campaignName ? (
                      <td
                        className={cellCls("campaignName")}
                        onClick={() => setActiveCell({ rowId: row.rowId, field: "campaignName" })}
                        onDoubleClick={() => startEdit(row, "campaignName")}
                      >
                        {isEditing("campaignName") ? (
                          <Input
                            autoFocus
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            onBlur={() => commitEdit()}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitEdit({ rowDelta: 1, colDelta: 0 }); }
                              else if (e.key === "Escape") { e.preventDefault(); setEditingCell(null); }
                            }}
                            className="h-8 text-xs"
                          />
                        ) : (
                          <span className="block max-w-[160px] truncate">{v.campaignName}</span>
                        )}
                      </td>
                    ) : null}

                    {/* NOTIFICATION TITLE */}
                    <td
                      className={cellCls("notificationTitle")}
                      onClick={() => setActiveCell({ rowId: row.rowId, field: "notificationTitle" })}
                      onDoubleClick={() => startEdit(row, "notificationTitle")}
                    >
                      {isEditing("notificationTitle") ? (
                        <div className="space-y-0.5">
                          <Input
                            autoFocus
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            onBlur={() => commitEdit()}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitEdit({ rowDelta: 1, colDelta: 0 }); }
                              else if (e.key === "Escape") { e.preventDefault(); setEditingCell(null); }
                              else if (e.key === "Tab") { e.preventDefault(); commitEdit({ rowDelta: 0, colDelta: e.shiftKey ? -1 : 1 }); }
                            }}
                            className="h-8 text-xs"
                          />
                          <p
                            className={cn(
                              "text-[10px] tabular-nums",
                              draftValue.length > PROVIDER_TITLE_MAX
                                ? "text-status-danger-foreground"
                                : draftValue.length > SUZUKI_EDITORIAL_TITLE_MAX
                                  ? "text-status-warning-foreground"
                                  : "text-muted-foreground",
                            )}
                          >
                            {draftValue.length}/{PROVIDER_TITLE_MAX}
                          </p>
                        </div>
                      ) : (
                        <span
                          className="line-clamp-2 max-w-[260px] whitespace-pre-wrap break-words font-medium leading-snug text-foreground"
                          title={v.notificationTitle}
                        >
                          {v.notificationTitle || <em className="text-muted-foreground">Empty</em>}
                        </span>
                      )}
                    </td>

                    {colVis.titleChars ? (
                      <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                        {v.notificationTitle.length}
                      </td>
                    ) : null}

                    {/* NOTIFICATION MESSAGE */}
                    <td
                      className={cellCls("notificationMessage")}
                      onClick={() => setActiveCell({ rowId: row.rowId, field: "notificationMessage" })}
                      onDoubleClick={() => startEdit(row, "notificationMessage")}
                    >
                      {isEditing("notificationMessage") ? (
                        <div className="space-y-0.5">
                          <Textarea
                            autoFocus
                            rows={2}
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            onBlur={() => commitEdit()}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") { e.preventDefault(); setEditingCell(null); }
                              else if (e.key === "Tab") { e.preventDefault(); commitEdit({ rowDelta: 0, colDelta: e.shiftKey ? -1 : 1 }); }
                            }}
                            className="min-h-14 text-xs"
                          />
                          <p
                            className={cn(
                              "text-[10px] tabular-nums",
                              draftValue.length > PROVIDER_MESSAGE_MAX
                                ? "text-status-danger-foreground"
                                : draftValue.length > SUZUKI_EDITORIAL_MESSAGE_MAX
                                  ? "text-status-warning-foreground"
                                  : "text-muted-foreground",
                            )}
                          >
                            {draftValue.length}/{PROVIDER_MESSAGE_MAX}
                          </p>
                        </div>
                      ) : (
                        <span
                          className="line-clamp-2 max-w-[300px] whitespace-pre-wrap break-words leading-snug text-muted-foreground"
                          title={v.notificationMessage}
                        >
                          {v.notificationMessage || <em className="text-muted-foreground">Empty</em>}
                        </span>
                      )}
                    </td>

                    {colVis.messageChars ? (
                      <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                        {v.notificationMessage.length}
                      </td>
                    ) : null}

                    {/* DESTINATION URL */}
                    <td
                      className={cellCls("targetUrl")}
                      onClick={() => setActiveCell({ rowId: row.rowId, field: "targetUrl" })}
                      onDoubleClick={() => startEdit(row, "targetUrl")}
                    >
                      {isEditing("targetUrl") ? (
                        <Input
                          autoFocus
                          value={draftValue}
                          onChange={(e) => setDraftValue(e.target.value)}
                          onBlur={() => commitEdit()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); commitEdit({ rowDelta: 1, colDelta: 0 }); }
                            else if (e.key === "Escape") { e.preventDefault(); setEditingCell(null); }
                            else if (e.key === "Tab") { e.preventDefault(); commitEdit({ rowDelta: 0, colDelta: e.shiftKey ? -1 : 1 }); }
                          }}
                          className="h-8 text-xs"
                        />
                      ) : (
                        <div className="flex max-w-[180px] items-center gap-1">
                          <span className="truncate text-link" title={v.targetUrl}>
                            {v.targetUrl ? shortDomain(v.targetUrl) : "—"}
                          </span>
                          {v.targetUrl ? (
                            <a
                              href={v.targetUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              onClick={(e) => e.stopPropagation()}
                              aria-label="Open destination URL"
                              className="shrink-0 text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          ) : null}
                        </div>
                      )}
                    </td>

                    {colVis.remarks ? (
                      <td
                        className={cellCls("remarks")}
                        onClick={() => setActiveCell({ rowId: row.rowId, field: "remarks" })}
                        onDoubleClick={() => startEdit(row, "remarks")}
                      >
                        {isEditing("remarks") ? (
                          <Input
                            autoFocus
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                            onBlur={() => commitEdit()}
                            className="h-8 text-xs"
                          />
                        ) : (
                          <span className="block max-w-[140px] truncate text-muted-foreground">
                            {v.remarks || "—"}
                          </span>
                        )}
                      </td>
                    ) : null}

                    {/* APPROVAL (Read-only provenance) */}
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <div className="flex flex-col items-start gap-0.5">
                        <Badge variant={ap.variant}>{ap.label}</Badge>
                        {val.modifiedAfterApproval ? (
                          <span className="text-[9px] font-medium text-status-warning-foreground">
                            Modified After Approval
                          </span>
                        ) : null}
                      </div>
                    </td>

                    {colVis.matchConfidence ? (
                      <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-support text-muted-foreground">
                        {v.image.kind !== "none" && v.image.matchScore
                          ? `${v.image.matchScore}`
                          : "—"}
                      </td>
                    ) : null}

                    {colVis.modificationStatus ? (
                      <td className="whitespace-nowrap px-2 py-1.5 text-support">
                        {val.modified ? (
                          <Badge variant="info">Modified</Badge>
                        ) : (
                          <span className="text-muted-foreground">Unchanged</span>
                        )}
                      </td>
                    ) : null}

                    {/* VALIDATION */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <button
                        type="button"
                        onClick={() => setIssuesRowId(row.rowId)}
                        title={
                          val.issues.length > 0
                            ? val.issues.map((i) => i.message).join(" • ")
                            : badge.title
                        }
                        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-control"
                      >
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </button>
                    </td>

                    {/* ACTIONS */}
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          title="Preview notification"
                          onClick={() => setPreviewIndex(idx)}
                        >
                          <Eye className="size-3.5" aria-hidden="true" />
                        </Button>
                        {val.modified ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            title="Reset row to original"
                            onClick={() =>
                              applyPatches(
                                "Reset row",
                                computeResetRowsPatches(rows, new Set([row.rowId])),
                              )
                            }
                          >
                            <RotateCcw className="size-3.5" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableViewport>
      </div>

      {/* Validation Details Dialog */}
      <Dialog
        open={issuesRow !== null}
        onOpenChange={(open) => {
          if (!open) setIssuesRowId(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Validation Details</DialogTitle>
            <DialogDescription className="truncate text-xs">
              {issuesRow?.values.notificationTitle || issuesRow?.values.campaignName}
            </DialogDescription>
          </DialogHeader>
          {issuesVal && issuesVal.issues.length > 0 ? (
            <ul className="space-y-1.5 text-xs">
              {issuesVal.issues.map((issue, i) => (
                <li
                  key={i}
                  className="flex items-start justify-between gap-2 rounded-control border border-border px-2.5 py-2"
                >
                  <span>{issue.message}</span>
                  <Badge
                    variant={
                      issue.severity === "blocked"
                        ? "error"
                        : issue.severity === "duplicate"
                          ? "neutral"
                          : "warning"
                    }
                    className="shrink-0 text-[10px]"
                  >
                    {issue.category}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              All draft, approval, and scheduling checks passed.
            </p>
          )}
          <DialogFooter>
            <Button size="xs" onClick={() => setIssuesRowId(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Multi-Row Paste Confirmation Dialog */}
      <Dialog
        open={pendingPaste !== null}
        onOpenChange={(open) => {
          if (!open) setPendingPaste(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm Spreadsheet Paste</DialogTitle>
            <DialogDescription className="text-xs">
              Paste will update {pendingPaste?.affectedCells ?? 0} cell(s) across{" "}
              {pendingPaste?.affectedRows ?? 0} row(s).
              {pendingPaste && pendingPaste.overflowRows > 0
                ? ` ${pendingPaste.overflowRows} extra row(s) exceed the grid and will be ignored.`
                : ""}{" "}
              You can undo this paste in one step (Ctrl+Z).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setPendingPaste(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              onClick={() => {
                if (pendingPaste) {
                  applyPatches(
                    `Paste ${pendingPaste.affectedCells} cell(s)`,
                    pendingPaste.patches,
                  );
                }
                setPendingPaste(null);
              }}
            >
              Apply Paste
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset All Confirmation */}
      <Dialog open={confirmResetAll} onOpenChange={setConfirmResetAll}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset all edits?</DialogTitle>
            <DialogDescription className="text-xs">
              All {summary.modified} modified campaign(s) will revert to their original values. You can still Undo afterwards.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setConfirmResetAll(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="xs"
              onClick={() => {
                applyPatches("Reset all rows", computeResetRowsPatches(rows));
                setConfirmResetAll(false);
              }}
            >
              Reset All
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Campaign Preview Dialog with Previous/Next */}
      <ReviewPreviewDialog
        open={previewIndex !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewIndex(null);
        }}
        rows={filteredRows}
        activeIndex={previewIndex ?? 0}
        onChangeIndex={setPreviewIndex}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
      />

      {/* Image Preview Dialog */}
      <CampaignImagePreviewDialog
        image={previewImageTarget}
        open={previewImageTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewImageTarget(null);
        }}
      />

      {/* Shared Image Picker Dialog */}
      {hasImagePicker ? (
        <ImagePickerDialog
          open={pickerRow !== null}
          onOpenChange={(open) => {
            if (!open) setPickerRowId(null);
          }}
          subtitle={pickerRow ? pickerRow.values.notificationTitle || pickerRow.values.campaignName : null}
          options={imageOptions ?? []}
          currentImageId={pickerCurrentImageId}
          assignedCountByImage={assignedCountByImage}
          suggestionsByImage={pickerRow ? imageSuggestionsByRowId?.get(pickerRow.rowId) : undefined}
          onSelect={(imageId, allowSharedReuse) => {
            if (!pickerRow) return;
            const chosen = imageOptions?.find((o) => o.id === imageId);
            if (!chosen) return;
            const nextImg =
              mode === "import"
                ? {
                    kind: "temp" as const,
                    tempImageId: chosen.id,
                    previewUrl: chosen.previewUrl,
                    fileName: chosen.fileName,
                    width: chosen.width,
                    height: chosen.height,
                    sizeBytes: chosen.sizeBytes,
                    matchStatus: "manual" as const,
                  }
                : {
                    kind: "asset" as const,
                    assetId: chosen.id,
                    previewUrl: chosen.previewUrl,
                    fileName: chosen.fileName,
                    width: chosen.width,
                    height: chosen.height,
                    sizeBytes: chosen.sizeBytes,
                    matchStatus: "manual" as const,
                  };
            const patch = buildSingleRowPatch(pickerRow, { image: nextImg });
            if (patch) applyPatches("Change image", [patch]);
            onImageAssigned?.(pickerRow.rowId, chosen.id, allowSharedReuse);
          }}
          onRemove={() => {
            if (!pickerRow) return;
            const patch = buildSingleRowPatch(pickerRow, { image: { kind: "none" } });
            if (patch) applyPatches("Remove image", [patch]);
            onImageAssigned?.(pickerRow.rowId, null, false);
          }}
        />
      ) : null}
    </div>
  );
}
