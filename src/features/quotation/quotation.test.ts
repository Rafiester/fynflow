import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  calculateWebsitePricing,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import {
  buildQuotationFilename,
  buildQuotationFromCalculator,
  calculateQuotationTotals,
  createEmptyQuotation,
  DEFAULT_PAYMENT_TERMS,
  groupQuotationItems,
  quotationDocumentSchema,
  toExportPayload,
  ungroupQuotationItem,
  type QuotationDocument,
} from "./model";
import {
  exportQuotationToXlsx,
  sanitizeSpreadsheetText,
} from "./export-quotation";

function makeIdFactory() {
  let n = 0;
  return () => `id-${++n}`;
}

function makeJimnyReferenceQuotation(): QuotationDocument {
  const doc = createEmptyQuotation(makeIdFactory());
  doc.header = {
    ...doc.header,
    title: "Quotation Project",
    year: "2026",
    agencyName: "Floothink 360 Agency",
    attention: "Sample Client Lead",
    company: "PT Sample Client",
    projectName: "Addons Landing Page Sample",
    quotationDate: "2026-12-25",
    quoteNumber: "001/Quo.Proj-Sample/XII-2026",
  };
  doc.items = [
    {
      id: "pkg-1",
      kind: "package",
      title: "Addons Landing Page Package",
      description: "",
      scopeIntro: "are include :",
      scopeItems: [
        "Planning & Strategy",
        "UI/UX Desktop",
        "UI/UX Mobile",
        "Frontend Development",
        "Backend Development",
        "Asset Placement",
        "Function",
        "Product Management",
        "CMS Integration",
        "Testing",
      ].map((text, idx) => ({ id: `s-${idx}`, text })),
      qty: 1,
      qtyUnit: "Pckg",
      freq: 1,
      freqUnit: "Pckg",
      pricePerUnit: 36_000_000,
      remarks: "",
    },
  ];
  doc.approval.clientCompany = "PT Sample Client";
  doc.approval.agencyRepresentative = "Agency Representative";
  doc.approval.agencyPosition = "IT Project Manager";
  doc.approval.clientRepresentative = "Client Representative";
  doc.approval.clientPosition = "Marketing Lead";
  return doc;
}

