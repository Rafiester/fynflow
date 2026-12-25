"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpDown,
  CalendarRange,
  ChevronDown,
  Trash2,
  ChevronRight,
  Eye,
  FileSpreadsheet,
  GripVertical,
  Loader2,
  Lock,
  NotebookPen,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Unlock, Upload,
  X,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { canEditMasterData, canEditTimeline } from "@/lib/auth/permissions";
import {
  buildTimelineIndex,
  makeCellKey,
} from "@/lib/calculations/timeline";
import { computeProjectWorkloadSummary } from "@/lib/calculations/project-workload";
import { getMonthsInRange, MAX_TIMELINE_MONTHS, pad2 } from "@/lib/utils/date";
import {activityHierarchy,orderProjects} from "@/features/excel/timeline-hierarchy";
import { getActivityRowNotesPlainText } from "@/features/excel/timeline-comment-formatter";
import { sanitizeRichTextHtml } from "@/lib/utils/sanitize-html";
import {
  DEFAULT_ACTIVITY_STATUSES,
  deriveStatusPalette,
} from "@/lib/utils/status-colors";
import {
  NO_COLOR_OVERRIDE,
  resolveTimelineDisplayColor,
} from "@/lib/utils/timeline-colors";
import {
  createClickDisambiguator,
  resolveEffectivePopupMode,
  type TimelineCellPopupState,
  type TimelinePopupMode,
} from "@/lib/utils/timeline-cell-interaction";
import type { PopoverAnchorRect } from "@/components/timeline/compact-cell-popover";
import { cn } from "@/lib/utils/cn";
import type {
  ActivityGroup,
  ActivityStatusMaster,
  Project,
  TimelineCell,
  TimelineRow,
  WeekBucketNumber,
} from "@/types/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
const CompactCellPopover = dynamic(
  () => import("./compact-cell-popover").then((m) => m.CompactCellPopover),
  { ssr: false }
);
const ActivityDeletionDialog = dynamic(
  () => import("./activity-deletion-dialog").then((m) => m.ActivityDeletionDialog),
  { ssr: false }
);
import {
  createEmptyDeletionSelection,
  getGroupCheckboxState,
  getProjectCheckboxState,
  hierarchicalDeletionImpact,
  type TimelineDeletionSelectionSets,
  toggleActivityDeletion,
  toggleGroupDeletion,
  toggleProjectDeletion,
  toSelectionPayload,
} from "@/features/timeline/activity-deletion";
import { AddRowDialog } from "@/components/timeline/timeline-dialogs";

const ExcelImportDialog = dynamic(() => import("./excel-import-dialog"), { ssr:false });

const TimelineCellDialog = dynamic(
  () => import("@/components/timeline/rich-text-comment-dialog"),
  { ssr: false }
);

const ActivityNotesDialog = dynamic(
  () => import("@/components/timeline/activity-notes-dialog"),
  { ssr: false }
);

interface ContextMenuState {
  x: number;
  y: number;
  cell: TimelineCell;
}

const MONTH_OPTIONS = [
  { value: 1, label: "Jan" },
  { value: 2, label: "Feb" },
  { value: 3, label: "Mar" },
  { value: 4, label: "Apr" },
  { value: 5, label: "May" },
  { value: 6, label: "Jun" },
  { value: 7, label: "Jul" },
  { value: 8, label: "Aug" },
  { value: 9, label: "Sep" },
  { value: 10, label: "Oct" },
  { value: 11, label: "Nov" },
  { value: 12, label: "Dec" },
];

const YEAR_OPTIONS = [2025, 2026, 2027, 2028];
const WEEKS: WeekBucketNumber[] = [1, 2, 3, 4];

const weeklyCellToneClasses = {
  info: "bg-status-info-surface text-status-info-foreground data-[high-contrast]:bg-status-info-hover",
  discovery: "bg-status-discovery-surface text-status-discovery-foreground data-[high-contrast]:bg-status-discovery-hover",
  success: "bg-status-success-surface text-status-success-foreground data-[high-contrast]:bg-status-success-hover",
  warning: "bg-status-warning-surface text-status-warning-foreground data-[high-contrast]:bg-status-warning-hover",
} as const;

function getWeeklyStatusTone(status?: string): keyof typeof weeklyCellToneClasses {
  switch (status?.trim().toLowerCase().replace(/\s+/g, " ")) {
    case "staging":
    case "review":
    case "in review":
      return "discovery";
    case "live":
    case "done":
      return "success";
    case "pending":
      return "warning";
    default:
      return "info";
  }
}

interface TimelineCellButtonProps {
  cell: TimelineCell;
  rowName: string;
  statusTone: keyof typeof weeklyCellToneClasses;
  isSelected: boolean;
  canEdit: boolean;
  suppressTooltipRef: React.RefObject<boolean>;
  disabled?: boolean;
  showCommentDot: boolean;
  highContrast: boolean;
  compact: boolean;
  onSelect: (cell: TimelineCell, event: React.MouseEvent<HTMLButtonElement>) => void;
  onDoubleClickCell: (cell: TimelineCell) => void;
  onKeyEditCell: (cell: TimelineCell) => void;
  onContextMenu: (e: React.MouseEvent, cell: TimelineCell) => void;
}

function TriStateCheckbox({
  checked,
  indeterminate,
  ariaLabel,
  onChange,
  className,
}: {
  checked: boolean;
  indeterminate?: boolean;
  ariaLabel: string;
  onChange: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = Boolean(indeterminate) && !checked;
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      aria-label={ariaLabel}
      onChange={onChange}
      className={cn(
        "size-3.5 shrink-0 rounded cursor-pointer accent-error",
        className
      )}
    />
  );
}

function getDisplayProjectName(project: Project): string {
  const prefix = `${project.code} — `;
  return project.name.startsWith(prefix)
    ? project.name.slice(prefix.length)
    : project.name;
}

function ActivityNameLabel({ name }: { name: string }) {
  const textRef = React.useRef<HTMLSpanElement | null>(null);
  const [truncated, setTruncated] = useState(false);

  const checkTruncation = useCallback(() => {
    const el = textRef.current;
    if (!el) return;
    setTruncated(el.scrollWidth > el.clientWidth);
  }, []);

  return (
    <Tooltip open={truncated ? undefined : false}>
      <TooltipTrigger asChild>
        <span
          ref={textRef}
          onMouseEnter={checkTruncation}
          onFocus={checkTruncation}
          className="block truncate text-[13px] font-normal text-foreground"
        >
          {name}
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        align="start"
        className="max-w-xs break-words text-xs"
      >
        {name}
      </TooltipContent>
    </Tooltip>
  );
}

