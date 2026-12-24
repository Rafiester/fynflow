import {
  computeQuotationItemTotal,
  formatQuotationDateDisplay,
  type QuotationDocument,
  type QuotationFinancialSummary,
} from "./model";
import { collectUnsupportedWinAnsi, wrapTextLines } from "./font-metrics";
import {
  formatCurrencyWithTemplate,
  resolveEffectiveTemplate,
  resolveTemplatePlaceholders,
  type QuotationTemplateConfig,
} from "./template-model";

/**
 * Shared A4 portrait layout & deterministic pagination engine.
 * Used as the SINGLE source of truth by both the live HTML preview and
 * the server-side PDF generator (`export-quotation-pdf.ts`).
 */

export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;

export const PAGE_MARGIN_LEFT_PT = 28;
export const PAGE_MARGIN_RIGHT_PT = 28;
export const PAGE_MARGIN_TOP_PT = 28;
export const PAGE_MARGIN_BOTTOM_PT = 36; // leaves clean room for unobtrusive page number

export const CONTENT_WIDTH_PT = A4_WIDTH_PT - PAGE_MARGIN_LEFT_PT - PAGE_MARGIN_RIGHT_PT; // 539.28 pt
export const CONTENT_HEIGHT_PT = A4_HEIGHT_PT - PAGE_MARGIN_TOP_PT - PAGE_MARGIN_BOTTOM_PT; // 777.89 pt

export const PDF_COLORS = {
  primaryPurple: "#2D2066",
  headerTitle: "#4A4A6A",
  subtotalBg: "#D1C4E9",
  tintBg: "#EDE7F6",
  bodyText: "#1A1A2E",
  mutedBorder: "#71717A",
  black: "#000000",
  white: "#FFFFFF",
  pageNumber: "#6B7280",
} as const;

/**
 * Column widths A–J summing strictly to `CONTENT_WIDTH_PT` (539.28 pt).
 * Proportions match the reference Floothink worksheet while keeping IDR values & units unclipped.
 */
export const PDF_COL_WIDTHS_PT = [
  22, // A: No
  100, // B: Item
  86, // C: Description
  24, // D: Qty
  34, // E: Qty Unit
  24, // F: Freq
  34, // G: Freq Unit
  70, // H: Price/Unit
  78, // I: Total
  67.28, // J: Remarks
] as const;

export const TABLE_HEADER_HEIGHT_PT = 20;
export const CELL_PAD_X_PT = 4;
export const CELL_PAD_Y_PT = 4;
export const BODY_FONT_PT = 7.4;
export const BODY_LINE_HEIGHT_PT = 9.8;
export const META_FONT_PT = 8.2;
export const META_LINE_HEIGHT_PT = 11.2;

export const TABLE_PACKAGE_MERGED_WIDTH_PT =
  PDF_COL_WIDTHS_PT[1] + PDF_COL_WIDTHS_PT[2]; // 186 pt

export const SUMMARY_LABEL_COL_WIDTH_PT =
  PDF_COL_WIDTHS_PT[3] +
  PDF_COL_WIDTHS_PT[4] +
  PDF_COL_WIDTHS_PT[5] +
  PDF_COL_WIDTHS_PT[6] +
  PDF_COL_WIDTHS_PT[7]; // 186 pt

export interface LayoutHeaderBlock {
  heightPt: number;
  logoHeightPt: number;
  titleLines: string[];
  titleText: string;
  attentionLines: string[];
  companyLines: string[];
  projectLines: string[];
  dateDisplay: string;
  quoteNumberLines: string[];
  introLines: string[];
}

export interface LayoutSummaryRow {
  label: string;
  valueText: string;
  bgHex: string;
  textHex: string;
  heightPt: number;
}

export interface LayoutTableRow {
  kind: "empty" | "individual" | "package_slice";
  key: string;
  itemNumber: number | null;
  isContinuation: boolean;
  hasMoreAfter: boolean;
  titleLines: string[];
  descriptionLines: string[];
  scopeIntroLine: string | null;
  scopeLines: string[][]; // each scope item may wrap into multiple lines
  qtyText: string;
  qtyUnitLines: string[];
  freqText: string;
  freqUnitLines: string[];
  priceText: string;
  totalText: string;
  remarksLines: string[];
  heightPt: number;
}

