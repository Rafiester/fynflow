import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportQuotationToXlsx } from "./export-quotation";
import { exportQuotationToPdf } from "./export-quotation-pdf";
import {
  calculateQuotationTotals,
  createEmptyQuotation,
} from "./model";
import { paginateQuotation } from "./pagination";
import {
  BUILTIN_FLOOTHINK_TEMPLATE_ID,
  createBuiltInFloothinkConfig,
  resolveTemplatePlaceholders,
} from "./template-model";
import { createQuotation, getQuotationById } from "@/services/quotation/store";
import {
  archiveQuotationTemplate,
  createQuotationTemplate,
  duplicateQuotationTemplate,
  listQuotationTemplates,
  resetBuiltInQuotationTemplate,
  restoreQuotationTemplate,
  setDefaultQuotationTemplate,
  TemplateStateError,
  updateQuotationTemplate,
} from "@/services/quotation/templates-store";

function extractPdfText(pdfBuf: Buffer): string {
  const parts: string[] = [];
  let cursor = 0;
  while (cursor < pdfBuf.length) {
    const s = pdfBuf.indexOf("stream\n", cursor, "ascii");
    if (s === -1) break;
    const e = pdfBuf.indexOf("\nendstream", s + 7, "ascii");
    if (e === -1) break;
    const d = pdfBuf.subarray(Math.max(0, s - 160), s).toString("ascii");
    if (d.includes("/FlateDecode") && !d.includes("/Subtype /Image")) {
      try {
        const text = inflateSync(pdfBuf.subarray(s + 7, e)).toString("latin1");
        const m = text.match(/\((?:\\.|[^\\)])*\)\s*Tj/g) ?? [];
        parts.push(
          m.map((x) => x.replace(/^\(/, "").replace(/\)\s*Tj$/, "")).join(" "),
        );
      } catch {
        // ignore non-text
      }
    }
    cursor = e + 10;
  }
  return parts.join(" ");
}

