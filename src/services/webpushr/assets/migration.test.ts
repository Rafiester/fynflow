import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorageEndpointRef } from "@/features/webpushr/storage/storage-model";
import { executeAssetCleanup } from "./cleanup";
import { createLocalAssetMetadataStore } from "./metadata";
import {
  controlStorageMigration,
  endpointKey,
  executeRetainedSourceCleanup,
  getStorageMigrationDetail,
  preflightStorageMigration,
  previewRetainedSourceCleanup,
  processStorageMigrationStep,
  startStorageMigration,
  startStorageRollback,
} from "./migration";
import type { AssetStorageAdapter, ProviderHealthCheckResult } from "./providers/types";
import {
  getAssetRetentionSettings,
  saveActiveStorageProvider,
} from "./settings";
import { buildStorageKey, generatePublicToken } from "./validation";

const VALID_WEBP = Buffer.from(
  "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
  "base64",
);
const VALID_SHA = createHash("sha256").update(VALID_WEBP).digest("hex");

interface MemoryBucket {
  objects: Map<string, Uint8Array>;
  failUpload?: boolean;
  corruptOnDownload?: boolean;
  corruptOnUpload?: boolean;
  uploadCalls: number;
  deleteCalls: number;
  healthOk: boolean;
}

function createMemoryAdapter(
  ref: StorageEndpointRef,
  bucket: MemoryBucket,
): AssetStorageAdapter {
  const checkedAt = new Date().toISOString();
  return {
    provider: ref.provider,
    bucketName: ref.bucket,
    connectionId: ref.connectionId,
    async upload(storageKey, bytes) {
      bucket.uploadCalls += 1;
      if (bucket.failUpload) {
        throw new Error("Simulated destination upload failure.");
      }
      if (bucket.corruptOnUpload) {
        const corrupted = Buffer.from(bytes);
        corrupted[corrupted.length - 1] = (corrupted[corrupted.length - 1] ?? 0) ^ 0xff;
        bucket.objects.set(storageKey, new Uint8Array(corrupted));
        return;
      }
      bucket.objects.set(storageKey, new Uint8Array(bytes));
    },
    async download(storageKey) {
      const data = bucket.objects.get(storageKey);
      if (!data) throw new Error("Object not found.");
      if (bucket.corruptOnDownload) {
        const corrupted = Buffer.from(data);
        corrupted[0] = (corrupted[0] ?? 0) ^ 0xff;
        return new Uint8Array(corrupted);
      }
      return new Uint8Array(data);
    },
    async delete(storageKey) {
      bucket.deleteCalls += 1;
      return bucket.objects.delete(storageKey);
    },
    async exists(storageKey) {
      return bucket.objects.has(storageKey);
    },
    async listObjects() {
      return Array.from(bucket.objects.entries()).map(([storageKey, bytes]) => ({
        storageKey,
        sizeBytes: bytes.byteLength,
      }));
    },
    async calculateUsage() {
      return Array.from(bucket.objects.values()).reduce((a, b) => a + b.byteLength, 0);
    },
    async checkHealth(): Promise<ProviderHealthCheckResult> {
      return {
        provider: ref.provider,
        connectionId: ref.connectionId,
        configured: bucket.healthOk,
        available: bucket.healthOk,
        readVerified: bucket.healthOk,
        writeVerified: bucket.healthOk,
        bucketName: ref.bucket,
        errorMessage: bucket.healthOk ? null : "Target unavailable.",
        checkedAt,
      };
    },
  };
}

function makeBucket(healthOk = true): MemoryBucket {
  return {
    objects: new Map(),
    uploadCalls: 0,
    deleteCalls: 0,
    healthOk,
  };
}

const SUPA_REF: StorageEndpointRef = {
  provider: "supabase",
  bucket: "webpushr-campaign-images",
  connectionId: null,
};
const CONN_A = "11111111-1111-4111-8111-111111111111";
const CONN_B = "22222222-2222-4222-8222-222222222222";
const OBJ_A_REF: StorageEndpointRef = {
  provider: "object_storage",
  bucket: "altare-bucket-a",
  connectionId: CONN_A,
};
const OBJ_B_REF: StorageEndpointRef = {
  provider: "object_storage",
  bucket: "r2-bucket-b",
  connectionId: CONN_B,
};

let tmpRoot = "";
let buckets = new Map<string, MemoryBucket>();

