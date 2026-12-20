import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  extractZipImages,
  inspectZipArchive,
} from "../images/zip-reader";
import { listExcelWorksheets } from "../import/excel-reader";
import { SUZUKI_PRESET } from "../import/import-model";
import {
  buildMappingTemplateFromState,
  renameCustomMappingTemplate,
} from "../import/mapping-templates";
import { matchCampaignImages, normalizeImageFilename } from "./matcher";
import type {
  CampaignImageMatchResult,
  MatchCandidateCampaign,
  MatchCandidateImage,
} from "./matching-model";
import { SUZUKI_PRODUCT_ALIASES } from "./suzuki-aliases";
import { createLocalCampaignsStore } from "@/services/webpushr/local-campaigns";
import { createLocalAssetMetadataStore } from "@/services/webpushr/assets/metadata";
import { randomUUID } from "node:crypto";

function toArrayBuffer(out: Uint8Array | ArrayBuffer): ArrayBuffer {
  return new Uint8Array(out as ArrayBuffer).slice().buffer;
}

const dummyBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00]);

describe("Phase 5.2 — ZIP extraction, limits, template rename & matching", () => {
  it("detects Push Notification folder, excludes Email Marketing, and ignores system metadata", async () => {
    const zip = new JSZip();
    zip.file("Suzuki-Dec-2026/Push Notification/Fronx.webp", dummyBytes);
    zip.file("Suzuki-Dec-2026/Push Notification/Grand-Vitara.jpg", dummyBytes);
    zip.file("Suzuki-Dec-2026/Email Marketing/Fronx.webp", dummyBytes);
    zip.file("__MACOSX/Suzuki-Dec-2026/._Fronx.webp", dummyBytes);
    zip.file("Suzuki-Dec-2026/.DS_Store", dummyBytes);
    zip.file("Suzuki-Dec-2026/Thumbs.db", dummyBytes);
    zip.file("Suzuki-Dec-2026/notes.pdf", dummyBytes);
    zip.file("Suzuki-Dec-2026/nested.zip", dummyBytes);
    zip.file("../escape.webp", dummyBytes);

    const buf = toArrayBuffer(await zip.generateAsync({ type: "uint8array" }));
    const res = await inspectZipArchive(buf, "Suzuki-Dec-2026.zip");

    expect(res.supportedImages.map((i) => i.fileName).sort()).toEqual([
      "Fronx.webp",
      "Grand-Vitara.jpg",
    ].concat(["Fronx.webp"]).sort());
    expect(res.defaultFolderKeys).toEqual(["Suzuki-Dec-2026/Push Notification"]);
    expect(res.folders.find((f) => f.kind === "email")?.imageCount).toBe(1);
    expect(res.skipped.some((s) => s.kind === "rejected_nested")).toBe(true);
    expect(res.skipped.some((s) => s.kind === "rejected_unsafe")).toBe(true);
    expect(res.skipped.some((s) => s.kind === "ignored")).toBe(true);

    const selected = res.supportedImages.filter((i) =>
      res.defaultFolderKeys.includes(i.folderKey),
    );
    const extracted = await extractZipImages(buf, selected);
    expect(extracted.images).toHaveLength(2);
    expect(extracted.failed).toHaveLength(0);
    expect(extracted.cancelled).toBe(false);
  });

  it("supports root-level images and rejects invalid non-ZIP archive bytes", async () => {
    const zip = new JSZip();
    zip.file("Fronx.png", dummyBytes);
    zip.file("XL7-Hybrid.webp", dummyBytes);
    const buf = toArrayBuffer(await zip.generateAsync({ type: "uint8array" }));
    const res = await inspectZipArchive(buf, "root.zip");
    expect(res.folders).toHaveLength(1);
    expect(res.folders[0]?.kind).toBe("root");
    expect(res.defaultFolderKeys).toEqual([res.folders[0]!.key]);

    const invalid = new TextEncoder().encode("definitely not a zip file!").buffer;
    await expect(inspectZipArchive(invalid, "bad.zip")).rejects.toThrow(/not a valid ZIP/i);
  });

  it("normalizes filenames, preserves model identifiers, and handles wrong filename dates", () => {
    expect(normalizeImageFilename("2026-12-13_Fronx.webp")).toMatchObject({
      normalized: "fronx",
      detectedDate: "2026-12-13",
    });
    expect(normalizeImageFilename("Grand_Vitara-Banner.jpg").normalized).toBe(
      "grand vitara",
    );
    expect(normalizeImageFilename("ALL-NEW-ERTIGA-HYBRID.png").normalized).toBe(
      "all new ertiga hybrid",
    );

    const campaigns: MatchCandidateCampaign[] = [
      {
        id: "c1",
        sourceRowNumber: 9,
        plannedDate: "2026-12-20",
        campaignName: "Discover Suzuki Fronx",
        notificationTitle: "Discover Suzuki Fronx",
        notificationMessage: "Explore latest features.",
        targetUrl: "https://auto.suzuki.co.id/cars/fronx",
        imageReference: {
          raw: "Fronx\nhttps://drive.google.com/drive/folders/abc",
          type: "google_drive_folder",
          label: "Fronx",
          url: "https://drive.google.com/drive/folders/abc",
          filename: null,
        },
      },
    ];
    const images: MatchCandidateImage[] = [
      {
        id: "i1",
        originalFileName: "2025-01-05_Fronx_Banner_v2.webp",
        folderLabel: "Push Notification",
        folderKind: "push",
        checksum: "aaa",
        duplicateOfId: null,
      },
    ];
    const [res] = matchCampaignImages(campaigns, images, new Map(), {
      aliases: SUZUKI_PRODUCT_ALIASES,
    });
    expect(res?.status).toBe("matched");
    expect(res?.imageId).toBe("i1");
    expect(res?.candidates[0]?.filenameDateMismatch).toBe(true);
  });

  it("supports Suzuki alias normalization and distinguishes model variants", () => {
    const campaigns: MatchCandidateCampaign[] = [
      {
        id: "ertiga-base",
        sourceRowNumber: 10,
        plannedDate: "2026-12-18",
        campaignName: "All New Ertiga",
        notificationTitle: "Promo All New Ertiga",
        notificationMessage: "Keluarga nyaman.",
        targetUrl: "https://auto.suzuki.co.id/cars/ertiga",
        imageReference: { raw: "Ertiga", type: "plain_text", label: "Ertiga", url: null, filename: null },
      },
      {
        id: "ertiga-hybrid",
        sourceRowNumber: 11,
        plannedDate: "2026-12-19",
        campaignName: "Ertiga Hybrid",
        notificationTitle: "Promo Ertiga Hybrid",
        notificationMessage: "Lebih hemat bahan bakar.",
        targetUrl: "https://auto.suzuki.co.id/cars/ertiga-hybrid",
        imageReference: { raw: "Ertiga Hybrid", type: "plain_text", label: "Ertiga Hybrid", url: null, filename: null },
      },
      {
        id: "gv",
        sourceRowNumber: 12,
        plannedDate: "2026-12-20",
        campaignName: "Grand Vitara",
        notificationTitle: "Cek Grand Vitara",
        notificationMessage: "SUV modern.",
        targetUrl: "https://auto.suzuki.co.id/cars/grand-vitara",
        imageReference: { raw: "Grand Vitara", type: "plain_text", label: "Grand Vitara", url: null, filename: null },
      },
    ];
    const images: MatchCandidateImage[] = [
      { id: "img-e-hyb", originalFileName: "Ertiga_Hybrid.webp", folderLabel: "Push", folderKind: "push", checksum: "1", duplicateOfId: null },
      { id: "img-e", originalFileName: "All-New-Ertiga.webp", folderLabel: "Push", folderKind: "push", checksum: "2", duplicateOfId: null },
      { id: "img-gv", originalFileName: "grandvitara_final.jpg", folderLabel: "Push", folderKind: "push", checksum: "3", duplicateOfId: null },
    ];
    const results = matchCampaignImages(campaigns, images, new Map(), {
      aliases: SUZUKI_PRODUCT_ALIASES,
    });
    expect(results.find((r) => r.campaignId === "ertiga-base")?.imageId).toBe("img-e");
    expect(results.find((r) => r.campaignId === "ertiga-hybrid")?.imageId).toBe("img-e-hyb");
    expect(results.find((r) => r.campaignId === "gv")?.imageId).toBe("img-gv");
  });

  it("matches article slugs ignoring query string, rejects generic-only keywords, flags conflicts, and preserves manual overrides", () => {
    const campaigns: MatchCandidateCampaign[] = [
      {
        id: "art1",
        sourceRowNumber: 1,
        plannedDate: "2026-12-21",
        campaignName: "Tips Liburan Nataru",
        notificationTitle: "Persiapan Perjalanan Jauh",
        notificationMessage: "Cek rem dan tekanan ban sebelum berangkat.",
        targetUrl: "https://auto.suzuki.co.id/berita/tips-perawatan-transmisi-matic?utm_source=push&utm_campaign=dec",
        imageReference: {
          raw: "https://auto.suzuki.co.id/berita/tips-perawatan-transmisi-matic",
          type: "article_url",
          label: null,
          url: "https://auto.suzuki.co.id/berita/tips-perawatan-transmisi-matic",
          filename: null,
        },
      },
      {
        id: "gen1",
        sourceRowNumber: 2,
        plannedDate: "2026-12-22",
        campaignName: "Promo Suzuki",
        notificationTitle: "Info Mobil Baru",
        notificationMessage: "Dapatkan promo spesial akhir tahun.",
        targetUrl: "https://auto.suzuki.co.id/promo",
        imageReference: null,
      },
      {
        id: "dupA",
        sourceRowNumber: 3,
        plannedDate: "2026-12-23",
        campaignName: "Fronx Week 1",
        notificationTitle: "Suzuki Fronx",
        notificationMessage: "Pekan 1",
        targetUrl: "https://auto.suzuki.co.id/cars/fronx",
        imageReference: { raw: "Fronx", type: "plain_text", label: "Fronx", url: null, filename: null },
      },
      {
        id: "dupB",
        sourceRowNumber: 4,
        plannedDate: "2026-12-24",
        campaignName: "Fronx Week 2",
        notificationTitle: "Suzuki Fronx",
        notificationMessage: "Pekan 2",
        targetUrl: "https://auto.suzuki.co.id/cars/fronx",
        imageReference: { raw: "Fronx", type: "plain_text", label: "Fronx", url: null, filename: null },
      },
    ];
    const images: MatchCandidateImage[] = [
      { id: "i-art", originalFileName: "perawatan-transmisi-matic.webp", folderLabel: "Push", folderKind: "push", checksum: "c1", duplicateOfId: null },
      { id: "i-gen", originalFileName: "2026-12-22_suzuki_mobil_promo.webp", folderLabel: "Push", folderKind: "push", checksum: "c2", duplicateOfId: null },
      { id: "i-fronx", originalFileName: "fronx.webp", folderLabel: "Push", folderKind: "push", checksum: "c3", duplicateOfId: null },
    ];

    const previous = new Map<string, CampaignImageMatchResult>([
      [
        "gen1",
        {
          campaignId: "gen1",
          status: "manual",
          imageId: "i-gen",
          score: 0,
          reasons: ["Manually assigned"],
          candidates: [],
          conflictWithCampaignIds: [],
          locked: true,
        },
      ],
    ]);

    const res = matchCampaignImages(campaigns, images, previous, {
      aliases: SUZUKI_PRODUCT_ALIASES,
    });
    expect(res.find((r) => r.campaignId === "art1")?.imageId).toBe("i-art");
    // Manual lock preserved across rematch!
    expect(res.find((r) => r.campaignId === "gen1")?.status).toBe("manual");
    expect(res.find((r) => r.campaignId === "gen1")?.imageId).toBe("i-gen");
    // Shared image conflict flagged as ambiguous!
    expect(res.find((r) => r.campaignId === "dupA")?.status).toBe("ambiguous");
    expect(res.find((r) => r.campaignId === "dupB")?.status).toBe("ambiguous");

    // Without manual lock, generic-only keyword + matching date MUST be unmatched!
    const resUnlocked = matchCampaignImages(campaigns, images, new Map(), {
      aliases: SUZUKI_PRODUCT_ALIASES,
    });
    expect(resUnlocked.find((r) => r.campaignId === "gen1")?.status).toBe("unmatched");
  });

  it("handles 16-campaign / 16-image synthetic Suzuki Dec 16–31 benchmark with exact accounting", () => {
    const products = [
      "Fronx",
      "Grand Vitara",
      "XL7 Hybrid",
      "Ertiga Hybrid",
      "Jimny 5 Door",
      "Jimny 3 Door",
      "Baleno",
      "S-Presso",
      "Ignis",
      "Carry",
      "APV",
      "XL7",
      "Ertiga",
      "Burgman Street",
      "Perawatan Rem",
      "Unlisted Special",
    ];
    const campaigns: MatchCandidateCampaign[] = products.map((p, idx) => ({
      id: `c-${idx + 16}`,
      sourceRowNumber: 9 + idx,
      plannedDate: `2026-12-${String(16 + idx).padStart(2, "0")}`,
      campaignName: `Campaign ${p}`,
      notificationTitle: `Discover ${p}`,
      notificationMessage: `Detail promo ${p}.`,
      targetUrl: `https://auto.suzuki.co.id/cars/${p.toLowerCase().replace(/\s+/g, "-")}`,
      imageReference:
        p === "Unlisted Special"
          ? null
          : { raw: p, type: "plain_text", label: p, url: null, filename: null },
    }));
    const images: MatchCandidateImage[] = products.slice(0, 15).map((p, idx) => ({
      id: `img-${idx + 1}`,
      originalFileName: `2025-11-01_${p.replace(/\s+/g, "_")}.webp`,
      folderLabel: "Push Notification",
      folderKind: "push",
      checksum: `hash-${idx + 1}`,
      duplicateOfId: null,
    }));
    // Add 1 duplicate checksum image to reach 16 images.
    images.push({
      id: "img-16",
      originalFileName: "Fronx_copy.webp",
      folderLabel: "Push Notification",
      folderKind: "push",
      checksum: "hash-1",
      duplicateOfId: "img-1",
    });

    const results = matchCampaignImages(campaigns, images, new Map(), {
      aliases: SUZUKI_PRODUCT_ALIASES,
    });
    expect(results).toHaveLength(16);
    const counts = {
      matched: results.filter((r) => r.status === "matched").length,
      needs_review: results.filter((r) => r.status === "needs_review").length,
      ambiguous: results.filter((r) => r.status === "ambiguous").length,
      unmatched: results.filter((r) => r.status === "unmatched").length,
    };
    expect(
      counts.matched + counts.needs_review + counts.ambiguous + counts.unmatched,
    ).toBe(16);
    expect(counts.matched).toBeGreaterThanOrEqual(12);
    expect(results.find((r) => r.campaignId === "c-31")?.status).toBe("unmatched");
  });

  it("allows Excel workbooks with >100 worksheets (120) and renames custom templates safely", async () => {
    const wb = new ExcelJS.Workbook();
    for (let i = 1; i <= 120; i += 1) {
      wb.addWorksheet(`Sheet ${i}`);
    }
    const buf = toArrayBuffer(await wb.xlsx.writeBuffer());
    const names = await listExcelWorksheets(buf);
    expect(names).toHaveLength(120);

    const custom = buildMappingTemplateFromState("Old Name", ["Date", "Title"], {
      plannedDate: 0,
      notificationTitle: 1,
    });
    const renamed = renameCustomMappingTemplate(
      [SUZUKI_PRESET, custom],
      custom.id,
      "New Suzuki Variant",
    );
    expect(renamed.find((t) => t.id === custom.id)?.name).toBe("New Suzuki Variant");
    // Built-in preset must never be renamed
    const attemptBuiltIn = renameCustomMappingTemplate(
      renamed,
      SUZUKI_PRESET.id,
      "Hacked",
    );
    expect(attemptBuiltIn.find((t) => t.id === SUZUKI_PRESET.id)?.name).toBe(
      SUZUKI_PRESET.name,
    );
  });

  it("protects existing draft images unless replaceExisting is true and validates revisions", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-p52-"));
    try {
      const store = createLocalCampaignsStore(tempDir);
      const assetStore = createLocalAssetMetadataStore(tempDir);
      const asset1 = await assetStore.insert({
        id: randomUUID(),
        storageProvider: "filesystem",
        storageBucket: null,
        storageKey: `v1/default/2026/12/${randomUUID()}.webp`,
        publicToken: randomUUID().replace(/-/g, ""),
        originalFilename: "first.webp",
        width: 500,
        height: 250,
        sizeBytes: 1200,
        checksum: "a".repeat(64),
        createdBy: null,
      });
      const asset2 = await assetStore.insert({
        id: randomUUID(),
        storageProvider: "filesystem",
        storageBucket: null,
        storageKey: `v1/default/2026/12/${randomUUID()}.webp`,
        publicToken: randomUUID().replace(/-/g, ""),
        originalFilename: "second.webp",
        width: 500,
        height: 250,
        sizeBytes: 1300,
        checksum: "b".repeat(64),
        createdBy: null,
      });

      const draft = await store.createDraft({
        campaignName: "Protected Draft",
        notificationTitle: "Title",
        notificationMessage: "Message",
        targetUrl: "https://example.com",
        plannedDate: "2026-12-25",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
        imageAssetId: asset1.id,
      });

      // Refuse overwrite without replaceExisting confirmation
      const blocked = await store.attachDraftImages([
        { id: draft.id, revision: draft.revision, imageAssetId: asset2.id, replaceExisting: false },
      ]);
      expect(blocked.updatedIds).toHaveLength(0);
      expect(blocked.skipped[0]?.reason).toMatch(/confirmation/i);

      // Refuse stale revision
      const stale = await store.attachDraftImages([
        { id: draft.id, revision: randomUUID(), imageAssetId: asset2.id, replaceExisting: true },
      ]);
      expect(stale.updatedIds).toHaveLength(0);
      expect(stale.skipped[0]?.reason).toMatch(/modified/i);

      // Allow explicit replace with matching revision
      const ok = await store.attachDraftImages([
        { id: draft.id, revision: draft.revision, imageAssetId: asset2.id, replaceExisting: true },
      ]);
      expect(ok.updatedIds).toEqual([draft.id]);
      const reloaded = await store.get(draft.id);
      expect(reloaded.imageAssetId).toBe(asset2.id);
      expect(reloaded.campaignName).toBe("Protected Draft");
      expect(reloaded.notificationTitle).toBe("Title");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("handles reduplicated Indonesian nouns, multi-word stopword subjects, and trim-inserted hybrid aliases", () => {
    const campaigns: MatchCandidateCampaign[] = [
      {
        id: "r1",
        sourceRowNumber: 1,
        plannedDate: "2026-11-10",
        campaignName: "Promo Suspensi",
        notificationTitle: "Cek Bunyi Suspensi",
        notificationMessage: "Tips merawat komponen roda depan.",
        targetUrl: "https://example.com/tips/solusi-kaki-kaki-mobil-bunyi",
        imageReference: null,
      },
      {
        id: "r2",
        sourceRowNumber: 2,
        plannedDate: "2026-11-11",
        campaignName: "Promo Event",
        notificationTitle: "Jadwal Kunjungan",
        notificationMessage: "Coba kendaraan pilihan Anda.",
        targetUrl: "https://example.com/event-demo-unit",
        imageReference: {
          raw: "KV Test Drive Campaign\nhttps://drive.google.com/drive/folders/abc",
          type: "google_drive_folder",
          label: "KV Test Drive Campaign",
          url: "https://drive.google.com/drive/folders/abc",
          filename: null,
        },
      },
      {
        id: "r3",
        sourceRowNumber: 3,
        plannedDate: "2026-11-12",
        campaignName: "Lineup Campaign",
        notificationTitle: "Pilihan Keluarga",
        notificationMessage: "Jelajahi varian terbaru.",
        targetUrl: "https://example.com/",
        imageReference: {
          raw: "LUP:\nhttps://drive.google.com/drive/folders/def",
          type: "google_drive_folder",
          label: "LUP",
          url: "https://drive.google.com/drive/folders/def",
          filename: null,
        },
      },
      {
        id: "r4",
        sourceRowNumber: 4,
        plannedDate: "2026-11-13",
        campaignName: "Ertiga GX Hybrid",
        notificationTitle: "Ertiga GX Hybrid Promo",
        notificationMessage: "Teknologi hybrid hemat bahan bakar.",
        targetUrl: "https://example.com/cars/ertiga-gx-hybrid",
        imageReference: {
          raw: "Ertiga GX Hybrid:\nhttps://drive.google.com/drive/folders/ghi",
          type: "google_drive_folder",
          label: "Ertiga GX Hybrid",
          url: "https://drive.google.com/drive/folders/ghi",
          filename: null,
        },
      },
    ];
    const images: MatchCandidateImage[] = [
      { id: "m1", originalFileName: "2026-11-07_Kaki-Kaki-Mobil.webp", folderLabel: "Push Notification", folderKind: "push", checksum: "h1", duplicateOfId: null },
      { id: "m2", originalFileName: "2026-11-08_KV-Test-Drive.webp", folderLabel: "Push Notification", folderKind: "push", checksum: "h2", duplicateOfId: null },
      { id: "m3", originalFileName: "2026-11-09_LUP.webp", folderLabel: "Push Notification", folderKind: "push", checksum: "h3", duplicateOfId: null },
      { id: "m4", originalFileName: "2026-11-10_Ertiga-GX-Hybrid.webp", folderLabel: "Push Notification", folderKind: "push", checksum: "h4", duplicateOfId: null },
      { id: "m5", originalFileName: "2026-11-10_Ertiga.webp", folderLabel: "Push Notification", folderKind: "push", checksum: "h5", duplicateOfId: null },
    ];

    const res = matchCampaignImages(campaigns, images, new Map(), {
      aliases: SUZUKI_PRODUCT_ALIASES,
    });
    expect(res.find((r) => r.campaignId === "r1")?.imageId).toBe("m1");
    expect(res.find((r) => r.campaignId === "r2")?.status).toBe("matched");
    expect(res.find((r) => r.campaignId === "r2")?.imageId).toBe("m2");
    expect(res.find((r) => r.campaignId === "r3")?.status).toBe("matched");
    expect(res.find((r) => r.campaignId === "r3")?.imageId).toBe("m3");
    expect(res.find((r) => r.campaignId === "r4")?.status).toBe("matched");
    expect(res.find((r) => r.campaignId === "r4")?.imageId).toBe("m4");
  });
});
