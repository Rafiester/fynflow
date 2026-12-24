import { readFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import {
  calculateQuotationTotals,
  computeQuotationItemTotal,
  type QuotationDocument,
} from "./model";
import {
  resolveEffectiveTemplate,
  resolveTemplatePlaceholders,
} from "./template-model";

function toArgb(hex: string, fallback: string): string {
  const clean = hex.replace("#", "").trim();
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `FF${clean.toUpperCase()}` : fallback;
}

function parseLogoDataUrl(dataUrl?: string | null): { buffer: Buffer; extension: "png" | "jpeg" } | null {
  if (!dataUrl) return null;
  const pngMatch = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
  if (pngMatch) return { buffer: Buffer.from(pngMatch[1]!, "base64"), extension: "png" };
  const jpgMatch = /^data:image\/jpeg;base64,(.+)$/.exec(dataUrl);
  if (jpgMatch) return { buffer: Buffer.from(jpgMatch[1]!, "base64"), extension: "jpeg" };
  return null;
}

const TEMPLATE_PATH = path.join(
  process.cwd(),
  "src",
  "features",
  "quotation",
  "assets",
  "quotation-template.xlsx",
);

const LOGO_PATH = path.join(
  process.cwd(),
  "src",
  "features",
  "quotation",
  "assets",
  "floothink-logo.png",
);

const COLORS = {
  primaryPurple: "FF2D2066",
  headerTitle: "FF4A4A6A",
  bodyText: "FF1A1A2E",
  black: "FF000000",
  white: "FFFFFFFF",
  totalFill: "FFD1C4E9",
  subFill: "FFEDE7F6",
  borderThin: "FF000000",
  dottedBorder: "FF71717A",
} as const;

const COL_WIDTHS = [4.13, 27.63, 19, 9.25, 23.63, 22.88, 23.25, 16.63, 28.88, 16.75];

const THIN_BORDER_COLOR = { argb: COLORS.borderThin };
const DOTTED_BORDER_COLOR = { argb: COLORS.dottedBorder };

function thinBox(): Partial<ExcelJS.Borders> {
  return {
    top: { style: "thin", color: THIN_BORDER_COLOR },
    bottom: { style: "thin", color: THIN_BORDER_COLOR },
    left: { style: "thin", color: THIN_BORDER_COLOR },
    right: { style: "thin", color: THIN_BORDER_COLOR },
  };
}

/**
 * Prevents spreadsheet formula injection from user-entered strings.
 * Prefixes values starting with =, +, -, @, tab, or carriage return with an apostrophe
 * so Microsoft Excel / LibreOffice / Google Sheets always treat them as plain text.
 */
export function sanitizeSpreadsheetText(raw: string): string {
  if (!raw) return "";
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/^[=+\-@\t]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

/**
 * Estimates a safe row height in points for wrapped text inside a given column width.
 */
function estimateRowHeight(
  text: string,
  columnWidthChars: number,
  fontSize = 9,
  minHeight = 16.5,
): number {
  if (!text) return minHeight;
  const lineHeight = fontSize * 1.48;
  const usableChars = Math.max(10, Math.floor(columnWidthChars * (10 / fontSize) * 0.92));
  const paragraphs = text.split("\n");
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(p.length / usableChars));
  }
  return Math.max(minHeight, Math.ceil(lines * lineHeight + 5));
}

function parseIsoDateUtc(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

function pctLabel(pct: number): string {
  return Number.isInteger(pct) ? `${pct}%` : `${Number(pct.toFixed(2))}%`;
}

function applyRangeBorder(
  ws: ExcelJS.Worksheet,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  style: ExcelJS.BorderStyle,
  color: { argb: string },
) {
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = ws.getRow(r).getCell(c);
      const prev = cell.border ?? {};
      cell.border = {
        top: r === r1 ? { style, color } : prev.top,
        bottom: r === r2 ? { style, color } : prev.bottom,
        left: c === c1 ? { style, color } : prev.left,
        right: c === c2 ? { style, color } : prev.right,
      };
    }
  }
}

export interface ExportQuotationOptions {
  templateBuffer?: Buffer;
  logoBuffer?: Buffer;
}

/**
 * Generates a native, editable `.xlsx` quotation preserving the exact layout,
 * branding logo, typography, colors, borders, column widths, merged blocks,
 * payment terms, approval placeholders, footer, and portrait print setup
 * from the sanitized reference template (`Landing Page Jimny 3 Doors Auto`).
 *
 * Exports ONLY a single `"Quotation"` worksheet with live Excel formulas
 * and zero internal calculator metadata or historical signatures.
 */