// Tiny valid 1x1 RGB JPEG (SOF0) for testing pure DCTDecode logo embedding.
const TINY_JPEG_DATA_URL =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makeSolid2x2PngBuffer(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const row = Buffer.from([0, 15, 118, 110, 255, 15, 118, 110, 255]);
  const raw = Buffer.concat([row, row]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("Quotation Templates (Phase 12.4)", () => {
  let tempRoot = "";

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-tpl124-"));
  });

  afterEach(async () => {
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  });

  it("seeds built-in Floothink template, protects it from archive, and supports Reset to Default", async () => {
    const ctx = { isLocal: true, actorUserId: "admin", actorIsAdmin: true, rootOverride: tempRoot };
    const list = await listQuotationTemplates(ctx, true);
    expect(list.some((t) => t.id === BUILTIN_FLOOTHINK_TEMPLATE_ID && t.isBuiltIn && t.isDefault)).toBe(true);

    await expect(
      archiveQuotationTemplate(BUILTIN_FLOOTHINK_TEMPLATE_ID, ctx),
    ).rejects.toBeInstanceOf(TemplateStateError);

    const modifiedCfg = createBuiltInFloothinkConfig();
    modifiedCfg.agency.displayName = "Temporary Edit";
    const edited = await updateQuotationTemplate(
      BUILTIN_FLOOTHINK_TEMPLATE_ID,
      { name: "Floothink Temp", description: "temp", config: modifiedCfg },
      ctx,
    );
    expect(edited.version).toBe(2);
    expect(edited.config.agency.displayName).toBe("Temporary Edit");

    const reset = await resetBuiltInQuotationTemplate(BUILTIN_FLOOTHINK_TEMPLATE_ID, ctx);
    expect(reset.name).toBe("Floothink Default");
    expect(reset.config.agency.displayName).toBe("Floothink 360 Agency");
    expect(reset.config.paymentTerms).toHaveLength(9);
  });

  it("creates, duplicates, sets default, archives, and restores custom templates cleanly", async () => {
    const ctx = { isLocal: true, actorUserId: "admin", actorIsAdmin: true, rootOverride: tempRoot };
    const cfg = createBuiltInFloothinkConfig();
    cfg.agency.displayName = "Northstar Studio";
    cfg.document.primaryColor = "#0F766E";
    cfg.document.headerBgColor = "#0F766E";
    cfg.financialDefaults.asfLabel = "Studio Management Fee";
    cfg.financialDefaults.vatLabel = "PPN";

    const created = await createQuotationTemplate(
      { name: "Northstar Teal", description: "Synthetic custom agency", config: cfg },
      ctx,
    );
    const dup = await duplicateQuotationTemplate(created.id, "Northstar Copy", ctx);
    expect(dup.name).toBe("Northstar Copy");
    expect(dup.config.document.primaryColor).toBe("#0F766E");

    const def = await setDefaultQuotationTemplate(created.id, ctx);
    expect(def.isDefault).toBe(true);
    await expect(archiveQuotationTemplate(created.id, ctx)).rejects.toBeInstanceOf(
      TemplateStateError,
    );

    const archived = await archiveQuotationTemplate(dup.id, ctx);
    expect(archived.status).toBe("archived");
    await expect(setDefaultQuotationTemplate(dup.id, ctx)).rejects.toBeInstanceOf(
      TemplateStateError,
    );

    const activeOnly = await listQuotationTemplates(ctx, false);
    expect(activeOnly.some((t) => t.id === dup.id)).toBe(false);

    const restored = await restoreQuotationTemplate(dup.id, ctx);
    expect(restored.status).toBe("active");
  });

  it("resolves safe placeholders without executing arbitrary expressions", () => {
    const out = resolveTemplatePlaceholders(
      "Prepared by {agency} for {client} ({project}) in {year} ref {quotation_number} {process.env.SECRET} {1+1}",
      {
        agency: "Northstar Studio",
        client: "PT Demo",
        project: "Web Launch",
        year: "2026",
        quotation_number: "108/NS/XII-2026",
      },
    );
    expect(out).toBe(
      "Prepared by Northstar Studio for PT Demo (Web Launch) in 2026 ref 108/NS/XII-2026 {process.env.SECRET} {1+1}",
    );
  });

  it("applies custom template colors, JPEG logo, labels, and preserves historical quotation snapshots", async () => {
    const ctx = { isLocal: true, actorUserId: "admin", actorIsAdmin: true, rootOverride: tempRoot };
    const cfg = createBuiltInFloothinkConfig();
    cfg.agency.displayName = "Northstar Studio";
    cfg.agency.logoDataUrl = TINY_JPEG_DATA_URL;
    cfg.agency.footerText = "northstar.example // hello@northstar.example";
    cfg.document.primaryColor = "#0F766E";
    cfg.document.headerBgColor = "#0F766E";
    cfg.document.tableHeaders.item = "Deliverable";
    cfg.document.introText = "Prepared by {agency} for {client} ({year}):";
    cfg.financialDefaults.asfLabel = "Agency Fee";
    cfg.financialDefaults.vatLabel = "PPN";

    const tpl = await createQuotationTemplate(
      { name: "Northstar Teal", description: "Custom", config: cfg },
      ctx,
    );

    const doc = createEmptyQuotation();
    doc.templateId = tpl.id;
    doc.templateSnapshot = structuredClone(tpl.config);
    doc.header.agencyName = "Northstar Studio";
    doc.header.company = "PT Demo Client";
    doc.header.projectName = "Custom Brand Proposal";
    doc.header.introText = cfg.document.introText;
    doc.footerText = cfg.agency.footerText;
    doc.items = [
      {
        id: "it-1",
        kind: "individual",
        title: "Design System",
        description: "Components & tokens",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 36_000_000,
        remarks: "",
      },
    ];

    const saved = await createQuotation(doc, ctx);
    expect(saved.totals.grandTotal).toBe(41_958_000);

    // Mutate template afterwards -> saved quotation snapshot MUST stay unchanged
    const updatedCfg = structuredClone(cfg);
    updatedCfg.agency.displayName = "Renamed Agency";
    updatedCfg.financialDefaults.vatLabel = "CHANGED TAX";
    await updateQuotationTemplate(
      tpl.id,
      { name: "Northstar Renamed", description: "Updated", config: updatedCfg },
      ctx,
    );

    const reloaded = await getQuotationById(saved.id, ctx);
    expect(reloaded?.snapshot.templateSnapshot?.agency.displayName).toBe("Northstar Studio");
    expect(reloaded?.snapshot.templateSnapshot?.financialDefaults.vatLabel).toBe("PPN");

    // Verify preview pagination, Excel export, AND PDF export all reflect the immutable snapshot
    const plan = paginateQuotation(reloaded!.snapshot, calculateQuotationTotals(reloaded!.snapshot));
    expect(plan.template.document.tableHeaders.item).toBe("Deliverable");
    expect(plan.header.introLines.join(" ")).toContain("Northstar Studio");
    expect(plan.header.introLines.join(" ")).toContain("PT Demo Client");

    const xlsxBuf = await exportQuotationToXlsx(reloaded!.snapshot);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Quotation")!;
    expect(ws.getCell("B8").value).toBe("Deliverable");
    expect(String(ws.getCell("D11").value)).toContain("Agency Fee");
    expect(String(ws.getCell("D13").value)).toContain("PPN");

    const pdfBuf = await exportQuotationToPdf(reloaded!.snapshot);
    expect(pdfBuf.toString("latin1")).toContain("/Filter /DCTDecode");
    const pdfText = extractPdfText(pdfBuf);
    expect(pdfText).toContain("Deliverable");
    expect(pdfText).toContain("Agency Fee 5%");
    expect(pdfText).toContain("PPN 11%");
    expect(pdfText).toContain("Northstar Studio");
    expect(pdfText).toContain("Rp 41,958,000");
  });

  it("replaces built-in logo with custom PNG across Excel media and PDF FlateDecode/SMask", async () => {
    const customPng = makeSolid2x2PngBuffer();
    const customPngDataUrl = `data:image/png;base64,${customPng.toString("base64")}`;
    const cfg = createBuiltInFloothinkConfig();
    cfg.agency.displayName = "PNG Agency";
    cfg.agency.logoDataUrl = customPngDataUrl;

    const doc = createEmptyQuotation();
    doc.templateSnapshot = cfg;
    doc.header.agencyName = "PNG Agency";
    doc.header.projectName = "Custom PNG Logo Check";
    doc.items = [
      {
        id: "p1",
        kind: "individual",
        title: "Brand Kit",
        description: "Logo delivery",
        scopeIntro: "are include :",
        scopeItems: [],
        qty: 1,
        qtyUnit: "Pckg",
        freq: 1,
        freqUnit: "Pckg",
        pricePerUnit: 5_000_000,
        remarks: "",
      },
    ];

    // Excel embeds the exact custom PNG bytes (not the built-in Floothink logo)
    const xlsxBuf = await exportQuotationToXlsx(doc);
    const zip = await JSZip.loadAsync(xlsxBuf);
    const mediaKeys = Object.keys(zip.files).filter(
      (k) => /^xl\/media\/.+/.test(k) && !zip.files[k]?.dir,
    );
    expect(mediaKeys).toHaveLength(1);
    const embeddedBytes = Buffer.from(await zip.file(mediaKeys[0]!)!.async("uint8array"));
    expect(embeddedBytes.equals(customPng)).toBe(true);

    // PDF embeds the 2x2 RGBA PNG with /Filter /FlateDecode and /SMask
    const pdfStr = (await exportQuotationToPdf(doc)).toString("latin1");
    expect(pdfStr).toContain("/Width 2");
    expect(pdfStr).toContain("/Height 2");
    expect(pdfStr).toContain("/SMask");
    expect(pdfStr).toContain("/Filter /FlateDecode");
  });
});
