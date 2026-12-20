import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAssetCleanup, loadManagedAssetsOverview } from "../cleanup";
import { createLocalAssetMetadataStore } from "../metadata";
import { saveActiveStorageProvider } from "../settings";
import { readPrivateAsset, saveOptimizedAsset } from "../storage";
import {
  getProviderAvailability,
  getStorageAdapter,
  resolveEnvDefaultStorageProvider,
} from "./index";
import { createSupabaseStorageAdapter } from "./supabase-adapter";

function makeWebp(width = 400, height = 200): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  bytes.set([(width - 1) & 0xff, ((width - 1) >> 8) & 0xff, 0], 24);
  bytes.set([(height - 1) & 0xff, ((height - 1) >> 8) & 0xff, 0], 27);
  return bytes;
}

function makeMockSupabase(opts: {
  bucket?: Record<string, unknown> | null;
  bucketError?: { message: string } | null;
  failUpload?: boolean;
  failRemove?: boolean;
  failList?: boolean;
} = {}) {
  const objects = new Map<string, Uint8Array>();
  const uploadCalls: { key: string; options: Record<string, unknown> }[] = [];
  const removeCalls: string[][] = [];

  const defaultBucket = {
    id: "webpushr-campaign-images",
    name: "webpushr-campaign-images",
    public: false,
    allowed_mime_types: ["image/webp"],
    file_size_limit: 2 * 1024 * 1024,
  };

  const client = {
    storage: {
      getBucket: vi.fn(async () => ({
        data: opts.bucket === undefined ? defaultBucket : opts.bucket,
        error: opts.bucketError ?? null,
      })),
      from: vi.fn(() => ({
        upload: vi.fn(
          async (
            key: string,
            body: Buffer | Uint8Array,
            options: Record<string, unknown>,
          ) => {
            uploadCalls.push({ key, options });
            if (opts.failUpload) {
              return { data: null, error: { message: "upload failed" } };
            }
            objects.set(key, new Uint8Array(body));
            return { data: { path: key }, error: null };
          },
        ),
        download: vi.fn(async (key: string) => {
          const hit = objects.get(key);
          if (!hit) {
            return { data: null, error: { message: "Object not found", statusCode: 404 } };
          }
          return {
            data: new Blob([Buffer.from(hit)], { type: "image/webp" }),
            error: null,
          };
        }),
        remove: vi.fn(async (keys: string[]) => {
          removeCalls.push(keys);
          if (opts.failRemove) {
            return { data: null, error: { message: "remove failed" } };
          }
          const removed: { name: string }[] = [];
          for (const k of keys) {
            if (objects.delete(k)) removed.push({ name: k });
          }
          return { data: removed, error: null };
        }),
        list: vi.fn(async (prefix: string) => {
          if (opts.failList) {
            return { data: null, error: { message: "list failed" } };
          }
          const names = Array.from(objects.keys())
            .filter((k) => k.startsWith(`${prefix}/`))
            .map((k) => k.slice(prefix.length + 1))
            .map((rest) => ({ name: rest.split("/")[0]!, metadata: { size: 64 } }));
          const unique = Array.from(new Map(names.map((n) => [n.name, n])).values());
          return { data: unique, error: null };
        }),
      })),
    },
  } as unknown as SupabaseClient;

  return { client, objects, uploadCalls, removeCalls };
}