export interface LayoutTermsSlice {
  showHeading: boolean;
  termLines: string[][]; // each term wrapped into lines
  heightPt: number;
}

export interface LayoutApprovalBlock {
  introLines: string[];
  agencyCompanyLines: string[];
  agencyRepLines: string[];
  agencyPosLines: string[];
  clientCompanyLines: string[];
  clientLabelLines: string[];
  clientRepLines: string[];
  clientPosLines: string[];
  includeProcurement: boolean;
  procurementLabelLines: string[];
  boxHeightPt: number;
  clientHeaderHeightPt: number;
  heightPt: number;
}

export interface LayoutFooterBlock {
  text: string;
  heightPt: number;
}

export interface LayoutPage {
  pageNumber: number;
  totalPages: number;
  header: LayoutHeaderBlock | null;
  showTableHeader: boolean;
  tableRows: LayoutTableRow[];
  summaryRows: LayoutSummaryRow[];
  termsSlices: LayoutTermsSlice[];
  approval: LayoutApprovalBlock | null;
  footer: LayoutFooterBlock | null;
}

export interface QuotationLayoutPlan {
  pages: LayoutPage[];
  totalPages: number;
  header: LayoutHeaderBlock;
  summaryRows: LayoutSummaryRow[];
  footer: LayoutFooterBlock | null;
  template: QuotationTemplateConfig;
}

function pctLabel(pct: number): string {
  return Number.isInteger(pct) ? `${pct}%` : `${Number(pct.toFixed(2))}%`;
}

function computeHeaderBlock(
  doc: QuotationDocument,
  tpl: QuotationTemplateConfig,
): LayoutHeaderBlock {
  const logoHeightPt = 40;
  const yearVal = doc.header.year.trim() || (tpl.document.autoYear ? "2026" : "");
  const agencyVal = doc.header.agencyName.trim() || tpl.agency.displayName;
  const titleText =
    [doc.header.title, yearVal, agencyVal]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ") || "Quotation";
  const titleLines = wrapTextLines(titleText, CONTENT_WIDTH_PT - 16, 13.5, "bold");

  const leftValWidth = 228;
  const rightValWidth = 148;
  const attentionLines = wrapTextLines(doc.header.attention || "—", leftValWidth, META_FONT_PT, "regular");
  const companyLines = wrapTextLines(doc.header.company || "—", leftValWidth, META_FONT_PT, "regular");
  const projectLines = wrapTextLines(doc.header.projectName || "—", leftValWidth, META_FONT_PT, "regular");
  const dateDisplay = doc.header.quotationDate
    ? formatQuotationDateDisplay(doc.header.quotationDate)
    : "—";
  const quoteNumberLines = wrapTextLines(
    doc.header.quoteNumber || "—",
    rightValWidth,
    META_FONT_PT,
    "regular",
  );
  const resolvedIntro = resolveTemplatePlaceholders(
    doc.header.introText || tpl.document.introText,
    {
      year: yearVal,
      client: doc.header.company || "",
      project: doc.header.projectName || "",
      agency: agencyVal,
      quotation_number: doc.header.quoteNumber || "",
    },
  );
  const introLines = wrapTextLines(
    resolvedIntro,
    CONTENT_WIDTH_PT,
    7.6,
    "regular",
  );

  const leftMetaLines = attentionLines.length + companyLines.length + projectLines.length;
  const rightMetaLines = 1 + quoteNumberLines.length;
  const metaRowsHeight =
    Math.max(
      leftMetaLines * META_LINE_HEIGHT_PT + 6,
      rightMetaLines * META_LINE_HEIGHT_PT + 4,
    );

  const heightPt =
    logoHeightPt +
    4 +
    titleLines.length * 16.5 +
    10 +
    metaRowsHeight +
    10 +
    introLines.length * 10.2 +
    7;

  return {
    heightPt,
    logoHeightPt,
    titleLines,
    titleText,
    attentionLines,
    companyLines,
    projectLines,
    dateDisplay,
    quoteNumberLines,
    introLines,
  };
}

