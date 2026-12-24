import { readFile } from "node:fs/promises";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import {
  calculateQuotationTotals,
  type QuotationDocument,
} from "./model";
import {
  escapePdfLiteralString,
  measureTextWidthPt,
  type PdfFontVariant,
} from "./font-metrics";
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  BODY_FONT_PT,
  BODY_LINE_HEIGHT_PT,
  CELL_PAD_X_PT,
  CELL_PAD_Y_PT,
  CONTENT_WIDTH_PT,
  META_FONT_PT,
  META_LINE_HEIGHT_PT,
  PAGE_MARGIN_LEFT_PT,
  PAGE_MARGIN_TOP_PT,
  PDF_COL_WIDTHS_PT,
  PDF_COLORS,
  SUMMARY_LABEL_COL_WIDTH_PT,
  TABLE_HEADER_HEIGHT_PT,
  TABLE_PACKAGE_MERGED_WIDTH_PT,
  paginateQuotation,
} from "./pagination";

interface DecodedPdfImage {
  kind: "png" | "jpeg";
  width: number;
  height: number;
  rgbDeflated?: Buffer;
  alphaDeflated?: Buffer | null;
  jpegBytes?: Buffer;
  jpegColorSpace?: "/DeviceRGB" | "/DeviceGray";
}

let cachedLogoPng: DecodedPdfImage | null = null;

/**
 * Reads JPEG SOF0/SOF2 dimensions & component count so raw JPEG bytes can be
 * embedded natively via PDF `/Filter /DCTDecode` with zero dependencies.
 */
function decodeJpegToPdfImage(jpegBuffer: Buffer): DecodedPdfImage {
  if (jpegBuffer.length < 4 || jpegBuffer[0] !== 0xff || jpegBuffer[1] !== 0xd8) {
    throw new Error("Invalid JPEG logo signature.");
  }
  let offset = 2;
  while (offset + 4 < jpegBuffer.length) {
    if (jpegBuffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = jpegBuffer[offset + 1]!;
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xc0 && marker <= 0xc3) {
      const height = jpegBuffer.readUInt16BE(offset + 3);
      const width = jpegBuffer.readUInt16BE(offset + 5);
      const components = jpegBuffer[offset + 7] ?? 3;
      return {
        kind: "jpeg",
        width,
        height,
        jpegBytes: jpegBuffer,
        jpegColorSpace: components === 1 ? "/DeviceGray" : "/DeviceRGB",
      };
    }
    const segLen = jpegBuffer.readUInt16BE(offset);
    if (segLen < 2) break;
    offset += segLen;
  }
  throw new Error("Could not parse JPEG logo dimensions.");
}

