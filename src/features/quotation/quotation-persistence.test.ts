import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportQuotationToXlsx } from "./export-quotation";
import { exportQuotationToPdf } from "./export-quotation-pdf";
import {
  createEmptyQuotation,
  DEFAULT_APPROVAL_INTRO,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_PAYMENT_TERMS,
  DEFAULT_QUOTATION_INTRO,
  type QuotationDocument,
} from "./model";
import { hasMeaningfulQuotationContent } from "./persistence-model";
import {
  createQuotation,
  getQuotationById,
  listQuotations,
  QuotationConflictError,
  QuotationForbiddenError,
  QuotationStateError,
  transitionQuotationStatus,
  updateQuotationDraft,
} from "@/services/quotation/store";

function makeReference36M(): QuotationDocument {
  let n = 0;
  const gen = () => `id-${++n}`;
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

describe("Quotation Persistent Store & Lifecycle", () => {
  let tempRoot = "";

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-quote-store-"));
  });

  afterEach(async () => {
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  });

  it("persists Rp41,958,000 acceptance snapshot, strips internal pricing fields, and stays consistent on export", async () => {
    const ctx = { isLocal: true, actorUserId: "user-a", actorIsAdmin: false, rootOverride: tempRoot };
    const doc = makeReference36M() as QuotationDocument & {
      masterUnitPrice?: number;
      markupPct?: number;
    };
    // Inject bogus internal calculator fields to prove server strips them
    doc.masterUnitPrice = 20_000_000;
    doc.markupPct = 80;
    (doc.items[0] as unknown as Record<string, unknown>).baseCost = 18_000_000;

    const created = await createQuotation(doc, ctx);
    expect(created.revision).toBe(1);
    expect(created.status).toBe("draft");
    expect(created.templateVersion).toBe("floothink-v1");
    expect(created.totals).toEqual({
      subtotal: 36_000_000,
      asfAmount: 1_800_000,
      totalAfterAsf: 37_800_000,
      vatAmount: 4_158_000,
      grandTotal: 41_958_000,
    });

    const serialized = JSON.stringify(created.snapshot);
    expect(serialized).not.toContain("masterUnitPrice");
    expect(serialized).not.toContain("markupPct");
    expect(serialized).not.toContain("baseCost");

    // Mutate caller object afterwards -> saved snapshot stays untouched
    doc.items[0]!.pricePerUnit = 99_000_000;
    const reloaded = await getQuotationById(created.id, ctx);
    expect(reloaded?.totals.grandTotal).toBe(41_958_000);
    expect(reloaded?.snapshot.items[0]?.pricePerUnit).toBe(36_000_000);

    // Export consistency after reopening
    const xlsxBuf = await exportQuotationToXlsx(reloaded!.snapshot);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Quotation")!;
    expect((ws.getCell("I25").value as ExcelJS.CellFormulaValue).result).toBe(41_958_000);

    const pdfBuf = await exportQuotationToPdf(reloaded!.snapshot);
    expect(pdfBuf.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");
  });

  it("supports incomplete drafts while detecting blank records", async () => {
    const blank = createEmptyQuotation();
    expect(hasMeaningfulQuotationContent(blank)).toBe(false);

    blank.header.projectName = "Early WIP Draft";
    expect(hasMeaningfulQuotationContent(blank)).toBe(true);

    const ctx = { isLocal: true, actorUserId: "user-a", actorIsAdmin: false, rootOverride: tempRoot };
    const saved = await createQuotation(blank, ctx);
    expect(saved.projectName).toBe("Early WIP Draft");
    expect(saved.clientName).toBe("");
    expect(saved.quoteNumber).toBe("");
    expect(saved.totals.grandTotal).toBe(0);
  });

  it("enforces optimistic concurrency and protects finalized/approved documents from editing", async () => {
    const ctx = { isLocal: true, actorUserId: "user-a", actorIsAdmin: false, rootOverride: tempRoot };
    const created = await createQuotation(makeReference36M(), ctx);

    const nextDoc = makeReference36M();
    nextDoc.header.projectName = "Updated Project Name";
    const updated = await updateQuotationDraft(created.id, 1, nextDoc, ctx);
    expect(updated.revision).toBe(2);
    expect(updated.projectName).toBe("Updated Project Name");

    // Stale revision must throw conflict
    await expect(
      updateQuotationDraft(created.id, 1, nextDoc, ctx),
    ).rejects.toBeInstanceOf(QuotationConflictError);

    // Finalize -> direct content edit must be blocked
    const finalized = await transitionQuotationStatus(created.id, 2, "finalize", ctx);
    expect(finalized.status).toBe("finalized");
    await expect(
      updateQuotationDraft(created.id, 3, nextDoc, ctx),
    ).rejects.toBeInstanceOf(QuotationStateError);

    // Lifecycle: finalized -> sent -> approved -> archived -> restore (back to approved!)
    const sent = await transitionQuotationStatus(created.id, 3, "mark_sent", ctx);
    expect(sent.status).toBe("sent");
    // Unrestricted reopen_draft is replaced by Create Revision to preserve immutable history.
    const approved = await transitionQuotationStatus(created.id, 4, "mark_approved", ctx);
    expect(approved.status).toBe("approved");

    const archived = await transitionQuotationStatus(created.id, 5, "archive", ctx);
    expect(archived.status).toBe("archived");
    expect(archived.previousStatus).toBe("approved");

    const restored = await transitionQuotationStatus(created.id, 6, "restore", ctx);
    expect(restored.status).toBe("approved");
    expect(restored.archivedAt).toBeNull();
  });

  it("enforces ownership isolation while allowing administrators access", async () => {
    const ownerCtx = { isLocal: true, actorUserId: "user-a", actorIsAdmin: false, rootOverride: tempRoot };
    const otherCtx = { isLocal: true, actorUserId: "user-b", actorIsAdmin: false, rootOverride: tempRoot };
    const adminCtx = { isLocal: true, actorUserId: "admin-1", actorIsAdmin: true, rootOverride: tempRoot };

    const created = await createQuotation(makeReference36M(), ownerCtx);
    await expect(getQuotationById(created.id, otherCtx)).rejects.toBeInstanceOf(
      QuotationForbiddenError,
    );
    const otherList = await listQuotations(
      { status: "all", sort: "updated_desc", page: 1, pageSize: 10 },
      otherCtx,
    );
    expect(otherList.total).toBe(0);

    const adminView = await getQuotationById(created.id, adminCtx);
    expect(adminView?.id).toBe(created.id);
  });

  it("supports search, status filter, date filter, sorting, and pagination", async () => {
    const ctx = { isLocal: true, actorUserId: "user-a", actorIsAdmin: false, rootOverride: tempRoot };

    for (let i = 1; i <= 14; i += 1) {
      const d = makeReference36M();
      d.header.quoteNumber = `Q-${String(i).padStart(3, "0")}/2026`;
      d.header.company = i % 2 === 0 ? "Beta Corp" : "Alpha Motors";
      d.header.projectName = `Project ${i}`;
      d.header.attention = i === 7 ? "Special Contact" : "Team Lead";
      d.header.quotationDate = `2026-12-${String(i).padStart(2, "0")}`;
      d.items[0]!.pricePerUnit = 10_000_000 * i;
      const rec = await createQuotation(d, ctx);
      if (i === 14) {
        await transitionQuotationStatus(rec.id, 1, "archive", ctx);
      }
    }

    const activePage1 = await listQuotations(
      { status: "active", sort: "updated_desc", page: 1, pageSize: 10 },
      ctx,
    );
    expect(activePage1.total).toBe(13);
    expect(activePage1.quotations).toHaveLength(10);
    expect(activePage1.totalPages).toBe(2);

    const byAttention = await listQuotations(
      { search: "special contact", status: "all", sort: "updated_desc", page: 1, pageSize: 10 },
      ctx,
    );
    expect(byAttention.total).toBe(1);
    expect(byAttention.quotations[0]?.quoteNumber).toBe("Q-007/2026");

    const byDate = await listQuotations(
      {
        status: "all",
        dateFrom: "2026-12-05",
        dateTo: "2026-12-08",
        sort: "date_desc",
        page: 1,
        pageSize: 10,
      },
      ctx,
    );
    expect(byDate.total).toBe(4);

    const archivedOnly = await listQuotations(
      { status: "archived", sort: "updated_desc", page: 1, pageSize: 10 },
      ctx,
    );
    expect(archivedOnly.total).toBe(1);
  });
});