function computeSummaryRows(
  summary: QuotationFinancialSummary,
  tpl: QuotationTemplateConfig,
): LayoutSummaryRow[] {
  const fmtMoney = (n: number) => formatCurrencyWithTemplate(n, tpl.document);
  const asfLabel = tpl.financialDefaults.asfLabel.trim() || "ASF (Agency Services Fee)";
  const vatLabel = tpl.financialDefaults.vatLabel.trim() || "VAT";

  const rows: LayoutSummaryRow[] = [
    {
      label: tpl.document.tableHeaders.total || "Total",
      valueText: fmtMoney(summary.subtotal),
      bgHex: tpl.document.totalRowColor || PDF_COLORS.subtotalBg,
      textHex: PDF_COLORS.black,
      heightPt: 16.5,
    },
  ];

  if (summary.asfEnabled) {
    rows.push(
      {
        label: `${asfLabel} ${pctLabel(summary.asfPct)}`,
        valueText: fmtMoney(summary.asfAmount),
        bgHex: tpl.document.tintRowColor || PDF_COLORS.tintBg,
        textHex: PDF_COLORS.black,
        heightPt: 16.5,
      },
      {
        label: "Total after ASF",
        valueText: fmtMoney(summary.totalAfterAsf),
        bgHex: tpl.document.tintRowColor || PDF_COLORS.tintBg,
        textHex: PDF_COLORS.black,
        heightPt: 16.5,
      },
    );
  }

  if (summary.vatEnabled) {
    rows.push({
      label: `${vatLabel} ${pctLabel(summary.vatPct)}`,
      valueText: fmtMoney(summary.vatAmount),
      bgHex: tpl.document.tintRowColor || PDF_COLORS.tintBg,
      textHex: PDF_COLORS.black,
      heightPt: 16.5,
    });
  }

  rows.push({
    label: summary.vatEnabled ? "Grand Total after Tax" : "Grand Total",
    valueText: fmtMoney(summary.grandTotal),
    bgHex: tpl.document.primaryColor || PDF_COLORS.primaryPurple,
    textHex: tpl.document.tintRowColor || PDF_COLORS.tintBg,
    heightPt: 19,
  });

  return rows;
}

function computeApprovalBlock(doc: QuotationDocument): LayoutApprovalBlock {
  const halfWidth = (CONTENT_WIDTH_PT - 28) / 2;
  const agencyInner = halfWidth - 16;
  const clientHeaderInner = halfWidth - 16;
  const clientHalfInner = doc.approval.includeProcurement ? halfWidth / 2 - 12 : agencyInner;

  const introLines = wrapTextLines(doc.approval.introText || "", CONTENT_WIDTH_PT, 7.2, "bold");
  const agencyCompanyLines = wrapTextLines(
    doc.approval.agencyCompany || " ",
    agencyInner,
    7.8,
    "bold",
  );
  const agencyRepLines = wrapTextLines(
    doc.approval.agencyRepresentative || " ",
    agencyInner,
    7.8,
    "bold",
  );
  const agencyPosLines = wrapTextLines(
    doc.approval.agencyPosition || " ",
    agencyInner,
    7.0,
    "regular",
  );

  const clientCompanyLines = wrapTextLines(
    doc.approval.clientCompany || " ",
    clientHeaderInner,
    7.8,
    "bold",
  );
  const clientLabelLines = wrapTextLines(
    doc.approval.clientLabel || "Approved By",
    clientHeaderInner,
    7.0,
    "regular",
  );
  const clientRepLines = wrapTextLines(
    doc.approval.clientRepresentative || " ",
    clientHalfInner,
    7.8,
    "bold",
  );
  const clientPosLines = wrapTextLines(
    doc.approval.clientPosition || " ",
    clientHalfInner,
    7.0,
    "regular",
  );
  const procurementLabelLines = wrapTextLines(
    doc.approval.procurementLabel || "Procurement",
    clientHalfInner,
    7.2,
    "regular",
  );

  const clientHeaderHeightPt =
    clientCompanyLines.length * 10 + clientLabelLines.length * 9 + 10;
  const agencyNeeded =
    agencyCompanyLines.length * 10 +
    46 +
    agencyRepLines.length * 10 +
    agencyPosLines.length * 9 +
    14;
  const clientBottomNeeded = Math.max(
    40 + clientRepLines.length * 10 + clientPosLines.length * 9 + 12,
    doc.approval.includeProcurement ? 40 + procurementLabelLines.length * 9.5 + 12 : 0,
  );
  const boxHeightPt = Math.max(100, agencyNeeded, clientHeaderHeightPt + clientBottomNeeded);

  const heightPt = 14 + introLines.length * 9.6 + 6 + boxHeightPt;

  return {
    introLines,
    agencyCompanyLines,
    agencyRepLines,
    agencyPosLines,
    clientCompanyLines,
    clientLabelLines,
    clientRepLines,
    clientPosLines,
    includeProcurement: doc.approval.includeProcurement,
    procurementLabelLines,
    boxHeightPt,
    clientHeaderHeightPt,
    heightPt,
  };
}

