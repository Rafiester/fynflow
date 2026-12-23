import type { ObjectStorageConnectionSummary } from "@/features/object-storage/model";
import type {
  AssetManagementResponse,
  StorageMigrationItemView,
  StorageMigrationPreflight,
  StorageMigrationSummary,
} from "./storage-model";

export const DEMO_ALTARE_CONNECTION_ID = "99999999-9999-4999-8999-999999999999";

function makeDemoThumbnailDataUrl(label: string, bg: string, accent: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="260" viewBox="0 0 500 260"><rect width="500" height="260" fill="${bg}"/><rect x="20" y="20" width="460" height="220" rx="14" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.45" stroke-width="2"/><text x="250" y="138" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="600" fill="${accent}">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function recomputeDemoManagementSnapshot(
  current: AssetManagementResponse,
  nextAssets: AssetManagementResponse["assets"],
  nextSettings = current.settings,
  nextMigrations = current.migrations ?? [],
): AssetManagementResponse {
  const limitBytes = current.overview.storageLimitBytes;
  const byProvider = {
    supabase: { count: 0, bytes: 0 },
    filesystem: { count: 0, bytes: 0 },
    object_storage: { count: 0, bytes: 0 },
  };
  const byConnection: AssetManagementResponse["overview"]["byConnection"] = {};
  const retainedByProvider: NonNullable<AssetManagementResponse["overview"]["retainedCopies"]>["byProvider"] = {};

  let storageUsedBytes = 0;
  let protectedImages = 0;
  let unreferencedImages = 0;
  let expiredImages = 0;
  let reclaimableBytes = 0;
  let totalRetainedCount = 0;
  let totalRetainedBytes = 0;
  let activePeriodCount = 0;
  let retainedProtectedCount = 0;
  let retainedReclaimableCount = 0;
  let retainedReclaimableBytes = 0;
  const nowMs = Date.now();

  for (const a of nextAssets) {
    storageUsedBytes += a.sizeBytes;
    byProvider[a.storageProvider].count += 1;
    byProvider[a.storageProvider].bytes += a.sizeBytes;
    if (a.storageProvider === "object_storage" && a.storageConnectionId) {
      const entry = byConnection[a.storageConnectionId] ?? {
        count: 0,
        bytes: 0,
        retainedCount: 0,
        retainedBytes: 0,
      };
      entry.count += 1;
      entry.bytes += a.sizeBytes;
      byConnection[a.storageConnectionId] = entry;
    }
    if (a.lifecycleStatus === "protected" || a.lifecycleStatus === "available" || a.lifecycleStatus === "migrating") {
      protectedImages += 1;
    } else if (a.lifecycleStatus === "unreferenced") {
      unreferencedImages += 1;
    } else if (a.lifecycleStatus === "expired") {
      expiredImages += 1;
    }
    if (a.eligibleForCleanup) reclaimableBytes += a.sizeBytes;

    if (a.retainedSource) {
      totalRetainedCount += 1;
      totalRetainedBytes += a.retainedSource.sizeBytes;
      const pKey =
        a.retainedSource.provider === "object_storage"
          ? `object_storage:${a.retainedSource.connectionId ?? ""}`
          : `${a.retainedSource.provider}:${a.retainedSource.bucket ?? ""}`;
      const rEntry = retainedByProvider[pKey] ?? {
        count: 0,
        bytes: 0,
        provider: a.retainedSource.provider,
        connectionId: a.retainedSource.connectionId,
        bucket: a.retainedSource.bucket,
      };
      rEntry.count += 1;
      rEntry.bytes += a.retainedSource.sizeBytes;
      retainedByProvider[pKey] = rEntry;

      if (a.retainedSource.provider === "object_storage" && a.retainedSource.connectionId) {
        const entry = byConnection[a.retainedSource.connectionId] ?? {
          count: 0,
          bytes: 0,
          retainedCount: 0,
          retainedBytes: 0,
        };
        entry.retainedCount += 1;
        entry.retainedBytes += a.retainedSource.sizeBytes;
        byConnection[a.retainedSource.connectionId] = entry;
      }

      const expMs = a.retainedSource.expiresAt ? Date.parse(a.retainedSource.expiresAt) : 0;
      if (expMs > nowMs) activePeriodCount += 1;
      else if (a.visibility === "published" || a.referenceCount > 0) retainedProtectedCount += 1;
      else {
        retainedReclaimableCount += 1;
        retainedReclaimableBytes += a.retainedSource.sizeBytes;
      }
    }
  }

  const retainedCopies = {
    totalRetainedCount,
    totalRetainedBytes,
    reclaimableCount: retainedReclaimableCount,
    reclaimableBytes: retainedReclaimableBytes,
    protectedCount: retainedProtectedCount,
    activePeriodCount,
    byProvider: retainedByProvider,
  };

  return {
    ...current,
    assets: nextAssets,
    settings: nextSettings,
    migrations: nextMigrations,
    retainedCopies,
    overview: {
      ...current.overview,
      storageUsedBytes,
      availableQuotaBytes: Math.max(0, limitBytes - storageUsedBytes),
      usagePercent: limitBytes > 0 ? Math.round((storageUsedBytes / limitBytes) * 10000) / 100 : 0,
      totalImages: nextAssets.length,
      protectedImages,
      unreferencedImages,
      expiredImages,
      reclaimableBytes,
      byProvider,
      byConnection,
      retainedCopies,
    },
  };
}