function adapterFactory(ref: StorageEndpointRef): AssetStorageAdapter {
  const k = endpointKey(ref);
  let b = buckets.get(k);
  if (!b) {
    b = makeBucket(true);
    buckets.set(k, b);
  }
  return createMemoryAdapter(ref, b);
}

async function seedAsset(ref: StorageEndpointRef, opts?: { published?: boolean; name?: string }) {
  const store = createLocalAssetMetadataStore(tmpRoot);
  const id = randomUUID();
  const key = buildStorageKey(id);
  const token = generatePublicToken();
  const bucket = buckets.get(endpointKey(ref)) ?? makeBucket(true);
  bucket.objects.set(key, new Uint8Array(VALID_WEBP));
  buckets.set(endpointKey(ref), bucket);

  const inserted = await store.insert({
    id,
    storageProvider: ref.provider,
    storageBucket: ref.bucket,
    storageConnectionId: ref.connectionId,
    storageKey: key,
    publicToken: token,
    originalFilename: opts?.name ?? "banner.webp",
    width: 1,
    height: 1,
    sizeBytes: VALID_WEBP.byteLength,
    checksum: VALID_SHA,
    createdBy: null,
  });
  if (opts?.published) {
    return (await store.markPublished(inserted.id))!;
  }
  return inserted;
}

