"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Eraser,
  Lock,
  MessageSquarePlus,
  Minus,
  Pencil,
  Plus,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { plainDocument } from "@/features/excel/parser-boundary";
import { sanitizeRichTextHtml } from "@/lib/utils/sanitize-html";
import { cn } from "@/lib/utils/cn";
import {
  NO_COLOR_OVERRIDE,
  TIMELINE_COLOR_PALETTE,
  resolveTimelineDisplayColor,
} from "@/lib/utils/timeline-colors";
import type { RichTextJson, TimelineCell } from "@/types/domain";

export interface PopoverAnchorRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export function CompactCellPopover({
  cells,
  projectName,
  rowName,
  readOnly,
  anchorRect,
  canFillNextWeek,
  onFillNextWeek,
  onOpenRichEditor,
  onClose,
}: {
  cells: TimelineCell[];
  projectName: string;
  rowName: string;
  readOnly: boolean;
  anchorRect: PopoverAnchorRect;
  canFillNextWeek: boolean;
  onFillNextWeek: (color: string | null) => void;
  onOpenRichEditor: (cellKey: string) => void;
  onClose: () => void;
}) {
  const { saveTimelineCellEdit, saveTimelineCellColors, upsertManualOverride } =
    useReportingStore();

  const popoverRef = useRef<HTMLDivElement>(null);
  const primary = cells[0]!;
  const isMulti = cells.length > 1;

  const [editingComment, setEditingComment] = useState(false);
  const [commentDraft, setCommentDraft] = useState(() => {
    if (primary.manualComment) return primary.manualComment;
    if (primary.commentHtml) {
      return primary.commentHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    }
    return primary.generatedComments.join("\n");
  });
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const importedFill = primary.entries.find((e) => e.excel)?.excel?.fill;
  const activeSwatch = useMemo(() => {
    if (primary.cellColor === NO_COLOR_OVERRIDE) return null;
    return resolveTimelineDisplayColor(primary.cellColor ?? importedFill ?? null);
  }, [primary.cellColor, importedFill]);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  const positionStyle = useMemo<React.CSSProperties>(() => {
    const width = 296;
    const estHeight = editingComment ? 360 : 280;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;

    const placeAbove = anchorRect.bottom + estHeight > vh - 12 && anchorRect.top > estHeight;
    const top = placeAbove
      ? Math.max(12, anchorRect.top - estHeight - 6)
      : Math.min(vh - estHeight - 12, anchorRect.bottom + 6);
    const left = Math.max(12, Math.min(anchorRect.left, vw - width - 12));
    return { top, left, width };
  }, [anchorRect, editingComment]);

  function applyColor(nextColor: string | null) {
    if (readOnly) return;
    saveTimelineCellColors({
      cells: cells.map((c) => {
        const hasFallback =
          c.entries.length > 0 || c.linkedTasks.length > 0 || c.finalCount > 0;
        const resolved =
          nextColor === NO_COLOR_OVERRIDE && !hasFallback ? null : nextColor;
        return {
          projectId: c.projectId,
          rowId: c.rowId,
          year: c.year,
          month: c.month,
          week: c.week,
          cellColor: resolved,
        };
      }),
    });
  }

  function handleSaveComment() {
    if (readOnly || isMulti) return;
    const trimmed = commentDraft.trim();
    const doc = plainDocument(trimmed) as RichTextJson;
    const html = trimmed
      ? sanitizeRichTextHtml(
          trimmed
            .split("\n")
            .map((line) => `<p>${line.replace(/[<>&]/g, (ch) => (ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : "&amp;"))}</p>`)
            .join(""),
        )
      : "";
    saveTimelineCellEdit({
      projectId: primary.projectId,
      rowId: primary.rowId,
      year: primary.year,
      month: primary.month,
      week: primary.week,
      overriddenCount: primary.hasManualOverride ? primary.finalCount : null,
      isLocked: primary.isLocked,
      comment: {
        plainText: trimmed,
        commentJson: doc,
        commentHtml: html,
        sourceSnapshot: primary.generatedComments.join("\n"),
      },
    });
    setEditingComment(false);
  }

  function handleRemoveComment() {
    if (readOnly || isMulti) return;
    const hasSourceComments =
      primary.generatedComments.length > 0 ||
      primary.entries.some((e) => !e.excel && Boolean(e.notes || e.title));
    saveTimelineCellEdit({
      projectId: primary.projectId,
      rowId: primary.rowId,
      year: primary.year,
      month: primary.month,
      week: primary.week,
      overriddenCount: primary.hasManualOverride ? primary.finalCount : null,
      isLocked: primary.isLocked,
      clearComment: { hasSourceComments },
    });
    setCommentDraft("");
    setEditingComment(false);
  }

  function handleAdjustCount(nextCount: number) {
    if (readOnly || isMulti) return;
    const normalized = Math.max(0, Math.min(999, Math.round(nextCount)));
    const overriddenCount =
      normalized === primary.baseCount ? null : normalized;
    saveTimelineCellEdit({
      projectId: primary.projectId,
      rowId: primary.rowId,
      year: primary.year,
      month: primary.month,
      week: primary.week,
      overriddenCount,
      isLocked: primary.isLocked,
    });
  }

  function handleClearAllConfirmed() {
    if (readOnly) return;
    for (const c of cells) {
      const hasSourceComments =
        c.generatedComments.length > 0 ||
        c.entries.some((e) => !e.excel && Boolean(e.notes || e.title));
      const hasSourceFillOrCount =
        c.entries.length > 0 || c.linkedTasks.length > 0 || c.baseCount > 0;
      saveTimelineCellEdit({
        projectId: c.projectId,
        rowId: c.rowId,
        year: c.year,
        month: c.month,
        week: c.week,
        overriddenCount: c.baseCount > 0 ? 0 : null,
        isLocked: false,
        cellColor: hasSourceFillOrCount ? NO_COLOR_OVERRIDE : null,
        clearComment: { hasSourceComments },
      });
    }
    setConfirmClearAll(false);
    onClose();
  }

  const displayCommentText = primary.hasComment
    ? primary.manualComment ||
      (primary.commentHtml
        ? primary.commentHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
        : "") ||
      primary.generatedComments.join("\n")
    : "";

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Edit timeline cell"
      style={positionStyle}
      data-lenis-prevent
      className="fixed z-50 max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-dropdown border border-border bg-popover p-3 text-xs text-popover-foreground shadow-overlay"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-border pb-2">
        <div className="min-w-0">
          <div className="truncate font-semibold text-foreground">{rowName}</div>
          <div className="truncate text-support text-muted-foreground tabular-nums-mono">
            {projectName} · {isMulti ? `${cells.length} consecutive weeks` : primary.dateRangeLabel}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!readOnly && !isMulti ? (
            <button
              type="button"
              aria-label={primary.isLocked ? "Unlock cell" : "Lock cell"}
              title={primary.isLocked ? "Locked against sync updates" : "Lock cell"}
              onClick={() =>
                upsertManualOverride({
                  projectId: primary.projectId,
                  rowId: primary.rowId,
                  year: primary.year,
                  month: primary.month,
                  week: primary.week,
                  overriddenCount: primary.hasManualOverride ? primary.finalCount : null,
                  reason: primary.overrideReason,
                  manualComment: primary.manualComment,
                  cellColor: primary.cellColor ?? null,
                  isLocked: !primary.isLocked,
                })
              }
              className={cn(
                "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground",
                primary.isLocked && "text-foreground bg-muted",
              )}
            >
              {primary.isLocked ? (
                <Lock className="size-3.5" aria-hidden="true" />
              ) : (
                <Unlock className="size-3.5" aria-hidden="true" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Close cell editor"
            onClick={onClose}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-2.5 space-y-3">
        {/* Color Palette */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted-foreground">
              Cell color {isMulti ? `(${cells.length} cells)` : ""}
            </span>
            {!readOnly && !isMulti && canFillNextWeek && activeSwatch ? (
              <button
                type="button"
                onClick={() => onFillNextWeek(activeSwatch.lightBg)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-link hover:underline"
              >
                <span>Fill next wk</span>
                <ArrowRight className="size-3" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {TIMELINE_COLOR_PALETTE.map((swatch) => {
              const selected = !isMulti && activeSwatch?.id === swatch.id;
              return (
                <button
                  key={swatch.id}
                  type="button"
                  disabled={readOnly}
                  aria-label={`Color ${swatch.label}`}
                  aria-pressed={selected}
                  title={swatch.label}
                  onClick={() => applyColor(swatch.lightBg)}
                  style={
                    {
                      "--swatch-light": swatch.lightBg,
                      "--swatch-dark": swatch.darkBg,
                    } as React.CSSProperties
                  }
                  className={cn(
                    "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] border border-border bg-[var(--swatch-light)] dark:bg-[var(--swatch-dark)] transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:opacity-50",
                    selected && "ring-2 ring-foreground ring-offset-1 ring-offset-popover",
                  )}
                >
                  {selected ? <Check className="size-3 text-foreground" aria-hidden="true" /> : null}
                </button>
              );
            })}
            <button
              type="button"
              disabled={readOnly}
              aria-label="No Color"
              title="No Color"
              onClick={() => applyColor(NO_COLOR_OVERRIDE)}
              className={cn(
                "inline-flex h-6 cursor-pointer items-center gap-1 rounded-[5px] border border-border bg-surface px-2 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
                !isMulti && !activeSwatch && "ring-2 ring-border-strong",
              )}
            >
              No Color
            </button>
          </div>
          {!isMulti && !readOnly ? (
            <p className="text-[10px] text-muted-foreground">
              Tip: Shift+Click another week in this row to color a range.
            </p>
          ) : null}
        </div>

        {/* Comments (Single Cell) */}
        {!isMulti ? (
          <div className="space-y-1.5 border-t border-border/70 pt-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                Comment
              </span>
              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenRichEditor(primary.cellKey);
                  }}
                  className="cursor-pointer text-[11px] font-medium text-link hover:underline"
                >
                  Rich Editor
                </button>
              ) : null}
            </div>

            {editingComment && !readOnly ? (
              <div className="space-y-1.5">
                <Textarea
                  rows={3}
                  autoFocus
                  aria-label="Cell comment"
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      handleSaveComment();
                    }
                  }}
                  placeholder="Write a cell note or activity comment..."
                  className="min-h-18 px-2.5 py-1.5 text-xs"
                />
                <div className="flex justify-end gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setEditingComment(false)}
                  >
                    Cancel
                  </Button>
                  <Button size="xs" onClick={handleSaveComment}>
                    Save Comment
                  </Button>
                </div>
              </div>
            ) : primary.hasComment ? (
              <div className="space-y-1.5">
                <p className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words rounded-control border border-border/70 bg-muted/25 px-2 py-1.5 text-[11px] leading-snug text-foreground">
                  {displayCommentText}
                </p>
                {!readOnly ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setCommentDraft(displayCommentText);
                        setEditingComment(true);
                      }}
                    >
                      <Pencil className="size-3" aria-hidden="true" />
                      Edit Comment
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-destructive hover:bg-primary-subtle"
                      onClick={handleRemoveComment}
                    >
                      <Trash2 className="size-3" aria-hidden="true" />
                      Remove
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : !readOnly ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setCommentDraft("");
                  setEditingComment(true);
                }}
              >
                <MessageSquarePlus className="size-3" aria-hidden="true" />
                Add Comment
              </Button>
            ) : (
              <p className="text-[11px] text-muted-foreground">No comment recorded.</p>
            )}
          </div>
        ) : null}

        {/* Underlying Count & Clear All */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
          {!isMulti ? (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Count:</span>
              {readOnly ? (
                <span className="font-semibold tabular-nums-mono">{primary.finalCount}</span>
              ) : (
                <div className="inline-flex items-center rounded border border-border bg-surface">
                  <button
                    type="button"
                    aria-label="Decrease count"
                    disabled={primary.finalCount <= 0}
                    onClick={() => handleAdjustCount(primary.finalCount - 1)}
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center border-r border-border text-muted-foreground hover:bg-muted disabled:opacity-40"
                  >
                    <Minus className="size-3" aria-hidden="true" />
                  </button>
                  <span className="min-w-7 px-1.5 text-center font-semibold tabular-nums-mono">
                    {primary.finalCount}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase count"
                    disabled={primary.finalCount >= 999}
                    onClick={() => handleAdjustCount(primary.finalCount + 1)}
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center border-l border-border text-muted-foreground hover:bg-muted disabled:opacity-40"
                  >
                    <Plus className="size-3" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-muted-foreground">Batch range selected</span>
          )}

          {!readOnly ? (
            confirmClearAll ? (
              <div className="flex items-center gap-1">
                <Button size="xs" variant="destructive" onClick={handleClearAllConfirmed}>
                  Confirm Clear
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirmClearAll(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setConfirmClearAll(true)}
              >
                <Eraser className="size-3" aria-hidden="true" />
                Clear All
              </Button>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