function buildPackageSliceRow(params: {
  key: string;
  itemNumber: number | null;
  isContinuation: boolean;
  hasMoreAfter: boolean;
  titleLines: string[];
  scopeIntroLine: string | null;
  scopeLines: string[][];
  qtyText: string;
  qtyUnitLines: string[];
  freqText: string;
  freqUnitLines: string[];
  priceText: string;
  totalText: string;
  remarksLines: string[];
}): LayoutTableRow {
  const scopeHeight = params.scopeLines.reduce(
    (sum, lines) => sum + lines.length * BODY_LINE_HEIGHT_PT + 1,
    0,
  );
  const mainColHeight =
    params.titleLines.length * BODY_LINE_HEIGHT_PT +
    (params.scopeIntroLine ? BODY_LINE_HEIGHT_PT + 1 : 0) +
    scopeHeight +
    CELL_PAD_Y_PT * 2;
  const sideColHeight =
    Math.max(
      params.qtyUnitLines.length,
      params.freqUnitLines.length,
      params.remarksLines.length,
      1,
    ) *
      BODY_LINE_HEIGHT_PT +
    CELL_PAD_Y_PT * 2;

  return {
    kind: "package_slice",
    ...params,
    descriptionLines: [],
    heightPt: Math.max(20, mainColHeight, sideColHeight),
  };
}

/**
 * Generates exact A4 page breakdown for both live preview and native PDF export.
 */
