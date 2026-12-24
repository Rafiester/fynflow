import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  buildQuotationPdfFilename,
  calculateQuotationTotals,
  createEmptyQuotation,
  DEFAULT_APPROVAL_INTRO,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_PAYMENT_TERMS,
  DEFAULT_QUOTATION_INTRO,
  type QuotationDocument,
} from "./model";
import { exportQuotationToXlsx } from "./export-quotation";
import { exportQuotationToPdf } from "./export-quotation-pdf";
import { inspectQuotationPdfCharacters, paginateQuotation } from "./pagination";

function makeIdFactory() {
  let n = 0;
  return () => `id-${++n}`;
}

/**
 * Extracts readable literal strings from FlateDecode content streams inside a PDF 1.4 buffer.
 */
function extractPdfInfo(pdfBuf: Buffer): {
  pageCount: number;
  imageObjectCount: number;
  extractedText: string;
} {
  const raw = pdfBuf.toString("latin1");
  const pageCount = (raw.match(/\/Type \/Page\b(?!s)/g) ?? []).length;
  const imageObjectCount = (raw.match(/\/Subtype \/Image\b/g) ?? []).length;

  const textParts: string[] = [];
  let cursor = 0;
  while (cursor < pdfBuf.length) {
    const streamMarker = pdfBuf.indexOf("stream\n", cursor, "ascii");
    if (streamMarker === -1) break;
    const endMarker = pdfBuf.indexOf("\nendstream", streamMarker + 7, "ascii");
    if (endMarker === -1) break;
    const headerStart = Math.max(0, streamMarker - 160);
    const dictSlice = pdfBuf.subarray(headerStart, streamMarker).toString("ascii");
    if (dictSlice.includes("/FlateDecode") && !dictSlice.includes("/Subtype /Image")) {
      const compressed = pdfBuf.subarray(streamMarker + 7, endMarker);
      try {
        const inflated = inflateSync(compressed).toString("latin1");
        const matches = inflated.match(/\((?:\\.|[^\\)])*\)\s*Tj/g) ?? [];
        for (const m of matches) {
          const inner = m
            .replace(/^\(/, "")
            .replace(/\)\s*Tj$/, "")
            .replace(/\\([()\\])/g, "$1")
            .replace(/\\([0-7]{3})/g, (_, oct: string) =>
              String.fromCharCode(parseInt(oct, 8)),
            );
          textParts.push(inner);
        }
      } catch {
        // Skip non-text streams
      }
    }
    cursor = endMarker + 10;
  }

  return {
    pageCount,
    imageObjectCount,
    extractedText: textParts.join("\n"),
  };
}

function makeReferenceSinglePackage(): QuotationDocument {
  const gen = makeIdFactory();
  return {
    header: {
      title: "Quotation Project",
      year: "2026",
      agencyName: "Floothink 360 Agency",
      attention: "Digital Marketing Team",
      company: "PT Sample Client Indonesia",
      projectName: "Addons Landing Page Sample",
      quotationDate: "2026-12-25",
      quoteNumber: "001/Q/FT/XII/2026",
      introText: DEFAULT_QUOTATION_INTRO,
    },
    items: [
      {
        id: gen(),
        kind: "package",
        title: "Development Addons Landing Page Package",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [
          "UI/UX Design Desktop & Mobile",
          "Responsive HTML5/CSS3 Slicing",
          "Interactive Product Carousel",
          "Lead Capture Form & Validation",
          "SEO Meta & Open Graph Setup",
          "Analytics Event Tagging",
          "Cross-browser Compatibility QA",
          "Staging Deployment & Review",
          "Production Go-Live Support",
          "Handover Documentation",
        ].map((text) => ({ id: gen(), text })),
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 36_000_000,
        remarks: "",
      },
    ],
    financial: { asfEnabled: true, asfPct: 5, vatEnabled: true, vatPct: 11 },
    paymentTerms: DEFAULT_PAYMENT_TERMS.map((text) => ({ id: gen(), text })),
    approval: {
      introText: DEFAULT_APPROVAL_INTRO,
      agencyCompany: "PT Flo Digital Indonesia",
      agencyRepresentative: "Account Manager",
      agencyPosition: "Project Manager",
      clientCompany: "PT Sample Client Indonesia",
      clientLabel: "Approved By",
      clientRepresentative: "Marketing Lead",
      clientPosition: "Head of Digital",
      includeProcurement: true,
      procurementLabel: "Procurement",
    },
    footerText: DEFAULT_FOOTER_TEXT,
  };
}

