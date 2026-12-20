import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { parseTsv } from "@/features/push-notifications/paste";
import { canEditTimeline } from "@/lib/auth/permissions";
import type { PushCampaign } from "../campaigns/model";
import { parseExcelWorksheet } from "./excel-reader";
import {
  classifyApproval,
  detectHeaderAndMapping,
  detectMissingDates,
  extractImageReference,
  parseImportDate,
  recommendWorksheets,
} from "./parsers";
import { buildImportPreview } from "./validation";

async function buildSyntheticSuzukiWorkbook(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const emailWs = wb.addWorksheet("Email Marketing December 2026");
  emailWs.getRow(1).values = ["Email subject", "Send date"];

  const ws = wb.addWorksheet("Push Notification December 2026");
  ws.getRow(3).values = [null, "Suzuki Push Notification Plan — December 2026"];
  // Actual owner header row 8 (empty col E, numeric count cols F=70 and H=90)
  ws.getRow(8).values = [
    "",
    "Tgl Push Notif",
    "Image",
    "Push Notif Title",
    "",
    70,
    "Push Notif Desc",
    90,
    "Link to",
    "Content Plan Approval",
    "Remarks",
  ];

  for (let day = 16; day <= 31; day += 1) {
    const rowIdx = 9 + (day - 16);
    const row = ws.getRow(rowIdx);
    row.values = [
      true,
      `${day} December 2026`,
      day === 16
        ? "Product Alpha:\nhttps://drive.google.com/drive/folders/abc123"
        : day === 17
          ? "https://example.com/articles/sample-article"
          : "banner-sample.webp",
      `Promo Title Day ${day} 🚗`,
      null,
      18,
      `Explore synthetic offer for day ${day} with query params!`,
      54,
      `https://example.com/promo?day=${day}&utm_source=push`,
      day === 18 ? "Not Approved" : day === 19 ? "Pending" : "Approved",
      day === 20 || day === 22 ? "Was hidden in sheet" : "",
    ];
    if (day === 20 || day === 22) {
      row.hidden = true;
    }
  }

  const out = await wb.xlsx.writeBuffer();
  return new Uint8Array(out as unknown as ArrayBuffer).slice().buffer;
}

