import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalCampaignsStore } from "../local-campaigns";
import { WebpushrAssetError } from "./errors";
import {
  deleteAssetFile,
  resolveAssetRootDirectory,
} from "./filesystem";
import {
  computeRetentionExpiresAt,
  createLocalAssetMetadataStore,
  isAssetProtectedByStatuses,
} from "./metadata";
import {
  getAssetMetadata,
  getStorageUsageSummary,
  identifyOrphanedAssets,
  prepareAssetPublication,
  readPrivateAsset,
  readPublishedAssetByToken,
  removeUnreferencedAsset,
  saveOptimizedAsset,
} from "./storage";
import {
  buildStorageKey,
  isValidStorageKey,
  MAX_OPTIMIZED_WEBP_BYTES,
  readPublicAssetBaseUrl,
  sanitizeOriginalFilename,
  validateOptimizedWebpBuffer,
} from "./validation";

function makeWebpHeader(width: number, height: number, extraBytes = 32): Uint8Array {
  const bytes = new Uint8Array(30 + extraBytes);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff], 24);
  bytes.set([h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 27);
  return bytes;
}

describe("webpushr filesystem asset storage", () => {
  let tempRoot: string;
  let assetDir: string;
  let metaDir: string;
  const prevEnv = { ...process.env };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), "fynflow-webpushr-assets-"));
    assetDir = path.join(tempRoot, "assets");
    metaDir = path.join(tempRoot, "meta");
    delete process.env.WEBPUSHR_ASSET_DIR;
    delete process.env.WEBPUSHR_ASSET_MAX_STORAGE_MB;
    delete process.env.WEBPUSHR_ASSET_PUBLIC_BASE_URL;
  });

  afterEach(async () => {
    process.env = { ...prevEnv };
    vi.restoreAllMocks();
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("validates optimized WebP buffers independently of client headers", () => {
    const valid = validateOptimizedWebpBuffer(makeWebpHeader(500, 250));
    expect(valid.mimeType).toBe("image/webp");
    expect(valid.width).toBe(500);
    expect(valid.height).toBe(250);
    expect(valid.checksum).toMatch(/^[0-9a-f]{64}$/);

    // Non-WebP bytes rejected
    expect(() =>
      validateOptimizedWebpBuffer(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toThrow(WebpushrAssetError);

    // Width > 500 px rejected
    expect(() => validateOptimizedWebpBuffer(makeWebpHeader(600, 300))).toThrow(/500 px/);

    // Exceeding 2 MB rejected
    expect(() =>
      validateOptimizedWebpBuffer(makeWebpHeader(500, 250, MAX_OPTIMIZED_WEBP_BYTES)),
    ).toThrow(/2 MB/);
  });

  it("enforces safe storage keys, filenames, and HTTPS public base URL", () => {
    const key = buildStorageKey(
      "123e4567-e89b-12d3-a456-426614174000",
      new Date("2026-12-20T00:00:00.000Z"),
    );
    expect(key).toBe("v1/default/2026/12/123e4567-e89b-12d3-a456-426614174000.webp");
    expect(isValidStorageKey(key)).toBe(true);
    expect(isValidStorageKey("../secret.webp")).toBe(false);
    expect(isValidStorageKey("v1/default/2026/12/../../credentials.json")).toBe(false);
    expect(isValidStorageKey("/etc/passwd")).toBe(false);

    expect(sanitizeOriginalFilename("../../promo banner.png")).toBe("promo-banner.webp");

    process.env.WEBPUSHR_ASSET_PUBLIC_BASE_URL = "http://localhost:3000";
    expect(readPublicAssetBaseUrl()).toBeNull();
    process.env.WEBPUSHR_ASSET_PUBLIC_BASE_URL = "https://fynflow.example.com/sub";
    expect(readPublicAssetBaseUrl()).toBe("https://fynflow.example.com");
  });

  it("refuses hosted mode uploads when WEBPUSHR_ASSET_DIR is missing", () => {
    expect(() => resolveAssetRootDirectory({ isLocal: false })).toThrow(
      /WEBPUSHR_ASSET_DIR/,
    );
  });

  it("persists, reads privately, detects missing files, and rejects unpublished tokens", async () => {
    const opts = { isLocal: true, assetRootOverride: assetDir, metaRootOverride: metaDir };
    const payload = makeWebpHeader(480, 240);

    const saved = await saveOptimizedAsset(
      { bytes: payload, originalFilename: "Fronx Holiday.jpg", actorUserId: null },
      opts,
    );
    expect(saved.fileName).toBe("Fronx-Holiday.webp");
    expect(saved.visibility).toBe("private");
    expect(saved.previewUrl).toBe(`/api/workspace/webpushr/assets/${saved.id}`);
    // Never expose raw storage keys or absolute paths in client DTO
    expect(JSON.stringify(saved)).not.toContain(assetDir);
    expect(JSON.stringify(saved)).not.toContain("storageKey");
    expect(JSON.stringify(saved)).not.toContain("publicToken");

    const read = await readPrivateAsset(saved.id, opts);
    expect(read.bytes.byteLength).toBe(payload.byteLength);

    // Unpublished/draft assets must NEVER be served on public endpoint
    expect(await readPublishedAssetByToken(read.record.publicToken, opts)).toBeNull();
    expect(await readPublishedAssetByToken("short", opts)).toBeNull();

    // Once explicitly published (reserved for Phase 4), token serves bytes
    process.env.WEBPUSHR_ASSET_PUBLIC_BASE_URL = "https://fynflow.example.com";
    const pub = await prepareAssetPublication(saved.id, opts);
    expect(pub.publicUrl).toMatch(/^https:\/\/fynflow\.example\.com\/api\/webpushr\/images\//);
    const pubRead = await readPublishedAssetByToken(read.record.publicToken, opts);
    expect(pubRead?.bytes.byteLength).toBe(payload.byteLength);

    // Simulate missing physical file
    await deleteAssetFile(assetDir, read.record.storageKey);
    const metaAfterMissing = await getAssetMetadata(saved.id, opts);
    expect(metaAfterMissing?.missingFile).toBe(true);
    await expect(readPrivateAsset(saved.id, opts)).rejects.toThrow(/not found/i);
  });

  it("enforces configurable application storage quota", async () => {
    const opts = { isLocal: true, assetRootOverride: assetDir, metaRootOverride: metaDir };
    process.env.WEBPUSHR_ASSET_MAX_STORAGE_MB = "0.0001"; // ~104 bytes

    await expect(
      saveOptimizedAsset(
        { bytes: makeWebpHeader(400, 200, 200), originalFilename: "big.webp", actorUserId: null },
        opts,
      ),
    ).rejects.toThrow(/quota/i);
  });

  it("protects shared assets across duplicated campaigns and preserves images on revision conflict", async () => {
    const opts = { isLocal: true, assetRootOverride: assetDir, metaRootOverride: metaDir };
    const campaigns = createLocalCampaignsStore(metaDir);
    const saved = await saveOptimizedAsset(
      { bytes: makeWebpHeader(500, 250), originalFilename: "shared.webp", actorUserId: null },
      opts,
    );

    const draft = await campaigns.createDraft({
      campaignName: "Promo Launch",
      notificationTitle: "Launch",
      notificationMessage: "Details",
      targetUrl: "https://example.com",
      plannedDate: "2026-12-25",
      plannedTime: "11:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      imageAssetId: saved.id,
    });
    expect(draft.imageAsset?.id).toBe(saved.id);

    // Duplicating shares the same asset reference without duplicating physical files
    const dup = await campaigns.duplicateDraft(draft.id);
    expect(dup.id).not.toBe(draft.id);
    expect(dup.imageAssetId).toBe(saved.id);

    // Updating text only preserves imageAssetId
    const textUpdated = await campaigns.updateDraft(draft.id, draft.revision, {
      campaignName: "Promo Launch Renamed",
      notificationTitle: "Launch",
      notificationMessage: "Updated text",
      targetUrl: "https://example.com",
      plannedDate: "2026-12-25",
      plannedTime: "11:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
    });
    expect(textUpdated.imageAssetId).toBe(saved.id);

    // Stale revision conflict rejects without mutating campaign or image
    await expect(
      campaigns.updateDraft(draft.id, draft.revision, {
        campaignName: "Conflict Attempt",
        notificationTitle: null,
        notificationMessage: null,
        targetUrl: null,
        plannedDate: "2026-12-25",
        plannedTime: "11:00",
        timezone: "Asia/Jakarta",
        audience: "all_subscribers",
        imageAssetId: null,
      }),
    ).rejects.toThrow(/another session/i);

    const afterConflict = await campaigns.get(draft.id);
    expect(afterConflict.imageAssetId).toBe(saved.id);

    // Deleting asset is blocked while referenced by BOTH draft and dup
    const metaStore = createLocalAssetMetadataStore(metaDir);
    await expect(removeUnreferencedAsset(saved.id, opts)).rejects.toThrow(/still used/i);

    // Deleting only the original draft keeps dup's shared image intact and protected!
    await campaigns.deleteDraft(draft.id);
    await expect(removeUnreferencedAsset(saved.id, opts)).rejects.toThrow(/still used/i);
    expect(await metaStore.getById(saved.id)).not.toBeNull();

    // Verify retention and protection helpers
    expect(isAssetProtectedByStatuses(["draft"])).toBe(true);
    expect(isAssetProtectedByStatuses(["scheduled"])).toBe(true);
    expect(isAssetProtectedByStatuses(["failed"])).toBe(true);
    expect(isAssetProtectedByStatuses(["sent"])).toBe(false);
    expect(computeRetentionExpiresAt("2026-12-01T04:00:00.000Z", 30)).toBe(
      "2026-12-31T04:00:00.000Z",
    );

    // Once the final referencing campaign is deleted, asset becomes orphaned and removable
    await campaigns.deleteDraft(dup.id);
    const orphans = await identifyOrphanedAssets(opts);
    expect(orphans.orphanedRecords.map((r) => r.id)).toContain(saved.id);

    const usage = await getStorageUsageSummary(opts);
    expect(usage.physicalFileCount).toBe(1);
    expect(usage.orphanedCount).toBe(1);
    expect(usage.retentionDays).toBe(30);

    await removeUnreferencedAsset(saved.id, opts);
    expect(await getAssetMetadata(saved.id, opts)).toBeNull();
  });
});