describe("Quotation PDF Export & Dynamic Pagination", () => {
  it("exports single-page reference PDF matching exact financial acceptance result and embeds logo", async () => {
    const doc = makeReferenceSinglePackage();
    const pdfBuf = await exportQuotationToPdf(doc);
    expect(pdfBuf.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");
    expect(pdfBuf.toString("ascii")).toContain("%%EOF");

    const info = extractPdfInfo(pdfBuf);
    expect(info.pageCount).toBe(1);
    expect(info.imageObjectCount).toBe(2); // RGB + SMask logo
    const rawAscii = pdfBuf.toString("latin1");
    expect(rawAscii).toMatch(/\/Subtype \/Image .*\/Filter \/FlateDecode/);
    expect(rawAscii).toMatch(/\/ColorSpace \/DeviceGray .*\/Filter \/FlateDecode/);
    expect(info.extractedText).toContain("Development Addons Landing Page Package");
    expect(info.extractedText).toContain("Rp 36,000,000");
    expect(info.extractedText).toContain("Rp 1,800,000");
    expect(info.extractedText).toContain("Rp 37,800,000");
    expect(info.extractedText).toContain("Rp 4,158,000");
    expect(info.extractedText).toContain("Rp 41,958,000");
    expect(info.extractedText).toContain("www.floothink.com // admin@floothink.com");

    // Verify ZERO internal cost/markup metadata leaks
    expect(info.extractedText).not.toContain("masterUnitPrice");
    expect(info.extractedText).not.toContain("overrideUnitPrice");
    expect(info.extractedText).not.toContain("markupPct");
    expect(info.extractedText).not.toContain("baseCost");

    // Reconcile against Excel export
    const xlsxBuf = await exportQuotationToXlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Quotation")!;
    expect((ws.getCell("I25").value as ExcelJS.CellFormulaValue).result).toBe(41_958_000);

    // Filename sanitization includes quote number, client, and project
    expect(buildQuotationPdfFilename(doc)).toBe(
      "Quotation-001-Q-FT-XII-2026_PT-Sample-Client-Indonesia_Addons-Landing-Page-Sample.pdf",
    );
  });

  it("handles decimal ASF/VAT and disabled ASF/VAT identically to engine", async () => {
    const decDoc = makeReferenceSinglePackage();
    decDoc.financial = { asfEnabled: true, asfPct: 2.5, vatEnabled: true, vatPct: 11.5 };
    const decTotals = calculateQuotationTotals(decDoc);
    expect(decTotals.grandTotal).toBe(41_143_500);
    const decInfo = extractPdfInfo(await exportQuotationToPdf(decDoc));
    expect(decInfo.extractedText).toContain("ASF (Agency Services Fee) 2.5%");
    expect(decInfo.extractedText).toContain("VAT 11.5%");
    expect(decInfo.extractedText).toContain("Rp 41,143,500");

    const noTaxDoc = makeReferenceSinglePackage();
    noTaxDoc.financial = { asfEnabled: false, asfPct: 5, vatEnabled: false, vatPct: 11 };
    const noTaxInfo = extractPdfInfo(await exportQuotationToPdf(noTaxDoc));
    expect(noTaxInfo.extractedText).not.toContain("ASF (Agency Services Fee)");
    expect(noTaxInfo.extractedText).not.toContain("Total after ASF");
    expect(noTaxInfo.extractedText).not.toContain("VAT 11%");
    expect(noTaxInfo.extractedText).toContain("Rp 36,000,000");
  });

  it("paginates 55+ items with multiline descriptions, repeats table headers, and splits oversized packages", async () => {
    const doc = createEmptyQuotation(makeIdFactory());
    doc.header.projectName = "Enterprise 55-Item Multi-Page Quotation";
    doc.header.company = "PT Enterprise Holdings Indonesia";
    doc.header.quoteNumber = "055/Q/FT/XII/2026";
    doc.items = [
      {
        id: "oversized-pkg",
        kind: "package",
        title: "Comprehensive Platform Delivery Package",
        description: "",
        scopeIntro: "are include :",
        scopeItems: Array.from({ length: 48 }, (_, i) => ({
          id: `ov-${i}`,
          text: `Deliverable module ${i + 1}: Architecture design, frontend build, API integration, and automated QA verification.`,
        })),
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 120_000_000,
        remarks: "Split test",
      },
      ...Array.from({ length: 54 }, (_, i) => ({
        id: `it-${i + 2}`,
        kind: "individual" as const,
        title: `Line Item ${i + 2}`,
        description:
          "Multiline scope covering UI design, responsive implementation, staging review, and production release support.",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: (i % 3) + 1,
        qtyUnit: i % 2 === 0 ? "Unit" : "Pckg",
        freq: i % 5 === 0 ? 3 : 1,
        freqUnit: i % 5 === 0 ? "Mo" : "Pckg",
        pricePerUnit: 500_000 * (i + 1),
        remarks: i % 4 === 0 ? "Approval needed" : "",
      })),
    ];

    const summary = calculateQuotationTotals(doc);
    const plan = paginateQuotation(doc, summary);
    expect(plan.totalPages).toBeGreaterThanOrEqual(4);
    // No blank trailing page
    const lastPage = plan.pages[plan.pages.length - 1]!;
    expect(
      lastPage.tableRows.length +
        lastPage.summaryRows.length +
        lastPage.termsSlices.length +
        (lastPage.approval ? 1 : 0),
    ).toBeGreaterThan(0);

    // Every page with table rows repeats table header
    for (const p of plan.pages) {
      if (p.tableRows.length > 0) expect(p.showTableHeader).toBe(true);
    }

    const pdfBuf = await exportQuotationToPdf(doc);
    const info = extractPdfInfo(pdfBuf);
    expect(info.pageCount).toBe(plan.totalPages);
    expect(info.extractedText).toContain("(cont.)");
    expect(info.extractedText).toContain(`Page 1 of ${plan.totalPages}`);
    expect(info.extractedText).toContain(`Page ${plan.totalPages} of ${plan.totalPages}`);
    expect(info.extractedText).toContain("Line Item 55");
  });

  it("expands approval block and wraps long payment terms cleanly without dropping text", async () => {
    const doc = makeReferenceSinglePackage();
    doc.paymentTerms = Array.from({ length: 16 }, (_, i) => ({
      id: `lt-${i}`,
      text: `Extended Term ${i + 1}: All milestone deliveries, revisions, staging approvals, third-party licensing charges, and invoicing schedules follow the signed master services agreement with 30-day review period.`,
    }));
    doc.approval.agencyCompany = "PT Flo Digital Indonesia — Enterprise Digital Solutions Division";
    doc.approval.agencyRepresentative = "Alexander Christopher Wijaya Kusuma";
    doc.approval.agencyPosition = "Senior Vice President of Digital Delivery & Account Operations";
    doc.approval.clientCompany = "PT Nusantara Automotive Mobility & Manufacturing Indonesia Tbk";
    doc.approval.clientRepresentative = "Praditya Hendrawan Santoso";
    doc.approval.clientPosition = "Head of Digital Marketing, Brand Experience & Procurement Governance";

    const pdfBuf = await exportQuotationToPdf(doc);
    const info = extractPdfInfo(pdfBuf);
    expect(info.extractedText).toContain("Extended Term 16:");
    expect(info.extractedText).toContain("Alexander Christopher Wijaya Kusuma");
    expect(info.extractedText).toContain("Praditya Hendrawan Santoso");
  });

  it("accurately flags unsupported WinAnsi characters only in rendered client-facing text", () => {
    const clean = makeReferenceSinglePackage();
    clean.header.projectName = "Campaign – Launch “2026” • Café";
    expect(inspectQuotationPdfCharacters(clean)).toEqual({
      count: 0,
      uniqueChars: [],
      fields: [],
    });

    const dirty = makeReferenceSinglePackage();
    dirty.header.projectName = "Launch → Store ★";
    dirty.items[0]!.remarks = "INR ₹100";
    dirty.templateSnapshot = {
      agency: {
        displayName: "Floothink 360 Agency",
        legalName: "PT Flo Digital Indonesia",
        website: "www.floothink.com",
        email: "admin@floothink.com",
        address: "",
        footerText: "www.floothink.com // admin@floothink.com",
      },
      document: {
        title: "Quotation Project",
        autoYear: true,
        introText: "Along with this, We {agency} please to send offers for jobs as directed :",
        closingText: "Please sign below.",
        tableHeaders: {
          no: "No",
          item: "Item",
          description: "Description",
          qty: "Qty",
          freq: "Freq",
          priceUnit: "Price/Unit",
          total: "Total",
          remarks: "Remarks",
        },
        primaryColor: "#2D2066",
        secondaryColor: "#4A4A6A",
        headerBgColor: "#2D2066",
        totalRowColor: "#D1C4E9",
        tintRowColor: "#EDE7F6",
        currencyPrefix: "Rp",
        currencySpace: true,
        showApproval: false,
        showFooter: true,
      },
      financialDefaults: {
        asfEnabled: true,
        asfPct: 5,
        asfLabel: "ASF (Agency Services Fee)",
        vatEnabled: true,
        vatPct: 11,
        vatLabel: "VAT",
        defaultQtyUnit: "Pckg",
        defaultFreqUnit: "Pckg",
      },
      paymentTerms: [],
      signatories: {
        agency: { visible: true, companyName: "", representativeName: "", jobTitle: "", label: "" },
        client: { visible: true, companyName: "", representativeName: "", jobTitle: "", label: "Approved By" },
        procurement: { visible: true, label: "Procurement" },
      },
    };
    // Hidden approval text MUST NOT trigger a false warning
    dirty.approval.agencyRepresentative = "Hidden → Person";

    const report = inspectQuotationPdfCharacters(dirty);
    expect(report.count).toBe(3);
    expect(report.uniqueChars).toEqual(["→", "★", "₹"]);
    expect(report.fields).toEqual(["Project Name", "Item 1"]);
  });
});