export async function exportQuotationToXlsx(
  doc: QuotationDocument,
  options: ExportQuotationOptions = {},
): Promise<Buffer> {
  const tpl = resolveEffectiveTemplate(doc.templateSnapshot);
  const PRIMARY_ARGB = toArgb(tpl.document.primaryColor, COLORS.primaryPurple);
  const SECONDARY_ARGB = toArgb(tpl.document.secondaryColor, COLORS.headerTitle);
  const HEADER_BG_ARGB = toArgb(tpl.document.headerBgColor, PRIMARY_ARGB);
  const TOTAL_FILL_ARGB = toArgb(tpl.document.totalRowColor, COLORS.totalFill);
  const SUB_FILL_ARGB = toArgb(tpl.document.tintRowColor, COLORS.subFill);

  const customLogo = parseLogoDataUrl(tpl.agency.logoDataUrl);
  const [tplBuf, logoBuf] = await Promise.all([
    options.templateBuffer ? Promise.resolve(options.templateBuffer) : readFile(TEMPLATE_PATH),
    options.logoBuffer
      ? Promise.resolve(options.logoBuffer)
      : customLogo
        ? Promise.resolve(customLogo.buffer)
        : readFile(LOGO_PATH),
  ]);
  const logoExtension: "png" | "jpeg" = customLogo?.extension ?? "png";

  // Load sanitized template to verify integrity & extract metadata, then write clean single-sheet output
  // so stale merges/rows/hidden caches from template editing can never leak.
  const tplWb = new ExcelJS.Workbook();
  await tplWb.xlsx.load(tplBuf as unknown as ArrayBuffer);

  const wb = new ExcelJS.Workbook();
  wb.creator = "FynFlow Quotation Builder";
  wb.company = sanitizeSpreadsheetText(doc.header.agencyName || "Floothink 360 Agency");
  wb.title = sanitizeSpreadsheetText(
    `${doc.header.title} ${doc.header.year}`.trim() || "Quotation",
  );
  wb.created = new Date();
  wb.modified = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const ws = wb.addWorksheet("Quotation", {
    views: [
      {
        showGridLines: false,
        zoomScale: 100,
        zoomScaleNormal: 100,
      },
    ],
    pageSetup: {
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      orientation: "portrait",
      paperSize: 9, // A4
      horizontalCentered: true,
      verticalCentered: false,
      margins: {
        left: 0.7,
        right: 0.7,
        top: 0.75,
        bottom: 0.75,
        header: 0,
        footer: 0,
      },
      showRowColHeaders: false,
      showGridLines: false,
    },
  });

  // 1. Exact column widths from reference worksheet
  COL_WIDTHS.forEach((width, idx) => {
    ws.getColumn(idx + 1).width = width;
  });

  // 2. Embedded agency logo ONLY (no historical signature image!)
  const logoId = wb.addImage({
    buffer: logoBuf as unknown as ExcelJS.Buffer,
    extension: logoExtension,
  });
  ws.addImage(logoId, {
    tl: { col: 0, row: 0 },
    ext: { width: 220, height: 55 },
  });

  // 3. Header rows (Row 1–7) matching reference geometry
  ws.getRow(1).height = 30.75;
  ws.mergeCells("A1:J1");

  ws.getRow(2).height = 30.75;
  ws.mergeCells("A2:J2");
  const titleText = [doc.header.title, doc.header.year, doc.header.agencyName]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" ");
  const titleCell = ws.getCell("A2");
  titleCell.value = sanitizeSpreadsheetText(titleText || "Quotation");
  titleCell.font = {
    name: "Arial",
    size: 18,
    bold: true,
    color: { argb: COLORS.headerTitle },
  };
  titleCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: COLORS.white },
  };
  titleCell.alignment = { horizontal: "center", vertical: "middle" };

  ws.getRow(3).height = 4.5;

  const metaLabelFont: Partial<ExcelJS.Font> = {
    name: "Arial",
    size: 10,
    bold: true,
    color: { argb: COLORS.primaryPurple },
  };
  const metaValFont: Partial<ExcelJS.Font> = {
    name: "Arial",
    size: 10,
    color: { argb: COLORS.bodyText },
  };

  ws.getRow(4).height = 18;
  ws.mergeCells("A4:B4");
  ws.getCell("A4").value = "Attention :";
  ws.getCell("A4").font = metaLabelFont;
  ws.getCell("A4").alignment = { vertical: "middle" };
  ws.mergeCells("C4:E4");
  ws.getCell("C4").value = sanitizeSpreadsheetText(doc.header.attention);
  ws.getCell("C4").font = metaValFont;
  ws.getCell("C4").alignment = { vertical: "middle", wrapText: true };
  ws.getCell("H4").value = "Date :";
  ws.getCell("H4").font = metaLabelFont;
  ws.getCell("H4").alignment = { horizontal: "right", vertical: "middle" };
  ws.mergeCells("I4:J4");
  const dateObj = parseIsoDateUtc(doc.header.quotationDate);
  if (dateObj) {
    ws.getCell("I4").value = dateObj;
    ws.getCell("I4").numFmt = 'd" "mmm" "yyyy';
  } else {
    ws.getCell("I4").value = sanitizeSpreadsheetText(doc.header.quotationDate);
  }
  ws.getCell("I4").font = metaValFont;
  ws.getCell("I4").alignment = { horizontal: "left", vertical: "middle" };

  ws.getRow(5).height = 18;
  ws.mergeCells("A5:B5");
  ws.getCell("A5").value = "Company :";
  ws.getCell("A5").font = metaLabelFont;
  ws.getCell("A5").alignment = { vertical: "middle" };
  ws.mergeCells("C5:E5");
  ws.getCell("C5").value = sanitizeSpreadsheetText(doc.header.company);
  ws.getCell("C5").font = metaValFont;
  ws.getCell("C5").alignment = { vertical: "middle", wrapText: true };
  ws.getCell("H5").value = "Quote Number :";
  ws.getCell("H5").font = metaLabelFont;
  ws.getCell("H5").alignment = { horizontal: "right", vertical: "middle" };
  ws.mergeCells("I5:J5");
  ws.getCell("I5").value = sanitizeSpreadsheetText(doc.header.quoteNumber);
  ws.getCell("I5").font = metaValFont;
  ws.getCell("I5").alignment = { horizontal: "left", vertical: "middle" };

  ws.getRow(6).height = 18;
  ws.mergeCells("A6:B6");
  ws.getCell("A6").value = "Project Name :";
  ws.getCell("A6").font = metaLabelFont;
  ws.getCell("A6").alignment = { vertical: "middle" };
  ws.mergeCells("C6:E6");
  ws.getCell("C6").value = sanitizeSpreadsheetText(doc.header.projectName);
  ws.getCell("C6").font = metaValFont;
  ws.getCell("C6").alignment = { vertical: "middle", wrapText: true };
  ws.mergeCells("I6:J6");

  const resolvedIntroText = resolveTemplatePlaceholders(
    doc.header.introText || tpl.document.introText,
    {
      year: doc.header.year,
      client: doc.header.company,
      project: doc.header.projectName,
      agency: doc.header.agencyName || tpl.agency.displayName,
      quotation_number: doc.header.quoteNumber,
    },
  );
  ws.mergeCells("A7:J7");
  const introCell = ws.getCell("A7");
  introCell.value = sanitizeSpreadsheetText(resolvedIntroText);
  introCell.font = { name: "Arial", size: 9, color: { argb: COLORS.bodyText } };
  introCell.alignment = { vertical: "middle", wrapText: true };
  ws.getRow(7).height = estimateRowHeight(resolvedIntroText, 180, 9, 20);

  // 4. Table header (Row 8)
  const HEADER_ROW = 8;
  ws.getRow(HEADER_ROW).height = 24;
  ws.mergeCells(`D${HEADER_ROW}:E${HEADER_ROW}`);
  ws.mergeCells(`F${HEADER_ROW}:G${HEADER_ROW}`);
  for (let c = 1; c <= 10; c++) {
    const cell = ws.getRow(HEADER_ROW).getCell(c);
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: HEADER_BG_ARGB },
    };
    cell.font = {
      name: "Arial",
      size: 9,
      bold: true,
      color: { argb: COLORS.white },
    };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = thinBox();
  }
  const th = tpl.document.tableHeaders;
  ws.getCell(`A${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.no || "No");
  ws.getCell(`B${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.item || "Item");
  ws.getCell(`C${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.description || "Description");
  ws.getCell(`D${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.qty || "Qty");
  ws.getCell(`F${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.freq || "Freq");
  ws.getCell(`H${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.priceUnit || "Price/Unit");
  ws.getCell(`I${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.total || "Total");
  ws.getCell(`J${HEADER_ROW}`).value = sanitizeSpreadsheetText(th.remarks || "Remarks");

  // 5. Dynamic Items & Scope Rows (starting at Row 9)
  const FIRST_ITEM_ROW = 9;
  const totals = calculateQuotationTotals(doc);
  let cursor = FIRST_ITEM_ROW;

  const baseCellFont: Partial<ExcelJS.Font> = {
    name: "Arial",
    size: 9,
    color: { argb: COLORS.black },
  };
  const boldCellFont: Partial<ExcelJS.Font> = {
    name: "Arial",
    size: 9,
    bold: true,
    color: { argb: COLORS.black },
  };

  if (doc.items.length === 0) {
    const r = cursor;
    ws.getRow(r).height = 24;
    ws.mergeCells(`B${r}:C${r}`);
    ws.getCell(`A${r}`).value = 1;
    ws.getCell(`A${r}`).font = boldCellFont;
    ws.getCell(`A${r}`).alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(`B${r}`).value = "No items added yet";
    ws.getCell(`B${r}`).font = { name: "Arial", size: 9, italic: true, color: { argb: COLORS.headerTitle } };
    ws.getCell(`B${r}`).alignment = { vertical: "middle" };
    ws.getCell(`D${r}`).value = 1;
    ws.getCell(`E${r}`).value = "Pckg";
    ws.getCell(`F${r}`).value = 1;
    ws.getCell(`G${r}`).value = "Pckg";
    ws.getCell(`H${r}`).value = 0;
    ws.getCell(`H${r}`).numFmt = "[$Rp]#,##0";
    ws.getCell(`I${r}`).value = { formula: `H${r}*F${r}*D${r}`, result: 0 };
    ws.getCell(`I${r}`).numFmt = "[$Rp]#,##0";
    for (let c = 1; c <= 10; c++) {
      const cell = ws.getRow(r).getCell(c);
      if (c >= 4) cell.font = baseCellFont;
      if (c === 4 || c === 6 || c === 8 || c === 9) {
        cell.alignment = { horizontal: "right", vertical: "middle" };
      } else if (c === 5 || c === 7) {
        cell.alignment = { horizontal: "left", vertical: "middle" };
      }
      cell.border = thinBox();
    }
    cursor += 1;
  } else {
    doc.items.forEach((item, index) => {
      const startRow = cursor;
      const qty = Math.max(1, Math.trunc(item.qty || 1));
      const freq = Math.max(1, Math.trunc(item.freq || 1));
      const pricePerUnit = Math.max(0, Math.round(item.pricePerUnit || 0));
      const lineTotal = computeQuotationItemTotal(item);

      const isPackage = item.kind === "package";
      const scopes = isPackage ? item.scopeItems.filter((s) => s.text.trim().length > 0) : [];

      if (isPackage && scopes.length > 0) {
        const showIntro = Boolean(item.scopeIntro.trim());
        const introRow = showIntro ? startRow + 1 : startRow;
        const firstScopeRow = showIntro ? startRow + 2 : startRow + 1;
        const endRow = firstScopeRow + scopes.length - 1;

        // Package header row
        ws.mergeCells(`B${startRow}:C${startRow}`);
        ws.getCell(`B${startRow}`).value = sanitizeSpreadsheetText(item.title);
        ws.getCell(`B${startRow}`).font = boldCellFont;
        ws.getCell(`B${startRow}`).alignment = { vertical: "middle", wrapText: true };
        ws.getRow(startRow).height = estimateRowHeight(item.title, COL_WIDTHS[1]! + COL_WIDTHS[2]!, 9, 20);

        if (showIntro) {
          ws.mergeCells(`B${introRow}:C${introRow}`);
          ws.getCell(`B${introRow}`).value = sanitizeSpreadsheetText(item.scopeIntro);
          ws.getCell(`B${introRow}`).font = baseCellFont;
          ws.getCell(`B${introRow}`).alignment = { vertical: "bottom" };
          ws.getRow(introRow).height = 16;
        }

        scopes.forEach((scope, sIdx) => {
          const sr = firstScopeRow + sIdx;
          ws.mergeCells(`B${sr}:C${sr}`);
          // Prefix "- " safely (avoid Excel treating leading "-" as a formula).
          const scopeText = scope.text.trim();
          ws.getCell(`B${sr}`).value = `• ${scopeText}`;
          ws.getCell(`B${sr}`).font = baseCellFont;
          ws.getCell(`B${sr}`).alignment = { vertical: "middle", wrapText: true };
          ws.getRow(sr).height = estimateRowHeight(scopeText, COL_WIDTHS[1]! + COL_WIDTHS[2]! - 3, 9, 16);
        });

        // Vertically merge numeric & metadata columns across the package block (matches reference!)
        for (const colLetter of ["A", "D", "E", "F", "G", "H", "I", "J"]) {
          ws.mergeCells(`${colLetter}${startRow}:${colLetter}${endRow}`);
        }

        // Outer borders for B:C block (clean inside without harsh horizontal grid lines)
        applyRangeBorder(ws, startRow, 2, endRow, 3, "thin", THIN_BORDER_COLOR);

        // Populate merged columns
        const noCell = ws.getCell(`A${startRow}`);
        noCell.value = index + 1;
        noCell.font = boldCellFont;
        noCell.alignment = { horizontal: "center", vertical: "middle" };

        ws.getCell(`D${startRow}`).value = qty;
        ws.getCell(`D${startRow}`).font = baseCellFont;
        ws.getCell(`D${startRow}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`E${startRow}`).value = sanitizeSpreadsheetText(item.qtyUnit || "Pckg");
        ws.getCell(`E${startRow}`).font = baseCellFont;
        ws.getCell(`E${startRow}`).alignment = { horizontal: "left", vertical: "middle", wrapText: true };

        ws.getCell(`F${startRow}`).value = freq;
        ws.getCell(`F${startRow}`).font = baseCellFont;
        ws.getCell(`F${startRow}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`G${startRow}`).value = sanitizeSpreadsheetText(item.freqUnit || "Pckg");
        ws.getCell(`G${startRow}`).font = baseCellFont;
        ws.getCell(`G${startRow}`).alignment = { horizontal: "left", vertical: "middle", wrapText: true };

        ws.getCell(`H${startRow}`).value = pricePerUnit;
        ws.getCell(`H${startRow}`).numFmt = "[$Rp]#,##0";
        ws.getCell(`H${startRow}`).font = baseCellFont;
        ws.getCell(`H${startRow}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`I${startRow}`).value = {
          formula: `H${startRow}*F${startRow}*D${startRow}`,
          result: lineTotal,
        };
        ws.getCell(`I${startRow}`).numFmt = "[$Rp]#,##0";
        ws.getCell(`I${startRow}`).font = baseCellFont;
        ws.getCell(`I${startRow}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`J${startRow}`).value = sanitizeSpreadsheetText(item.remarks);
        ws.getCell(`J${startRow}`).font = baseCellFont;
        ws.getCell(`J${startRow}`).alignment = { horizontal: "left", vertical: "middle", wrapText: true };

        for (const colNum of [1, 4, 5, 6, 7, 8, 9, 10]) {
          applyRangeBorder(ws, startRow, colNum, endRow, colNum, "thin", THIN_BORDER_COLOR);
        }

        cursor = endRow + 1;
      } else {
        // Individual item (or package without scopes) — single row
        const r = startRow;
        ws.getCell(`A${r}`).value = index + 1;
        ws.getCell(`A${r}`).font = boldCellFont;
        ws.getCell(`A${r}`).alignment = { horizontal: "center", vertical: "top" };

        ws.getCell(`B${r}`).value = sanitizeSpreadsheetText(item.title);
        ws.getCell(`B${r}`).font = boldCellFont;
        ws.getCell(`B${r}`).alignment = { horizontal: "left", vertical: "top", wrapText: true };

        ws.getCell(`C${r}`).value = sanitizeSpreadsheetText(item.description);
        ws.getCell(`C${r}`).font = baseCellFont;
        ws.getCell(`C${r}`).alignment = { horizontal: "left", vertical: "top", wrapText: true };

        ws.getCell(`D${r}`).value = qty;
        ws.getCell(`D${r}`).font = baseCellFont;
        ws.getCell(`D${r}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`E${r}`).value = sanitizeSpreadsheetText(item.qtyUnit || "Pckg");
        ws.getCell(`E${r}`).font = baseCellFont;
        ws.getCell(`E${r}`).alignment = { horizontal: "left", vertical: "middle", wrapText: true };

        ws.getCell(`F${r}`).value = freq;
        ws.getCell(`F${r}`).font = baseCellFont;
        ws.getCell(`F${r}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`G${r}`).value = sanitizeSpreadsheetText(item.freqUnit || "Pckg");
        ws.getCell(`G${r}`).font = baseCellFont;
        ws.getCell(`G${r}`).alignment = { horizontal: "left", vertical: "middle", wrapText: true };

        ws.getCell(`H${r}`).value = pricePerUnit;
        ws.getCell(`H${r}`).numFmt = "[$Rp]#,##0";
        ws.getCell(`H${r}`).font = baseCellFont;
        ws.getCell(`H${r}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`I${r}`).value = {
          formula: `H${r}*F${r}*D${r}`,
          result: lineTotal,
        };
        ws.getCell(`I${r}`).numFmt = "[$Rp]#,##0";
        ws.getCell(`I${r}`).font = baseCellFont;
        ws.getCell(`I${r}`).alignment = { horizontal: "right", vertical: "middle" };

        ws.getCell(`J${r}`).value = sanitizeSpreadsheetText(item.remarks);
        ws.getCell(`J${r}`).font = baseCellFont;
        ws.getCell(`J${r}`).alignment = { horizontal: "left", vertical: "top", wrapText: true };

        ws.getRow(r).height = Math.max(
          estimateRowHeight(item.title, COL_WIDTHS[1]!, 9, 20),
          estimateRowHeight(item.description, COL_WIDTHS[2]!, 9, 20),
          estimateRowHeight(item.remarks, COL_WIDTHS[9]!, 9, 20),
        );

        for (let c = 1; c <= 10; c++) {
          ws.getRow(r).getCell(c).border = thinBox();
        }
        cursor = r + 1;
      }
    });
  }

  const lastItemRow = Math.max(FIRST_ITEM_ROW, cursor - 1);

  // 6. Dynamic Financial Summary (live Excel formulas!)
  function writeSummaryRow(
    row: number,
    label: string,
    formula: string,
    result: number,
    fillHex: string,
    textHex: string,
    isBold = true,
  ) {
    ws.getRow(row).height = 20;
    ws.mergeCells(`D${row}:H${row}`);
    const labelCell = ws.getCell(`D${row}`);
    labelCell.value = label;
    labelCell.font = {
      name: "Arial",
      size: 9,
      bold: isBold,
      color: { argb: textHex },
    };
    labelCell.alignment = { horizontal: "right", vertical: "middle", wrapText: true };

    const valCell = ws.getCell(`I${row}`);
    valCell.value = { formula, result };
    valCell.numFmt = "[$Rp ]#,##0";
    valCell.font = {
      name: "Arial",
      size: 9,
      bold: isBold,
      color: { argb: textHex },
    };
    valCell.alignment = { horizontal: "right", vertical: "middle" };

    for (let c = 4; c <= 9; c++) {
      const cell = ws.getRow(row).getCell(c);
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: fillHex },
      };
      cell.border = thinBox();
    }
    // Leave J cleanly bordered matching row height
    ws.getCell(`J${row}`).border = {
      top: { style: "thin", color: THIN_BORDER_COLOR },
      bottom: { style: "thin", color: THIN_BORDER_COLOR },
      right: { style: "thin", color: THIN_BORDER_COLOR },
    };
  }

  const subtotalRow = cursor;
  writeSummaryRow(
    subtotalRow,
    "Total",
    `SUM(I${FIRST_ITEM_ROW}:I${lastItemRow})`,
    totals.subtotal,
    COLORS.totalFill,
    COLORS.black,
  );
  cursor += 1;

  let vatBaseRow = subtotalRow;

  if (totals.asfEnabled) {
    const asfRow = cursor;
    const asfRate = Number((totals.asfPct / 100).toFixed(6));
    writeSummaryRow(
      asfRow,
      `${tpl.financialDefaults.asfLabel || "ASF (Agency Services Fee)"} ${pctLabel(totals.asfPct)}`,
      `ROUND(I${subtotalRow}*${asfRate},0)`,
      totals.asfAmount,
      SUB_FILL_ARGB,
      COLORS.black,
    );
    cursor += 1;

    const afterAsfRow = cursor;
    writeSummaryRow(
      afterAsfRow,
      "Total after ASF",
      `I${subtotalRow}+I${asfRow}`,
      totals.totalAfterAsf,
      SUB_FILL_ARGB,
      COLORS.black,
    );
    vatBaseRow = afterAsfRow;
    cursor += 1;
  }

  let vatRow: number | null = null;
  if (totals.vatEnabled) {
    vatRow = cursor;
    const vatRate = Number((totals.vatPct / 100).toFixed(6));
    writeSummaryRow(
      vatRow,
      `${tpl.financialDefaults.vatLabel || "VAT"} ${pctLabel(totals.vatPct)}`,
      `ROUND(I${vatBaseRow}*${vatRate},0)`,
      totals.vatAmount,
      SUB_FILL_ARGB,
      COLORS.black,
    );
    cursor += 1;
  }

  const grandRow = cursor;
  writeSummaryRow(
    grandRow,
    totals.vatEnabled ? "Grand Total after Tax" : "Grand Total",
    vatRow !== null ? `I${vatBaseRow}+I${vatRow}` : `I${vatBaseRow}`,
    totals.grandTotal,
    PRIMARY_ARGB,
    SUB_FILL_ARGB,
  );
  cursor += 1;

  // 7. Payment Terms section
  const termsHeaderRow = cursor;
  ws.getRow(termsHeaderRow).height = 20;
  ws.mergeCells(`A${termsHeaderRow}:J${termsHeaderRow}`);
  const thCell = ws.getCell(`A${termsHeaderRow}`);
  thCell.value = "Term of Payment :";
  thCell.font = {
    name: "Arial",
    size: 9.5,
    bold: true,
    color: { argb: PRIMARY_ARGB },
  };
  thCell.alignment = { vertical: "middle" };
  cursor += 1;

  const activeTerms = doc.paymentTerms.filter((t) => t.text.trim().length > 0);
  for (const term of activeTerms) {
    const tr = cursor;
    ws.mergeCells(`A${tr}:J${tr}`);
    const tc = ws.getCell(`A${tr}`);
    const cleaned = term.text.trim().replace(/^[-•]\s*/, "");
    tc.value = `• ${cleaned}`;
    tc.font = { name: "Arial", size: 8, color: { argb: COLORS.headerTitle } };
    tc.alignment = { vertical: "top", wrapText: true };
    ws.getRow(tr).height = estimateRowHeight(cleaned, 175, 8, 14);
    cursor += 1;
  }

  // Blank spacer row
  ws.getRow(cursor).height = 10;
  cursor += 1;

  // 8. Approval Section (NO historical signatures — clean blank dotted boxes!)
  const approvalIntroRow = cursor;
  ws.mergeCells(`A${approvalIntroRow}:J${approvalIntroRow}`);
  const appIntro = ws.getCell(`A${approvalIntroRow}`);
  appIntro.value = sanitizeSpreadsheetText(doc.approval.introText);
  appIntro.font = {
    name: "Arial",
    size: 8,
    bold: true,
    color: { argb: COLORS.headerTitle },
  };
  appIntro.alignment = { vertical: "top", wrapText: true };
  ws.getRow(approvalIntroRow).height = estimateRowHeight(doc.approval.introText, 175, 8, 18);
  cursor += 1;

  const sigTopRow = cursor;
  const sigSubRow = sigTopRow + 1;
  const sigSpaceStart = sigTopRow + 2;
  const sigSpaceEnd = sigTopRow + 6;
  const sigNameRow = sigSpaceEnd + 1;
  const sigPosRow = sigNameRow + 1;

  ws.getRow(sigTopRow).height = 18;
  ws.getRow(sigSubRow).height = 16;
  for (let r = sigSpaceStart; r <= sigSpaceEnd; r++) ws.getRow(r).height = 16;
  ws.getRow(sigNameRow).height = 18;
  ws.getRow(sigPosRow).height = 18;

  // Agency block (B:C)
  ws.mergeCells(`B${sigTopRow}:C${sigSubRow}`);
  ws.getCell(`B${sigTopRow}`).value = sanitizeSpreadsheetText(doc.approval.agencyCompany);
  ws.getCell(`B${sigTopRow}`).font = {
    name: "Arial",
    size: 9.5,
    bold: true,
    color: { argb: COLORS.headerTitle },
  };
  ws.getCell(`B${sigTopRow}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  ws.mergeCells(`B${sigSpaceStart}:C${sigSpaceEnd}`);
  ws.mergeCells(`B${sigNameRow}:C${sigNameRow}`);
  ws.getCell(`B${sigNameRow}`).value = sanitizeSpreadsheetText(doc.approval.agencyRepresentative);
  ws.getCell(`B${sigNameRow}`).font = { name: "Arial", size: 9.5, bold: true, color: { argb: COLORS.black } };
  ws.getCell(`B${sigNameRow}`).alignment = { horizontal: "center", vertical: "bottom", wrapText: true };
  ws.mergeCells(`B${sigPosRow}:C${sigPosRow}`);
  ws.getCell(`B${sigPosRow}`).value = sanitizeSpreadsheetText(doc.approval.agencyPosition);
  ws.getCell(`B${sigPosRow}`).font = { name: "Arial", size: 9, color: { argb: COLORS.headerTitle } };
  ws.getCell(`B${sigPosRow}`).alignment = { horizontal: "center", vertical: "top", wrapText: true };
  applyRangeBorder(ws, sigTopRow, 2, sigPosRow, 3, "dotted", DOTTED_BORDER_COLOR);

  // Client block (F:I when procurement enabled, else F:I full width for client)
  if (doc.approval.includeProcurement) {
    ws.mergeCells(`F${sigTopRow}:I${sigTopRow}`);
    ws.mergeCells(`F${sigSubRow}:I${sigSubRow}`);
    ws.mergeCells(`F${sigSpaceStart}:G${sigSpaceEnd}`);
    ws.mergeCells(`H${sigSpaceStart}:I${sigSpaceEnd}`);
    ws.mergeCells(`F${sigNameRow}:G${sigNameRow}`);
    ws.mergeCells(`F${sigPosRow}:G${sigPosRow}`);
    ws.mergeCells(`H${sigNameRow}:I${sigPosRow}`);

    ws.getCell(`H${sigNameRow}`).value = sanitizeSpreadsheetText(
      doc.approval.procurementLabel || "Procurement",
    );
    ws.getCell(`H${sigNameRow}`).font = { name: "Arial", size: 9.5, color: { argb: COLORS.black } };
    ws.getCell(`H${sigNameRow}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    applyRangeBorder(ws, sigSpaceStart, 8, sigPosRow, 9, "dotted", DOTTED_BORDER_COLOR);
  } else {
    ws.mergeCells(`F${sigTopRow}:I${sigTopRow}`);
    ws.mergeCells(`F${sigSubRow}:I${sigSubRow}`);
    ws.mergeCells(`F${sigSpaceStart}:I${sigSpaceEnd}`);
    ws.mergeCells(`F${sigNameRow}:I${sigNameRow}`);
    ws.mergeCells(`F${sigPosRow}:I${sigPosRow}`);
  }

  ws.getCell(`F${sigTopRow}`).value = sanitizeSpreadsheetText(doc.approval.clientCompany);
  ws.getCell(`F${sigTopRow}`).font = { name: "Arial", size: 9.5, bold: true, color: { argb: COLORS.black } };
  ws.getCell(`F${sigTopRow}`).alignment = { horizontal: "center", vertical: "bottom", wrapText: true };
  ws.getCell(`F${sigSubRow}`).value = sanitizeSpreadsheetText(doc.approval.clientLabel || "Approved By");
  ws.getCell(`F${sigSubRow}`).font = { name: "Arial", size: 9, color: { argb: COLORS.headerTitle } };
  ws.getCell(`F${sigSubRow}`).alignment = { horizontal: "center", vertical: "middle" };
  ws.getCell(`F${sigNameRow}`).value = sanitizeSpreadsheetText(doc.approval.clientRepresentative);
  ws.getCell(`F${sigNameRow}`).font = { name: "Arial", size: 9.5, bold: true, color: { argb: COLORS.black } };
  ws.getCell(`F${sigNameRow}`).alignment = { horizontal: "center", vertical: "bottom", wrapText: true };
  ws.getCell(`F${sigPosRow}`).value = sanitizeSpreadsheetText(doc.approval.clientPosition);
  ws.getCell(`F${sigPosRow}`).font = { name: "Arial", size: 9, color: { argb: COLORS.headerTitle } };
  ws.getCell(`F${sigPosRow}`).alignment = { horizontal: "center", vertical: "top", wrapText: true };
  applyRangeBorder(ws, sigTopRow, 6, sigPosRow, 9, "dotted", DOTTED_BORDER_COLOR);
  applyRangeBorder(ws, sigSpaceStart, 6, sigPosRow, 7, "dotted", DOTTED_BORDER_COLOR);

  cursor = sigPosRow + 3;

  // 9. Footer band
  let lastRow = cursor;
  if (tpl.document.showFooter) {
    const footerRow = cursor;
    ws.getRow(footerRow).height = 24;
    ws.mergeCells(`A${footerRow}:J${footerRow}`);
    const footCell = ws.getCell(`A${footerRow}`);
    footCell.value = sanitizeSpreadsheetText(
      doc.footerText || tpl.agency.footerText || "www.floothink.com // admin@floothink.com",
    );
    footCell.font = {
      name: "Arial",
      size: 13,
      bold: true,
      color: { argb: COLORS.white },
    };
    footCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: PRIMARY_ARGB },
    };
    footCell.alignment = { horizontal: "center", vertical: "middle" };
    lastRow = footerRow;
  } else {
    lastRow = Math.max(1, cursor - 1);
  }

  // Print area covers exact generated quotation (no trailing blank pages!)
  ws.pageSetup.printArea = `A1:J${lastRow}`;

  // Keep referenced variables used cleanly
  void SECONDARY_ARGB;
  void TOTAL_FILL_ARGB;

  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw);
}