export function paginateQuotation(
  doc: QuotationDocument,
  summary: QuotationFinancialSummary,
): QuotationLayoutPlan {
  const template = resolveEffectiveTemplate(doc.templateSnapshot);
  const fmtItemMoney = (n: number) =>
    formatCurrencyWithTemplate(n, template.document, false);
  const header = computeHeaderBlock(doc, template);
  const summaryRows = computeSummaryRows(summary, template);
  const totalSummaryHeight = summaryRows.reduce((acc, r) => acc + r.heightPt, 0);
  const approval = template.document.showApproval ? computeApprovalBlock(doc) : null;
  const footer: LayoutFooterBlock | null = template.document.showFooter
    ? {
        text: doc.footerText.trim() || template.agency.footerText || "www.floothink.com // admin@floothink.com",
        heightPt: 26,
      }
    : null;

  const pages: LayoutPage[] = [];

  function makePage(includeHeader: boolean): LayoutPage {
    const p: LayoutPage = {
      pageNumber: pages.length + 1,
      totalPages: 0,
      header: includeHeader ? header : null,
      showTableHeader: false,
      tableRows: [],
      summaryRows: [],
      termsSlices: [],
      approval: null,
      footer: null,
    };
    pages.push(p);
    return p;
  }

  let currentPage = makePage(true);
  let yUsed = header.heightPt;

  const ensureTableHeader = () => {
    if (!currentPage.showTableHeader) {
      currentPage.showTableHeader = true;
      yUsed += TABLE_HEADER_HEIGHT_PT;
    }
  };

  const remaining = () => CONTENT_HEIGHT_PT - yUsed;

  const startNewPageWithTableHeader = () => {
    currentPage = makePage(false);
    yUsed = 0;
    ensureTableHeader();
  };

  // --- 1. Table Rows ---
  if (doc.items.length === 0) {
    ensureTableHeader();
    const emptyRow: LayoutTableRow = {
      kind: "empty",
      key: "empty",
      itemNumber: 1,
      isContinuation: false,
      hasMoreAfter: false,
      titleLines: ["No items added yet"],
      descriptionLines: [],
      scopeIntroLine: null,
      scopeLines: [],
      qtyText: "1",
      qtyUnitLines: ["Pckg"],
      freqText: "1",
      freqUnitLines: ["Pckg"],
      priceText: "Rp0",
      totalText: "Rp0",
      remarksLines: [],
      heightPt: 22,
    };
    currentPage.tableRows.push(emptyRow);
    yUsed += emptyRow.heightPt;
  } else {
    doc.items.forEach((item, idx) => {
      const itemNumber = idx + 1;
      const total = computeQuotationItemTotal(item);
      const qtyText = String(Math.max(1, Math.trunc(item.qty || 1)));
      const freqText = String(Math.max(1, Math.trunc(item.freq || 1)));
      const qtyUnitLines = wrapTextLines(
        item.qtyUnit || "Pckg",
        PDF_COL_WIDTHS_PT[4] - CELL_PAD_X_PT * 2,
        BODY_FONT_PT,
        "regular",
      );
      const freqUnitLines = wrapTextLines(
        item.freqUnit || "Pckg",
        PDF_COL_WIDTHS_PT[6] - CELL_PAD_X_PT * 2,
        BODY_FONT_PT,
        "regular",
      );
      const priceText = fmtItemMoney(item.pricePerUnit);
      const totalText = fmtItemMoney(total);
      const remarksLines = wrapTextLines(
        item.remarks || "",
        PDF_COL_WIDTHS_PT[9] - CELL_PAD_X_PT * 2,
        BODY_FONT_PT,
        "regular",
      );

      const isPackage = item.kind === "package";
      const activeScopes = isPackage
        ? item.scopeItems.filter((s) => s.text.trim().length > 0)
        : [];

      if (isPackage && activeScopes.length > 0) {
        const mergedInnerW = TABLE_PACKAGE_MERGED_WIDTH_PT - CELL_PAD_X_PT * 2;
        const baseTitle = item.title.trim() || "Package";
        const titleLines = wrapTextLines(baseTitle, mergedInnerW, BODY_FONT_PT, "bold");
        const contTitleLines = wrapTextLines(
          `${baseTitle} (cont.)`,
          mergedInnerW,
          BODY_FONT_PT,
          "bold",
        );
        const introLine = item.scopeIntro.trim() || null;
        const wrappedScopes = activeScopes.map((s) =>
          wrapTextLines(`• ${s.text.trim()}`, mergedInnerW, BODY_FONT_PT, "regular"),
        );

        const fullRow = buildPackageSliceRow({
          key: `${item.id}-full`,
          itemNumber,
          isContinuation: false,
          hasMoreAfter: false,
          titleLines,
          scopeIntroLine: introLine,
          scopeLines: wrappedScopes,
          qtyText,
          qtyUnitLines,
          freqText,
          freqUnitLines,
          priceText,
          totalText,
          remarksLines,
        });

        const headerAllowance = currentPage.showTableHeader ? 0 : TABLE_HEADER_HEIGHT_PT;
        if (fullRow.heightPt <= remaining() - headerAllowance) {
          ensureTableHeader();
          currentPage.tableRows.push(fullRow);
          yUsed += fullRow.heightPt;
          return;
        }

        // Minimum keep-together: title + intro + first 2 scopes (or all if <2)
        const minScopes = wrappedScopes.slice(0, Math.min(2, wrappedScopes.length));
        const minSlice = buildPackageSliceRow({
          key: `${item.id}-min`,
          itemNumber,
          isContinuation: false,
          hasMoreAfter: wrappedScopes.length > minScopes.length,
          titleLines,
          scopeIntroLine: introLine,
          scopeLines: minScopes,
          qtyText,
          qtyUnitLines,
          freqText,
          freqUnitLines,
          priceText,
          totalText,
          remarksLines,
        });

        const freshPageMax = CONTENT_HEIGHT_PT - TABLE_HEADER_HEIGHT_PT;
        if (fullRow.heightPt <= freshPageMax) {
          // Fits completely on the next fresh page -> keep entire package together!
          startNewPageWithTableHeader();
          currentPage.tableRows.push(fullRow);
          yUsed += fullRow.heightPt;
          return;
        }

        // Oversized package taller than an entire page -> split gracefully with "(cont.)"
        if (remaining() - headerAllowance < minSlice.heightPt) {
          startNewPageWithTableHeader();
        } else {
          ensureTableHeader();
        }

        let scopeCursor = 0;
        let partIndex = 0;
        while (scopeCursor < wrappedScopes.length) {
          const isCont = partIndex > 0;
          const tLines = isCont ? contTitleLines : titleLines;
          const sIntro = isCont ? null : introLine;
          const avail = remaining();
          const fixedH =
            CELL_PAD_Y_PT * 2 +
            tLines.length * BODY_LINE_HEIGHT_PT +
            (sIntro ? BODY_LINE_HEIGHT_PT + 1 : 0);
          const sideMin = isCont
            ? 0
            : Math.max(qtyUnitLines.length, freqUnitLines.length, remarksLines.length, 1) *
                BODY_LINE_HEIGHT_PT +
              CELL_PAD_Y_PT * 2 -
              fixedH;

          let usedSlice = fixedH;
          const batch: string[][] = [];
          while (scopeCursor < wrappedScopes.length) {
            const sLines = wrappedScopes[scopeCursor]!;
            const sH = sLines.length * BODY_LINE_HEIGHT_PT + 1;
            const wouldOverflow = usedSlice + sH > avail;
            if (wouldOverflow && batch.length >= (isCont ? 1 : Math.min(2, wrappedScopes.length))) {
              break;
            }
            // Force at least one scope item per page slice so pagination always advances
            if (wouldOverflow && batch.length === 0) {
              batch.push(sLines);
              usedSlice += sH;
              scopeCursor += 1;
              break;
            }
            batch.push(sLines);
            usedSlice += sH;
            scopeCursor += 1;
          }

          // Guarantee side columns fit cleanly on first slice
          if (!isCont && sideMin > 0 && usedSlice + sideMin <= avail) {
            // height builder handles max naturally
          }

          const hasMoreAfter = scopeCursor < wrappedScopes.length;
          const sliceRow = buildPackageSliceRow({
            key: `${item.id}-p${partIndex}`,
            itemNumber: isCont ? null : itemNumber,
            isContinuation: isCont,
            hasMoreAfter,
            titleLines: tLines,
            scopeIntroLine: sIntro,
            scopeLines: batch,
            qtyText: isCont ? "" : qtyText,
            qtyUnitLines: isCont ? [""] : qtyUnitLines,
            freqText: isCont ? "" : freqText,
            freqUnitLines: isCont ? [""] : freqUnitLines,
            priceText: isCont ? "(cont.)" : priceText,
            totalText: isCont ? "(cont.)" : totalText,
            remarksLines: isCont ? [""] : remarksLines,
          });

          currentPage.tableRows.push(sliceRow);
          yUsed += sliceRow.heightPt;
          partIndex += 1;
          if (hasMoreAfter) {
            startNewPageWithTableHeader();
          }
        }
        return;
      }

      // Individual item (or package without scopes)
      const titleLines = wrapTextLines(
        item.title || "Untitled Item",
        PDF_COL_WIDTHS_PT[1] - CELL_PAD_X_PT * 2,
        BODY_FONT_PT,
        "bold",
      );
      const descriptionLines = wrapTextLines(
        item.description || "",
        PDF_COL_WIDTHS_PT[2] - CELL_PAD_X_PT * 2,
        BODY_FONT_PT,
        "regular",
      );
      const maxLineCount = Math.max(
        titleLines.length,
        descriptionLines.length,
        qtyUnitLines.length,
        freqUnitLines.length,
        remarksLines.length,
        1,
      );
      const rowHeight = Math.max(20, maxLineCount * BODY_LINE_HEIGHT_PT + CELL_PAD_Y_PT * 2);

      const headerAllowance = currentPage.showTableHeader ? 0 : TABLE_HEADER_HEIGHT_PT;
      if (rowHeight > remaining() - headerAllowance && currentPage.tableRows.length > 0) {
        startNewPageWithTableHeader();
      } else {
        ensureTableHeader();
      }

      currentPage.tableRows.push({
        kind: "individual",
        key: item.id,
        itemNumber,
        isContinuation: false,
        hasMoreAfter: false,
        titleLines,
        descriptionLines,
        scopeIntroLine: null,
        scopeLines: [],
        qtyText,
        qtyUnitLines,
        freqText,
        freqUnitLines,
        priceText,
        totalText,
        remarksLines,
        heightPt: rowHeight,
      });
      yUsed += rowHeight;
    });
  }

  // --- 2. Financial Summary (always keep together whenever it fits a page) ---
  if (totalSummaryHeight > remaining()) {
    currentPage = makePage(false);
    yUsed = 0;
  }
  currentPage.summaryRows = summaryRows;
  yUsed += totalSummaryHeight;

  // --- 3. Term of Payment (keep heading + first 2 terms together; split only if huge) ---
  const activeTerms = doc.paymentTerms
    .map((t) => t.text.replace(/^[-•]\s*/, "").trim())
    .filter((t) => t.length > 0);
  if (activeTerms.length > 0) {
    const wrappedTerms = activeTerms.map((t) =>
      wrapTextLines(`• ${t}`, CONTENT_WIDTH_PT, 6.8, "regular"),
    );
    const termHeadingH = 14 + 12; // gap + heading
    const minTermsH =
      termHeadingH +
      wrappedTerms
        .slice(0, Math.min(2, wrappedTerms.length))
        .reduce((sum, lines) => sum + lines.length * 9 + 1.5, 0);
    const fullTermsH =
      termHeadingH + wrappedTerms.reduce((sum, lines) => sum + lines.length * 9 + 1.5, 0);

    if (fullTermsH <= remaining()) {
      currentPage.termsSlices.push({
        showHeading: true,
        termLines: wrappedTerms,
        heightPt: fullTermsH,
      });
      yUsed += fullTermsH;
    } else {
      if (minTermsH > remaining()) {
        currentPage = makePage(false);
        yUsed = 0;
      }
      let tCursor = 0;
      let tPart = 0;
      while (tCursor < wrappedTerms.length) {
        const showHeading = tPart === 0;
        const headH = showHeading ? termHeadingH : 10;
        let used = headH;
        const batch: string[][] = [];
        while (tCursor < wrappedTerms.length) {
          const lines = wrappedTerms[tCursor]!;
          const h = lines.length * 9 + 1.5;
          if (used + h > remaining() && batch.length > 0) break;
          batch.push(lines);
          used += h;
          tCursor += 1;
        }
        currentPage.termsSlices.push({
          showHeading,
          termLines: batch,
          heightPt: used,
        });
        yUsed += used;
        tPart += 1;
        if (tCursor < wrappedTerms.length) {
          currentPage = makePage(false);
          yUsed = 0;
        }
      }
    }
  }

  // --- 4. Approval Block + Footer Band (keep together whenever possible!) ---
  const footerGap = footer ? 20 : 0;
  const approvalH = approval ? approval.heightPt : 0;
  const footerH = footer ? footer.heightPt : 0;
  const approvalAndFooterH = approvalH + footerGap + footerH;
  if (approvalAndFooterH > 0 && approvalAndFooterH > remaining()) {
    currentPage = makePage(false);
    yUsed = 0;
  }
  if (approval) {
    currentPage.approval = approval;
    yUsed += approval.heightPt;
  }
  if (footer) {
    currentPage.footer = footer;
    yUsed += footerGap + footer.heightPt;
  }

  // Stamp totalPages across every page
  const totalPages = pages.length;
  for (const p of pages) {
    p.totalPages = totalPages;
  }

  return {
    pages,
    totalPages,
    header,
    summaryRows,
    footer,
    template,
  };
}

