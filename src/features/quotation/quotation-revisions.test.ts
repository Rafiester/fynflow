import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportQuotationToXlsx } from "./export-quotation";
import { exportQuotationToPdf } from "./export-quotation-pdf";
import {
  DEFAULT_APPROVAL_INTRO,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_PAYMENT_TERMS,
  DEFAULT_QUOTATION_INTRO,
  todayJakartaIso,
  type QuotationDocument,
} from "./model";
import {
  formatQuotationNumber,
  formatRevisionNumber,
  monthToRoman,
} from "./numbering";
import { compareQuotationRevisions } from "./revision-compare";
import {
  createQuotation,
  createQuotationRevision,
  duplicateQuotation,
  getQuotationById,
  getQuotationNumberingSettings,
  listQuotationRevisions,
  listQuotations,
  QuotationDuplicateNumberError,
  QuotationStateError,
  transitionQuotationStatus,
  updateQuotationDraft,
  updateQuotationNumberingSettings,
} from "@/services/quotation/store";

function makeDoc(overrides?: Partial<QuotationDocument["header"]>): QuotationDocument {
  let n = 0;
  const gen = () => `id-${++n}`;
  return {
    header: {
      title: "Quotation Project",
      year: "2026",
      agencyName: "Floothink 360 Agency",
      attention: "Digital Marketing Team",
      company: "PT Sample Client Indonesia",
      projectName: "Jimny 3D Landing Page",
      quotationDate: "2026-11-15",
      quoteNumber: "",
      introText: DEFAULT_QUOTATION_INTRO,
      ...overrides,
    },
    items: [
      {
        id: "item-core",
        kind: "package",
        title: "Core Development Package",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [
          { id: "sc-1", text: "UI/UX Design" },
          { id: "sc-2", text: "Frontend Build" },
        ],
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
      clientRepresentative: "Client Approver",
      clientPosition: "VP Digital",
      includeProcurement: true,
      procurementLabel: "Procurement",
    },
    footerText: DEFAULT_FOOTER_TEXT,
  };
}

describe("Quotation Numbering, Duplicate & Revisions (Phase 12.3)", () => {
  let tempRoot = "";

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-quote123-"));
  });

  afterEach(async () => {
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  });

  it("converts all twelve months to Roman numerals and formats reference quotation & revision numbers", () => {
    const expected = [
      "I", "II", "III", "IV", "V", "VI",
      "VII", "VIII", "IX", "X", "XI", "XII",
    ];
    for (let m = 1; m <= 12; m += 1) {
      expect(monthToRoman(m)).toBe(expected[m - 1]);
    }
    const base = formatQuotationNumber({
      sequence: 107,
      prefix: "Quo.Proj",
      projectCode: "SISLPJimny3D",
      quotationDate: "2026-11-15",
    });
    expect(base).toBe("107/Quo.Proj-SISLPJimny3D/XI-2026");
    expect(formatRevisionNumber(base, 0, "R")).toBe(base);
    expect(formatRevisionNumber(base, 1, "R")).toBe("107/Quo.Proj-SISLPJimny3D/XI-2026/R1");
    expect(formatRevisionNumber(base, 2, "R")).toBe("107/Quo.Proj-SISLPJimny3D/XI-2026/R2");
    expect(formatRevisionNumber(base, 1, "Rev")).toBe("107/Quo.Proj-SISLPJimny3D/XI-2026/Rev1");
  });

  it("allocates annual automatic numbers atomically only on finalize and rolls over on new year", async () => {
    const ctx = { isLocal: true, actorUserId: "u1", actorIsAdmin: true, rootOverride: tempRoot };
    await updateQuotationNumberingSettings(
      {
        defaultMode: "automatic",
        prefix: "Quo.Proj",
        startingSequence: 107,
        revisionSuffix: "R",
      },
      ctx,
    );

    // Draft autosaves must NOT consume sequence numbers
    const d1 = await createQuotation(makeDoc({ quotationDate: "2026-11-15" }), ctx, {
      numberingMode: "automatic",
      projectCode: "SISLPJimny3D",
    });
    const d2 = await createQuotation(makeDoc({ quotationDate: "2026-11-16" }), ctx, {
      numberingMode: "automatic",
      projectCode: "MicrositeB",
    });
    expect((await getQuotationNumberingSettings(ctx, 2026)).nextSequence).toBe(107);

    // Concurrent finalization must yield strictly unique sequential numbers
    const [f1, f2] = await Promise.all([
      transitionQuotationStatus(d1.id, 1, "finalize", ctx),
      transitionQuotationStatus(d2.id, 1, "finalize", ctx),
    ]);
    const nums = [f1.quoteNumber, f2.quoteNumber].sort();
    expect(nums[0]).toMatch(/^107\/Quo\.Proj-.*\/XI-2026$/);
    expect(nums[1]).toMatch(/^108\/Quo\.Proj-.*\/XI-2026$/);

    // Annual rollover: 2027 restarts at configured startingSequence (107)
    const d2027 = await createQuotation(makeDoc({ quotationDate: "2027-01-05" }), ctx, {
      numberingMode: "automatic",
      projectCode: "Launch2027",
    });
    const f2027 = await transitionQuotationStatus(d2027.id, 1, "finalize", ctx);
    expect(f2027.quoteNumber).toBe("107/Quo.Proj-Launch2027/I-2027");
  });

  it("preserves manual numbers and rejects duplicate official quotation numbers", async () => {
    const ctx = { isLocal: true, actorUserId: "u1", actorIsAdmin: true, rootOverride: tempRoot };
    const d1 = await createQuotation(makeDoc({ quoteNumber: "MANUAL-2026-001" }), ctx);
    const d2 = await createQuotation(makeDoc({ quoteNumber: "MANUAL-2026-001" }), ctx);

    const f1 = await transitionQuotationStatus(d1.id, 1, "finalize", ctx);
    expect(f1.quoteNumber).toBe("MANUAL-2026-001");

    await expect(
      transitionQuotationStatus(d2.id, 1, "finalize", ctx),
    ).rejects.toBeInstanceOf(QuotationDuplicateNumberError);
  });

  it("duplicates quotations independently with optional client retention", async () => {
    const ctx = { isLocal: true, actorUserId: "u1", actorIsAdmin: true, rootOverride: tempRoot };
    const orig = await createQuotation(makeDoc({ quoteNumber: "107/Quo.Proj-Test/XI-2026" }), ctx);
    const fin = await transitionQuotationStatus(orig.id, 1, "finalize", ctx);

    const dupKeep = await duplicateQuotation(fin.id, true, ctx);
    expect(dupKeep.id).not.toBe(fin.id);
    expect(dupKeep.status).toBe("draft");
    expect(dupKeep.quoteNumber).toBe("");
    expect(dupKeep.revisionNumber).toBe(0);
    expect(dupKeep.rootQuotationId).toBe(dupKeep.id);
    expect(dupKeep.quotationDate).toBe(todayJakartaIso());
    expect(dupKeep.clientName).toBe("PT Sample Client Indonesia");
    expect(dupKeep.snapshot.approval.clientRepresentative).toBe("");

    const dupClear = await duplicateQuotation(fin.id, false, ctx);
    expect(dupClear.clientName).toBe("");
    expect(dupClear.attention).toBe("");

    // Original stays untouched
    const reloadedOrig = await getQuotationById(fin.id, ctx);
    expect(reloadedOrig?.status).toBe("finalized");
    expect(reloadedOrig?.quoteNumber).toBe("107/Quo.Proj-Test/XI-2026");
  });

  it("creates linked revisions cleanly, blocks concurrent duplicate rev numbers, computes diffs, and exports historical snapshots", async () => {
    const ctx = { isLocal: true, actorUserId: "u1", actorIsAdmin: true, rootOverride: tempRoot };
    await updateQuotationNumberingSettings(
      {
        defaultMode: "automatic",
        prefix: "Quo.Proj",
        startingSequence: 107,
        revisionSuffix: "R",
      },
      ctx,
    );

    const origDraft = await createQuotation(makeDoc({ quotationDate: "2026-11-15" }), ctx, {
      numberingMode: "automatic",
      projectCode: "SISLPJimny3D",
    });
    const origFinal = await transitionQuotationStatus(origDraft.id, 1, "finalize", ctx);
    expect(origFinal.quoteNumber).toBe("107/Quo.Proj-SISLPJimny3D/XI-2026");

    // Draft cannot create revision directly; finalized can
    const tempDraft = await createQuotation(makeDoc(), ctx);
    await expect(createQuotationRevision(tempDraft.id, "invalid", ctx)).rejects.toBeInstanceOf(
      QuotationStateError,
    );

    // Concurrent revision creation produces distinct R1 and R2 numbers
    const [revA, revB] = await Promise.all([
      createQuotationRevision(origFinal.id, "Scope update A", ctx),
      createQuotationRevision(origFinal.id, "Scope update B", ctx),
    ]);
    const revNums = [revA.quoteNumber, revB.quoteNumber].sort();
    expect(revNums).toEqual([
      "107/Quo.Proj-SISLPJimny3D/XI-2026/R1",
      "107/Quo.Proj-SISLPJimny3D/XI-2026/R2",
    ]);

    // Modify R1 snapshot: bump price + add item + change VAT
    const r1 = revA.revisionNumber === 1 ? revA : revB;
    const modDoc = structuredClone(r1.snapshot);
    modDoc.items[0]!.pricePerUnit = 40_000_000;
    modDoc.items.push({
      id: "item-addon",
      kind: "individual",
      title: "Analytics Integration",
      description: "Event tagging",
      scopeIntro: "are include :",
      scopeItems: [],
      qty: 1,
      qtyUnit: "Pckg",
      freq: 1,
      freqUnit: "Pckg",
      pricePerUnit: 4_000_000,
      remarks: "New addon",
    });
    modDoc.financial.vatPct = 12;
    const r1Updated = await updateQuotationDraft(r1.id, r1.revision, modDoc, ctx);
    expect(r1Updated.quoteNumber).toBe("107/Quo.Proj-SISLPJimny3D/XI-2026/R1");

    // Comparison accuracy
    const diff = compareQuotationRevisions(origFinal, r1Updated);
    expect(diff.addedCount).toBe(1);
    expect(diff.modifiedCount).toBe(1);
    expect(diff.removedCount).toBe(0);
    expect(diff.financial.vatChanged).toBe(true);
    expect(diff.financial.grandTotalDelta).toBe(r1Updated.totals.grandTotal - origFinal.totals.grandTotal);
    expect(diff.financial.previousGrandTotal).toBe(41_958_000);

    // Search grouped list by original number finds the latest revision family
    const grouped = await listQuotations(
      {
        search: "107/Quo.Proj-SISLPJimny3D/XI-2026",
        status: "all",
        sort: "updated_desc",
        grouped: true,
        page: 1,
        pageSize: 10,
      },
      ctx,
    );
    expect(grouped.total).toBe(1);
    expect(grouped.quotations[0]?.revisionCount).toBe(3);

    // History list returns 3 ordered immutable snapshots
    const history = await listQuotationRevisions(origFinal.id, ctx);
    expect(history).toHaveLength(3);
    expect(history[0]?.totals.grandTotal).toBe(41_958_000);

    // Historical Excel & PDF export remain exact at Rp41,958,000
    const xlsxBuf = await exportQuotationToXlsx(history[0]!.snapshot);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Quotation")!;
    expect((ws.getCell("I17").value as ExcelJS.CellFormulaValue).result).toBe(41_958_000);
    const pdfBuf = await exportQuotationToPdf(history[0]!.snapshot);
    expect(pdfBuf.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");

    // Archived quotation cannot create revision directly
    const archived = await transitionQuotationStatus(origFinal.id, origFinal.revision, "archive", ctx);
    await expect(createQuotationRevision(archived.id, "Blocked", ctx)).rejects.toBeInstanceOf(
      QuotationStateError,
    );
  });
});