describe("Quotation Builder Model & Excel Export", () => {
  it("passes the mandatory acceptance financial test (36M → ASF 5% → 37.8M → VAT 11% → 41.958M)", () => {
    const doc = makeJimnyReferenceQuotation();
    const summary = calculateQuotationTotals(doc);
    expect(summary.subtotal).toBe(36_000_000);
    expect(summary.asfAmount).toBe(1_800_000);
    expect(summary.totalAfterAsf).toBe(37_800_000);
    expect(summary.vatAmount).toBe(4_158_000);
    expect(summary.grandTotal).toBe(41_958_000);
    expect(DEFAULT_PAYMENT_TERMS).toHaveLength(9);
  });

  it("handles disabled ASF, disabled VAT, both disabled, and decimal percentages", () => {
    const doc = makeJimnyReferenceQuotation();

    // ASF off, VAT on (VAT calculated directly on Subtotal)
    const noAsf = calculateQuotationTotals({
      ...doc,
      financial: { asfEnabled: false, asfPct: 5, vatEnabled: true, vatPct: 11 },
    });
    expect(noAsf.asfAmount).toBe(0);
    expect(noAsf.totalAfterAsf).toBe(36_000_000);
    expect(noAsf.vatAmount).toBe(3_960_000);
    expect(noAsf.grandTotal).toBe(39_960_000);

    // ASF on, VAT off
    const noVat = calculateQuotationTotals({
      ...doc,
      financial: { asfEnabled: true, asfPct: 5, vatEnabled: false, vatPct: 11 },
    });
    expect(noVat.asfAmount).toBe(1_800_000);
    expect(noVat.vatAmount).toBe(0);
    expect(noVat.grandTotal).toBe(37_800_000);

    // Both off
    const plain = calculateQuotationTotals({
      ...doc,
      financial: { asfEnabled: false, asfPct: 5, vatEnabled: false, vatPct: 11 },
    });
    expect(plain.grandTotal).toBe(36_000_000);

    // Decimal percentages (ASF 2.5%, VAT 11.5%)
    const dec = calculateQuotationTotals({
      ...doc,
      financial: { asfEnabled: true, asfPct: 2.5, vatEnabled: true, vatPct: 11.5 },
    });
    expect(dec.asfAmount).toBe(900_000);
    expect(dec.totalAfterAsf).toBe(36_900_000);
    expect(dec.vatAmount).toBe(4_243_500);
    expect(dec.grandTotal).toBe(41_143_500);
  });

  it("reconciles Price Calculator transfer exactly and strips internal cost/markup metadata", () => {
    const lines: SelectedPricingLine[] = [
      {
        id: "l1",
        itemKey: "k1",
        isCustom: false,
        section: "Website Development Breakdown",
        category: "Website UI/UX Design",
        name: "Desktop & Mobile Design",
        billingModel: "One-Time",
        billingBucket: "one_time",
        frequency: { kind: "one_time" },
        masterUnitPrice: 10_000_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 10,
      },
      {
        id: "l2",
        itemKey: null,
        isCustom: true,
        section: "Custom Item",
        category: "Custom Item",
        name: "Monthly Retainer",
        description: "Support & updates",
        billingModel: "Monthly",
        billingBucket: "monthly",
        frequency: { kind: "monthly", months: 3 },
        masterUnitPrice: 5_000_000,
        overrideUnitPrice: null,
        quantity: 1,
        markupPct: 5.5,
      },
    ];
    const calcSummary = calculateWebsitePricing({ lines });
    const qDoc = buildQuotationFromCalculator(
      lines,
      calcSummary,
      "Website Redesign",
      makeIdFactory(),
    );
    const qSummary = calculateQuotationTotals({
      ...qDoc,
      financial: { asfEnabled: false, asfPct: 0, vatEnabled: false, vatPct: 0 },
    });
    expect(qSummary.subtotal).toBe(calcSummary.finalPrice);
    // Ensure zero internal cost/markup fields leak into serialized quotation
    const json = JSON.stringify(qDoc);
    expect(json).not.toContain("masterUnitPrice");
    expect(json).not.toContain("overrideUnitPrice");
    expect(json).not.toContain("markupPct");
    expect(json).not.toContain("baseCost");
  });

  it("groups and ungroups items without double counting", () => {
    const doc = createEmptyQuotation(makeIdFactory());
    doc.items = [
      {
        id: "a",
        kind: "individual",
        title: "Design",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 12_000_000,
        remarks: "",
      },
      {
        id: "b",
        kind: "individual",
        title: "Development",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 24_000_000,
        remarks: "",
      },
      {
        id: "c",
        kind: "individual",
        title: "Domain",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: 1,
        qtyUnit: "Unit",
        freq: 1,
        freqUnit: "Year",
        pricePerUnit: 500_000,
        remarks: "",
      },
    ];

    const grouped = groupQuotationItems(
      doc.items,
      ["a", "b"],
      "Website Core Package",
      makeIdFactory(),
    );
    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.kind).toBe("package");
    expect(grouped[0]?.pricePerUnit).toBe(36_000_000);
    expect(grouped[0]?.scopeItems.map((s) => s.text)).toEqual(["Design", "Development"]);

    const groupedTotals = calculateQuotationTotals({ ...doc, items: grouped });
    const origTotals = calculateQuotationTotals(doc);
    expect(groupedTotals.subtotal).toBe(origTotals.subtotal);
    expect(groupedTotals.grandTotal).toBe(origTotals.grandTotal);

    const ungrouped = ungroupQuotationItem(grouped, grouped[0]!.id, makeIdFactory());
    expect(ungrouped).toHaveLength(3);
    expect(calculateQuotationTotals({ ...doc, items: ungrouped }).subtotal).toBe(
      origTotals.subtotal,
    );
  });

  it("exports valid single-sheet XLSX with live formulas, embedded logo, sanitized cells, and zero historical data", async () => {
    const doc = makeJimnyReferenceQuotation();
    // Inject potential formula payload to verify neutralization
    doc.header.attention = "=SUM(A1:A5)";
    doc.items[0]!.remarks = "+cmd|' /C calc'!A0";

    expect(sanitizeSpreadsheetText("=1+1")).toBe("'=1+1");
    expect(sanitizeSpreadsheetText("@foo")).toBe("'@foo");
    expect(sanitizeSpreadsheetText("-1+2")).toBe("'-1+2");
    expect(sanitizeSpreadsheetText("Normal text")).toBe("Normal text");

    const parsed = quotationDocumentSchema.parse(toExportPayload(doc));
    const buf = await exportQuotationToXlsx(parsed);

    // Inspect raw ZIP: exactly 1 worksheet, 1 media logo (NO signature image7!), no VBA
    const zip = await JSZip.loadAsync(buf);
    const sheetFiles = Object.keys(zip.files).filter((k) =>
      /^xl\/worksheets\/sheet\d+\.xml$/.test(k),
    );
    const mediaFiles = Object.keys(zip.files).filter(
      (k) => /^xl\/media\/.+/.test(k) && !zip.files[k]?.dir,
    );
    expect(sheetFiles).toHaveLength(1);
    expect(mediaFiles).toHaveLength(1);
    expect(zip.file("xl/vbaProject.bin")).toBeNull();

    // Inspect via ExcelJS
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets).toHaveLength(1);
    const ws = wb.getWorksheet("Quotation")!;
    expect(ws.pageSetup.orientation).toBe("portrait");
    expect(ws.pageSetup.fitToWidth).toBe(1);
    expect(ws.getCell("C4").value).toBe("'=SUM(A1:A5)");
    expect(ws.getCell("J9").value).toBe("'+cmd|' /C calc'!A0");

    // Verify dynamic live formulas & cached acceptance test results
    const i9 = ws.getCell("I9").value as ExcelJS.CellFormulaValue;
    expect(i9.formula).toBe("H9*F9*D9");
    expect(i9.result).toBe(36_000_000);

    // Package has 1 title + 1 intro + 10 scopes = rows 9..20; summary rows = 21..25
    const sub = ws.getCell("I21").value as ExcelJS.CellFormulaValue;
    expect(sub.formula).toBe("SUM(I9:I20)");
    expect(sub.result).toBe(36_000_000);

    const asf = ws.getCell("I22").value as ExcelJS.CellFormulaValue;
    expect(asf.formula).toBe("ROUND(I21*0.05,0)");
    expect(asf.result).toBe(1_800_000);

    const afterAsf = ws.getCell("I23").value as ExcelJS.CellFormulaValue;
    expect(afterAsf.formula).toBe("I21+I22");
    expect(afterAsf.result).toBe(37_800_000);

    const vat = ws.getCell("I24").value as ExcelJS.CellFormulaValue;
    expect(vat.formula).toBe("ROUND(I23*0.11,0)");
    expect(vat.result).toBe(4_158_000);

    const grand = ws.getCell("I25").value as ExcelJS.CellFormulaValue;
    expect(grand.formula).toBe("I23+I24");
    expect(grand.result).toBe(41_958_000);

    expect(buildQuotationFilename(doc)).toMatch(/^Quotation-Addons-Landing-Page-Sample-2026-12-25\.xlsx$/);
  });

  it("handles empty quotation and 20+ mixed items multi-page exports cleanly", async () => {
    const emptyDoc = createEmptyQuotation(makeIdFactory());
    const emptyBuf = await exportQuotationToXlsx(emptyDoc);
    const emptyWb = new ExcelJS.Workbook();
    await emptyWb.xlsx.load(emptyBuf as unknown as ArrayBuffer);
    const emptyWs = emptyWb.getWorksheet("Quotation")!;
    const emptyI10 = emptyWs.getCell("I10").value as ExcelJS.CellFormulaValue;
    expect(emptyI10.formula).toBe("SUM(I9:I9)");
    expect(emptyI10.result ?? 0).toBe(0);

    const bigDoc = createEmptyQuotation(makeIdFactory());
    bigDoc.header.projectName = "Multi-Page Enterprise Quotation";
    bigDoc.items = Array.from({ length: 22 }, (_, i) => ({
      id: `item-${i}`,
      kind: i % 5 === 0 ? ("package" as const) : ("individual" as const),
      title: i % 5 === 0 ? `Bundled Module ${i + 1}` : `Service Item ${i + 1}`,
      description:
        "Detailed scope description covering planning, implementation, integration testing, and deployment validation across desktop and mobile platforms.",
      scopeIntro: "are include :",
      scopeItems:
        i % 5 === 0
          ? [
              { id: `sc-${i}-1`, text: "Discovery & Architecture" },
              { id: `sc-${i}-2`, text: "Implementation & QA" },
              { id: `sc-${i}-3`, text: "Documentation & Handover" },
            ]
          : [],
      qty: (i % 3) + 1,
      qtyUnit: i % 2 === 0 ? "Pckg" : "Unit",
      freq: i % 4 === 0 ? 3 : 1,
      freqUnit: i % 4 === 0 ? "Mo" : "Pckg",
      pricePerUnit: 1_000_000 * (i + 1),
      remarks: i % 3 === 0 ? "Client approval required" : "",
    }));

    const expected = calculateQuotationTotals(bigDoc);
    const bigBuf = await exportQuotationToXlsx(bigDoc);
    const bigWb = new ExcelJS.Workbook();
    await bigWb.xlsx.load(bigBuf as unknown as ArrayBuffer);
    const bigWs = bigWb.getWorksheet("Quotation")!;
    expect(bigWs.pageSetup.printArea).toBeDefined();

    // Find Grand Total row and verify cached result equals engine total
    let grandValue: number | null = null;
    bigWs.eachRow((row) => {
      if (String(row.getCell(4).value ?? "").includes("Grand Total")) {
        const val = row.getCell(9).value as ExcelJS.CellFormulaValue;
        grandValue = Number(val.result ?? 0);
      }
    });
    expect(grandValue).toBe(expected.grandTotal);
  });

  it("matches recalculated Excel formulas exactly for fractional ASF/VAT and non-divisible prices", async () => {
    const doc = createEmptyQuotation(makeIdFactory());
    doc.header.projectName = "Fractional Rounding Verification";
    doc.items = [
      {
        id: "nd-1",
        kind: "individual",
        title: "Non-divisible retainer",
        description: "3 units × 7 months",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: 3,
        qtyUnit: "Unit",
        freq: 7,
        freqUnit: "Mo",
        pricePerUnit: 1_333_333,
        remarks: "",
      },
      {
        id: "nd-2",
        kind: "package",
        title: "Post-markup rounded package",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [{ id: "s1", text: "Core Setup" }],
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 10_333_337,
        remarks: "",
      },
    ];
    doc.financial = { asfEnabled: true, asfPct: 2.375, vatEnabled: true, vatPct: 11.125 };

    const expected = calculateQuotationTotals(doc);
    const buf = await exportQuotationToXlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Quotation")!;

    // Independently evaluate every formula in column I
    const vals = new Map<string, number>();
    const evalFormula = (formula: string): number => {
      const mul = /^H(\d+)\*F(\d+)\*D(\d+)$/.exec(formula);
      if (mul) {
        const r = Number(mul[1]);
        return (
          Number(ws.getCell(`H${r}`).value) *
          Number(ws.getCell(`F${r}`).value) *
          Number(ws.getCell(`D${r}`).value)
        );
      }
      const sum = /^SUM\(I(\d+):I(\d+)\)$/.exec(formula);
      if (sum) {
        let acc = 0;
        for (let r = Number(sum[1]); r <= Number(sum[2]); r += 1) {
          acc += vals.get(`I${r}`) ?? 0;
        }
        return acc;
      }
      const round = /^ROUND\(I(\d+)\*([\d.]+),0\)$/.exec(formula);
      if (round) {
        return Math.round((vals.get(`I${round[1]}`) ?? 0) * Number(round[2]));
      }
      const add = /^I(\d+)\+I(\d+)$/.exec(formula);
      if (add) {
        return (vals.get(`I${add[1]}`) ?? 0) + (vals.get(`I${add[2]}`) ?? 0);
      }
      throw new Error(`Unexpected formula: ${formula}`);
    };

    const evaluatedResults: number[] = [];
    ws.eachRow((row, rowNumber) => {
      const targetCell = row.getCell(9);
      // Skip slave cells inside vertically merged package total ranges
      if (targetCell.isMerged && targetCell.master.address !== targetCell.address) {
        return;
      }
      const cell = targetCell.value;
      if (cell && typeof cell === "object" && "formula" in cell && cell.formula) {
        const recalc = evalFormula(cell.formula);
        vals.set(`I${rowNumber}`, recalc);
        evaluatedResults.push(recalc);
        expect(recalc).toBe(Number(cell.result));
      }
    });

    // Last 5 formulas are Subtotal, ASF, Total after ASF, VAT, Grand Total
    expect(evaluatedResults.slice(-5)).toEqual([
      expected.subtotal,
      expected.asfAmount,
      expected.totalAfterAsf,
      expected.vatAmount,
      expected.grandTotal,
    ]);
  });
});