describe("webpushr campaign import (Phase 5.1)", () => {
  it("recommends Push Notification December 2026 and never auto-selects Email Marketing", () => {
    const recs = recommendWorksheets(
      [
        "Email Marketing December 2026",
        "Push Notification November 2026",
        "Push Notification December 2026",
      ],
      "2026-12",
    );
    const top = recs.find((r) => r.recommended);
    expect(top?.name).toBe("Push Notification December 2026");
    expect(recs.find((r) => r.name.includes("Email"))?.isEmailWorksheet).toBe(true);
    expect(recs.find((r) => r.name.includes("Email"))?.recommended).toBe(false);

    // Indonesian month match
    const idRecs = recommendWorksheets(["Push Notif Desember 2026"], "2026-12");
    expect(idRecs[0]?.recommended).toBe(true);
  });

  it("parses synthetic Suzuki workbook including hidden rows 20 and 22 (all 16 rows)", async () => {
    const buffer = await buildSyntheticSuzukiWorkbook();
    const parsed = await parseExcelWorksheet(
      buffer,
      "Push Notification December 2026",
      "synthetic.xlsx",
    );

    const detection = detectHeaderAndMapping(parsed.rows);
    expect(detection.headerRowNumber).toBe(8);
    expect(detection.confidence).toBe("high");
    expect(detection.ignoredNumericColumns).toEqual([5, 7]); // F=70, H=90
    expect(detection.mapping.plannedDate).toBe(1);
    expect(detection.mapping.imageReference).toBe(2);
    expect(detection.mapping.notificationTitle).toBe(3);
    expect(detection.mapping.notificationMessage).toBe(6);
    expect(detection.mapping.targetUrl).toBe(8);
    expect(detection.mapping.approvalStatus).toBe(9);
    expect(detection.mapping.remarks).toBe(10);

    const preview = buildImportPreview({
      data: parsed,
      headerRowIndex: detection.headerRowIndex,
      mapping: detection.mapping,
      selectedPeriod: "2026-12",
      defaultTimezone: "Asia/Jakarta",
      defaultDeliveryTime: "11:00",
      existingCampaigns: [],
      nowMs: Date.parse("2026-12-01T00:00:00.000Z"),
    });

    // All 16 campaigns (16–31 Dec) MUST be detected including hidden rows 20 & 22!
    expect(preview.rows).toHaveLength(16);
    expect(preview.summary.hiddenRows).toBe(2);
    const hiddenDates = preview.rows.filter((r) => r.hidden).map((r) => r.plannedDate);
    expect(hiddenDates).toEqual(["2026-12-20", "2026-12-22"]);

    // Default time = 11:00 WIB
    expect(preview.rows[0]?.plannedTime).toBe("11:00");
    // Exact copywriting & emoji preserved
    expect(preview.rows[0]?.notificationTitle).toBe("Promo Title Day 16 🚗");
    expect(preview.rows[0]?.targetUrl).toBe(
      "https://example.com/promo?day=16&utm_source=push",
    );
    // Multiline image reference parsed accurately
    expect(preview.rows[0]?.imageReference.type).toBe("google_drive_folder");
    expect(preview.rows[0]?.imageReference.label).toBe("Product Alpha");
    expect(preview.rows[1]?.imageReference.type).toBe("article_url");
    expect(preview.rows[2]?.imageReference.type).toBe("filename");

    // "Not Approved" (row 18) and "Pending" (row 19) are NOT default selected!
    const day18 = preview.rows.find((r) => r.plannedDate === "2026-12-18");
    const day19 = preview.rows.find((r) => r.plannedDate === "2026-12-19");
    expect(day18?.approvalStatus).toBe("rejected");
    expect(day18?.defaultSelected).toBe(false);
    expect(day19?.approvalStatus).toBe("pending");
    expect(day19?.defaultSelected).toBe(false);

    // Hidden rows that ARE Approved remain selected for visibility
    const day20 = preview.rows.find((r) => r.plannedDate === "2026-12-20");
    expect(day20?.approvalStatus).toBe("approved");
    expect(day20?.defaultSelected).toBe(true);
  });

  it("parses English, Indonesian, slash, ISO, and Excel 1900/1904 serial dates", () => {
    expect(parseImportDate("16 December 2026").date).toBe("2026-12-16");
    expect(parseImportDate("16 Desember 2026").date).toBe("2026-12-16");
    expect(parseImportDate("16 Dec 2026").date).toBe("2026-12-16");
    expect(parseImportDate("16/12/2026").date).toBe("2026-12-16");
    expect(parseImportDate("16-12-2026").date).toBe("2026-12-16");
    expect(parseImportDate("2026-12-16").date).toBe("2026-12-16");
    // Excel 1900 serial for 2026-12-16 = 46372
    expect(parseImportDate(46372, { date1904: false }).date).toBe("2026-12-16");
    // Excel 1904 serial is 1462 days behind
    expect(parseImportDate(46372 - 1462, { date1904: true }).date).toBe("2026-12-16");
    expect(parseImportDate("invalid date").date).toBeNull();
  });

  it("never classifies Not Approved as Approved", () => {
    expect(classifyApproval("Approved").status).toBe("approved");
    expect(classifyApproval("Not Approved").status).toBe("rejected");
    expect(classifyApproval("Unapproved").status).toBe("rejected");
    expect(classifyApproval("Belum Disetujui").status).toBe("rejected");
    expect(classifyApproval("Pending Review").status).toBe("pending");
    expect(classifyApproval("").status).toBe("missing");
  });

  it("detects missing dates, duplicates, quoted multiline TSV, and RBAC", () => {
    expect(
      detectMissingDates([
        "2026-12-16",
        "2026-12-17",
        "2026-12-18",
        "2026-12-19",
        "2026-12-21",
        "2026-12-23",
      ]),
    ).toEqual(["2026-12-20", "2026-12-22"]);

    // Quoted multiline TSV from Google Sheets
    const tsv =
      'Tgl Push Notif\tImage\tPush Notif Title\tPush Notif Desc\tLink to\tContent Plan Approval\n' +
      '16 Dec 2026\t"Line 1\nhttps://drive.google.com/drive/folders/xyz"\t"Title ""Quoted"""\tMessage body\thttps://example.com\tApproved\n';
    const matrix = parseTsv(tsv);
    expect(matrix).toHaveLength(2);
    expect(matrix[1]?.[1]).toContain("\n");
    expect(matrix[1]?.[2]).toBe('Title "Quoted"');
    expect(extractImageReference(matrix[1]?.[1]).type).toBe("google_drive_folder");

    // Duplicate against existing FynFlow campaign
    const existing: PushCampaign[] = [
      {
        id: "existing-1",
        campaignName: "Existing",
        notificationTitle: "Hello",
        notificationMessage: "World",
        targetUrl: "https://example.com",
        plannedAt: "2026-12-16T04:00:00.000Z", // 11:00 WIB
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
        status: "scheduled",
        providerCampaignId: "123",
        createdBy: null,
        createdByName: null,
        updatedBy: null,
        updatedByName: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        revision: "rev-1",
      },
    ];
    const dupPreview = buildImportPreview({
      data: {
        sourceType: "paste",
        fileName: null,
        worksheetName: "Paste",
        date1904: false,
        hasAutoFilter: false,
        columnCount: 5,
        rows: [
          {
            rowNumber: 1,
            hidden: false,
            cells: [
              { raw: "16 Dec 2026", text: "16 Dec 2026" },
              { raw: "Hello", text: "Hello" },
              { raw: "World", text: "World" },
              { raw: "https://example.com", text: "https://example.com" },
              { raw: "Approved", text: "Approved" },
            ],
          },
        ],
      },
      headerRowIndex: null,
      mapping: {
        plannedDate: 0,
        notificationTitle: 1,
        notificationMessage: 2,
        targetUrl: 3,
        approvalStatus: 4,
      },
      selectedPeriod: "2026-12",
      defaultTimezone: "Asia/Jakarta",
      defaultDeliveryTime: "11:00",
      existingCampaigns: existing,
    });
    expect(dupPreview.rows[0]?.severity).toBe("duplicate");
    expect(dupPreview.rows[0]?.defaultSelected).toBe(false);

    // RBAC check
    expect(canEditTimeline("management_viewer")).toBe(false);
    expect(canEditTimeline("project_manager")).toBe(true);
    expect(canEditTimeline("administrator")).toBe(true);
  });

  it("preserves richText hyperlink display labels and ignores horizontally merged duplicate headers", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Push Notification November 2026");
    ws.getRow(2).values = [
      null,
      "Tgl Push Notif",
      "Image",
      "Push Notif Title",
      null,
      70,
      "Push Notif Desc",
      90,
      "Link to",
      "Content Plan Approval",
      "Remarks",
    ];
    ws.mergeCells("D2:E2");
    ws.getCell("B3").value = "10 November 2026";
    ws.getCell("C3").value = {
      text: {
        richText: [
          { text: "Sample Label:\n" },
          { text: "https://drive.google.com/drive/folders/synthetic123" },
        ],
      },
      hyperlink: "https://drive.google.com/drive/folders/synthetic123",
    } as unknown as ExcelJS.CellValue;
    ws.getCell("D3").value = "Synthetic Title";
    ws.mergeCells("D3:E3");
    ws.getCell("G3").value = "Synthetic Message";
    ws.getCell("I3").value = "https://example.com/demo";
    ws.getCell("J3").value = "Approved";

    const out = await wb.xlsx.writeBuffer();
    const buf = new Uint8Array(out as unknown as ArrayBuffer).slice().buffer;
    const parsed = await parseExcelWorksheet(buf, "Push Notification November 2026", "synthetic.xlsx");
    const detection = detectHeaderAndMapping(parsed.rows);

    expect(detection.confidence).toBe("high");
    expect(detection.duplicateMappedFields).toEqual([]);

    const preview = buildImportPreview({
      data: parsed,
      headerRowIndex: detection.headerRowIndex,
      mapping: detection.mapping,
      selectedPeriod: "2026-11",
      defaultTimezone: "Asia/Jakarta",
      defaultDeliveryTime: "11:00",
      existingCampaigns: [],
      nowMs: Date.parse("2026-11-01T00:00:00.000Z"),
    });
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0]?.imageReference.type).toBe("google_drive_folder");
    expect(preview.rows[0]?.imageReference.label).toBe("Sample Label");
  });
});