export function buildDemoObjectStorageConnections(): ObjectStorageConnectionSummary[] {
  const now = new Date().toISOString();
  return [
    {
      id: DEMO_ALTARE_CONNECTION_ID,
      name: "Altare U3 - FynFlow (Demo)",
      provider: "altare_u3",
      endpoint: "https://u3.altare.global",
      region: "auto",
      bucket: "fynflow-webpushr-demo",
      objectPrefix: "fynflow",
      forcePathStyle: true,
      enabled: true,
      credentialsConfigured: true,
      accessKeyMask: "DEMO••••KEY",
      encryptionKeyVersion: "1",
      connectionStatus: "connected",
      lastVerifiedAt: now,
      lastErrorCode: null,
      createdAt: now,
      updatedAt: now,
      revision: "demo-rev-1",
      usage: {
        referencedAssets: 0,
        protectedAssets: 0,
        managedBytes: 0,
        usedBy: [],
      },
      hasAssets: false,
      canDelete: true,
      deleteBlockReason: null,
    },
  ];
}

export function buildDemoAssetManagementData(): AssetManagementResponse {
  const now = Date.now();
  const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
  const futureIso = (daysAhead: number) => new Date(now + daysAhead * 86_400_000).toISOString();
  const limitBytes = 500 * 1024 * 1024;
  const assets = [
    {
      id: "demo-asset-1",
      fileName: "year-end-promo-hero.webp",
      mimeType: "image/webp" as const,
      width: 500,
      height: 260,
      sizeBytes: 184_320,
      storageProvider: "supabase" as const,
      storageBucket: "webpushr-campaign-images",
      storageConnectionId: null,
      visibility: "published" as const,
      previewUrl: makeDemoThumbnailDataUrl("Year-End Promo", "#FEF2F2", "#DC2626"),
      uploadedAt: iso(12),
      uploadedByName: "Demo Admin",
      orphanedAt: null,
      deletionState: "active" as const,
      referenceCount: 1,
      references: [
        {
          campaignId: "demo-camp-1",
          campaignName: "Year-End Promo Launch",
          status: "scheduled" as const,
          deliveredAt: null,
        },
      ],
      verifiedDeliveredAt: null,
      expiresAt: null,
      lifecycleStatus: "protected" as const,
      eligibleForCleanup: false,
      cleanupCategory: null,
      protectionReason: "Referenced by scheduled campaign.",
      activeMigrationId: null,
      retainedSource: null,
    },
    {
      id: "demo-asset-2",
      fileName: "product-spotlight-card.webp",
      mimeType: "image/webp" as const,
      width: 500,
      height: 260,
      sizeBytes: 142_880,
      storageProvider: "supabase" as const,
      storageBucket: "webpushr-campaign-images",
      storageConnectionId: null,
      visibility: "private" as const,
      previewUrl: makeDemoThumbnailDataUrl("Product Spotlight", "#EFF6FF", "#2563EB"),
      uploadedAt: iso(5),
      uploadedByName: "Demo Admin",
      orphanedAt: null,
      deletionState: "active" as const,
      referenceCount: 1,
      references: [
        {
          campaignId: "demo-camp-2",
          campaignName: "Product Spotlight",
          status: "draft" as const,
          deliveredAt: null,
        },
      ],
      verifiedDeliveredAt: null,
      expiresAt: null,
      lifecycleStatus: "protected" as const,
      eligibleForCleanup: false,
      cleanupCategory: null,
      protectionReason: "Referenced by draft campaign.",
      activeMigrationId: null,
      retainedSource: null,
    },
    {
      id: "demo-asset-3",
      fileName: "archive-banner-oct.webp",
      mimeType: "image/webp" as const,
      width: 500,
      height: 260,
      sizeBytes: 98_560,
      storageProvider: "supabase" as const,
      storageBucket: "webpushr-campaign-images",
      storageConnectionId: null,
      visibility: "private" as const,
      previewUrl: makeDemoThumbnailDataUrl("Archive Banner", "#F4F4F5", "#52525B"),
      uploadedAt: iso(40),
      uploadedByName: "Demo Admin",
      orphanedAt: iso(14),
      deletionState: "active" as const,
      referenceCount: 0,
      references: [],
      verifiedDeliveredAt: null,
      expiresAt: null,
      lifecycleStatus: "unreferenced" as const,
      eligibleForCleanup: true,
      cleanupCategory: "orphan" as const,
      protectionReason: null,
      activeMigrationId: null,
      retainedSource: {
        provider: "object_storage" as const,
        bucket: "fynflow-webpushr-demo",
        connectionId: DEMO_ALTARE_CONNECTION_ID,
        expiresAt: futureIso(5),
        sizeBytes: 98_560,
        canRollback: true,
      },
    },
  ];
  const usedBytes = assets.reduce((acc, a) => acc + a.sizeBytes, 0);

  return {
    overview: {
      storageUsedBytes: usedBytes,
      storageLimitBytes: limitBytes,
      availableQuotaBytes: limitBytes - usedBytes,
      usagePercent: Math.round((usedBytes / limitBytes) * 10000) / 100,
      totalImages: assets.length,
      protectedImages: 2,
      unreferencedImages: 1,
      expiredImages: 0,
      missingFiles: 0,
      reclaimableBytes: 98_560,
      byProvider: {
        supabase: { count: assets.length, bytes: usedBytes },
        filesystem: { count: 0, bytes: 0 },
        object_storage: { count: 0, bytes: 0 },
      },
      byConnection: {
        [DEMO_ALTARE_CONNECTION_ID]: {
          count: 0,
          bytes: 0,
          retainedCount: 1,
          retainedBytes: 98_560,
        },
      },
      retainedCopies: {
        totalRetainedCount: 1,
        totalRetainedBytes: 98_560,
        reclaimableCount: 0,
        reclaimableBytes: 0,
        protectedCount: 0,
        activePeriodCount: 1,
        byProvider: {
          [`object_storage:${DEMO_ALTARE_CONNECTION_ID}`]: {
            count: 1,
            bytes: 98_560,
            provider: "object_storage",
            connectionId: DEMO_ALTARE_CONNECTION_ID,
            bucket: "fynflow-webpushr-demo",
          },
        },
      },
    },
    assets,
    settings: {
      storageProvider: "supabase",
      storageConnectionId: null,
      cleanupEnabled: false,
      imageRetentionDays: 30,
      orphanRetentionDays: 7,
      cleanupSchedule: "daily",
      cleanupTime: "02:00",
      cleanupTimezone: "Asia/Jakarta",
      lastCleanupAt: null,
      lastCleanupStatus: null,
      lastCleanupError: null,
      lastStorageCheckAt: iso(0),
      lastStorageCheckStatus: "verified",
      lastStorageCheckError: null,
      updatedAt: iso(0),
    },
    health: {
      storageConfigured: true,
      storageAccessible: true,
      storageWritable: true,
      automaticCleanupEnabled: false,
      schedulerConfigured: false,
      nextScheduledCleanupAt: null,
      lastSuccessfulCleanupAt: null,
      lastCleanupError: null,
      errorMessage: null,
    },
    history: [],
    providers: [
      {
        provider: "supabase",
        label: "Supabase Storage",
        available: true,
        bucketName: "webpushr-campaign-images",
        reason: null,
      },
      {
        provider: "object_storage",
        label: "Object Storage",
        available: true,
        bucketName: null,
        reason: null,
      },
      {
        provider: "filesystem",
        label: "Local Filesystem",
        available: false,
        bucketName: null,
        reason: "Disabled in demo preview.",
      },
    ],
    activeMigration: null,
    migrations: [],
  };
}