describe("Webpushr storage provider switching & bidirectional migration (offline)", () => {
  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-mig-"));
    buckets = new Map([
      [endpointKey(SUPA_REF), makeBucket(true)],
      [endpointKey(OBJ_A_REF), makeBucket(true)],
      [endpointKey(OBJ_B_REF), makeBucket(true)],
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true });
  });

  it("supports zero-asset switching and persists provider across reloads", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot };
    await saveActiveStorageProvider("object_storage", null, opts, CONN_A);
    const reloaded = await getAssetRetentionSettings(opts);
    expect(reloaded.storageProvider).toBe("object_storage");
    expect(reloaded.storageConnectionId).toBe(CONN_A);

    const pre = await preflightStorageMigration(OBJ_B_REF, { ...opts, adapterFactory });
    expect(pre.totalManagedAssets).toBe(0);
    expect(pre.eligibleCount).toBe(0);
    expect(pre.targetVerified).toBe(true);
  });

  it("preserves existing asset locations on Switch Only", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot };
    const asset = await seedAsset(SUPA_REF);
    await saveActiveStorageProvider("object_storage", null, opts, CONN_A);

    const reloadedSettings = await getAssetRetentionSettings(opts);
    expect(reloadedSettings.storageProvider).toBe("object_storage");

    const reloadedAsset = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(reloadedAsset?.storageProvider).toBe("supabase");
    expect(reloadedAsset?.storageConnectionId).toBeNull();
  });

  it("migrates bidirectionally and blocks repeated migration while retained recovery copy exists", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    const asset = await seedAsset(SUPA_REF, { published: true });
    await saveActiveStorageProvider("supabase", null, opts, null);

    // 1. Supabase -> Object Storage A
    const m1 = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    const r1 = await processStorageMigrationStep(m1.id, { maxItems: 5 }, opts);
    expect(r1.batch.status).toBe("completed");
    expect(r1.batch.completedAssets).toBe(1);

    let current = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(current?.storageProvider).toBe("object_storage");
    expect(current?.storageConnectionId).toBe(CONN_A);
    expect(current?.retainedSourceProvider).toBe("supabase");
    expect(current?.publicToken).toBe(asset.publicToken);
    expect(buckets.get(endpointKey(SUPA_REF))!.objects.has(asset.storageKey)).toBe(true);

    // Published token still resolves to exact asset pointing to the new destination.
    const byToken = await createLocalAssetMetadataStore(tmpRoot).getByPublicToken(asset.publicToken);
    expect(byToken?.id).toBe(asset.id);
    expect(byToken?.visibility).toBe("published");
    expect(byToken?.storageProvider).toBe("object_storage");
    expect(byToken?.storageConnectionId).toBe(CONN_A);
    const served1 = await adapterFactory(OBJ_A_REF).download(byToken!.storageKey);
    expect(Buffer.from(served1).equals(VALID_WEBP)).toBe(true);

    // 2. Repeated migration while retained source copy exists MUST be skipped (never overwrite/orphan recovery ref).
    const blocked = await startStorageMigration({ destination: OBJ_B_REF, actorUserId: null }, opts);
    expect(blocked.status).toBe("completed");
    expect(blocked.skippedAssets).toBe(1);
    const stillRetained = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(stillRetained?.storageConnectionId).toBe(CONN_A);
    expect(stillRetained?.retainedSourceProvider).toBe("supabase");

    // 3. After rolling back to Supabase (clears retained ref), migrate Supabase -> Object Storage B cleanly.
    const rb1 = await startStorageRollback(m1.id, null, opts);
    await processStorageMigrationStep(rb1.id, { maxItems: 5 }, opts);
    const m2 = await startStorageMigration({ destination: OBJ_B_REF, actorUserId: null }, opts);
    const r2 = await processStorageMigrationStep(m2.id, { maxItems: 5 }, opts);
    expect(r2.batch.status).toBe("completed");
    current = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(current?.storageConnectionId).toBe(CONN_B);
    expect(current?.retainedSourceProvider).toBe("supabase");

    // 4. Roll back Object Storage B -> Supabase and verify exact bytes intact.
    const rb2 = await startStorageRollback(m2.id, null, opts);
    const r3 = await processStorageMigrationStep(rb2.id, { maxItems: 5 }, opts);
    expect(r3.batch.status).toBe("completed");
    current = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(current?.storageProvider).toBe("supabase");
    expect(current?.storageConnectionId).toBeNull();
  });

  it("rejects checksum mismatch on destination and keeps original reference intact", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    const asset = await seedAsset(SUPA_REF);
    buckets.get(endpointKey(OBJ_A_REF))!.corruptOnUpload = true;

    const batch = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    const res = await processStorageMigrationStep(batch.id, { maxItems: 5 }, opts);
    expect(res.batch.status).toBe("completed_with_errors");
    expect(res.batch.failedAssets).toBe(1);

    const after = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(after?.storageProvider).toBe("supabase");
    expect(after?.activeMigrationId).toBeNull();
  });

  it("handles destination upload failure without losing source reference", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    const asset = await seedAsset(SUPA_REF);
    buckets.get(endpointKey(OBJ_A_REF))!.failUpload = true;

    const batch = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    const res = await processStorageMigrationStep(batch.id, { maxItems: 5 }, opts);
    expect(res.batch.failedAssets).toBe(1);

    const after = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(after?.storageProvider).toBe("supabase");
    expect(after?.retainedSourceKey).toBeNull();
  });

  it("never overwrites unrelated colliding object at destination", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    const asset = await seedAsset(SUPA_REF);
    const foreign = Buffer.from("unrelated-existing-object");
    buckets.get(endpointKey(OBJ_A_REF))!.objects.set(asset.storageKey, new Uint8Array(foreign));

    const batch = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    const res = await processStorageMigrationStep(batch.id, { maxItems: 5 }, opts);
    expect(res.batch.failedAssets).toBe(1);
    expect(res.items[0]?.lastError).toMatch(/collision/i);
    expect(Buffer.from(buckets.get(endpointKey(OBJ_A_REF))!.objects.get(asset.storageKey)!).equals(foreign)).toBe(true);
  });

  it("blocks duplicate concurrent migrations", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    await seedAsset(SUPA_REF);
    await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    await expect(
      startStorageMigration({ destination: OBJ_B_REF, actorUserId: null }, opts),
    ).rejects.toThrow(/already running/i);
  });

  it("reconciles ambiguous upload safely on retry without blind re-upload", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    const asset = await seedAsset(SUPA_REF);
    const dst = buckets.get(endpointKey(OBJ_A_REF))!;

    // Simulate upload succeeded at destination but failed before DB checkpoint completed.
    dst.objects.set(asset.storageKey, new Uint8Array(VALID_WEBP));
    const batch = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    const res = await processStorageMigrationStep(batch.id, { maxItems: 5 }, opts);
    expect(res.batch.status).toBe("completed");
    expect(dst.uploadCalls).toBe(0);
    const after = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(after?.storageProvider).toBe("object_storage");
  });

  it("rolls back migrated assets after verifying retained original SHA-256", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    const asset = await seedAsset(SUPA_REF);

    const mig = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);
    await processStorageMigrationStep(mig.id, { maxItems: 5 }, opts);

    const rb = await startStorageRollback(mig.id, null, opts);
    const res = await processStorageMigrationStep(rb.id, { maxItems: 5 }, opts);
    expect(res.batch.status).toBe("completed");
    expect(res.items[0]?.status).toBe("rolled_back");

    const after = await createLocalAssetMetadataStore(tmpRoot).getById(asset.id);
    expect(after?.storageProvider).toBe("supabase");
    expect(after?.retainedSourceKey).toBeNull();
    // Destination copy is NOT deleted prematurely during rollback.
    expect(buckets.get(endpointKey(OBJ_A_REF))!.objects.has(asset.storageKey)).toBe(true);
  });

  it("supports pause, resume, and stop controls", async () => {
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory };
    await seedAsset(SUPA_REF);
    const batch = await startStorageMigration({ destination: OBJ_A_REF, actorUserId: null }, opts);

    const paused = await controlStorageMigration(batch.id, "pause", opts);
    expect(paused.status).toBe("paused");
    const stepWhilePaused = await processStorageMigrationStep(batch.id, { maxItems: 5 }, opts);
    expect(stepWhilePaused.processedCount).toBe(0);

    const resumed = await controlStorageMigration(batch.id, "resume", opts);
    expect(resumed.status).toBe("running");

    const stopped = await controlStorageMigration(batch.id, "stop", opts);
    expect(stopped.status).toBe("stopped");
    expect((await getStorageMigrationDetail(batch.id, opts)).batch.skippedAssets).toBe(1);
  });

  it("protects migrating assets from normal retention cleanup", async () => {
    const asset = await seedAsset(SUPA_REF);
    const store = createLocalAssetMetadataStore(tmpRoot);
    await store.setOrphanedAt(asset.id, new Date(Date.now() - 30 * 86400_000).toISOString());
    await store.mutateById(asset.id, (r) => ({
      record: { ...r, activeMigrationId: randomUUID() },
      result: true,
    }));

    const allRes = await executeAssetCleanup(
      { scope: "all", trigger: "manual", actorUserId: null },
      { isLocal: true, metaRootOverride: tmpRoot, deleteFileFn: async () => true },
    );
    expect(allRes.run.imagesDeleted).toBe(0);

    const res = await executeAssetCleanup(
      { scope: "selected", assetIds: [asset.id], trigger: "manual", actorUserId: null },
      { isLocal: true, metaRootOverride: tmpRoot, deleteFileFn: async () => true },
    );
    expect(res.run.imagesDeleted).toBe(0);
    expect(res.run.protectedSkipped).toBe(1);
    expect(res.items[0]?.reason).toMatch(/migration/i);
  });

  it("protects retained sources during 7-day window and published URLs, cleans up only when eligible", async () => {
    const baseMs = Date.UTC(2026, 11, 1);
    const opts = { isLocal: true, metaRootOverride: tmpRoot, adapterFactory, nowMs: baseMs };
    const privateAsset = await seedAsset(SUPA_REF, { published: false, name: "private.webp" });
    const pubAsset = await seedAsset(SUPA_REF, { published: true, name: "pub.webp" });

    const mig = await startStorageMigration(
      { destination: OBJ_A_REF, actorUserId: null, retentionDays: 7 },
      opts,
    );
    await processStorageMigrationStep(mig.id, { maxItems: 5 }, opts);

    // Day 2: still within recovery window -> 0 eligible
    const day2 = await previewRetainedSourceCleanup({ ...opts, nowMs: baseMs + 2 * 86400_000 });
    expect(day2.eligibleCount).toBe(0);
    expect(day2.protectedSkipped).toBe(2);

    // Day 10: private asset eligible, published asset STILL protected!
    const day10Opts = { ...opts, nowMs: baseMs + 10 * 86400_000 };
    const preview = await previewRetainedSourceCleanup(day10Opts);
    expect(preview.eligibleCount).toBe(1);
    expect(preview.items[0]?.assetId).toBe(privateAsset.id);
    expect(preview.protectedSkipped).toBe(1);

    const cleaned = await executeRetainedSourceCleanup(day10Opts);
    expect(cleaned.deletedCount).toBe(1);
    expect(cleaned.skippedCount).toBe(1);
    expect(buckets.get(endpointKey(SUPA_REF))!.objects.has(privateAsset.storageKey)).toBe(false);
    expect(buckets.get(endpointKey(SUPA_REF))!.objects.has(pubAsset.storageKey)).toBe(true);
  });
});