function decodeLogoFromDataUrl(dataUrl?: string | null): DecodedPdfImage | null {
  if (!dataUrl) return null;
  const pngMatch = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
  if (pngMatch) return decodePngToPdfImage(Buffer.from(pngMatch[1]!, "base64"));
  const jpgMatch = /^data:image\/jpeg;base64,(.+)$/.exec(dataUrl);
  if (jpgMatch) return decodeJpegToPdfImage(Buffer.from(jpgMatch[1]!, "base64"));
  return null;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Pure Node.js PNG decoder supporting non-interlaced 8-bit RGB (colorType 2)
 * and RGBA (colorType 6) images using built-in `node:zlib`.
 */
function decodePngToPdfImage(pngBuffer: Buffer): DecodedPdfImage {
  const signature = "89504e470d0a1a0a";
  if (pngBuffer.length < 33 || pngBuffer.subarray(0, 8).toString("hex") !== signature) {
    throw new Error("Invalid PNG logo signature.");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBuffer.length) break;

    if (type === "IHDR") {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      bitDepth = pngBuffer[dataStart + 8] ?? 0;
      colorType = pngBuffer[dataStart + 9] ?? 0;
      interlace = pngBuffer[dataStart + 12] ?? 0;
    } else if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error("Unsupported PNG logo format (requires 8-bit non-interlaced RGB/RGBA).");
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const rgb = Buffer.allocUnsafe(width * height * 3);
  const alpha = colorType === 6 ? Buffer.allocUnsafe(width * height) : null;
  const prevRow = Buffer.alloc(stride);
  const currRow = Buffer.alloc(stride);

  let inPos = 0;
  for (let y = 0; y < height; y += 1) {
    const filterType = raw[inPos] ?? 0;
    inPos += 1;
    for (let x = 0; x < stride; x += 1) {
      const filt = raw[inPos + x] ?? 0;
      const a = x >= bpp ? (currRow[x - bpp] ?? 0) : 0;
      const b = prevRow[x] ?? 0;
      const c = x >= bpp ? (prevRow[x - bpp] ?? 0) : 0;
      let val = filt;
      if (filterType === 1) val = (filt + a) & 0xff;
      else if (filterType === 2) val = (filt + b) & 0xff;
      else if (filterType === 3) val = (filt + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (filt + paethPredictor(a, b, c)) & 0xff;
      currRow[x] = val;
    }
    inPos += stride;

    const rgbRowStart = y * width * 3;
    const alphaRowStart = y * width;
    for (let px = 0; px < width; px += 1) {
      const src = px * bpp;
      rgb[rgbRowStart + px * 3] = currRow[src]!;
      rgb[rgbRowStart + px * 3 + 1] = currRow[src + 1]!;
      rgb[rgbRowStart + px * 3 + 2] = currRow[src + 2]!;
      if (alpha) {
        alpha[alphaRowStart + px] = currRow[src + 3]!;
      }
    }
    currRow.copy(prevRow);
  }

  return {
    kind: "png",
    width,
    height,
    rgbDeflated: deflateSync(rgb),
    alphaDeflated: alpha ? deflateSync(alpha) : null,
  };
}

async function loadLogoPng(): Promise<DecodedPdfImage> {
  if (cachedLogoPng) return cachedLogoPng;
  const logoPath = path.join(
    process.cwd(),
    "src",
    "features",
    "quotation",
    "assets",
    "floothink-logo.png",
  );
  const raw = await readFile(logoPath);
  cachedLogoPng = decodePngToPdfImage(raw);
  return cachedLogoPng;
}

function hexToRgbPdf(hex: string): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

function fmt(n: number): string {
  return n.toFixed(2);
}

class PdfPageBuilder {
  private ops: string[] = [];

  private toPdfY(topY: number): number {
    return A4_HEIGHT_PT - topY;
  }

  private fontName(variant: PdfFontVariant): string {
    if (variant === "bold") return "/F2";
    if (variant === "italic") return "/F3";
    return "/F1";
  }

  fillRect(x: number, topY: number, w: number, h: number, hex: string) {
    const y = this.toPdfY(topY + h);
    this.ops.push(`q ${hexToRgbPdf(hex)} rg ${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re f Q`);
  }

  strokeRect(
    x: number,
    topY: number,
    w: number,
    h: number,
    hex: string,
    lineWidth = 0.5,
    dashed = false,
  ) {
    const y = this.toPdfY(topY + h);
    const dash = dashed ? "[1.5 1.5] 0 d " : "";
    this.ops.push(
      `q ${hexToRgbPdf(hex)} RG ${fmt(lineWidth)} w ${dash}${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re S Q`,
    );
  }

  line(
    x1: number,
    topY1: number,
    x2: number,
    topY2: number,
    hex: string,
    lineWidth = 0.5,
    dashed = false,
  ) {
    const dash = dashed ? "[1.5 1.5] 0 d " : "";
    this.ops.push(
      `q ${hexToRgbPdf(hex)} RG ${fmt(lineWidth)} w ${dash}${fmt(x1)} ${fmt(this.toPdfY(topY1))} m ${fmt(x2)} ${fmt(this.toPdfY(topY2))} l S Q`,
    );
  }

  drawImage(name: string, x: number, topY: number, w: number, h: number) {
    const y = this.toPdfY(topY + h);
    this.ops.push(`q ${fmt(w)} 0 0 ${fmt(h)} ${fmt(x)} ${fmt(y)} cm /${name} Do Q`);
  }

  text(
    str: string,
    x: number,
    topBaselineY: number,
    fontSize: number,
    variant: PdfFontVariant,
    hex: string,
    align: "left" | "center" | "right" = "left",
    boxWidth = 0,
  ) {
    if (!str) return;
    let drawX = x;
    if (align !== "left" && boxWidth > 0) {
      const tw = measureTextWidthPt(str, fontSize, variant);
      if (align === "center") drawX = x + (boxWidth - tw) / 2;
      else if (align === "right") drawX = x + boxWidth - tw;
    }
    const y = this.toPdfY(topBaselineY);
    this.ops.push(
      `BT ${hexToRgbPdf(hex)} rg ${this.fontName(variant)} ${fmt(fontSize)} Tf 1 0 0 1 ${fmt(drawX)} ${fmt(y)} Tm (${escapePdfLiteralString(str)}) Tj ET`,
    );
  }

  drawLines(
    lines: string[],
    x: number,
    startTopY: number,
    lineHeight: number,
    fontSize: number,
    variant: PdfFontVariant,
    hex: string,
    align: "left" | "center" | "right" = "left",
    boxWidth = 0,
  ) {
    // Baseline offset approximates cap-height top alignment cleanly
    const baselineOffset = fontSize * 0.85;
    lines.forEach((lineStr, idx) => {
      this.text(
        lineStr,
        x,
        startTopY + idx * lineHeight + baselineOffset,
        fontSize,
        variant,
        hex,
        align,
        boxWidth,
      );
    });
  }

  build(): Buffer {
    return Buffer.from(this.ops.join("\n"), "ascii");
  }
}

function pdfDateString(isoDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return `D:${isoDate.replace(/-/g, "")}120000+07'00'`;
  }
  return "D:20261225120000+07'00'";
}

/**
 * Generates a native, deterministic, selectable-text A4 PDF 1.4 buffer for a quotation.
 * Zero external runtime dependencies; 100% compatible with Next.js & Vercel serverless.
 */
export async function exportQuotationToPdf(doc: QuotationDocument): Promise<Buffer> {
  const summary = calculateQuotationTotals(doc);
  const plan = paginateQuotation(doc, summary);
  const tpl = plan.template;
  const primaryColor = tpl.document.primaryColor || PDF_COLORS.primaryPurple;
  const secondaryColor = tpl.document.secondaryColor || PDF_COLORS.headerTitle;
  const headerBgColor = tpl.document.headerBgColor || primaryColor;
  const th = tpl.document.tableHeaders;

  const customLogo = decodeLogoFromDataUrl(tpl.agency.logoDataUrl);
  const logo = customLogo ?? (await loadLogoPng());

  const colX: number[] = [];
  let runningX = PAGE_MARGIN_LEFT_PT;
  for (const w of PDF_COL_WIDTHS_PT) {
    colX.push(runningX);
    runningX += w;
  }

  const logoDrawH = plan.header.logoHeightPt;
  const logoDrawW = logoDrawH * (logo.width / logo.height);

  const pageStreams: Buffer[] = plan.pages.map((page) => {
    const p = new PdfPageBuilder();
    let y = PAGE_MARGIN_TOP_PT;

    // --- Document Header (Page 1 only) ---
    if (page.header) {
      const h = page.header;
      p.drawImage("Im1", PAGE_MARGIN_LEFT_PT, y, logoDrawW, logoDrawH);
      y += logoDrawH + 4;

      p.drawLines(
        h.titleLines,
        PAGE_MARGIN_LEFT_PT + 8,
        y,
        16.5,
        13.5,
        "bold",
        secondaryColor,
        "center",
        CONTENT_WIDTH_PT - 16,
      );
      y += h.titleLines.length * 16.5 + 10;

      // Left metadata block
      const leftStartY = y;
      let ly = leftStartY;
      const labelW = 72;
      const leftValX = PAGE_MARGIN_LEFT_PT + labelW;

      p.text("Attention :", PAGE_MARGIN_LEFT_PT, ly + META_FONT_PT * 0.85, META_FONT_PT, "bold", PDF_COLORS.primaryPurple);
      p.drawLines(h.attentionLines, leftValX, ly, META_LINE_HEIGHT_PT, META_FONT_PT, "regular", PDF_COLORS.bodyText);
      ly += h.attentionLines.length * META_LINE_HEIGHT_PT + 2;

      p.text("Company :", PAGE_MARGIN_LEFT_PT, ly + META_FONT_PT * 0.85, META_FONT_PT, "bold", PDF_COLORS.primaryPurple);
      p.drawLines(h.companyLines, leftValX, ly, META_LINE_HEIGHT_PT, META_FONT_PT, "regular", PDF_COLORS.bodyText);
      ly += h.companyLines.length * META_LINE_HEIGHT_PT + 2;

      p.text("Project Name :", PAGE_MARGIN_LEFT_PT, ly + META_FONT_PT * 0.85, META_FONT_PT, "bold", PDF_COLORS.primaryPurple);
      p.drawLines(h.projectLines, leftValX, ly, META_LINE_HEIGHT_PT, META_FONT_PT, "regular", PDF_COLORS.bodyText);
      ly += h.projectLines.length * META_LINE_HEIGHT_PT + 2;

      // Right metadata block
      let ry = leftStartY;
      const rightLabelX = PAGE_MARGIN_LEFT_PT + 312;
      const rightLabelW = 72;
      const rightValX = rightLabelX + rightLabelW + 6;

      p.text("Date :", rightLabelX, ry + META_FONT_PT * 0.85, META_FONT_PT, "bold", PDF_COLORS.primaryPurple, "right", rightLabelW);
      p.text(h.dateDisplay, rightValX, ry + META_FONT_PT * 0.85, META_FONT_PT, "regular", PDF_COLORS.bodyText);
      ry += META_LINE_HEIGHT_PT + 2;

      p.text("Quote Number :", rightLabelX, ry + META_FONT_PT * 0.85, META_FONT_PT, "bold", PDF_COLORS.primaryPurple, "right", rightLabelW);
      p.drawLines(h.quoteNumberLines, rightValX, ry, META_LINE_HEIGHT_PT, META_FONT_PT, "regular", PDF_COLORS.bodyText);
      ry += h.quoteNumberLines.length * META_LINE_HEIGHT_PT + 2;

      y = Math.max(ly, ry) + 8;

      p.drawLines(h.introLines, PAGE_MARGIN_LEFT_PT, y, 10.2, 7.6, "regular", PDF_COLORS.bodyText);
      y += h.introLines.length * 10.2 + 7;
    }

    // --- Table Header (repeated automatically on every continuation page) ---
    if (page.showTableHeader) {
      p.fillRect(PAGE_MARGIN_LEFT_PT, y, CONTENT_WIDTH_PT, TABLE_HEADER_HEIGHT_PT, headerBgColor);
      p.strokeRect(PAGE_MARGIN_LEFT_PT, y, CONTENT_WIDTH_PT, TABLE_HEADER_HEIGHT_PT, headerBgColor, 0.75);

      const thBaseY = y + (TABLE_HEADER_HEIGHT_PT - 7.6) / 2 + 7.6 * 0.82;
      const headers: { label: string; x: number; w: number }[] = [
        { label: th.no || "No", x: colX[0]!, w: PDF_COL_WIDTHS_PT[0] },
        { label: th.item || "Item", x: colX[1]!, w: PDF_COL_WIDTHS_PT[1] },
        { label: th.description || "Description", x: colX[2]!, w: PDF_COL_WIDTHS_PT[2] },
        { label: th.qty || "Qty", x: colX[3]!, w: PDF_COL_WIDTHS_PT[3] + PDF_COL_WIDTHS_PT[4] },
        { label: th.freq || "Freq", x: colX[5]!, w: PDF_COL_WIDTHS_PT[5] + PDF_COL_WIDTHS_PT[6] },
        { label: th.priceUnit || "Price/Unit", x: colX[7]!, w: PDF_COL_WIDTHS_PT[7] },
        { label: th.total || "Total", x: colX[8]!, w: PDF_COL_WIDTHS_PT[8] },
        { label: th.remarks || "Remarks", x: colX[9]!, w: PDF_COL_WIDTHS_PT[9] },
      ];
      for (const th of headers) {
        p.text(th.label, th.x, thBaseY, 7.6, "bold", PDF_COLORS.white, "center", th.w);
      }
      y += TABLE_HEADER_HEIGHT_PT;
    }

    // --- Table Body Rows ---
    for (const row of page.tableRows) {
      const rh = row.heightPt;
      const midY = y + (rh - BODY_FONT_PT) / 2 + BODY_FONT_PT * 0.82;

      if (row.kind === "empty") {
        p.strokeRect(colX[0]!, y, PDF_COL_WIDTHS_PT[0], rh, PDF_COLORS.black, 0.5);
        p.strokeRect(colX[1]!, y, TABLE_PACKAGE_MERGED_WIDTH_PT, rh, PDF_COLORS.black, 0.5);
        for (let c = 3; c <= 9; c += 1) {
          p.strokeRect(colX[c]!, y, PDF_COL_WIDTHS_PT[c]!, rh, PDF_COLORS.black, 0.5);
        }
        p.text("1", colX[0]!, midY, BODY_FONT_PT, "bold", PDF_COLORS.black, "center", PDF_COL_WIDTHS_PT[0]);
        p.text("No items added yet", colX[1]! + CELL_PAD_X_PT, midY, BODY_FONT_PT, "italic", PDF_COLORS.headerTitle);
        p.text(row.qtyText, colX[3]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[3] - CELL_PAD_X_PT);
        p.text(row.qtyUnitLines[0] ?? "Pckg", colX[4]! + CELL_PAD_X_PT, midY, BODY_FONT_PT, "regular", PDF_COLORS.black);
        p.text(row.freqText, colX[5]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[5] - CELL_PAD_X_PT);
        p.text(row.freqUnitLines[0] ?? "Pckg", colX[6]! + CELL_PAD_X_PT, midY, BODY_FONT_PT, "regular", PDF_COLORS.black);
        p.text(row.priceText, colX[7]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[7] - CELL_PAD_X_PT);
        p.text(row.totalText, colX[8]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[8] - CELL_PAD_X_PT);
      } else if (row.kind === "package_slice") {
        // Borders: Col A, merged Col B+C, Cols D..J
        p.strokeRect(colX[0]!, y, PDF_COL_WIDTHS_PT[0], rh, PDF_COLORS.black, 0.5);
        p.strokeRect(colX[1]!, y, TABLE_PACKAGE_MERGED_WIDTH_PT, rh, PDF_COLORS.black, 0.5);
        for (let c = 3; c <= 9; c += 1) {
          p.strokeRect(colX[c]!, y, PDF_COL_WIDTHS_PT[c]!, rh, PDF_COLORS.black, 0.5);
        }

        if (row.itemNumber !== null) {
          p.text(
            String(row.itemNumber),
            colX[0]!,
            midY,
            BODY_FONT_PT,
            "bold",
            PDF_COLORS.black,
            "center",
            PDF_COL_WIDTHS_PT[0],
          );
        }

        let cy = y + CELL_PAD_Y_PT;
        p.drawLines(row.titleLines, colX[1]! + CELL_PAD_X_PT, cy, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "bold", PDF_COLORS.black);
        cy += row.titleLines.length * BODY_LINE_HEIGHT_PT;

        if (row.scopeIntroLine) {
          p.text(row.scopeIntroLine, colX[1]! + CELL_PAD_X_PT, cy + BODY_FONT_PT * 0.85, BODY_FONT_PT, "regular", PDF_COLORS.black);
          cy += BODY_LINE_HEIGHT_PT + 1;
        }
        for (const sLines of row.scopeLines) {
          p.drawLines(sLines, colX[1]! + CELL_PAD_X_PT, cy, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
          cy += sLines.length * BODY_LINE_HEIGHT_PT + 1;
        }

        if (!row.isContinuation) {
          p.text(row.qtyText, colX[3]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[3] - CELL_PAD_X_PT);
          const qUnitStartY = y + (rh - row.qtyUnitLines.length * BODY_LINE_HEIGHT_PT) / 2;
          p.drawLines(row.qtyUnitLines, colX[4]! + CELL_PAD_X_PT, qUnitStartY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
          p.text(row.freqText, colX[5]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[5] - CELL_PAD_X_PT);
          const fUnitStartY = y + (rh - row.freqUnitLines.length * BODY_LINE_HEIGHT_PT) / 2;
          p.drawLines(row.freqUnitLines, colX[6]! + CELL_PAD_X_PT, fUnitStartY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
          p.text(row.priceText, colX[7]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[7] - CELL_PAD_X_PT);
          p.text(row.totalText, colX[8]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[8] - CELL_PAD_X_PT);
          const rStartY = y + (rh - row.remarksLines.length * BODY_LINE_HEIGHT_PT) / 2;
          p.drawLines(row.remarksLines, colX[9]! + CELL_PAD_X_PT, rStartY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
        } else {
          p.text("(cont.)", colX[7]!, midY, 6.8, "italic", PDF_COLORS.headerTitle, "center", PDF_COL_WIDTHS_PT[7]);
          p.text("(cont.)", colX[8]!, midY, 6.8, "italic", PDF_COLORS.headerTitle, "center", PDF_COL_WIDTHS_PT[8]);
        }
      } else {
        // Individual item row
        for (let c = 0; c <= 9; c += 1) {
          p.strokeRect(colX[c]!, y, PDF_COL_WIDTHS_PT[c]!, rh, PDF_COLORS.black, 0.5);
        }
        const topPadY = y + CELL_PAD_Y_PT;
        p.text(
          String(row.itemNumber ?? ""),
          colX[0]!,
          topPadY + BODY_FONT_PT * 0.85,
          BODY_FONT_PT,
          "bold",
          PDF_COLORS.black,
          "center",
          PDF_COL_WIDTHS_PT[0],
        );
        p.drawLines(row.titleLines, colX[1]! + CELL_PAD_X_PT, topPadY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "bold", PDF_COLORS.black);
        p.drawLines(row.descriptionLines, colX[2]! + CELL_PAD_X_PT, topPadY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);

        p.text(row.qtyText, colX[3]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[3] - CELL_PAD_X_PT);
        const qUnitStartY = y + (rh - row.qtyUnitLines.length * BODY_LINE_HEIGHT_PT) / 2;
        p.drawLines(row.qtyUnitLines, colX[4]! + CELL_PAD_X_PT, qUnitStartY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
        p.text(row.freqText, colX[5]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[5] - CELL_PAD_X_PT);
        const fUnitStartY = y + (rh - row.freqUnitLines.length * BODY_LINE_HEIGHT_PT) / 2;
        p.drawLines(row.freqUnitLines, colX[6]! + CELL_PAD_X_PT, fUnitStartY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
        p.text(row.priceText, colX[7]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[7] - CELL_PAD_X_PT);
        p.text(row.totalText, colX[8]!, midY, BODY_FONT_PT, "regular", PDF_COLORS.black, "right", PDF_COL_WIDTHS_PT[8] - CELL_PAD_X_PT);
        p.drawLines(row.remarksLines, colX[9]! + CELL_PAD_X_PT, topPadY, BODY_LINE_HEIGHT_PT, BODY_FONT_PT, "regular", PDF_COLORS.black);
      }

      y += rh;
    }

    // --- Financial Summary Rows ---
    for (const sr of page.summaryRows) {
      const sh = sr.heightPt;
      const sx = colX[3]!;
      const valX = colX[8]!;
      const remX = colX[9]!;
      const sumW = SUMMARY_LABEL_COL_WIDTH_PT + PDF_COL_WIDTHS_PT[8] + PDF_COL_WIDTHS_PT[9];

      p.fillRect(sx, y, sumW, sh, sr.bgHex);
      p.strokeRect(sx, y, SUMMARY_LABEL_COL_WIDTH_PT, sh, PDF_COLORS.black, 0.5);
      p.strokeRect(valX, y, PDF_COL_WIDTHS_PT[8], sh, PDF_COLORS.black, 0.5);
      p.strokeRect(remX, y, PDF_COL_WIDTHS_PT[9], sh, PDF_COLORS.black, 0.5);

      const sFont = 7.4;
      const baseY = y + (sh - sFont) / 2 + sFont * 0.82;
      p.text(sr.label, sx, baseY, sFont, "bold", sr.textHex, "right", SUMMARY_LABEL_COL_WIDTH_PT - CELL_PAD_X_PT - 2);
      p.text(sr.valueText, valX, baseY, sFont, "bold", sr.textHex, "right", PDF_COL_WIDTHS_PT[8] - CELL_PAD_X_PT);
      y += sh;
    }

    // --- Term of Payment Slices ---
    for (const slice of page.termsSlices) {
      y += slice.showHeading ? 14 : 6;
      if (slice.showHeading) {
        p.text("Term of Payment :", PAGE_MARGIN_LEFT_PT, y + 8 * 0.85, 8.0, "bold", PDF_COLORS.primaryPurple);
        y += 12;
      }
      for (const tLines of slice.termLines) {
        p.drawLines(tLines, PAGE_MARGIN_LEFT_PT, y, 9, 6.8, "regular", PDF_COLORS.headerTitle);
        y += tLines.length * 9 + 1.5;
      }
    }

    // --- Approval Block (always kept together!) ---
    if (page.approval) {
      const a = page.approval;
      y += 14;
      p.drawLines(a.introLines, PAGE_MARGIN_LEFT_PT, y, 9.6, 7.2, "bold", PDF_COLORS.headerTitle);
      y += a.introLines.length * 9.6 + 6;

      const halfW = (CONTENT_WIDTH_PT - 28) / 2;
      const agencyX = PAGE_MARGIN_LEFT_PT;
      const clientX = PAGE_MARGIN_LEFT_PT + halfW + 28;
      const bh = a.boxHeightPt;

      // Agency box
      p.strokeRect(agencyX, y, halfW, bh, PDF_COLORS.mutedBorder, 0.75, true);
      p.drawLines(a.agencyCompanyLines, agencyX + 8, y + 8, 10, 7.8, "bold", PDF_COLORS.headerTitle, "center", halfW - 16);
      const agencyBottomH = a.agencyRepLines.length * 10 + a.agencyPosLines.length * 9 + 8;
      p.drawLines(a.agencyRepLines, agencyX + 8, y + bh - agencyBottomH, 10, 7.8, "bold", PDF_COLORS.black, "center", halfW - 16);
      p.drawLines(a.agencyPosLines, agencyX + 8, y + bh - agencyBottomH + a.agencyRepLines.length * 10, 9, 7.0, "regular", PDF_COLORS.headerTitle, "center", halfW - 16);

      // Client (+ optional Procurement) box
      p.strokeRect(clientX, y, halfW, bh, PDF_COLORS.mutedBorder, 0.75, true);
      p.line(clientX, y + a.clientHeaderHeightPt, clientX + halfW, y + a.clientHeaderHeightPt, PDF_COLORS.mutedBorder, 0.75, true);
      p.drawLines(a.clientCompanyLines, clientX + 8, y + 5, 10, 7.8, "bold", PDF_COLORS.black, "center", halfW - 16);
      p.drawLines(a.clientLabelLines, clientX + 8, y + 5 + a.clientCompanyLines.length * 10, 9, 7.0, "regular", PDF_COLORS.headerTitle, "center", halfW - 16);

      if (a.includeProcurement) {
        const midX = clientX + halfW / 2;
        p.line(midX, y + a.clientHeaderHeightPt, midX, y + bh, PDF_COLORS.mutedBorder, 0.75, true);
        const cBotH = a.clientRepLines.length * 10 + a.clientPosLines.length * 9 + 8;
        p.drawLines(a.clientRepLines, clientX + 6, y + bh - cBotH, 10, 7.8, "bold", PDF_COLORS.black, "center", halfW / 2 - 12);
        p.drawLines(a.clientPosLines, clientX + 6, y + bh - cBotH + a.clientRepLines.length * 10, 9, 7.0, "regular", PDF_COLORS.headerTitle, "center", halfW / 2 - 12);
        const pBotH = a.procurementLabelLines.length * 9.5 + 8;
        p.drawLines(a.procurementLabelLines, midX + 6, y + bh - pBotH, 9.5, 7.2, "regular", PDF_COLORS.black, "center", halfW / 2 - 12);
      } else {
        const cBotH = a.clientRepLines.length * 10 + a.clientPosLines.length * 9 + 8;
        p.drawLines(a.clientRepLines, clientX + 8, y + bh - cBotH, 10, 7.8, "bold", PDF_COLORS.black, "center", halfW - 16);
        p.drawLines(a.clientPosLines, clientX + 8, y + bh - cBotH + a.clientRepLines.length * 10, 9, 7.0, "regular", PDF_COLORS.headerTitle, "center", halfW - 16);
      }

      y += bh;
    }

    // --- Footer Band (final page) ---
    if (page.footer) {
      y += 20;
      p.fillRect(PAGE_MARGIN_LEFT_PT, y, CONTENT_WIDTH_PT, page.footer.heightPt, primaryColor);
      const fBaseY = y + (page.footer.heightPt - 9.5) / 2 + 9.5 * 0.8;
      p.text(page.footer.text, PAGE_MARGIN_LEFT_PT, fBaseY, 9.5, "bold", PDF_COLORS.white, "center", CONTENT_WIDTH_PT);
    }

    // --- Unobtrusive Page Number (multi-page documents only) ---
    if (page.totalPages > 1) {
      const pnText = `Page ${page.pageNumber} of ${page.totalPages}`;
      p.text(pnText, PAGE_MARGIN_LEFT_PT, A4_HEIGHT_PT - 16, 7.2, "regular", PDF_COLORS.pageNumber, "right", CONTENT_WIDTH_PT);
    }

    return p.build();
  });

  // --- Assemble PDF 1.4 binary with FlateDecode streams & xref table ---
  const objects: Buffer[] = [];
  const addObj = (body: string | Buffer): number => {
    const id = objects.length + 1;
    const header = Buffer.from(`${id} 0 obj\n`, "ascii");
    const footer = Buffer.from("\nendobj\n", "ascii");
    const content = typeof body === "string" ? Buffer.from(body, "ascii") : body;
    objects.push(Buffer.concat([header, content, footer]));
    return id;
  };
  const addStreamObj = (dictEntries: string, data: Buffer, compress = true): number => {
    const streamData = compress ? deflateSync(data) : data;
    const filter = compress ? "/Filter /FlateDecode " : "";
    const header = Buffer.from(`<< ${dictEntries} ${filter}/Length ${streamData.length} >>\nstream\n`, "ascii");
    const footer = Buffer.from("\nendstream", "ascii");
    return addObj(Buffer.concat([header, streamData, footer]));
  };

  // Fixed object numbers 1..5: Catalog, Pages, Fonts
  const font1Id = 3; // Helvetica
  const font2Id = 4; // Helvetica-Bold
  const font3Id = 5; // Helvetica-Oblique

  // Reserve slots 1 & 2 (filled after we know page IDs)
  objects.push(Buffer.alloc(0)); // 1: Catalog
  objects.push(Buffer.alloc(0)); // 2: Pages
  objects.push(
    Buffer.from(
      `${font1Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
      "ascii",
    ),
  );
  objects.push(
    Buffer.from(
      `${font2Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
      "ascii",
    ),
  );
  objects.push(
    Buffer.from(
      `${font3Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>\nendobj\n`,
      "ascii",
    ),
  );

  // Embedded agency logo XObject (PNG FlateDecode + SMask OR JPEG DCTDecode)
  let logoImgId: number;
  if (logo.kind === "jpeg" && logo.jpegBytes) {
    logoImgId = addStreamObj(
      `/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace ${logo.jpegColorSpace ?? "/DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode`,
      logo.jpegBytes,
      false,
    );
  } else {
    const smaskId = logo.alphaDeflated
      ? addStreamObj(
          `/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`,
          logo.alphaDeflated,
          false,
        )
      : null;
    const smaskEntry = smaskId ? `/SMask ${smaskId} 0 R ` : "";
    logoImgId = addStreamObj(
      `/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode ${smaskEntry}`,
      logo.rgbDeflated ?? Buffer.alloc(0),
      false,
    );
  }

  // Page content streams & Page objects
  const pageIds: number[] = [];
  for (const contentBuf of pageStreams) {
    const contentId = addStreamObj("", contentBuf, true);
    const pageId = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(A4_WIDTH_PT)} ${fmt(A4_HEIGHT_PT)}] ` +
        `/Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R /F3 ${font3Id} 0 R >> ` +
        `/XObject << /Im1 ${logoImgId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  // Document Metadata Info object
  const docTitle =
    [doc.header.projectName.trim() || doc.header.title.trim() || "Quotation", doc.header.quoteNumber.trim()]
      .filter(Boolean)
      .join(" - ");
  const infoId = addObj(
    `<< /Title (${escapePdfLiteralString(docTitle)}) ` +
      `/Author (${escapePdfLiteralString(doc.header.agencyName || "Floothink 360 Agency")}) ` +
      `/Creator (FynFlow Quotation Builder) ` +
      `/Producer (FynFlow PDF Engine) ` +
      `/CreationDate (${pdfDateString(doc.header.quotationDate)}) >>`,
  );

  // Fill reserved Catalog (1) and Pages (2)
  objects[0] = Buffer.from(
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    "ascii",
  );
  objects[1] = Buffer.from(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>\nendobj\n`,
    "ascii",
  );

  // Build final binary PDF with exact byte-offset xref table
  const pdfHeader = Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "binary");
  const offsets: number[] = [0];
  let byteOffset = pdfHeader.length;
  for (const objBuf of objects) {
    offsets.push(byteOffset);
    byteOffset += objBuf.length;
  }

  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\n` +
    `startxref\n${byteOffset}\n%%EOF\n`;

  return Buffer.concat([
    pdfHeader,
    ...objects,
    Buffer.from(xrefLines.join("") + trailer, "ascii"),
  ]);
}