describe("webpushr storage providers (Supabase & Filesystem)", () => {
  const prevEnv = { ...process.env };
  let tempRoot: string;
  let assetDir: string;
  let metaDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), "fynflow-providers-test-"));
    assetDir = path.join(tempRoot, "assets");
    metaDir = path.join(tempRoot, "meta");
    delete process.env.VERCEL;
    delete process.env.WEBPUSHR_ASSET_DIR;
    delete process.env.WEBPUSHR_STORAGE_PROVIDER;
  });

  afterEach(async () => {
    process.env = { ...prevEnv };
    vi.restoreAllMocks();
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("uploads, downloads privately, and removes WebP objects via official Storage API", async () => {
    const mock = makeMockSupabase();
    const adapter = createSupabaseStorageAdapter({ clientOverride: mock.client });
    const key = "v1/default/2026/12/123e4567-e89b-12d3-a456-426614174000.webp";
    const bytes = makeWebp();

    await adapter.upload(key, bytes);
    expect(mock.uploadCalls[0]?.options).toMatchObject({
      contentType: "image/webp",
      upsert: false,
    });

    const downloaded = await adapter.download(key);
    expect(downloaded.byteLength).toBe(bytes.byteLength);

    expect(await adapter.delete(key)).toBe(true);
    expect(await adapter.delete(key)).toBe(false);
    await expect(adapter.download(key)).rejects.toThrow(/not found/i);
  });

  it("propagates provider delete failure so metadata is never falsely deleted", async () => {
    const mock = makeMockSupabase({ failRemove: true });
    const adapter = createSupabaseStorageAdapter({ clientOverride: mock.client });
    const key = "v1/default/2026/12/123e4567-e89b-12d3-a456-426614174001.webp";
    await adapter.upload(key, makeWebp());
    await expect(adapter.delete(key)).rejects.toThrow(/Supabase Storage/i);
  });

  it("rejects invalid Supabase bucket configurations and verifies read vs write separately", async () => {
    const pubBucket = makeMockSupabase({
      bucket: {
        id: "webpushr-campaign-images",
        public: true,
        allowed_mime_types: ["image/webp"],
        file_size_limit: 2097152,
      },
    });
    const pubCheck = await createSupabaseStorageAdapter({
      clientOverride: pubBucket.client,
    }).checkHealth({ verifyWrite: true });
    expect(pubCheck.available).toBe(false);
    expect(pubCheck.errorMessage).toMatch(/private/i);

    const badMime = makeMockSupabase({
      bucket: {
        id: "webpushr-campaign-images",
        public: false,
        allowed_mime_types: ["image/png"],
        file_size_limit: 2097152,
      },
    });
    expect(
      (await createSupabaseStorageAdapter({ clientOverride: badMime.client }).checkHealth()).available,
    ).toBe(false);

    // Read OK, write failure reported distinctly!
    const readOnly = makeMockSupabase({ failUpload: true });
    const roCheck = await createSupabaseStorageAdapter({
      clientOverride: readOnly.client,
    }).checkHealth({ verifyWrite: true });
    expect(roCheck.readVerified).toBe(true);
    expect(roCheck.writeVerified).toBe(false);

    // Full read + write probe cleans up its temp object immediately!
    const full = makeMockSupabase();
    const okCheck = await createSupabaseStorageAdapter({
      clientOverride: full.client,
    }).checkHealth({ verifyWrite: true });
    expect(okCheck.readVerified).toBe(true);
    expect(okCheck.writeVerified).toBe(true);
    expect(full.objects.size).toBe(0);
  });

  it("resolves provider defaults and disables filesystem on serverless environments", () => {
    expect(resolveEnvDefaultStorageProvider(true)).toBe("filesystem");
    expect(resolveEnvDefaultStorageProvider(false)).toBe("supabase");

    process.env.VERCEL = "1";
    const avail = getProviderAvailability({ isLocal: false });
    const fsInfo = avail.find((p) => p.provider === "filesystem");
    expect(fsInfo?.available).toBe(false);
    expect(fsInfo?.reason).toMatch(/serverless/i);
    expect(() => getStorageAdapter("filesystem", { isLocal: false })).toThrow(/serverless/i);
  });

  it("switches provider for new uploads while reading and cleaning old assets from their origin provider", async () => {
    const mock = makeMockSupabase();
    const opts = {
      isLocal: true,
      assetRootOverride: assetDir,
      metaRootOverride: metaDir,
      supabaseClientOverride: mock.client,
    };

    // 1. Upload first asset while provider is filesystem
    const fsAsset = await saveOptimizedAsset(
      { bytes: makeWebp(), originalFilename: "legacy-fs.webp", actorUserId: null },
      opts,
    );
    expect(fsAsset.storageProvider).toBe("filesystem");

    // 2. Switch active provider to Supabase Storage
    await saveActiveStorageProvider("supabase", null, opts);

    // 3. Upload second asset — goes to Supabase!
    const sbAsset = await saveOptimizedAsset(
      { bytes: makeWebp(), originalFilename: "new-sb.webp", actorUserId: null },
      opts,
    );
    expect(sbAsset.storageProvider).toBe("supabase");
    expect(sbAsset.storageBucket).toBe("webpushr-campaign-images");
    expect(mock.objects.size).toBe(1);

    // 4. Both assets remain readable from their respective origin providers!
    expect((await readPrivateAsset(fsAsset.id, opts)).bytes.byteLength).toBe(64);
    expect((await readPrivateAsset(sbAsset.id, opts)).bytes.byteLength).toBe(64);

    // 5. Overview reports accurate breakdown across both providers!
    const overview = await loadManagedAssetsOverview(opts);
    expect(overview.overview.byProvider.filesystem.count).toBe(1);
    expect(overview.overview.byProvider.supabase.count).toBe(1);

    // 6. Cleanup removes each asset strictly through its origin provider!
    const meta = createLocalAssetMetadataStore(metaDir);
    const oldTs = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    await meta.setOrphanedAt(fsAsset.id, oldTs);
    await meta.setOrphanedAt(sbAsset.id, oldTs);

    const res = await executeAssetCleanup(
      { scope: "orphan", trigger: "manual", actorUserId: null },
      opts,
    );
    expect(res.run.status).toBe("succeeded");
    expect(res.run.imagesDeleted).toBe(2);
    expect(mock.objects.size).toBe(0);
    expect(mock.removeCalls).toHaveLength(1);
  });
});
