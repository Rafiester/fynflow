import { parseTsv } from "@/features/push-notifications/paste";
import { buildSingleRowPatch, type RowValuePatch } from "./review-history";
import {
  EDITABLE_FIELD_ORDER,
  type EditableReviewField,
  type ReviewEditableValues,
  type ReviewRow,
} from "./review-model";
import { isValidCalendarDate } from "./review-validation";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Pure UTC calendar day shifting — cleanly handles month and year boundaries without DST drift.
 */
export function shiftDateString(dateStr: string, deltaDays: number): string {
  if (!isValidCalendarDate(dateStr) || !Number.isFinite(deltaDays)) return dateStr;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + Math.trunc(deltaDays)));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function computeBulkSetDate(
  rows: readonly ReviewRow[],
  selectedIds: ReadonlySet<string>,
  nextDate: string,
): RowValuePatch[] {
  const patches: RowValuePatch[] = [];
  for (const row of rows) {
    if (!selectedIds.has(row.rowId)) continue;
    const p = buildSingleRowPatch(row, { plannedDate: nextDate });
    if (p) patches.push(p);
  }
  return patches;
}

export function computeBulkSetTime(
  rows: readonly ReviewRow[],
  selectedIds: ReadonlySet<string>,
  nextTime: string,
): RowValuePatch[] {
  const patches: RowValuePatch[] = [];
  for (const row of rows) {
    if (!selectedIds.has(row.rowId)) continue;
    const p = buildSingleRowPatch(row, { plannedTime: nextTime });
    if (p) patches.push(p);
  }
  return patches;
}

export function computeBulkShiftDates(
  rows: readonly ReviewRow[],
  selectedIds: ReadonlySet<string>,
  deltaDays: number,
): RowValuePatch[] {
  const patches: RowValuePatch[] = [];
  for (const row of rows) {
    if (!selectedIds.has(row.rowId)) continue;
    if (!isValidCalendarDate(row.values.plannedDate)) continue;
    const nextDate = shiftDateString(row.values.plannedDate, deltaDays);
    const p = buildSingleRowPatch(row, { plannedDate: nextDate });
    if (p) patches.push(p);
  }
  return patches;
}

export interface DistributeDailyPreviewItem {
  rowId: string;
  title: string;
  fromDate: string;
  toDate: string;
  fromTime: string;
  toTime: string;
}

export function computeDistributeDaily(
  orderedVisibleRows: readonly ReviewRow[],
  selectedIds: ReadonlySet<string>,
  opts: {
    startDate: string;
    deliveryTime: string;
    includeWeekends: boolean;
    excludedDates: ReadonlySet<string>;
  },
): { preview: DistributeDailyPreviewItem[]; patches: RowValuePatch[] } {
  const preview: DistributeDailyPreviewItem[] = [];
  const patches: RowValuePatch[] = [];
  if (!isValidCalendarDate(opts.startDate)) return { preview, patches };

  let cursor = opts.startDate;
  const targets = orderedVisibleRows.filter((r) => selectedIds.has(r.rowId));

  for (const row of targets) {
    let guard = 0;
    while (guard < 400) {
      const [y, m, d] = cursor.split("-").map(Number);
      const dayOfWeek = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0=Sun, 6=Sat
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const isExcluded = opts.excludedDates.has(cursor);
      if ((!isWeekend || opts.includeWeekends) && !isExcluded) {
        break;
      }
      cursor = shiftDateString(cursor, 1);
      guard += 1;
    }

    preview.push({
      rowId: row.rowId,
      title: row.values.notificationTitle || row.values.campaignName,
      fromDate: row.values.plannedDate,
      toDate: cursor,
      fromTime: row.values.plannedTime,
      toTime: opts.deliveryTime,
    });
    const p = buildSingleRowPatch(row, {
      plannedDate: cursor,
      plannedTime: opts.deliveryTime,
    });
    if (p) patches.push(p);

    cursor = shiftDateString(cursor, 1);
  }

  return { preview, patches };
}

export function computeResetRowsPatches(
  rows: readonly ReviewRow[],
  targetIds?: ReadonlySet<string>,
): RowValuePatch[] {
  const patches: RowValuePatch[] = [];
  for (const row of rows) {
    if (targetIds && !targetIds.has(row.rowId)) continue;
    const p = buildSingleRowPatch(row, { ...row.original });
    if (p) patches.push(p);
  }
  return patches;
}

export interface PastePlanResult {
  patches: RowValuePatch[];
  affectedRows: number;
  affectedCells: number;
  overflowRows: number;
  ignoredCols: number;
}

/**
 * Parses clipboard TSV text starting from the active cell inside the ordered visible grid.
 * - Preserves quoted multiline content using the existing parseTsv() utility.
 * - Never overwrites read-only columns, campaign IDs, or approval status.
 * - Never silently adds new rows when pasted rows exceed grid capacity.
 * - Returns a single patch list so the entire paste is undone in one Undo operation.
 */
export function planSpreadsheetPaste(
  tsvText: string,
  orderedVisibleRows: readonly ReviewRow[],
  startRowId: string,
  startField: EditableReviewField,
): PastePlanResult {
  const matrix = parseTsv(tsvText);
  if (matrix.length === 0) {
    return { patches: [], affectedRows: 0, affectedCells: 0, overflowRows: 0, ignoredCols: 0 };
  }

  const startRowIdx = orderedVisibleRows.findIndex((r) => r.rowId === startRowId);
  const startColIdx = EDITABLE_FIELD_ORDER.indexOf(startField);
  if (startRowIdx < 0) {
    return { patches: [], affectedRows: 0, affectedCells: 0, overflowRows: 0, ignoredCols: 0 };
  }

  const fieldSequence: readonly EditableReviewField[] =
    startColIdx >= 0 ? EDITABLE_FIELD_ORDER : [startField];
  const baseColIdx = startColIdx >= 0 ? startColIdx : 0;

  const patches: RowValuePatch[] = [];
  let affectedCells = 0;
  let overflowRows = 0;
  let ignoredCols = 0;

  for (let rOff = 0; rOff < matrix.length; rOff += 1) {
    const targetRow = orderedVisibleRows[startRowIdx + rOff];
    if (!targetRow) {
      overflowRows += 1;
      continue;
    }
    const line = matrix[rOff]!;
    const rowUpdate: Partial<ReviewEditableValues> = {};
    for (let cOff = 0; cOff < line.length; cOff += 1) {
      const field = fieldSequence[baseColIdx + cOff];
      if (!field) {
        ignoredCols += 1;
        continue;
      }
      const rawVal = line[cOff] ?? "";
      rowUpdate[field] = rawVal;
      affectedCells += 1;
    }
    const p = buildSingleRowPatch(targetRow, rowUpdate);
    if (p) patches.push(p);
  }

  return {
    patches,
    affectedRows: patches.length,
    affectedCells,
    overflowRows,
    ignoredCols,
  };
}