export interface PdfCharacterWarningReport {
  count: number;
  uniqueChars: string[];
  fields: string[];
}

/**
 * Inspects ONLY the rendered client-facing text of a quotation for characters
 * outside PDF WinAnsi encoding (which Base14 Type1 Helvetica substitutes with `?`).
 * Shared by both the server export endpoint and pre-download browser warnings.
 */
export function inspectQuotationPdfCharacters(
  doc: QuotationDocument,
): PdfCharacterWarningReport {
  const template = resolveEffectiveTemplate(doc.templateSnapshot);
  const titleText = [
    doc.header.title || template.document.title,
    template.document.autoYear ? doc.header.year : "",
    doc.header.agencyName || template.agency.displayName,
  ]
    .filter(Boolean)
    .join(" ");

  const rawIntro = doc.header.introText || template.document.introText;
  const resolvedIntro = resolveTemplatePlaceholders(rawIntro, {
    year: doc.header.year,
    client: doc.header.company,
    project: doc.header.projectName,
    agency: doc.header.agencyName || template.agency.displayName,
    quotation_number: doc.header.quoteNumber,
  });

  const sections: Array<[string, string]> = [
    ["Title", titleText],
    ["Attention", doc.header.attention],
    ["Company", doc.header.company],
    ["Project Name", doc.header.projectName],
    ["Quote Number", doc.header.quoteNumber],
    ["Introduction", resolvedIntro],
    ["Table Headers", Object.values(template.document.tableHeaders).join(" ")],
    ["Fee Labels", `${template.financialDefaults.asfLabel} ${template.financialDefaults.vatLabel}`],
  ];

  for (let i = 0; i < doc.items.length; i += 1) {
    const item = doc.items[i]!;
    const itemParts = [
      item.title,
      item.description,
      item.kind === "package" ? item.scopeIntro : "",
      ...(item.kind === "package" ? item.scopeItems.map((s) => s.text) : []),
      item.qtyUnit,
      item.freqUnit,
      item.remarks,
    ].join(" ");
    sections.push([`Item ${i + 1}`, itemParts]);
  }

  if (doc.paymentTerms.length > 0) {
    sections.push([
      "Payment Terms",
      doc.paymentTerms.map((t) => t.text).join(" "),
    ]);
  }

  if (template.document.showApproval) {
    const approvalParts = [
      doc.approval.introText || template.document.closingText,
      template.signatories.agency.visible
        ? [
            doc.approval.agencyCompany,
            doc.approval.agencyRepresentative,
            doc.approval.agencyPosition,
          ].join(" ")
        : "",
      template.signatories.client.visible
        ? [
            doc.approval.clientCompany,
            doc.approval.clientLabel,
            doc.approval.clientRepresentative,
            doc.approval.clientPosition,
          ].join(" ")
        : "",
      doc.approval.includeProcurement && template.signatories.procurement.visible
        ? doc.approval.procurementLabel
        : "",
    ].join(" ");
    sections.push(["Approval", approvalParts]);
  }

  if (template.document.showFooter) {
    sections.push(["Footer", doc.footerText || template.agency.footerText]);
  }

  let count = 0;
  const charSet = new Set<string>();
  const uniqueChars: string[] = [];
  const fields: string[] = [];

  for (const [label, text] of sections) {
    if (!text) continue;
    const hit = collectUnsupportedWinAnsi(text);
    if (hit.count > 0) {
      count += hit.count;
      fields.push(label);
      for (const ch of hit.uniqueChars) {
        if (!charSet.has(ch) && uniqueChars.length < 16) {
          charSet.add(ch);
          uniqueChars.push(ch);
        }
      }
    }
  }

  return { count, uniqueChars, fields };
}
