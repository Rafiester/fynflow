import type { ReviewEditableValues, ReviewRow } from "./review-model";

export const MAX_REVIEW_HISTORY = 50;

export interface RowValuePatch {
  rowId: string;
  before: Partial<ReviewEditableValues>;
  after: Partial<ReviewEditableValues>;
}

export interface ReviewHistoryEntry {
  label: string;
  patches: RowValuePatch[];
}

export interface ReviewHistoryState {
  undoStack: ReviewHistoryEntry[];
  redoStack: ReviewHistoryEntry[];
}

export function createEmptyHistory(): ReviewHistoryState {
  return { undoStack: [], redoStack: [] };
}

/**
 * Records a new patch entry (single cell edit, multi-cell paste, or bulk action)
 * while clearing the redo stack and bounding history length to MAX_REVIEW_HISTORY (50).
 * Stores lightweight scalar/reference patches only — never binary image data.
 */
export function pushHistoryEntry(
  state: ReviewHistoryState,
  entry: ReviewHistoryEntry,
): ReviewHistoryState {
  if (entry.patches.length === 0) return state;
  const nextUndo = [...state.undoStack, entry];
  if (nextUndo.length > MAX_REVIEW_HISTORY) {
    nextUndo.splice(0, nextUndo.length - MAX_REVIEW_HISTORY);
  }
  return {
    undoStack: nextUndo,
    redoStack: [],
  };
}

export function applyPatchesToRows(
  rows: readonly ReviewRow[],
  patches: readonly RowValuePatch[],
  direction: "before" | "after",
): ReviewRow[] {
  if (patches.length === 0) return [...rows];
  const byId = new Map<string, Partial<ReviewEditableValues>>();
  for (const p of patches) {
    const existing = byId.get(p.rowId) ?? {};
    byId.set(p.rowId, { ...existing, ...(direction === "before" ? p.before : p.after) });
  }
  return rows.map((row) => {
    const delta = byId.get(row.rowId);
    if (!delta) return row;
    return {
      ...row,
      values: {
        ...row.values,
        ...delta,
      },
    };
  });
}

export function undoReviewHistory(
  rows: readonly ReviewRow[],
  history: ReviewHistoryState,
): { rows: ReviewRow[]; history: ReviewHistoryState; label: string | null } {
  if (history.undoStack.length === 0) {
    return { rows: [...rows], history, label: null };
  }
  const entry = history.undoStack[history.undoStack.length - 1]!;
  return {
    rows: applyPatchesToRows(rows, entry.patches, "before"),
    history: {
      undoStack: history.undoStack.slice(0, -1),
      redoStack: [...history.redoStack, entry].slice(-MAX_REVIEW_HISTORY),
    },
    label: entry.label,
  };
}

export function redoReviewHistory(
  rows: readonly ReviewRow[],
  history: ReviewHistoryState,
): { rows: ReviewRow[]; history: ReviewHistoryState; label: string | null } {
  if (history.redoStack.length === 0) {
    return { rows: [...rows], history, label: null };
  }
  const entry = history.redoStack[history.redoStack.length - 1]!;
  return {
    rows: applyPatchesToRows(rows, entry.patches, "after"),
    history: {
      undoStack: [...history.undoStack, entry].slice(-MAX_REVIEW_HISTORY),
      redoStack: history.redoStack.slice(0, -1),
    },
    label: entry.label,
  };
}

/**
 * Helper to create a patch diff for a single row edit, honoring campaignName auto-follow.
 */
export function buildSingleRowPatch(
  row: ReviewRow,
  update: Partial<ReviewEditableValues>,
): RowValuePatch | null {
  const effectiveAfter: Partial<ReviewEditableValues> = { ...update };
  // Auto-follow campaignName from notificationTitle unless manually overridden.
  if (
    "notificationTitle" in update &&
    !("campaignName" in update) &&
    !row.values.campaignNameManual &&
    typeof update.notificationTitle === "string"
  ) {
    effectiveAfter.campaignName = update.notificationTitle.slice(0, 120);
  }
  if ("campaignName" in update) {
    effectiveAfter.campaignNameManual = true;
  }

  const before: Partial<ReviewEditableValues> = {};
  const after: Partial<ReviewEditableValues> = {};
  let changed = false;

  for (const key of Object.keys(effectiveAfter) as (keyof ReviewEditableValues)[]) {
    const nextVal = effectiveAfter[key];
    const prevVal = row.values[key];
    if (key === "image") {
      const prevJson = JSON.stringify(prevVal);
      const nextJson = JSON.stringify(nextVal);
      if (prevJson !== nextJson) {
        (before as Record<string, unknown>)[key] = prevVal;
        (after as Record<string, unknown>)[key] = nextVal;
        changed = true;
      }
    } else if (prevVal !== nextVal) {
      (before as Record<string, unknown>)[key] = prevVal;
      (after as Record<string, unknown>)[key] = nextVal;
      changed = true;
    }
  }

  return changed ? { rowId: row.rowId, before, after } : null;
}