export function buildDemoPreflight(
  source: AssetManagementResponse["settings"],
  destination: StorageMigrationPreflight["destination"],
  assets: AssetManagementResponse["assets"],
): StorageMigrationPreflight {
  const eligible = assets.filter((a) => a.storageProvider !== destination.provider || a.storageConnectionId !== destination.connectionId);
  return {
    source: {
      provider: source.storageProvider,
      bucket: source.storageProvider === "supabase" ? "webpushr-campaign-images" : null,
      connectionId: source.storageConnectionId ?? null,
    },
    destination,
    totalManagedAssets: assets.length,
    eligibleCount: eligible.length,
    transferBytes: eligible.reduce((s, a) => s + a.sizeBytes, 0),
    protectedSkippedCount: 0,
    alreadyOnDestinationCount: assets.length - eligible.length,
    publishedUrlCount: eligible.filter((a) => a.visibility === "published").length,
    targetVerified: true,
    targetError: null,
    retentionDays: 7,
  };
}

export function buildDemoMigrationBatch(
  source: AssetManagementResponse["settings"],
  destination: StorageMigrationPreflight["destination"],
  assets: AssetManagementResponse["assets"],
): { batch: StorageMigrationSummary; items: StorageMigrationItemView[] } {
  const id = `demo-mig-${Date.now()}`;
  const now = new Date().toISOString();
  const totalBytes = assets.reduce((s, a) => s + a.sizeBytes, 0);
  const items: StorageMigrationItemView[] = assets.map((a) => ({
    id: `demo-item-${a.id}`,
    migrationId: id,
    assetId: a.id,
    fileName: a.fileName,
    status: "pending",
    sourceProvider: a.storageProvider,
    sourceBucket: a.storageBucket,
    sourceConnectionId: a.storageConnectionId ?? null,
    destinationProvider: destination.provider,
    destinationBucket: destination.bucket,
    destinationConnectionId: destination.connectionId,
    expectedSizeBytes: a.sizeBytes,
    verifiedSizeBytes: null,
    uploadAmbiguous: false,
    sourceRetainedUntil: null,
    sourceCleanedAt: null,
    attempts: 0,
    lastError: null,
    updatedAt: now,
    completedAt: null,
  }));
  return {
    batch: {
      id,
      kind: "migration",
      sourceProvider: source.storageProvider,
      sourceBucket: source.storageProvider === "supabase" ? "webpushr-campaign-images" : null,
      sourceConnectionId: source.storageConnectionId ?? null,
      destinationProvider: destination.provider,
      destinationBucket: destination.bucket,
      destinationConnectionId: destination.connectionId,
      status: "running",
      retentionDays: 7,
      totalAssets: items.length,
      completedAssets: 0,
      processingAssets: 0,
      failedAssets: 0,
      skippedAssets: 0,
      pendingAssets: items.length,
      transferredBytes: 0,
      totalBytes,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      error: null,
      canRollback: false,
      rollbackEligibleCount: 0,
    },
    items,
  };
}
