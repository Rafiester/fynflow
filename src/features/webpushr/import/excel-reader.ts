import {
  MAX_IMPORT_DECOMPRESSED_BYTES,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  MAX_IMPORT_WORKSHEETS,
  type ParsedSpreadsheetData,
  type RawImportCell,
  type RawImportRow,
} from "./import-model";

const MAX_WORKBOOK_ARCHIVE_ENTRIES = 1200;

/**
 * Lightweight OOXML ZIP pre-check before passing buffers to ExcelJS.
 * Protects memory even when supporting workbooks with up to 250 worksheets.
 */
async function precheckWorkbookArchive(buffer: ArrayBuffer): Promise<void> {
  if (buffer.byteLength <= 0) {
    throw new Error("The selected Excel file is empty.");
  }
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error("Excel file exceeds the 10 MB limit.");
  }
  const view = new DataView(buffer);
  if (buffer.byteLength < 22 || view.getUint32(0, true) !== 0x04034b50) {
    throw new Error("The selected file is not a valid .xlsx Excel workbook.");
  }
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files);
  if (entries.length > MAX_WORKBOOK_ARCHIVE_ENTRIES) {
    throw new Error("Workbook archive contains too many internal entries.");
  }
  let declaredBytes = 0;
  for (const entry of entries) {
    if (
      (entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name) ||
      /(^\/|\\|\.\.|vbaProject\.bin$)/i.test(entry.name)
    ) {
      throw new Error("Workbook archive contains unsafe paths or unsupported macros.");
    }
    const size =
      (entry as unknown as { _data?: { uncompressedSize?: number } })._data
        ?.uncompressedSize ?? 0;
    if (size > 0) declaredBytes += size;
    if (declaredBytes > MAX_IMPORT_DECOMPRESSED_BYTES) {
      throw new Error("Workbook exceeds the safe decompressed size limit (50 MB).");
    }
  }
}

function extractCellValue(cellValue: unknown): RawImportCell {
  if (cellValue === null || cellValue === undefined) {
    return { raw: null, text: "" };
  }
  if (cellValue instanceof Date) {
    return { raw: cellValue, text: cellValue.toISOString().slice(0, 10) };
  }
  if (typeof cellValue === "number") {
    return { raw: cellValue, text: String(cellValue) };
  }
  if (typeof cellValue === "boolean") {
    return { raw: cellValue ? "TRUE" : "FALSE", text: cellValue ? "TRUE" : "FALSE" };
  }
  if (typeof cellValue === "string") {
    return { raw: cellValue, text: cellValue };
  }
  if (typeof cellValue === "object") {
    const obj = cellValue as Record<string, unknown>;
    // RichText cell: concatenate runs preserving newlines and punctuation.
    if (Array.isArray(obj.richText)) {
      const joined = (obj.richText as { text?: string }[])
        .map((part) => part.text ?? "")
        .join("");
      return { raw: joined, text: joined };
    }
    // Hyperlink cell: preserve richText/string display text AND target URL when present.
    if (typeof obj.hyperlink === "string") {
      const display = obj.text !== undefined && obj.text !== null
        ? extractCellValue(obj.text).text
        : "";
      const trimmedDisplay = display.trim();
      const targetUrl = obj.hyperlink.trim();
      if (!trimmedDisplay) {
        return { raw: targetUrl, text: targetUrl };
      }
      const combined = /https?:\/\//i.test(trimmedDisplay) || !targetUrl
        ? display
        : `${trimmedDisplay}\n${targetUrl}`;
      return { raw: combined, text: combined };
    }
    // Formula cell: use cached result ONLY — never execute formulas!
    if ("formula" in obj || "sharedFormula" in obj) {
      if (obj.result === undefined || obj.result === null) {
        return { raw: null, text: "", formulaMissingCache: true };
      }
      return extractCellValue(obj.result);
    }
  }
  const fallback = String(cellValue);
  return { raw: fallback, text: fallback };
}

/**
 * Lazy-loads ExcelJS only when the user actually imports an .xlsx file.
 * Reads workbook metadata and worksheet names without parsing all rows.
 */
export async function listExcelWorksheets(buffer: ArrayBuffer): Promise<string[]> {
  await precheckWorkbookArchive(buffer);
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  if (workbook.worksheets.length > MAX_IMPORT_WORKSHEETS) {
    throw new Error(`Workbook exceeds the ${MAX_IMPORT_WORKSHEETS} worksheet safety limit.`);
  }
  return workbook.worksheets.map((ws) => ws.name);
}

/**
 * Parses a single selected worksheet INCLUDING hidden rows, preserving 1-based row numbers.
 * Runs purely in the browser (never uploads the full workbook to Vercel).
 */
export async function parseExcelWorksheet(
  buffer: ArrayBuffer,
  worksheetName: string,
  fileName: string,
): Promise<ParsedSpreadsheetData> {
  await precheckWorkbookArchive(buffer);
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const ws = workbook.getWorksheet(worksheetName);
  if (!ws) {
    throw new Error(`Worksheet "${worksheetName}" was not found.`);
  }

  const date1904 = Boolean(
    (workbook.properties as { date1904?: boolean } | undefined)?.date1904,
  );
  const hasAutoFilter = Boolean(ws.autoFilter);
  const maxRow = Math.min(ws.rowCount, MAX_IMPORT_ROWS);
  let columnCount = 0;
  const rows: RawImportRow[] = [];

  for (let rowNumber = 1; rowNumber <= maxRow; rowNumber += 1) {
    const row = ws.getRow(rowNumber);
    const width = Math.min(row.cellCount, 60);
    if (width > columnCount) columnCount = width;
    const cells: RawImportCell[] = [];
    let hasValue = false;
    for (let col = 1; col <= width; col += 1) {
      const rawCell = row.getCell(col);
      // Skip horizontally merged duplicate cells (e.g. merged header D8:E8)
      // so ExcelJS does not fabricate duplicate column headers or duplicate values.
      const isHorizontalMergeDuplicate =
        rawCell.isMerged &&
        rawCell.master &&
        rawCell.master.row === rawCell.row &&
        rawCell.master.col !== rawCell.col;
      const cell = isHorizontalMergeDuplicate
        ? { raw: null, text: "" }
        : extractCellValue(rawCell.value);
      if (cell.text.trim() || cell.formulaMissingCache) hasValue = true;
      cells.push(cell);
    }
    if (!hasValue && !row.hidden) continue;
    rows.push({
      rowNumber,
      hidden: Boolean(row.hidden),
      cells,
    });
  }

  // Pad rows to uniform columnCount for mapping UI stability.
  for (const row of rows) {
    while (row.cells.length < columnCount) {
      row.cells.push({ raw: null, text: "" });
    }
  }

  return {
    sourceType: "excel",
    fileName,
    worksheetName,
    date1904,
    hasAutoFilter,
    rows,
    columnCount,
  };
}