const TimelineCellButton = React.memo(function TimelineCellButton({
  cell,
  rowName,
  statusTone,
  isSelected,
  canEdit,
  suppressTooltipRef,
  disabled = false,
  showCommentDot,
  highContrast,
  compact,
  onSelect,
  onDoubleClickCell,
  onKeyEditCell,
  onContextMenu,
}: TimelineCellButtonProps) {
  const needsRichTooltip =
    cell.hasComment || cell.hasDetails || cell.isLocked || cell.sources.includes("klaarin");
  const [tooltipArmed, setTooltipArmed] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  const scheduleTooltipArm = useCallback(() => {
    if (!needsRichTooltip || tooltipArmed || disabled || isSelected || suppressTooltipRef.current) {
      return;
    }
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      if (!disabled && !suppressTooltipRef.current) {
        setTooltipArmed(true);
        setTooltipOpen(true);
      }
    }, 140);
  }, [clearHoverTimer, disabled, isSelected, needsRichTooltip, suppressTooltipRef, tooltipArmed]);

  const imported = cell.entries.find((entry) => entry.excel)?.excel;
  const explicitNoColor = cell.cellColor === NO_COLOR_OVERRIDE;
  const displaySwatch = explicitNoColor
    ? null
    : resolveTimelineDisplayColor(cell.cellColor ?? imported?.fill ?? null);
  const hasSemanticFallback =
    !explicitNoColor &&
    !displaySwatch &&
    (cell.finalCount > 0 || cell.entries.length > 0 || cell.linkedTasks.length > 0);
  const hasBackground = Boolean(displaySwatch) || hasSemanticFallback;
  const cellClassName = cn(
    "min-w-[54px] border-b border-r p-0 text-center align-middle",
    hasBackground ? "border-border-strong" : "border-border",
    cell.week === 4 && "border-r-text-secondary/60",
    displaySwatch
      ? "bg-[var(--cell-bg)] dark:bg-[var(--cell-dark-bg)] text-foreground"
      : hasSemanticFallback
        ? weeklyCellToneClasses[statusTone]
        : "bg-surface text-foreground",
  );
  const cellStyle = displaySwatch
    ? ({
        "--cell-bg": displaySwatch.lightBg,
        "--cell-dark-bg": displaySwatch.darkBg,
      } as React.CSSProperties)
    : undefined;
  const buttonEl = (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        clearHoverTimer();
        setTooltipOpen(false);
        if (!disabled) onSelect(cell, e);
      }}
      onDoubleClick={() => {
        clearHoverTimer();
        setTooltipOpen(false);
        if (!disabled) onDoubleClickCell(cell);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "F2" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          clearHoverTimer();
          setTooltipOpen(false);
          onKeyEditCell(cell);
        }
      }}
      onContextMenu={(e) => {
        clearHoverTimer();
        setTooltipOpen(false);
        if (!disabled) onContextMenu(e, cell);
      }}
      onPointerEnter={!tooltipArmed && needsRichTooltip ? scheduleTooltipArm : undefined}
      onPointerLeave={!tooltipArmed && needsRichTooltip ? clearHoverTimer : undefined}
      onFocus={!tooltipArmed && needsRichTooltip ? () => {
        if (!disabled && !isSelected && !suppressTooltipRef.current) {
          setTooltipArmed(true);
          setTooltipOpen(true);
        }
      } : undefined}
      onBlur={clearHoverTimer}
      title={cell.manualComment || cell.generatedComments.join("\n") || cell.dateRangeLabel}
      aria-label={`${cell.dateRangeLabel}: ${cell.finalCount} ${cell.finalCount === 1 ? "activity" : "activities"}${
        displaySwatch ? ` (${displaySwatch.label})` : ""
      }${cell.hasComment ? " (has comment)" : ""}${cell.isLocked ? " (locked)" : ""}`}
      aria-haspopup="dialog"
      aria-expanded={isSelected}
      className={cn(
        "relative flex w-full select-none items-center justify-center text-xs",
        "focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-solid focus-visible:outline-ring",
        disabled ? "cursor-default" : "cursor-pointer",
        !disabled &&
          !isSelected &&
          "hover:inset-ring-1 hover:inset-ring-border-strong active:inset-ring-2",
        compact ? "h-7" : "h-8",
        isSelected && "z-10 inset-ring-2 inset-ring-foreground",
      )}
    >
      {/* Excel-style top-right comment indicator triangle */}
      {showCommentDot && cell.hasComment ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[7px] border-t-[7px] border-l-transparent border-t-[#DC2626] dark:border-t-[#F87171]"
        />
      ) : null}

      {/* Top-left lock indicator */}
      {cell.isLocked ? (
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute left-0.5 top-0.5 h-2.5 w-2.5 text-foreground/65"
        />
      ) : null}
    </button>
  );

  if (!needsRichTooltip || !tooltipArmed) {
    return (
      <td className={cellClassName} style={cellStyle} data-high-contrast={highContrast || undefined}>
        {buttonEl}
      </td>
    );
  }
  const historicalEntries = cell.entries.filter((e) => e.source === "excel" && !e.excel);
  const manualEntries = cell.entries.filter((e) => e.source === "manual");

  return (
    <td className={cellClassName} style={cellStyle} data-high-contrast={highContrast || undefined}>
      <Tooltip
        open={isSelected || disabled ? false : tooltipOpen}
        onOpenChange={(next) => {
          if (!next || (!suppressTooltipRef.current && !isSelected && !disabled)) {
            setTooltipOpen(next);
          }
        }}
      >
        <TooltipTrigger asChild>{buttonEl}</TooltipTrigger>
        <TooltipContent
          side="top"
          className="w-[410px] max-w-[calc(100vw-2rem)] rounded-[10px] border border-border bg-surface p-0 text-left text-foreground shadow-md transition-opacity duration-150"
        >
          {/* Popover Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-foreground">
                {rowName}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums-mono">
                {cell.dateRangeLabel}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <span className="inline-flex items-center rounded border border-border bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums-mono text-foreground">
                {cell.finalCount}{" "}
                {cell.finalCount === 1 ? "activity" : "activities"}
              </span>
              {cell.hasManualOverride ? (
                <div className="mt-0.5 text-[10px] text-warning tabular-nums-mono">
                  Override (src {cell.baseCount})
                </div>
              ) : null}
            </div>
          </div>

          {/* Scrollable Content */}
          <div
            data-lenis-prevent
            className="max-h-[240px] overflow-y-auto px-3.5 py-2.5 space-y-2.5 text-xs"
          >
            {cell.hasCommentOverride && cell.commentHtml ? (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-warning">
                  Edited Reporting Comment
                </div>
                <div
                  className="tiptap-preview text-xs leading-relaxed text-foreground break-words"
                  dangerouslySetInnerHTML={{
                    __html: sanitizeRichTextHtml(cell.commentHtml),
                  }}
                />
              </div>
            ) : cell.manualComment ? (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Manual Comment
                </div>
                <p className="text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words">
                  {cell.manualComment}
                </p>
              </div>
            ) : null}

            {cell.generatedComments.length > 0 ? (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Source comments ({cell.generatedComments.length})
                </div>
                <ol className="space-y-1 text-[11px] leading-snug text-foreground">
                  {cell.generatedComments.map((line, index) => (
                    <li key={index} className="whitespace-pre-wrap break-words">
                      {line}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            {historicalEntries.length > 0 ? (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Historical Excel Notes
                </div>
                <ul className="space-y-1 text-[11px] leading-snug text-muted-foreground">
                  {historicalEntries.map((e) => (
                    <li key={e.id} className="break-words">
                      <span className="font-medium text-foreground">
                        {e.title}
                      </span>
                      {e.notes ? ` — ${e.notes}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {manualEntries.length > 0 ? (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Manual Activities
                </div>
                <ul className="space-y-1 text-[11px] leading-snug text-foreground">
                  {manualEntries.map((e) => (
                    <li key={e.id} className="break-words">
                      • {e.title}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {!cell.hasDetails && cell.finalCount === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                No recorded activities or comments for this weekly bucket.
              </p>
            ) : null}
          </div>

          {/* Subtle Footer */}
          <div className="border-t border-border bg-muted/35 px-3.5 py-1.5 text-[10px] text-muted-foreground">
            {canEdit ? "Click to view details · Double-click to edit" : "Click to view details"}
          </div>
        </TooltipContent>
      </Tooltip>
    </td>
  );
});

const STATUS_COL_WIDTH = 136;
const NOTES_COL_WIDTH = 68;

function getStatusTriggerStyle(
  status: ActivityStatusMaster | null
): React.CSSProperties | undefined {
  if (!status) return undefined;
  const palette = deriveStatusPalette(status.colorHex);
  return {
    "--status-bg": palette.lightBg,
    "--status-border": palette.lightBorder,
    "--status-text": palette.lightText,
    "--status-dark-bg": palette.darkBg,
    "--status-dark-border": palette.darkBorder,
    "--status-dark-text": palette.darkText,
  } as React.CSSProperties;
}

export function MasterTimelineView() {
  const searchParams = useSearchParams();
  const urlProjectId = searchParams.get("project");
  const { effectiveRole, supabaseConfigured } = useAuthSession();
  const canEdit = canEditTimeline(effectiveRole);
  const canImport = supabaseConfigured ? canEditMasterData(effectiveRole) : canEdit;
  const timelineScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scrollArea = timelineScrollRef.current;
    const table = scrollArea?.querySelector("table");
    const measure = scrollArea?.parentElement?.querySelector<HTMLElement>(
      ".timeline-scrollbar-measure",
    );
    if (!scrollArea || !table || !measure) return;

    const observer = new ResizeObserver(() => {
      const overlay = measure.offsetWidth === measure.clientWidth;
      const needsRightSpace = overlay && table.offsetHeight > scrollArea.clientHeight;
      const needsBottomSpace = overlay && table.offsetWidth > scrollArea.clientWidth;
      scrollArea.toggleAttribute("data-overlay-scrollbars", overlay);
      // Overlay scrollbars occupy no native gutter. Give the table room at
      // the end of each overflowing axis so its last cells can clear the bar.
      scrollArea.toggleAttribute("data-overlay-scrollbar-y", needsRightSpace);
      scrollArea.toggleAttribute("data-overlay-scrollbar-x", needsBottomSpace);
    });
    observer.observe(scrollArea);
    observer.observe(table);
    observer.observe(measure);
    return () => observer.disconnect();
  }, []);

  const {
    dataset,
    addTimelineRow,
    updateTimelineRowStatus,
    reorderTimelineRows,
    deleteTimelineHierarchy,
    upsertManualOverride,
    saveTimelineCellColors,
    resetManualOverride,
  } = useReportingStore();

  const { settings } = dataset;
  const [importOpen,setImportOpen] = useState(false);
  const [collapsedGroups,setCollapsedGroups] = useState(new Set<string>());
  const [animatedProjects, setAnimatedProjects] = useState<Set<string>>(
    () => new Set()
  );
  const [animatedGroups, setAnimatedGroups] = useState<Set<string>>(
    () => new Set()
  );
  const rowGroups = useMemo(() => new Map(dataset.timelineRows.map(r => [r.id,r.groupId ?? null])),[dataset.timelineRows]);
  const yearOptions = useMemo(() => Array.from(new Set([...YEAR_OPTIONS,...dataset.timelineEntries.map(e => e.year),...dataset.importBatches.flatMap(b => b.details ? [Number(b.details.start.slice(0,4)),Number(b.details.end.slice(0,4))] : [])])).sort((a,b)=>a-b),[dataset.timelineEntries,dataset.importBatches]);

  // Period & View Mode controls (Weekly & Monthly)
  const [viewMode, setViewMode] = useState<"weekly" | "monthly">(
    settings.general.defaultTimelineView === "monthly" ? "monthly" : "weekly"
  );
  const [startYear, setStartYear] = useState<number>(
    settings.general.defaultStartYear
  );
  const [startMonth, setStartMonth] = useState<number>(
    settings.general.defaultStartMonth
  );
  const [endYear, setEndYear] = useState<number>(settings.general.defaultEndYear);
  const [endMonth, setEndMonth] = useState<number>(
    settings.general.defaultEndMonth
  );

  // Filters
  const [userProjectFilter, setUserProjectFilter] = useState<string | null>(
    null
  );
  const projectFilter = userProjectFilter ?? urlProjectId ?? "all";
  const setProjectFilter = setUserProjectFilter;
  const [activitySearch, setActivitySearch] = useState<string>("");

  // Expand / collapse project groups
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(
    () =>
      settings.timeline.defaultExpanded
        ? new Set()
        : new Set(dataset.projects.map((p) => p.id))
  );

  // Interactive cell selection, Compact popover, Unified View/Edit Timeline dialog, Activity Notes dialog, and context menu
  const [popoverState, setPopoverState] = useState<{
    anchorKey: string;
    selectedKeys: string[];
    rect: PopoverAnchorRect;
  } | null>(null);
  const [cellDialogState, setCellDialogState] =
    useState<TimelineCellPopupState | null>(null);
  const lastAnchorCellKeyRef = useRef<string | null>(null);
  const clickDisambiguatorRef = useRef(createClickDisambiguator());
  useEffect(() => {
    const disambiguator = clickDisambiguatorRef.current;
    return () => disambiguator.cancel();
  }, []);
  const [notesDialogRowId, setNotesDialogRowId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [restoreConfirmCell, setRestoreConfirmCell] =
    useState<TimelineCell | null>(null);

  // Dialogs
  const [addRowProject, setAddRowProject] = useState<Project | null>(null);

  // Reorder mode state (strictly scoped per project; temporary until Save)
  const [isReorderMode, setIsReorderMode] = useState(false);
  const suppressTooltipsRef = useRef(false);
  useEffect(() => {
    suppressTooltipsRef.current =
      cellDialogState !== null || popoverState !== null || isReorderMode;
  }, [cellDialogState, popoverState, isReorderMode]);
  const [draftRowOrderByProject, setDraftRowOrderByProject] = useState<
    Record<string, string[]>
  >({});
  const [draggedRow, setDraggedRow] = useState<{
    projectId: string;
    rowId: string;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    projectId: string;
    rowId: string;
    position: "above" | "below";
  } | null>(null);

  // Excel export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [deletionSelection, setDeletionSelection] =
    useState<TimelineDeletionSelectionSets | null>(null);
  const [deletionStage, setDeletionStage] = useState<
    "caution" | "confirm" | null
  >(null);
  const [deletionError, setDeletionError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deletionPending = useRef(false);
  const isDeletingActivities = canEdit && deletionSelection !== null;

  const deletionImpact = useMemo(
    () =>
      deletionSelection
        ? hierarchicalDeletionImpact(
            dataset,
            toSelectionPayload(deletionSelection)
          )
        : hierarchicalDeletionImpact(dataset, {
            projectIds: [],
            groupIds: [],
            activityIds: [],
          }),
    [dataset, deletionSelection]
  );

  const totalSelectedCount = deletionSelection
    ? deletionSelection.projectIds.size +
      deletionSelection.groupIds.size +
      deletionSelection.activityIds.size
    : 0;

  async function confirmActivityDeletion() {
    if (
      !canEdit ||
      !isDeletingActivities ||
      !deletionSelection ||
      deletionImpact.isEmpty ||
      deletionImpact.hasBlockers ||
      deletionPending.current
    ) {
      return;
    }
    deletionPending.current = true;
    setDeleting(true);
    setDeletionError("");
    try {
      await deleteTimelineHierarchy(
        toSelectionPayload(deletionSelection),
        JSON.stringify(deletionImpact)
      );
      const { projects, groups, activities } = deletionImpact.totals;
      const parts: string[] = [];
      if (projects > 0) {
        parts.push(`${projects} ${projects === 1 ? "project" : "projects"}`);
      }
      if (groups > 0) {
        parts.push(`${groups} ${groups === 1 ? "group" : "groups"}`);
      }
      if (activities > 0) {
        parts.push(
          `${activities} ${activities === 1 ? "activity" : "activities"}`
        );
      }
      setDeletionStage(null);
      setDeletionSelection(null);
      setStatusToast(`Deleted ${parts.join(", ")} from Master Timeline.`);
    } catch (error) {
      setDeletionError(
        error instanceof Error
          ? error.message
          : "Could not delete selected timeline items."
      );
    } finally {
      deletionPending.current = false;
      setDeleting(false);
    }
  }
  const [statusToast, setStatusToast] = useState<string | null>(null);

  useEffect(() => {
    if (!statusToast) return;
    const timer = window.setTimeout(() => setStatusToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [statusToast]);

  // Dismiss context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const months = useMemo(() => {
    // Normalize inverted date ranges gracefully
    const validEndYear =
      endYear < startYear || (endYear === startYear && endMonth < startMonth)
        ? startYear
        : endYear;
    const validEndMonth =
      endYear < startYear || (endYear === startYear && endMonth < startMonth)
        ? startMonth
        : endMonth;
    return getMonthsInRange(startYear, startMonth, validEndYear, validEndMonth, MAX_TIMELINE_MONTHS);
  }, [startYear, startMonth, endYear, endMonth]);

  const activeProjects = useMemo(
    () => dataset.projects.filter((p) => !p.isArchived),
    [dataset.projects]
  );

  const timelineProjects = useMemo(
    () => activeProjects.filter((p) => p.inMasterTimeline !== false),
    [activeProjects]
  );

  const visibleProjects = useMemo(() => {
    return orderProjects(timelineProjects,dataset.importBatches.find(b=>b.details?.projectIds)?.details?.projectIds ?? []).filter((project) => {
      if (projectFilter !== "all" && project.id !== projectFilter) return false;
      return true;
    });
  }, [timelineProjects, projectFilter,dataset.importBatches]);

  const savedRowsByProject = useMemo(() => {
    const needle = activitySearch.trim().toLowerCase();
    const map = new Map<string, TimelineRow[]>();
    for (const row of dataset.timelineRows) {
      if (needle && !row.name.toLowerCase().includes(needle)) continue;
      const list = map.get(row.projectId);
      if (list) list.push(row);
      else map.set(row.projectId, [row]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.order - b.order);
    }
    return map;
  }, [dataset.timelineRows, activitySearch]);

  const rowsByProject = useMemo(() => {
    if (!isReorderMode) return savedRowsByProject;
    const map = new Map<string, TimelineRow[]>();
    for (const [projectId, rows] of savedRowsByProject.entries()) {
      const draftIds = draftRowOrderByProject[projectId];
      if (!draftIds || draftIds.length === 0) {
        map.set(projectId, rows);
        continue;
      }
      const rank = new Map(draftIds.map((id, idx) => [id, idx]));
      const sorted = [...rows].sort((a, b) => {
        const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return ra !== rb ? ra - rb : a.order - b.order;
      });
      map.set(projectId, sorted);
    }
    return map;
  }, [isReorderMode, savedRowsByProject, draftRowOrderByProject]);

  const groupsByProject = useMemo(() => {
    const byProject = new Map<string, ActivityGroup[]>();
    for (const group of dataset.activityGroups ?? []) {
      const groups = byProject.get(group.projectId);
      if (groups) groups.push(group);
      else byProject.set(group.projectId, [group]);
    }
    return byProject;
  }, [dataset.activityGroups]);

  const hierarchyByProject = useMemo(() => {
    const showEmptyGroups = !activitySearch.trim();
    return new Map(visibleProjects.map((project) => [
      project.id,
      activityHierarchy(
        rowsByProject.get(project.id) ?? [],
        groupsByProject.get(project.id) ?? [],
        showEmptyGroups,
      ),
    ]));
  }, [visibleProjects, rowsByProject, groupsByProject, activitySearch]);

  const hasUnsavedOrderChanges = useMemo(() => {
    if (!isReorderMode) return false;
    for (const [projectId, rows] of savedRowsByProject.entries()) {
      const draftIds = draftRowOrderByProject[projectId];
      if (!draftIds) continue;
      const savedIds = rows.map((r) => r.id);
      if (
        draftIds.length === savedIds.length &&
        draftIds.some((id, idx) => id !== savedIds[idx])
      ) {
        return true;
      }
    }
    return false;
  }, [isReorderMode, savedRowsByProject, draftRowOrderByProject]);

  useEffect(() => {
    if (!hasUnsavedOrderChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedOrderChanges]);

  const enterReorderMode = useCallback(() => {
    const initial: Record<string, string[]> = {};
    for (const row of dataset.timelineRows) {
      const list = initial[row.projectId];
      if (list) list.push(row.id);
      else initial[row.projectId] = [row.id];
    }
    const orderById = new Map(
      dataset.timelineRows.map((r) => [r.id, r.order])
    );
    for (const ids of Object.values(initial)) {
      ids.sort((a, b) => (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0));
    }
    setDraftRowOrderByProject(initial);
    setCollapsedProjects(new Set());
    setContextMenu(null);
    setCellDialogState(null);
    setPopoverState(null);
    clickDisambiguatorRef.current.cancel();
    setNotesDialogRowId(null);
    setIsReorderMode(true);
  }, [dataset.timelineRows]);

  const cancelReorderMode = useCallback(() => {
    setIsReorderMode(false);
    setDraftRowOrderByProject({});
    setDraggedRow(null);
    setDropTarget(null);
  }, []);

  const saveReorderMode = useCallback(() => {
    reorderTimelineRows(draftRowOrderByProject);
    setIsReorderMode(false);
    setDraftRowOrderByProject({});
    setDraggedRow(null);
    setDropTarget(null);
    setStatusToast("Activity row order saved.");
  }, [reorderTimelineRows, draftRowOrderByProject]);

  const moveDraftRow = useCallback(
    (
      projectId: string,
      sourceRowId: string,
      targetRowId: string,
      position: "above" | "below"
    ) => {
      if (sourceRowId === targetRowId || rowGroups.get(sourceRowId)!==rowGroups.get(targetRowId)) return;
      setDraftRowOrderByProject((prev) => {
        const list = prev[projectId];
        if (!list) return prev;
        const fromIdx = list.indexOf(sourceRowId);
        const targetIdx = list.indexOf(targetRowId);
        if (fromIdx === -1 || targetIdx === -1) return prev;

        const next = [...list];
        next.splice(fromIdx, 1);
        const adjustedTargetIdx = next.indexOf(targetRowId);
        const insertIdx =
          position === "below" ? adjustedTargetIdx + 1 : adjustedTargetIdx;
        next.splice(insertIdx, 0, sourceRowId);
        return { ...prev, [projectId]: next };
      });
    },
    [rowGroups]
  );

  const moveDraftRowByOffset = useCallback(
    (projectId: string, rowId: string, offset: -1 | 1) => {
      setDraftRowOrderByProject((prev) => {
        const list = prev[projectId];
        if (!list) return prev;
        const idx = list.indexOf(rowId);
        const nextIdx = idx + offset;
        if (idx === -1 || nextIdx < 0 || nextIdx >= list.length) return prev;
        const next = [...list];
        if (rowGroups.get(rowId)!==rowGroups.get(list[nextIdx]!)) return prev;
        const [moved] = next.splice(idx, 1);
        if (moved) next.splice(nextIdx, 0, moved);
        return { ...prev, [projectId]: next };
      });
    },
    [rowGroups]
  );

  const timelineIndex = useMemo(
    () =>
      buildTimelineIndex({
        projects: visibleProjects,
        rows: dataset.timelineRows,
        entries: dataset.timelineEntries,
        tasks: dataset.klaarinTasks,
        overrides: dataset.manualOverrides,
        months,
        buckets: settings.timeline.buckets,
      }),
    [
      visibleProjects,
      dataset.timelineRows,
      dataset.timelineEntries,
      dataset.klaarinTasks,
      dataset.manualOverrides,
      months,
      settings.timeline.buckets,
    ]
  );

  const plainNotesByRowId = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of dataset.timelineRows) {
      const text = getActivityRowNotesPlainText(row);
      if (text) map.set(row.id, text);
    }
    return map;
  }, [dataset.timelineRows]);

  const selectedKeysSet = useMemo(
    () => new Set(popoverState?.selectedKeys ?? []),
    [popoverState],
  );

  const popoverCells = useMemo(
    () =>
      (popoverState?.selectedKeys ?? [])
        .map((k) => timelineIndex.cellsByKey.get(k))
        .filter((c): c is TimelineCell => Boolean(c)),
    [popoverState, timelineIndex],
  );

  const popoverPrimaryCell = popoverCells[0] ?? null;

  const popoverProjectName = useMemo(() => {
    if (!popoverPrimaryCell) return "";
    const proj = dataset.projects.find((p) => p.id === popoverPrimaryCell.projectId);
    return proj ? getDisplayProjectName(proj) : "";
  }, [popoverPrimaryCell, dataset.projects]);

  const popoverRowName = useMemo(() => {
    if (!popoverPrimaryCell) return "";
    return dataset.timelineRows.find((r) => r.id === popoverPrimaryCell.rowId)?.name ?? "";
  }, [popoverPrimaryCell, dataset.timelineRows]);

  const popoverNextWeekCell = useMemo(() => {
    if (!popoverPrimaryCell || popoverCells.length !== 1) return null;
    const keys = months.flatMap((m) =>
      WEEKS.map((w) =>
        makeCellKey(popoverPrimaryCell.projectId, popoverPrimaryCell.rowId, m.year, m.month, w),
      ),
    );
    const idx = keys.indexOf(popoverPrimaryCell.cellKey);
    if (idx === -1 || idx + 1 >= keys.length) return null;
    return timelineIndex.cellsByKey.get(keys[idx + 1]!) ?? null;
  }, [popoverPrimaryCell, popoverCells.length, months, timelineIndex]);

  const cellDialogCell = cellDialogState
    ? timelineIndex.cellsByKey.get(cellDialogState.cellKey) ?? null
    : null;

  const cellDialogProjectName = useMemo(() => {
    if (!cellDialogCell) return "";
    const proj = dataset.projects.find(
      (p) => p.id === cellDialogCell.projectId
    );
    return proj ? getDisplayProjectName(proj) : "";
  }, [cellDialogCell, dataset.projects]);

  const cellDialogRow = useMemo(() => {
    if (!cellDialogCell) return null;
    return (
      dataset.timelineRows.find((r) => r.id === cellDialogCell.rowId) ?? null
    );
  }, [cellDialogCell, dataset.timelineRows]);

  const cellDialogGroupName = useMemo(() => {
    if (!cellDialogRow?.groupId) return null;
    return (
      dataset.activityGroups?.find((g) => g.id === cellDialogRow.groupId)
        ?.name ?? null
    );
  }, [cellDialogRow, dataset.activityGroups]);

  const notesDialogRow = useMemo(
    () =>
      notesDialogRowId
        ? dataset.timelineRows.find((r) => r.id === notesDialogRowId) ?? null
        : null,
    [notesDialogRowId, dataset.timelineRows]
  );

  const notesDialogProjectName = useMemo(() => {
    if (!notesDialogRow) return "";
    const proj = dataset.projects.find(
      (p) => p.id === notesDialogRow.projectId
    );
    return proj ? getDisplayProjectName(proj) : "";
  }, [notesDialogRow, dataset.projects]);

  const toggleProject = useCallback(
    (projectId: string) => {
      const willExpand = collapsedProjects.has(projectId);
      setCollapsedProjects((prev) => {
        const next = new Set(prev);
        if (next.has(projectId)) next.delete(projectId);
        else next.add(projectId);
        return next;
      });
      if (willExpand) {
        setAnimatedProjects((prev) => {
          if (prev.has(projectId)) return prev;
          const next = new Set(prev);
          next.add(projectId);
          return next;
        });
      }
    },
    [collapsedProjects]
  );

  const toggleGroup = useCallback(
    (groupId: string) => {
      const willExpand = collapsedGroups.has(groupId);
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(groupId)) next.delete(groupId);
        else next.add(groupId);
        return next;
      });
      if (willExpand) {
        setAnimatedGroups((prev) => {
          if (prev.has(groupId)) return prev;
          const next = new Set(prev);
          next.add(groupId);
          return next;
        });
      }
    },
    [collapsedGroups]
  );

  const openCellDialog = useCallback(
    (cellKey: string, requestedMode: TimelinePopupMode) => {
      clickDisambiguatorRef.current.cancel();
      setContextMenu(null);
      setPopoverState(null);
      lastAnchorCellKeyRef.current = cellKey;
      setCellDialogState({
        cellKey,
        mode: resolveEffectivePopupMode(requestedMode, canEdit),
      });
    },
    [canEdit],
  );

  const handleSelectCell = useCallback(
    (cell: TimelineCell, event: React.MouseEvent<HTMLButtonElement>) => {
      const domRect = event.currentTarget.getBoundingClientRect();
      const rect: PopoverAnchorRect = {
        top: domRect.top,
        left: domRect.left,
        right: domRect.right,
        bottom: domRect.bottom,
      };
      setContextMenu(null);

      const handleRangeSelect = () => {
        if (!canEdit) return;
        const anchorKey = popoverState?.anchorKey ?? lastAnchorCellKeyRef.current;
        const anchor = anchorKey ? timelineIndex.cellsByKey.get(anchorKey) : null;
        setCellDialogState(null);
        if (
          anchor &&
          anchor.projectId === cell.projectId &&
          anchor.rowId === cell.rowId
        ) {
          const orderedRowKeys = months.flatMap((m) =>
            WEEKS.map((w) =>
              makeCellKey(cell.projectId, cell.rowId, m.year, m.month, w),
            ),
          );
          const aIdx = orderedRowKeys.indexOf(anchor.cellKey);
          const bIdx = orderedRowKeys.indexOf(cell.cellKey);
          if (aIdx !== -1 && bIdx !== -1) {
            const [fromIdx, toIdx] = aIdx <= bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
            setPopoverState({
              anchorKey: anchor.cellKey,
              selectedKeys: orderedRowKeys.slice(fromIdx, toIdx + 1),
              rect,
            });
            return;
          }
        }
        lastAnchorCellKeyRef.current = cell.cellKey;
        setPopoverState({
          anchorKey: cell.cellKey,
          selectedKeys: [cell.cellKey],
          rect,
        });
      };

      clickDisambiguatorRef.current.handleClick(
        { detail: event.detail, shiftKey: event.shiftKey },
        {
          onView: () => openCellDialog(cell.cellKey, "view"),
          onEdit: () => openCellDialog(cell.cellKey, "edit"),
          onRangeSelect: canEdit ? handleRangeSelect : undefined,
        },
      );
    },
    [canEdit, months, openCellDialog, popoverState, timelineIndex],
  );

  const handleDoubleClickCell = useCallback(
    (cell: TimelineCell) => {
      clickDisambiguatorRef.current.handleDoubleClick(() =>
        openCellDialog(cell.cellKey, "edit"),
      );
    },
    [openCellDialog],
  );

  const handleKeyEditCell = useCallback(
    (cell: TimelineCell) => {
      if (!canEdit) return;
      openCellDialog(cell.cellKey, "edit");
    },
    [canEdit, openCellDialog],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, cell: TimelineCell) => {
      e.preventDefault();
      if (!canEdit) return;
      setContextMenu({ x: e.clientX, y: e.clientY, cell });
    },
    [canEdit]
  );

  const orderedStatuses = useMemo(
    () =>
      [...(dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES)].sort(
        (a, b) => a.order - b.order
      ),
    [dataset.statuses]
  );

  const statusesById = useMemo(
    () => new Map(orderedStatuses.map((s) => [s.id, s])),
    [orderedStatuses]
  );

  const cellDialogStatus = cellDialogRow?.statusId
    ? statusesById.get(cellDialogRow.statusId) ?? null
    : null;

  const activeStatuses = useMemo(
    () => orderedStatuses.filter((s) => !s.isArchived),
    [orderedStatuses]
  );

  const handleExportExcel = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportNotice(null);
    try {
      const { exportMasterTimelineToExcel } = await import(
        "@/features/excel/export-master-timeline"
      );
      const workloadSummary = computeProjectWorkloadSummary({
        projects: visibleProjects,
        integrations: dataset.integrations,
        tasks: dataset.klaarinTasks,
        timeEntries: dataset.timeEntries,
        months,
        capacity: settings.workingCapacity,
        buckets: settings.timeline.buckets,
      });
      const result = await exportMasterTimelineToExcel({
        projects: visibleProjects,
        rowsByProject: savedRowsByProject,
        months,
        timelineIndex,
        viewMode,
        statuses: orderedStatuses,
        workloadSummary,
      });
      setExportNotice({
        type: "success",
        message: `Exported ${result.fileName}`,
      });
    } catch (err) {
      setExportNotice({
        type: "error",
        message:
          err instanceof Error
            ? `Excel export failed: ${err.message}`
            : "Excel export failed. Please try again.",
      });
    } finally {
      setIsExporting(false);
    }
  }, [
    isExporting,
    visibleProjects,
    savedRowsByProject,
    months,
    timelineIndex,
    viewMode,
    orderedStatuses,
    dataset.integrations,
    dataset.klaarinTasks,
    dataset.timeEntries,
    settings.workingCapacity,
    settings.timeline.buckets,
  ]);

  const compactTable = settings.appearance.tableDensity === "compact";
  const highContrast = settings.timeline.colorScheme === "high_contrast";
  const effectiveEndMonthObj = months[months.length - 1];
  const startMonthLabel =
    MONTH_OPTIONS.find((m) => m.value === startMonth)?.label ?? String(startMonth);
  const endMonthLabel =
    MONTH_OPTIONS.find((m) => m.value === (effectiveEndMonthObj?.month ?? endMonth))?.label ??
    String(endMonth);
  const dateRangeDisplay = `${startMonthLabel} ${startYear} – ${endMonthLabel} ${effectiveEndMonthObj?.year ?? endYear}`;

  return (
    <div className="space-y-3 min-w-0">
      {/* Compact Unified Single-Row Toolbar */}
      <div className="ff-toolbar">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="Search activities"
              placeholder="Search activities…"
              value={activitySearch}
              onChange={(e) => setActivitySearch(e.target.value)}
              className="h-8 w-44 pl-8 text-[13px] sm:w-48"
            />
          </div>

          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger aria-label="Filter by project" fieldSize="compact" className="w-[190px] max-w-[210px] text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Projects</SelectItem>
              {timelineProjects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {getDisplayProjectName(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Select reporting month range"
                className="h-control-compact min-h-control-compact gap-1.5 rounded-control px-2.5 text-[13px] font-medium tabular-nums"
              >
                <CalendarRange className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span>{dateRangeDisplay}</span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-3 text-xs">
              <div className="space-y-3">
                <div className="font-medium text-foreground">Reporting Period</div>
                <div className="grid gap-2">
                  <div className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">Start month &amp; year</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Select value={String(startMonth)} onValueChange={(v) => setStartMonth(Number(v))}>
                        <SelectTrigger aria-label="Start month" fieldSize="compact" className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MONTH_OPTIONS.map((m) => (
                            <SelectItem key={m.value} value={String(m.value)}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={String(startYear)} onValueChange={(v) => setStartYear(Number(v))}>
                        <SelectTrigger aria-label="Start year" fieldSize="compact" className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {yearOptions.map((y) => (
                            <SelectItem key={y} value={String(y)}>
                              {y}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">End month &amp; year</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Select value={String(endMonth)} onValueChange={(v) => setEndMonth(Number(v))}>
                        <SelectTrigger aria-label="End month" fieldSize="compact" className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MONTH_OPTIONS.map((m) => (
                            <SelectItem key={m.value} value={String(m.value)}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={String(endYear)} onValueChange={(v) => setEndYear(Number(v))}>
                        <SelectTrigger aria-label="End year" fieldSize="compact" className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {yearOptions.map((y) => (
                            <SelectItem key={y} value={String(y)}>
                              {y}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  Showing {months.length} {months.length === 1 ? "month" : "months"} ({dateRangeDisplay})
                </p>
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Timeline display mode"
            className="inline-flex h-8 items-center rounded-[6px] border border-border bg-muted/40 p-0.5"
          >
            {(["weekly", "monthly"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={cn(
                  "inline-flex h-7 items-center rounded-[4px] px-2.5 text-[13px] font-medium capitalize transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  viewMode === mode
                    ? "bg-surface text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          {canImport && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-[6px] px-2.5 text-[13px]"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Import Excel</span>
            </Button>
          )}
          <DropdownMenu><DropdownMenuTrigger asChild><Button
            variant="default"
            size="sm"
            className="h-8 gap-1.5 rounded-[6px] px-2.5 text-[13px] shadow-xs"
            disabled={isExporting}
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isExporting ? "Exporting…" : "Export Excel"}</span>
          </Button></DropdownMenuTrigger><DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={()=>void handleExportExcel()}>Management report</DropdownMenuItem>
            <DropdownMenuItem onSelect={async()=>{
              setIsExporting(true);
              try {
                const {exportTimelineTemplate}=await import("@/features/excel/export-timeline-template");
                const bytes=await exportTimelineTemplate(dataset,visibleProjects.map(p=>p.id),months);
                const url=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
                const anchor=document.createElement("a");anchor.href=url;anchor.download="Weekly Timeline.xlsx";anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
              } catch {setExportNotice({type:"error",message:"Timeline template export failed."});}
              finally {setIsExporting(false);}
            }}>Weekly timeline template</DropdownMenuItem>
          </DropdownMenuContent></DropdownMenu>
        </div>
      </div>

      {exportNotice ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "flex items-center justify-between gap-2 rounded-[10px] border px-3 py-1.5 text-xs",
            exportNotice.type === "error"
              ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
          )}
        >
          <span className="truncate">{exportNotice.message}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6"
            aria-label="Dismiss export notification"
            onClick={() => setExportNotice(null)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {/* Deletion Mode Selection Bar */}
      {isDeletingActivities && deletionSelection ? (
        <div
          role="region"
          aria-label="Delete mode selection summary"
          className="flex min-h-[36px] flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-error/30 bg-error/5 px-3 py-1.5 text-xs"
        >
          <span className="font-semibold text-error">Delete Mode Active</span>
          <span className="text-muted-foreground">·</span>
          <span className="font-medium text-foreground tabular-nums-mono">
            {deletionSelection.projectIds.size}{" "}
            {deletionSelection.projectIds.size === 1 ? "project" : "projects"},{" "}
            {deletionSelection.groupIds.size}{" "}
            {deletionSelection.groupIds.size === 1 ? "group" : "groups"},{" "}
            {deletionSelection.activityIds.size}{" "}
            {deletionSelection.activityIds.size === 1
              ? "activity"
              : "activities"}{" "}
            selected
          </span>
        </div>
      ) : null}

      {/* Spreadsheet Grid Container (Bounded Horizontal & Vertical Scroll) */}
      <div className="relative overflow-hidden rounded-panel border border-border bg-surface">
        <div
          ref={timelineScrollRef}
          data-lenis-prevent
          role="region"
          aria-label="Timeline table scroll area"
          tabIndex={0}
          className="timeline-scrollport scroll-pt-16 overscroll-x-contain max-h-[calc(100dvh-175px)] min-h-[min(420px,60dvh)] overflow-auto focus-visible:outline-offset-[-2px]"
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-xs max-sm:[&_td]:left-auto! max-sm:[&_th]:left-auto!"
            style={{ width: `max(100%, ${280 + STATUS_COL_WIDTH + NOTES_COL_WIDTH + months.length * (viewMode === "weekly" ? 4 * 54 : 96)}px)` }}
          >
            <caption className="sr-only">Projects, activities and reporting periods</caption>
            <colgroup>
              <col style={{ width: 280 }} />
              <col style={{ width: STATUS_COL_WIDTH }} />
              <col style={{ width: NOTES_COL_WIDTH }} />
              <col span={months.length * (viewMode === "weekly" ? 4 : 1)} />
            </colgroup>
            <thead>
              {/* Row 1: Grouped Month Headers */}
              <tr>
                <th
                  scope="col"
                  rowSpan={viewMode === "weekly" ? 2 : 1}
                  className={cn(
                    "sticky md:left-0 top-0 z-30 w-[280px] min-w-[280px] max-w-[280px] border-b border-r border-b-border-strong border-r-border bg-table-header py-1.5 text-left text-support font-semibold text-foreground",
                    isDeletingActivities ? "px-2.5 tracking-[0.02em]" : "px-3 tracking-wider",
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="whitespace-nowrap">Project / Activity</span>
                    {isDeletingActivities ? (
                      <div className="flex shrink-0 gap-1 normal-case tracking-normal">
                        <Button
                          size="xs"
                          variant="outline"
                          className="h-[26px] px-2"
                          onClick={() => setDeletionSelection(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="xs"
                          variant="destructive"
                          className="h-[26px] px-2"
                          disabled={totalSelectedCount === 0}
                          onClick={() => {
                            setDeletionError("");
                            setDeletionStage("confirm");
                          }}
                        >
                          Delete ({totalSelectedCount})
                        </Button>
                      </div>
                    ) : canEdit && !isReorderMode ? (
                      <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={enterReorderMode}
                        className="h-[26px] shrink-0 rounded-[6px] px-2 text-[11px] font-medium normal-case tracking-normal"
                      >
                        <ArrowUpDown
                          className="h-3 w-3 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span>Reorder</span>
                      </Button>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button aria-label="Delete Activities" variant="destructive-outline" size="icon-sm"
                              className="size-[26px]"
                              onClick={() => { setDeletionError(""); setDeletionStage("caution"); }}>
                              <Trash2 size={13} aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Delete Activities</TooltipContent>
                        </Tooltip>
                      </div>
                    ) : canEdit && isReorderMode ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={cancelReorderMode}
                          className="h-[26px] rounded-[6px] px-2 text-[11px] font-medium normal-case tracking-normal"
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="default"
                          size="xs"
                          onClick={saveReorderMode}
                          className="h-[26px] rounded-[6px] px-2 text-[11px] font-medium normal-case tracking-normal"
                        >
                          Save
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </th>

                <th
                  scope="col"
                  rowSpan={viewMode === "weekly" ? 2 : 1}
                  style={{
                    width: STATUS_COL_WIDTH,
                    minWidth: STATUS_COL_WIDTH,
                    maxWidth: STATUS_COL_WIDTH,
                  }}
                  className="sticky md:left-[280px] top-0 z-30 border-b border-r border-b-border-strong border-r-border bg-table-header px-2.5 py-2 text-left text-support font-semibold text-foreground"
                >
                  Status
                </th>

                <th
                  scope="col"
                  rowSpan={viewMode === "weekly" ? 2 : 1}
                  style={{
                    width: NOTES_COL_WIDTH,
                    minWidth: NOTES_COL_WIDTH,
                    maxWidth: NOTES_COL_WIDTH,
                  }}
                  className="sticky md:left-[416px] md:shadow-[2px_0_var(--border-strong)] top-0 z-30 border-b border-r border-b-border-strong border-r-border bg-table-header px-1.5 py-2 text-center text-support font-semibold text-foreground"
                >
                  Notes
                </th>

                {viewMode === "weekly"
                  ? months.map((m) => (
                      <th
                        key={m.key}
                        scope="colgroup"
                        colSpan={4}
                        className="sticky top-0 z-20 h-[30px] whitespace-nowrap border-b border-r border-border bg-muted px-2 py-0 text-center text-support font-semibold tabular-nums text-foreground last:border-r-0"
                      >
                        {m.label}
                      </th>
                    ))
                  : months.map((m) => (
                      <th
                        key={m.key}
                        className="sticky top-0 z-20 min-w-[96px] whitespace-nowrap border-b border-r border-b-border-strong border-r-border bg-muted px-2 py-2 text-center text-support font-semibold tabular-nums text-foreground last:border-r-0"
                      >
                        {m.shortLabel}
                      </th>
                    ))}
              </tr>

              {/* Row 2: W1 W2 W3 W4 Subheaders in Weekly Mode */}
              {viewMode === "weekly" ? (
                <tr>
                  {months.map((m) =>
                    WEEKS.map((w) => (
                      <th
                        key={`${m.key}-W${w}`}
                        className="sticky top-[30px] z-20 min-w-[54px] border-b border-r border-b-border-strong border-r-border bg-table-header px-1 py-1 text-center text-support font-medium tabular-nums-mono text-text-secondary last:border-r-0"
                      >
                        W{w}
                      </th>
                    ))
                  )}
                </tr>
              ) : null}
            </thead>

            {visibleProjects.map((project) => {
              const blocks = hierarchyByProject.get(project.id) ?? [];
              const items=blocks.flatMap<(TimelineRow | ActivityGroup)>(block => {
                if (!block.group) return block.rows;
                return collapsedGroups.has(block.group.id) && !isReorderMode ? [block.group] : [block.group,...block.rows];
              });
              const isCollapsed =
                !isReorderMode && collapsedProjects.has(project.id);
              const animateProjectExpand = animatedProjects.has(project.id);
              const projectCb =
                isDeletingActivities && deletionSelection
                  ? getProjectCheckboxState(dataset, deletionSelection, project.id)
                  : { checked: false, indeterminate: false };

              return (
                <tbody
                  key={project.id}
                  style={{ contentVisibility: "auto", containIntrinsicSize: "auto 240px" }}
                >
                  {/* Project Header Row */}
                  <tr
                    className={cn(
                      "h-[40px] bg-primary-subtle text-foreground transition-colors",
                      projectCb.checked &&
                        "[&>td]:bg-primary-soft dark:[&>td]:bg-primary-soft",
                      projectCb.indeterminate &&
                        "[&>td]:shadow-[inset_0_-2px_0_var(--primary)]"
                    )}
                  >
                    <td
                      className={cn(
                        "sticky md:left-0 z-10 h-[40px] border-b border-r border-border-strong bg-muted px-2.5 py-2 text-foreground",
                        projectCb.indeterminate
                          ? "shadow-[inset_3px_0_0_var(--primary),inset_0_-2px_0_var(--primary)]"
                          : "shadow-[inset_3px_0_0_var(--primary)]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        {isDeletingActivities ? (
                          <TriStateCheckbox
                            checked={projectCb.checked}
                            indeterminate={projectCb.indeterminate}
                            ariaLabel={`Select project ${getDisplayProjectName(project)} for deletion`}
                            onChange={() =>
                              setDeletionSelection((prev) =>
                                prev
                                  ? toggleProjectDeletion(
                                      dataset,
                                      prev,
                                      project.id
                                    )
                                  : prev
                              )
                            }
                          />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => toggleProject(project.id)}
                          aria-expanded={!isCollapsed}
                          className="group/proj flex min-w-0 flex-1 items-center gap-2 rounded text-left font-semibold text-foreground transition-colors hover:text-link cursor-pointer"
                        >
                          <ChevronRight
                            className={cn(
                              "h-4 w-4 shrink-0 text-icon transition-[transform,color] duration-(--motion-layout) ease-interface group-hover/proj:text-link",
                              !isCollapsed && "rotate-90"
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate text-[14.5px] font-semibold leading-tight text-foreground">
                            {getDisplayProjectName(project)}
                          </span>
                        </button>

                        {canEdit && !isReorderMode && !isDeletingActivities ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="size-target shrink-0 text-icon hover:bg-primary-soft/50 hover:text-foreground"
                                aria-label={`Add activity row to ${getDisplayProjectName(project)}`}
                                onClick={() => setAddRowProject(project)}
                              >
                                <Plus
                                  className="h-3.5 w-3.5 stroke-[2.25]"
                                  aria-hidden="true"
                                />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Add activity row</TooltipContent>
                          </Tooltip>
                        ) : null}
                      </div>
                    </td>

                    <td
                      style={{
                        width: STATUS_COL_WIDTH,
                        minWidth: STATUS_COL_WIDTH,
                        maxWidth: STATUS_COL_WIDTH,
                      }}
                      className="sticky md:left-[280px] z-10 h-[40px] border-b border-r border-border-strong bg-muted px-2 py-2"
                    />

                    <td
                      style={{
                        width: NOTES_COL_WIDTH,
                        minWidth: NOTES_COL_WIDTH,
                        maxWidth: NOTES_COL_WIDTH,
                      }}
                      className="sticky md:left-[416px] md:shadow-[2px_0_var(--border-strong)] z-10 h-[40px] border-b border-r border-border-strong bg-muted px-1.5 py-2"
                    />

                    {/* Collapsed summary values OR full-width pastel project bar */}
                    {viewMode === "weekly"
                      ? months.map((m) =>
                          WEEKS.map((w) => {
                            const val =
                              timelineIndex.projectBucketTotals.get(
                                `${project.id}:${m.key}-W${w}`
                              ) ?? 0;
                            return (
                              <td
                                key={`${project.id}-hdr-${m.key}-W${w}`}
                                className="h-[40px] border-b border-r border-border-strong bg-muted px-1 py-2 text-center tabular-nums-mono text-[11px] font-medium text-text-secondary last:border-r-0"
                              >
                                {isCollapsed ? (
                                  <span className="pm-timeline-summary-enter inline-block">
                                    {val > 0 ? val : ""}
                                  </span>
                                ) : (
                                  ""
                                )}
                              </td>
                            );
                          })
                        )
                      : months.map((m) => {
                          const val =
                            timelineIndex.projectMonthTotals.get(
                              `${project.id}:${m.key}`
                            ) ?? 0;
                          return (
                            <td
                              key={`${project.id}-hdr-${m.key}`}
                              className="h-[40px] border-b border-r border-border-strong bg-muted px-2 py-2 text-center tabular-nums-mono text-[11px] font-medium text-text-secondary last:border-r-0"
                            >
                              {isCollapsed ? (
                                <span className="pm-timeline-summary-enter inline-block">
                                  {val > 0 ? val : ""}
                                </span>
                              ) : (
                                ""
                              )}
                            </td>
                          );
                        })}
                  </tr>

                  {/* Activity Rows */}
                  {!isCollapsed
                    ? items.map(item => {
                        if (!("source" in item)) {
                          const folded=collapsedGroups.has(item.id) && !isReorderMode;
                          const groupCb =
                            isDeletingActivities && deletionSelection
                              ? getGroupCheckboxState(
                                  dataset,
                                  deletionSelection,
                                  item.id
                                )
                              : { checked: false, indeterminate: false };
                          return (
                            <tr
                              key={item.id}
                              className={cn(
                                "h-[30px] bg-muted transition-colors",
                                animateProjectExpand && "pm-timeline-row-enter",
                                groupCb.checked &&
                                  "[&>td]:bg-error/12 dark:[&>td]:bg-error/15"
                              )}
                            >
                              <td className="sticky md:left-0 z-10 h-[30px] border-b border-r border-border bg-muted pl-5 pr-2 py-1">
                                <div className="pm-timeline-row-content flex items-center gap-1.5 min-w-0">
                                  {isDeletingActivities ? (
                                    <TriStateCheckbox
                                      checked={groupCb.checked}
                                      indeterminate={groupCb.indeterminate}
                                      ariaLabel={`Select group ${item.name} for deletion`}
                                      onChange={() =>
                                        setDeletionSelection((prev) =>
                                          prev
                                            ? toggleGroupDeletion(
                                                dataset,
                                                prev,
                                                item.id
                                              )
                                            : prev
                                        )
                                      }
                                    />
                                  ) : null}
                                  <button
                                    type="button"
                                    aria-expanded={!folded}
                                    className="group/grp flex min-w-0 flex-1 items-center gap-1.5 rounded text-left text-[13px] font-medium text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                                    onClick={() => toggleGroup(item.id)}
                                  >
                                    <ChevronRight
                                      className={cn(
                                        "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-[transform,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none group-hover/grp:text-foreground",
                                        !folded && "rotate-90"
                                      )}
                                      aria-hidden="true"
                                    />
                                    <span className="truncate">{item.name}</span>
                                  </button>
                                </div>
                              </td>
                              <td
                                style={{
                                  width: STATUS_COL_WIDTH,
                                  minWidth: STATUS_COL_WIDTH,
                                  maxWidth: STATUS_COL_WIDTH,
                                }}
                                className="sticky md:left-[280px] z-10 h-[30px] border-b border-r border-border bg-muted px-2 py-1"
                              />
                              <td
                                style={{
                                  width: NOTES_COL_WIDTH,
                                  minWidth: NOTES_COL_WIDTH,
                                  maxWidth: NOTES_COL_WIDTH,
                                }}
                                className="sticky md:left-[416px] md:shadow-[2px_0_var(--border-strong)] z-10 h-[30px] border-b border-r border-border bg-muted px-1.5 py-1"
                              />
                              <td
                                colSpan={months.length * (viewMode === "weekly" ? 4 : 1)}
                                className="h-[30px] border-b border-border bg-muted"
                              />
                            </tr>
                          );
                        }
                        const row=item;
                        const currentStatus = row.statusId
                          ? statusesById.get(row.statusId) ?? null
                          : null;
                        const weeklyStatusTone = getWeeklyStatusTone(currentStatus?.name);
                        const animateRowEnter =
                          animateProjectExpand ||
                          (row.groupId ? animatedGroups.has(row.groupId) : false);
                        const selected =
                          isDeletingActivities &&
                          Boolean(deletionSelection?.activityIds.has(row.id));
                        const isDragging =
                          isReorderMode && draggedRow?.rowId === row.id;
                        const isDropAbove =
                          isReorderMode &&
                          dropTarget?.projectId === project.id &&
                          dropTarget?.rowId === row.id &&
                          dropTarget?.position === "above";
                        const isDropBelow =
                          isReorderMode &&
                          dropTarget?.projectId === project.id &&
                          dropTarget?.rowId === row.id &&
                          dropTarget?.position === "below";

                        return (
                          <tr
                            key={row.id}
                            draggable={isReorderMode}
                            onDragStart={(e) => {
                              if (!isReorderMode) return;
                              e.dataTransfer.effectAllowed = "move";
                              e.dataTransfer.setData("text/plain", row.id);
                              setDraggedRow({
                                projectId: project.id,
                                rowId: row.id,
                              });
                            }}
                            onDragOver={(e) => {
                              if (
                                !isReorderMode ||
                                !draggedRow ||
                                draggedRow.projectId !== project.id
                              ) {
                                return;
                              }
                              e.preventDefault();
                              e.dataTransfer.dropEffect = "move";
                              const rect =
                                e.currentTarget.getBoundingClientRect();
                              const pos =
                                e.clientY < rect.top + rect.height / 2
                                  ? "above"
                                  : "below";
                              setDropTarget((prev) =>
                                prev?.projectId === project.id &&
                                prev?.rowId === row.id &&
                                prev?.position === pos
                                  ? prev
                                  : {
                                      projectId: project.id,
                                      rowId: row.id,
                                      position: pos,
                                    }
                              );
                            }}
                            onDrop={(e) => {
                              if (
                                !isReorderMode ||
                                !draggedRow ||
                                draggedRow.projectId !== project.id
                              ) {
                                return;
                              }
                              e.preventDefault();
                              const pos =
                                dropTarget?.rowId === row.id
                                  ? dropTarget.position
                                  : "above";
                              moveDraftRow(
                                project.id,
                                draggedRow.rowId,
                                row.id,
                                pos
                              );
                              setDraggedRow(null);
                              setDropTarget(null);
                            }}
                            onDragEnd={() => {
                              setDraggedRow(null);
                              setDropTarget(null);
                            }}
                            className={cn(
                              "group transition-colors",
                              animateRowEnter && "pm-timeline-row-enter",
                              isDragging
                                ? "bg-muted/60 opacity-60"
                                : "hover:bg-table-row-hover",
                              selected && "[&>td]:bg-error/10",
                              isDropAbove && "[&>td]:border-t-2 [&>td]:border-t-primary",
                              isDropBelow && "[&>td]:border-b-2 [&>td]:border-b-primary"
                            )}
                          >
                            <td
                              className={cn(
                                "sticky md:left-0 z-10 border-b border-r border-border bg-surface group-hover:bg-table-row-hover pr-3 py-1",
                                isReorderMode || isDeletingActivities
                                  ? row.groupId
                                    ? "pl-6"
                                    : "pl-3"
                                  : row.groupId
                                    ? "pl-10"
                                    : "pl-5"
                              )}
                            >
                              <div className="pm-timeline-row-content flex items-center gap-1.5 min-w-0">
                                {isDeletingActivities && (
                                  <input
                                    type="checkbox"
                                    className="size-3.5 shrink-0 rounded cursor-pointer accent-error"
                                    aria-label={`Select ${row.name} for deletion`}
                                    checked={selected}
                                    onChange={() => {
                                      setDeletionSelection((previous) =>
                                        previous
                                          ? toggleActivityDeletion(previous, row)
                                          : previous
                                      );
                                    }}
                                  />
                                )}
                                {isReorderMode ? (
                                  <button
                                    type="button"
                                    aria-label={`Reorder ${row.name}`}
                                    onKeyDown={(e) => {
                                      if (e.key === "ArrowUp") {
                                        e.preventDefault();
                                        moveDraftRowByOffset(
                                          project.id,
                                          row.id,
                                          -1
                                        );
                                      } else if (e.key === "ArrowDown") {
                                        e.preventDefault();
                                        moveDraftRowByOffset(
                                          project.id,
                                          row.id,
                                          1
                                        );
                                      }
                                    }}
                                    className="cursor-grab rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing shrink-0"
                                  >
                                    <GripVertical
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </button>
                                ) : null}
                                <ActivityNameLabel name={row.name} />
                              </div>
                            </td>

                            <td
                              style={{
                                width: STATUS_COL_WIDTH,
                                minWidth: STATUS_COL_WIDTH,
                                maxWidth: STATUS_COL_WIDTH,
                              }}
                              className="sticky md:left-[280px] z-10 border-b border-r border-border bg-surface group-hover:bg-table-row-hover px-1.5 py-0.5"
                            >
                              {(() => {
                                return (
                                  <Select
                                    disabled={!canEdit || isReorderMode || isDeletingActivities}
                                    value={currentStatus ? currentStatus.id : ""}
                                    onValueChange={(nextId) => {
                                      const nextStatus =
                                        statusesById.get(nextId);
                                      if (!nextStatus || nextStatus.isArchived) {
                                        return;
                                      }
                                      updateTimelineRowStatus(row.id, nextId);
                                      setStatusToast(
                                        `${row.name}: Status updated to ${nextStatus.name}`
                                      );
                                    }}
                                  >
                                    <SelectTrigger
                                      density="compact"
                                      aria-label={`Status for ${row.name}`}
                                      style={getStatusTriggerStyle(
                                        currentStatus
                                      )}
                                      className={
                                        currentStatus
                                          ? "border-[var(--status-border)] bg-[var(--status-bg)] text-[var(--status-text)] hover:opacity-90 dark:border-[var(--status-dark-border)] dark:bg-[var(--status-dark-bg)] dark:text-[var(--status-dark-text)]"
                                          : "border-border bg-surface text-muted-foreground hover:bg-muted/40"
                                      }
                                    >
                                      <SelectValue placeholder="Select status" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {currentStatus &&
                                      currentStatus.isArchived ? (
                                        <SelectItem
                                          value={currentStatus.id}
                                          disabled
                                        >
                                          {currentStatus.name} (Archived)
                                        </SelectItem>
                                      ) : null}
                                      {activeStatuses.map((option) => (
                                        <SelectItem
                                          key={option.id}
                                          value={option.id}
                                        >
                                          {option.name}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                );
                              })()}
                            </td>

                            <td
                              style={{
                                width: NOTES_COL_WIDTH,
                                minWidth: NOTES_COL_WIDTH,
                                maxWidth: NOTES_COL_WIDTH,
                              }}
                              className="sticky md:left-[416px] md:shadow-[2px_0_var(--border-strong)] z-10 border-b border-r border-border bg-surface group-hover:bg-table-row-hover px-1.5 py-0.5 text-center"
                            >
                              {(() => {
                                const plainNotes = plainNotesByRowId.get(row.id) ?? "";
                                const hasNotes = plainNotes.length > 0;
                                const isDisabled =
                                  isReorderMode || isDeletingActivities || (!hasNotes && !canEdit);

                                return (
                                  <Tooltip
                                    open={
                                      notesDialogRowId !== null || isReorderMode
                                        ? false
                                        : undefined
                                    }
                                  >
                                    <TooltipTrigger asChild>
                                      <button
                                        type="button"
                                        disabled={isDisabled}
                                        aria-label={
                                          hasNotes
                                            ? `View or edit notes for ${row.name}`
                                            : `Add notes for ${row.name}`
                                        }
                                        onClick={() => {
                                          if (!isDisabled) {
                                            setNotesDialogRowId(row.id);
                                          }
                                        }}
                                        className={cn(
                                          "mx-auto inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45",
                                          isDisabled
                                            ? "cursor-default"
                                            : "cursor-pointer",
                                          hasNotes
                                            ? "bg-accent text-accent-foreground hover:bg-primary/15 hover:text-primary dark:bg-accent dark:text-accent-foreground dark:hover:bg-primary/25"
                                            : "text-muted-foreground/75 hover:bg-accent/75 hover:text-accent-foreground dark:hover:bg-accent"
                                        )}
                                      >
                                        {hasNotes ? (
                                          <NotebookPen
                                            className="h-3.5 w-3.5"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <Plus
                                            className="h-3.5 w-3.5"
                                            aria-hidden="true"
                                          />
                                        )}
                                      </button>
                                    </TooltipTrigger>
                                    {hasNotes ? (
                                      <TooltipContent
                                        side="top"
                                        className="max-w-[300px] rounded-[8px] border border-border bg-surface px-2.5 py-2 text-left text-foreground shadow-md"
                                      >
                                        <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                          Activity Notes
                                        </div>
                                        <p className="line-clamp-3 whitespace-pre-line text-[11px] leading-snug text-foreground">
                                          {plainNotes}
                                        </p>
                                      </TooltipContent>
                                    ) : canEdit ? (
                                      <TooltipContent side="top">
                                        Add notes
                                      </TooltipContent>
                                    ) : null}
                                  </Tooltip>
                                );
                              })()}
                            </td>

                            {viewMode === "weekly"
                              ? months.map((m) =>
                                  WEEKS.map((w) => {
                                    const key = makeCellKey(
                                      project.id,
                                      row.id,
                                      m.year,
                                      m.month,
                                      w
                                    );
                                    const cell = timelineIndex.cellsByKey.get(key);
                                    if (!cell) return null;

                                    return (
                                      <TimelineCellButton
                                        key={key}
                                        cell={cell}
                                        rowName={row.name}
                                        statusTone={weeklyStatusTone}
                                        isSelected={
                                          cellDialogState?.cellKey === key ||
                                          selectedKeysSet.has(key)
                                        }
                                        canEdit={canEdit}
                                        suppressTooltipRef={suppressTooltipsRef}
                                        disabled={isReorderMode || isDeletingActivities}
                                        showCommentDot={
                                          settings.timeline.showCommentIndicators
                                        }
                                        highContrast={highContrast}
                                        compact={compactTable}
                                        onSelect={handleSelectCell}
                                        onDoubleClickCell={handleDoubleClickCell}
                                        onKeyEditCell={handleKeyEditCell}
                                        onContextMenu={handleContextMenu}
                                      />
                                    );
                                  })
                                )
                              : months.map((m) => {
                                  const summary = timelineIndex.excelMonths.get(row.id + ":" + m.key);
                                  const val =
                                    timelineIndex.rowMonthTotals.get(
                                      `${row.id}:${m.key}`
                                    ) ?? 0;
                                  const monthWeekCells = WEEKS.map((w) =>
                                    timelineIndex.cellsByKey.get(
                                      makeCellKey(project.id, row.id, m.year, m.month, w),
                                    ),
                                  ).filter((c): c is TimelineCell => Boolean(c));
                                  const hasMonthlyComment =
                                    settings.timeline.showCommentIndicators &&
                                    monthWeekCells.some((c) => c.hasComment);
                                  const monthlySwatch = monthWeekCells.reduce<
                                    ReturnType<typeof resolveTimelineDisplayColor>
                                  >((found, c) => {
                                    if (found) return found;
                                    if (c.cellColor === NO_COLOR_OVERRIDE) return null;
                                    const imp = c.entries.find((e) => e.excel)?.excel?.fill;
                                    return resolveTimelineDisplayColor(c.cellColor ?? imp ?? null);
                                  }, null);
                                  const allCleared =
                                    monthWeekCells.length > 0 &&
                                    monthWeekCells.every((c) => c.cellColor === NO_COLOR_OVERRIDE);
                                  const hasMonthlyTint = Boolean(monthlySwatch) || (!allCleared && val > 0);
                                  return (
                                    <td
                                      key={`${row.id}-${m.key}`}
                                      style={
                                        monthlySwatch
                                          ? ({
                                              "--cell-bg": monthlySwatch.lightBg,
                                              "--cell-dark-bg": monthlySwatch.darkBg,
                                            } as React.CSSProperties)
                                          : undefined
                                      }
                                      className={cn(
                                        "border-b border-r border-border p-0 text-center last:border-r-0",
                                        monthlySwatch
                                          ? "bg-[var(--cell-bg)] dark:bg-[var(--cell-dark-bg)]"
                                          : hasMonthlyTint
                                            ? weeklyCellToneClasses[weeklyStatusTone]
                                            : "bg-surface",
                                      )}
                                    >
                                      <button
                                        type="button"
                                        disabled={isReorderMode || isDeletingActivities}
                                        onClick={() => {
                                          if (isReorderMode) return;
                                          const w1Key = makeCellKey(
                                            project.id,
                                            row.id,
                                            m.year,
                                            m.month,
                                            summary?.firstWeek ?? 1
                                          );
                                          setViewMode("weekly");
                                          openCellDialog(w1Key, "view");
                                        }}
                                        onDoubleClick={() => {
                                          if (isReorderMode) return;
                                          const w1Key = makeCellKey(
                                            project.id,
                                            row.id,
                                            m.year,
                                            m.month,
                                            summary?.firstWeek ?? 1
                                          );
                                          setViewMode("weekly");
                                          openCellDialog(w1Key, "edit");
                                        }}
                                        aria-label={`${m.label}: ${val} ${val === 1 ? "activity" : "activities"}${hasMonthlyComment ? " (has comments)" : ""}`}
                                        className={cn(
                                          "relative w-full text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary dark:focus-visible:ring-ring",
                                          compactTable ? "h-7" : "h-8",
                                          isReorderMode
                                            ? "cursor-default opacity-80"
                                            : "cursor-pointer hover:inset-ring-1 hover:inset-ring-border-strong",
                                        )}
                                        title={`${m.label}: ${val} ${val === 1 ? "activity" : "activities"} — click to inspect weekly breakdown`}
                                      >
                                        {hasMonthlyComment ? (
                                          <span
                                            aria-hidden="true"
                                            className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[7px] border-t-[7px] border-l-transparent border-t-[#DC2626] dark:border-t-[#F87171]"
                                          />
                                        ) : null}
                                      </button>
                                    </td>
                                  );
                                })}
                          </tr>
                        );
                      })
                    : null}

                  {/* Empty State for Projects Without Activity Rows */}
                  {!isCollapsed && blocks.length === 0 ? (
                    <tr className={cn(animateProjectExpand && "pm-timeline-row-enter")}>
                      <td className="sticky md:left-0 z-10 border-b border-r border-border bg-surface pl-7 pr-3 py-2">
                        <div className="pm-timeline-row-content flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span>No activities yet</span>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => setAddRowProject(project)}
                          >
                            <Plus className="h-3 w-3" aria-hidden="true" />
                            Add Activity
                          </Button>
                        </div>
                      </td>
                      <td
                        style={{
                          width: STATUS_COL_WIDTH,
                          minWidth: STATUS_COL_WIDTH,
                          maxWidth: STATUS_COL_WIDTH,
                        }}
                        className="sticky md:left-[280px] z-10 border-b border-r border-border bg-surface px-2 py-2"
                      />
                      <td
                        style={{
                          width: NOTES_COL_WIDTH,
                          minWidth: NOTES_COL_WIDTH,
                          maxWidth: NOTES_COL_WIDTH,
                        }}
                        className="sticky md:left-[416px] md:shadow-[2px_0_var(--border-strong)] z-10 border-b border-r border-border bg-surface px-1.5 py-2"
                      />
                      <td
                        colSpan={
                          viewMode === "weekly"
                            ? months.length * 4
                            : months.length
                        }
                        className="border-b border-r border-border bg-surface px-3 py-2 text-[11px] text-muted-foreground last:border-r-0"
                      />
                    </tr>
                  ) : null}
                </tbody>
              );
            })}
          </table>
        </div>
        <div className="timeline-scrollport timeline-scrollbar-measure" aria-hidden="true" />
      </div>

      {/* Simplified Right-Click Context Menu */}
      {contextMenu ? (
        <div
          role="menu"
          onClick={(e) => e.stopPropagation()}
          style={{
            top: Math.min(
              contextMenu.y,
              typeof window !== "undefined" ? window.innerHeight - 170 : contextMenu.y
            ),
            left: Math.min(
              contextMenu.x,
              typeof window !== "undefined" ? window.innerWidth - 216 : contextMenu.x
            ),
          }}
          className="fixed z-50 w-52 rounded-md border border-border bg-popover p-1 text-table shadow-overlay"
        >
          <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground tabular-nums-mono border-b border-border mb-1">
            {contextMenu.cell.dateRangeLabel} · Count{" "}
            {contextMenu.cell.finalCount}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openCellDialog(contextMenu.cell.cellKey, "view");
            }}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            View Details
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openCellDialog(contextMenu.cell.cellKey, "edit");
            }}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            Edit Timeline
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetCell = contextMenu.cell;
              setCellDialogState(null);
              lastAnchorCellKeyRef.current = targetCell.cellKey;
              setPopoverState({
                anchorKey: targetCell.cellKey,
                selectedKeys: [targetCell.cellKey],
                rect: {
                  top: contextMenu.y,
                  left: contextMenu.x,
                  right: contextMenu.x + 40,
                  bottom: contextMenu.y + 24,
                },
              });
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted cursor-pointer"
          >
            <Palette className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            Quick Color &amp; Range
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              upsertManualOverride({
                projectId: contextMenu.cell.projectId,
                rowId: contextMenu.cell.rowId,
                year: contextMenu.cell.year,
                month: contextMenu.cell.month,
                week: contextMenu.cell.week,
                overriddenCount: contextMenu.cell.hasManualOverride
                  ? contextMenu.cell.finalCount
                  : null,
                reason: contextMenu.cell.overrideReason,
                manualComment: contextMenu.cell.manualComment,
                isLocked: !contextMenu.cell.isLocked,
              });
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted cursor-pointer"
          >
            {contextMenu.cell.isLocked ? (
              <>
                <Unlock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                Unlock Cell
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                Lock Cell
              </>
            )}
          </button>
          {contextMenu.cell.hasManualOverride ||
          contextMenu.cell.hasCommentOverride ||
          contextMenu.cell.manualComment ||
          contextMenu.cell.cellColor ||
          contextMenu.cell.isLocked ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setRestoreConfirmCell(contextMenu.cell);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-warning hover:bg-muted cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restore Original Data
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Lazy-Loaded Compact Popover Cell Editor */}
      {popoverState && popoverCells.length > 0 && (
        <CompactCellPopover
          key={popoverState.selectedKeys.join(",")}
          cells={popoverCells}
          projectName={popoverProjectName}
          rowName={popoverRowName}
          readOnly={!canEdit}
          anchorRect={popoverState.rect}
          canFillNextWeek={Boolean(popoverNextWeekCell)}
          onFillNextWeek={(color) => {
            if (!popoverNextWeekCell) return;
            saveTimelineCellColors({
              cells: [
                {
                  projectId: popoverNextWeekCell.projectId,
                  rowId: popoverNextWeekCell.rowId,
                  year: popoverNextWeekCell.year,
                  month: popoverNextWeekCell.month,
                  week: popoverNextWeekCell.week,
                  cellColor: color,
                },
              ],
            });
            setPopoverState((prev) =>
              prev
                ? {
                    ...prev,
                    anchorKey: popoverNextWeekCell.cellKey,
                    selectedKeys: [popoverNextWeekCell.cellKey],
                  }
                : null,
            );
          }}
          onOpenRichEditor={(cellKey) => openCellDialog(cellKey, "edit")}
          onClose={() => setPopoverState(null)}
        />
      )}

      {/* Lazy-Loaded Consolidated View / Edit Timeline Dialog */}
      {importOpen && <ExcelImportDialog onClose={()=>setImportOpen(false)} onView={(start,end)=>{
        setStartYear(Number(start.slice(0,4)));setStartMonth(Number(start.slice(5,7)));setEndYear(Number(end.slice(0,4)));setEndMonth(Number(end.slice(5,7)));
        setUserProjectFilter("all");setActivitySearch("");setViewMode("weekly");setImportOpen(false);
      }}/>}
      {cellDialogCell && cellDialogState && (
        <TimelineCellDialog
          cell={cellDialogCell}
          mode={cellDialogState.mode}
          projectName={cellDialogProjectName}
          activityGroupName={cellDialogGroupName}
          rowName={cellDialogRow?.name ?? ""}
          activityStatus={cellDialogStatus}
          readOnly={!canEdit}
          onModeChange={(nextMode) =>
            setCellDialogState((prev) =>
              prev
                ? {
                    ...prev,
                    mode: resolveEffectivePopupMode(nextMode, canEdit),
                  }
                : null,
            )
          }
          onClose={() => setCellDialogState(null)}
        />
      )}

      {notesDialogRow && (
        <ActivityNotesDialog
          row={notesDialogRow}
          projectName={notesDialogProjectName}
          status={notesDialogRow.statusId ? statusesById.get(notesDialogRow.statusId) ?? null : null}
          readOnly={!canEdit}
          onClose={() => setNotesDialogRowId(null)}
        />
      )}

      {/* Confirm Restore Original Data from Context Menu */}
      <Dialog
        open={restoreConfirmCell !== null}
        onOpenChange={(open) => !open && setRestoreConfirmCell(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Restore Original Data?</DialogTitle>
            <DialogDescription>
              This will discard all manual count overrides, customized comments,
              and lock states for{" "}
              <span className="font-medium text-foreground">
                {restoreConfirmCell?.dateRangeLabel}
              </span>{" "}
              and restore original source data.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRestoreConfirmCell(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (restoreConfirmCell) {
                  resetManualOverride(restoreConfirmCell.cellKey);
                }
                setRestoreConfirmCell(null);
              }}
            >
              Restore Original Data
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialogs */}
      <AddRowDialog
        project={addRowProject}
        onClose={() => setAddRowProject(null)}
        onAdd={addTimelineRow}
      />

      {canEdit && deletionStage ? (
        <ActivityDeletionDialog
          stage={deletionStage}
          impact={deletionImpact}
          busy={deleting}
          error={deletionError}
          onClose={() => setDeletionStage(null)}
          onContinue={() => {
            if (!canEdit || isReorderMode) return;
            setDeletionSelection(createEmptyDeletionSelection());
            setDeletionStage(null);
            setCellDialogState(null);
            setPopoverState(null);
            setNotesDialogRowId(null);
            setContextMenu(null);
          }}
          onDelete={() => void confirmActivityDeletion()}
        />
      ) : null}

      {statusToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-[10px] border border-border bg-surface px-3 py-2 text-xs font-medium text-foreground shadow-sm"
        >
          <span>{statusToast}</span>
          <button
            type="button"
            aria-label="Dismiss status notification"
            onClick={() => setStatusToast(null)}
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export { pad2 };
