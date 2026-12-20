import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writePrivateJson } from "@/services/local/private-file";
import { createLocalCampaignsStore } from "../local-campaigns";
import {
  executeAssetCleanup,
  previewAssetCleanup,
  verifyCleanupCronAuthorization,
} from "./cleanup";
import { evaluateAssetEligibility } from "./eligibility";
import { createLocalAssetMetadataStore } from "./metadata";
import { runStorageReconciliation } from "./reconciliation";
import {
  checkStorageAndSchedulerHealth,
  saveAssetRetentionSettings,
} from "./settings";
import { saveOptimizedAsset } from "./storage";

function makeWebpHeader(width = 480, height = 240, extra = 32): Uint8Array {
  const bytes = new Uint8Array(30 + extra);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff], 24);
  bytes.set([h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 27);
  return bytes;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_ISO = "2026-12-20T00:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

describe("webpushr asset eligibility rules", () => {
  it("protects draft, scheduled, failed, and missing-delivery sent campaigns", () => {
    const base = { id: "a1", sizeBytes: 1000, orphanedAt: null, deletionState: "active" as const };
    const settings = { imageRetentionDays: 30 as const, orphanRetentionDays: 7, nowMs: NOW_MS };

    expect(
      evaluateAssetEligibility(
        { ...base, references: [{ campaignId: "c1", campaignName: "Draft", status: "draft", deliveredAt: null }] },
        settings,
      ),
    ).toMatchObject({ eligibleForCleanup: false, lifecycleStatus: "protected" });

    expect(
      evaluateAssetEligibility(
        { ...base, references: [{ campaignId: "c2", campaignName: "Sched", status: "scheduled", deliveredAt: null }] },
        settings,
      ),
    ).toMatchObject({ eligibleForCleanup: false, lifecycleStatus: "protected" });

    expect(
      evaluateAssetEligibility(
        { ...base, references: [{ campaignId: "c3", campaignName: "Fail", status: "failed", deliveredAt: null }] },
        settings,
      ),
    ).toMatchObject({ eligibleForCleanup: false, lifecycleStatus: "protected" });

    expect(
      evaluateAssetEligibility(
        { ...base, references: [{ campaignId: "c4", campaignName: "SentNoDate", status: "sent", deliveredAt: null }] },
        settings,
      ),
    ).toMatchObject({
      eligibleForCleanup: false,
      lifecycleStatus: "protected",
      protectionReason: "Awaiting verified delivery timestamp.",
    });
  });

  it("applies 30-day retention from the latest verified delivery date across shared campaigns", () => {
    const oldDelivered = new Date(NOW_MS - 45 * DAY_MS).toISOString();
    const recentDelivered = new Date(NOW_MS - 10 * DAY_MS).toISOString();
    const settings = { imageRetentionDays: 30 as const, orphanRetentionDays: 7, nowMs: NOW_MS };

    // Shared between old (45d) and recent (10d): recent keeps it protected!
    const shared = evaluateAssetEligibility(
      {
        id: "shared",
        sizeBytes: 2048,
        orphanedAt: null,
        deletionState: "active",
        references: [
          { campaignId: "c1", campaignName: "Old", status: "sent", deliveredAt: oldDelivered },
          { campaignId: "c2", campaignName: "Recent", status: "sent", deliveredAt: recentDelivered },
        ],
      },
      settings,
    );
    expect(shared.eligibleForCleanup).toBe(false);
    expect(shared.lifecycleStatus).toBe("available");

    // Once only >30d delivered campaign remains, asset becomes expired and eligible
    const expired = evaluateAssetEligibility(
      {
        id: "expired",
        sizeBytes: 2048,
        orphanedAt: null,
        deletionState: "active",
        references: [
          { campaignId: "c1", campaignName: "Old", status: "sent", deliveredAt: oldDelivered },
        ],
      },
      settings,
    );
    expect(expired.eligibleForCleanup).toBe(true);
    expect(expired.cleanupCategory).toBe("expired");
    expect(expired.reclaimableBytes).toBe(2048);

    // Setting retention to Never protects delivered images
    const never = evaluateAssetEligibility(
      {
        id: "never",
        sizeBytes: 2048,
        orphanedAt: null,
        deletionState: "active",
        references: [
          { campaignId: "c1", campaignName: "Old", status: "sent", deliveredAt: oldDelivered },
        ],
      },
      { imageRetentionDays: null, orphanRetentionDays: 7, nowMs: NOW_MS },
    );
    expect(never.eligibleForCleanup).toBe(false);
  });

  it("enforces orphan grace period strictly from orphanedAt timestamp", () => {
    const settings = { imageRetentionDays: 30 as const, orphanRetentionDays: 7, nowMs: NOW_MS };
    expect(
      evaluateAssetEligibility(
        { id: "o1", sizeBytes: 1000, orphanedAt: null, deletionState: "active", references: [] },
        settings,
      ).eligibleForCleanup,
    ).toBe(false);

    expect(
      evaluateAssetEligibility(
        {
          id: "o2",
          sizeBytes: 1000,
          orphanedAt: new Date(NOW_MS - 3 * DAY_MS).toISOString(),
          deletionState: "active",
          references: [],
        },
        settings,
      ).eligibleForCleanup,
    ).toBe(false);

    expect(
      evaluateAssetEligibility(
        {
          id: "o3",
          sizeBytes: 1000,
          orphanedAt: new Date(NOW_MS - 8 * DAY_MS).toISOString(),
          deletionState: "active",
          references: [],
        },
        settings,
      ),
    ).toMatchObject({ eligibleForCleanup: true, cleanupCategory: "orphan" });
  });
});

describe("webpushr cleanup engine, cron auth & reconciliation", () => {
  let tempRoot: string;
  let assetDir: string;
  let metaDir: string;
  const prevEnv = { ...process.env };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), "fynflow-cleanup-test-"));
    assetDir = path.join(tempRoot, "assets");
    metaDir = path.join(tempRoot, "meta");
    delete process.env.WEBPUSHR_CLEANUP_CRON_SECRET;
  });

  afterEach(async () => {
    process.env = { ...prevEnv };
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("verifies cron secret strictly in constant time and fails closed when unset", () => {
    expect(verifyCleanupCronAuthorization(null).ok).toBe(false);
    expect(verifyCleanupCronAuthorization("Bearer test-secret-1234567890").ok).toBe(false);

    process.env.WEBPUSHR_CLEANUP_CRON_SECRET = "super-secret-cleanup-token-2026";
    expect(verifyCleanupCronAuthorization("Bearer wrong").ok).toBe(false);
    expect(verifyCleanupCronAuthorization(null).ok).toBe(false);
    expect(
      verifyCleanupCronAuthorization("Bearer super-secret-cleanup-token-2026").ok,
    ).toBe(true);
  });

  it("skips scheduled cleanup when disabled and never modifies data on dry run", async () => {
    const opts = { isLocal: true, assetRootOverride: assetDir, metaRootOverride: metaDir, nowMs: NOW_MS };
    const meta = createLocalAssetMetadataStore(metaDir);
    const saved = await saveOptimizedAsset(
      { bytes: makeWebpHeader(), originalFilename: "orphan.webp", actorUserId: null },
      opts,
    );
    await meta.setOrphanedAt(saved.id, new Date(NOW_MS - 10 * DAY_MS).toISOString());

    const skipped = await executeAssetCleanup(
      { scope: "all", trigger: "scheduled", actorUserId: null },
      opts,
    );
    expect(skipped.run.status).toBe("skipped");
    expect(await meta.getById(saved.id)).not.toBeNull();

    const dry = await executeAssetCleanup(
      { scope: "all", trigger: "dry_run", actorUserId: null },
      opts,
    );
    expect(dry.run.trigger).toBe("dry_run");
    expect(dry.run.imagesDeleted).toBe(0);
    expect(await meta.getById(saved.id)).not.toBeNull();

    const preview = await previewAssetCleanup({ scope: "orphan" }, opts);
    expect(preview.eligibleCount).toBe(1);

    const health = await checkStorageAndSchedulerHealth(
      await saveAssetRetentionSettings(
        { cleanupEnabled: true, imageRetentionDays: 30, orphanRetentionDays: 7, cleanupTime: "02:00" },
        null,
        opts,
      ),
      opts,
    );
    // Toggle enabled in local mode MUST NOT report schedulerConfigured = true
    expect(health.automaticCleanupEnabled).toBe(true);
    expect(health.schedulerConfigured).toBe(false);
    expect(health.nextScheduledCleanupAt).toBeNull();
  });

  it("preserves campaign history when cleaning expired sent assets and handles partial failure + retry", async () => {
    const opts = { isLocal: true, assetRootOverride: assetDir, metaRootOverride: metaDir, nowMs: NOW_MS };
    const meta = createLocalAssetMetadataStore(metaDir);
    const campaigns = createLocalCampaignsStore(metaDir);

    const expiredAsset = await saveOptimizedAsset(
      { bytes: makeWebpHeader(), originalFilename: "expired.webp", actorUserId: null },
      opts,
    );
    const failingAsset = await saveOptimizedAsset(
      { bytes: makeWebpHeader(), originalFilename: "failing.webp", actorUserId: null },
      opts,
    );
    await meta.setOrphanedAt(failingAsset.id, new Date(NOW_MS - 10 * DAY_MS).toISOString());

    // Seed a historical sent campaign with verified deliveredAt 40 days ago
    const campaignsFile = path.join(metaDir, "webpushr-campaigns", "v1", "campaigns.json");
    const draft = await campaigns.createDraft({
      campaignName: "Past Delivered Promo",
      notificationTitle: "Delivered",
      notificationMessage: "Body",
      targetUrl: "https://example.com",
      plannedDate: "2026-11-01",
      plannedTime: "11:00",
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      imageAssetId: expiredAsset.id,
    });
    const raw = JSON.parse(await readFile(campaignsFile, "utf8")) as Record<string, unknown>[];
    raw[0] = {
      ...raw[0],
      status: "sent",
      deliveredAt: new Date(NOW_MS - 40 * DAY_MS).toISOString(),
    };
    await writePrivateJson(campaignsFile, raw);

    let failOnce = true;
    const partialRes = await executeAssetCleanup(
      { scope: "all", trigger: "manual", actorUserId: null },
      {
        ...opts,
        deleteFileFn: async () => {
          if (failOnce) {
            failOnce = false;
            throw new Error("Simulated disk error");
          }
          return true;
        },
      },
    );
    expect(partialRes.run.status).toBe("partial");
    expect(partialRes.run.imagesDeleted).toBe(1);
    expect(partialRes.run.failedDeletions).toBe(1);

    // Campaign record MUST still exist in history, with imageAssetId released
    const afterCamp = await campaigns.get(draft.id);
    expect(afterCamp.campaignName).toBe("Past Delivered Promo");
    expect(afterCamp.status).toBe("sent");
    expect(afterCamp.imageAssetId).toBeNull();

    // Retry succeeds idempotently even if physical file is already gone (returns false)
    const retryRes = await executeAssetCleanup(
      { scope: "all", trigger: "manual", actorUserId: null },
      {
        ...opts,
        deleteFileFn: async () => false,
      },
    );
    expect(retryRes.run.status).toBe("succeeded");
    expect(retryRes.run.imagesDeleted).toBe(1);
    expect(retryRes.run.storageReclaimedBytes).toBe(0);
  });

  it("produces read-only reconciliation reports without deleting untracked files", async () => {
    const opts = { isLocal: true, assetRootOverride: assetDir, metaRootOverride: metaDir };
    const saved = await saveOptimizedAsset(
      { bytes: makeWebpHeader(), originalFilename: "tracked.webp", actorUserId: null },
      opts,
    );
    // Drop an untracked valid-looking .webp file into UTC directory
    const untrackedPath = path.join(
      assetDir,
      "v1",
      "default",
      "2026",
      "12",
      "11111111-1111-4111-8111-111111111111.webp",
    );
    await writeFile(untrackedPath, makeWebpHeader(100, 100));

    const report = await runStorageReconciliation(opts);
    expect(report.untrackedFilesCount).toBe(1);
    expect(report.unreferencedAssets.some((a) => a.id === saved.id)).toBe(true);
    // Untracked file must NOT be removed automatically
    expect((await readFile(untrackedPath)).byteLength).toBeGreaterThan(0);
  });
});
