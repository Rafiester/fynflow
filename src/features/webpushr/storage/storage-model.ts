import type { CampaignStatus } from "@/features/webpushr/campaigns/model";

export type StorageProvider = "filesystem" | "supabase" | "object_storage";

export interface StorageProviderOptionInfo {
  provider: StorageProvider;
  label: string;
  available: boolean;
  bucketName: string | null;
  reason: string | null;
}

export interface StorageProviderCheckResult {
  provider: StorageProvider;
  configured: boolean;
  available: boolean;
  readVerified: boolean;
  writeVerified: boolean;
  bucketName: string | null;
  errorMessage: string | null;
  checkedAt: string;
}

export const RETENTION_PERIOD_OPTIONS = [
  { value: "7", days: 7, label: "7 days" },
  { value: "14", days: 14, label: "14 days" },
  { value: "30", days: 30, label: "30 days" },
  { value: "60", days: 60, label: "60 days" },
  { value: "90", days: 90, label: "90 days" },
  { value: "never", days: null, label: "Never" },
] as const;

export type AllowedRetentionDays = 7 | 14 | 30 | 60 | 90 | null;

export type AssetLifecycleStatus =
  | "protected"
  | "available"
  | "expired"
  | "unreferenced"
  | "missing_file"
  | "deleting"
  | "migrating";

export type StorageMigrationKind = "migration" | "rollback";

export type StorageMigrationStatus =
  | "running"
  | "paused"
  | "completed"
  | "completed_with_errors"
  | "stopped"
  | "failed";

export type StorageMigrationItemStatus =
  | "pending"
  | "processing"
  | "uploading"
  | "verifying"
  | "migrated"
  | "rolled_back"
  | "skipped"
  | "failed";

export interface StorageEndpointRef {
  provider: StorageProvider;
  bucket: string | null;
  connectionId: string | null;
}

export interface RetainedSourceSummary {
  totalRetainedCount: number;
  totalRetainedBytes: number;
  reclaimableCount: number;
  reclaimableBytes: number;
  protectedCount: number;
  activePeriodCount: number;
  byProvider: Record<string, { count: number; bytes: number; provider: StorageProvider; connectionId: string | null; bucket: string | null }>;
}

export interface StorageMigrationSummary {
  id: string;
  kind: StorageMigrationKind;
  sourceProvider: StorageProvider;
  sourceBucket: string | null;
  sourceConnectionId: string | null;
  destinationProvider: StorageProvider;
  destinationBucket: string | null;
  destinationConnectionId: string | null;
  status: StorageMigrationStatus;
  retentionDays: number;
  totalAssets: number;
  completedAssets: number;
  processingAssets: number;
  failedAssets: number;
  skippedAssets: number;
  pendingAssets: number;
  transferredBytes: number;
  totalBytes: number;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  error: string | null;
  canRollback: boolean;
  rollbackEligibleCount: number;
}

export interface StorageMigrationItemView {
  id: string;
  migrationId: string;
  assetId: string;
  fileName: string;
  status: StorageMigrationItemStatus;
  sourceProvider: StorageProvider;
  sourceBucket: string | null;
  sourceConnectionId: string | null;
  destinationProvider: StorageProvider;
  destinationBucket: string | null;
  destinationConnectionId: string | null;
  expectedSizeBytes: number;
  verifiedSizeBytes: number | null;
  uploadAmbiguous: boolean;
  sourceRetainedUntil: string | null;
  sourceCleanedAt: string | null;
  attempts: number;
  lastError: string | null;
  updatedAt: string;
  completedAt: string | null;
}

export interface StorageMigrationPreflight {
  source: StorageEndpointRef;
  destination: StorageEndpointRef;
  totalManagedAssets: number;
  eligibleCount: number;
  transferBytes: number;
  protectedSkippedCount: number;
  alreadyOnDestinationCount: number;
  publishedUrlCount: number;
  targetVerified: boolean;
  targetError: string | null;
  retentionDays: number;
}

export interface RetainedSourceCleanupPreview {
  eligibleCount: number;
  reclaimableBytes: number;
  protectedSkipped: number;
  items: {
    assetId: string;
    fileName: string;
    sourceProvider: StorageProvider;
    sourceBucket: string | null;
    sourceConnectionId: string | null;
    sizeBytes: number;
    expiredAt: string | null;
  }[];
}

export interface RetainedSourceCleanupResult {
  deletedCount: number;
  reclaimedBytes: number;
  skippedCount: number;
  failedCount: number;
  items: {
    assetId: string;
    fileName: string;
    outcome: "deleted" | "skipped" | "failed";
    reason?: string;
    reclaimedBytes?: number;
  }[];
}

export type CleanupScope = "all" | "expired" | "orphan" | "selected";
export type CleanupTrigger = "manual" | "scheduled" | "dry_run";
export type CleanupRunStatus = "succeeded" | "partial" | "failed" | "skipped";

export interface ManagedAssetReference {
  campaignId: string;
  campaignName: string;
  status: CampaignStatus;
  deliveredAt: string | null;
  firstObservedSentAt?: string | null;
}

/** Client-safe DTO — never exposes filesystem path, storage key, public token, or secrets. */
export interface ManagedAssetItem {
  id: string;
  fileName: string;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
  storageProvider: StorageProvider;
  storageBucket: string | null;
  storageConnectionId?: string | null;
  visibility: "private" | "published";
  previewUrl: string;
  uploadedAt: string;
  uploadedByName: string | null;
  orphanedAt: string | null;
  deletionState: "active" | "deleting" | "deleted" | "failed";
  referenceCount: number;
  references: ManagedAssetReference[];
  verifiedDeliveredAt: string | null;
  expiresAt: string | null;
  lifecycleStatus: AssetLifecycleStatus;
  eligibleForCleanup: boolean;
  cleanupCategory: "expired" | "orphan" | null;
  protectionReason: string | null;
  activeMigrationId?: string | null;
  retainedSource?: {
    provider: StorageProvider;
    bucket: string | null;
    connectionId: string | null;
    expiresAt: string | null;
    sizeBytes: number;
    canRollback: boolean;
  } | null;
}

export interface AssetOverviewStats {
  storageUsedBytes: number;
  storageLimitBytes: number;
  availableQuotaBytes: number;
  usagePercent: number;
  totalImages: number;
  protectedImages: number;
  unreferencedImages: number;
  expiredImages: number;
  missingFiles: number;
  reclaimableBytes: number;
  byProvider: {
    supabase: { count: number; bytes: number };
    filesystem: { count: number; bytes: number };
    object_storage: { count: number; bytes: number };
  };
  byConnection: Record<string, { count: number; bytes: number; retainedCount: number; retainedBytes: number }>;
  retainedCopies?: RetainedSourceSummary;
}

export interface AssetRetentionSettings {
  storageProvider: StorageProvider;
  storageConnectionId?: string | null;
  cleanupEnabled: boolean;
  imageRetentionDays: AllowedRetentionDays;
  orphanRetentionDays: number;
  cleanupSchedule: "daily";
  cleanupTime: string;
  cleanupTimezone: string;
  lastCleanupAt: string | null;
  lastCleanupStatus: CleanupRunStatus | null;
  lastCleanupError: string | null;
  lastStorageCheckAt: string | null;
  lastStorageCheckStatus: "verified" | "read_only" | "failed" | null;
  lastStorageCheckError: string | null;
  updatedAt: string;
}

export interface StorageHealthStatus {
  storageConfigured: boolean;
  storageAccessible: boolean;
  storageWritable: boolean;
  automaticCleanupEnabled: boolean;
  schedulerConfigured: boolean;
  nextScheduledCleanupAt: string | null;
  lastSuccessfulCleanupAt: string | null;
  lastCleanupError: string | null;
  errorMessage: string | null;
}

export interface CleanupRunRecord {
  id: string;
  trigger: CleanupTrigger;
  status: CleanupRunStatus;
  imagesEvaluated: number;
  imagesDeleted: number;
  protectedSkipped: number;
  failedDeletions: number;
  storageReclaimedBytes: number;
  durationMs: number;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface CleanupPreviewResult {
  scope: CleanupScope;
  eligibleCount: number;
  reclaimableBytes: number;
  protectedSkipped: number;
  items: {
    id: string;
    fileName: string;
    category: "expired" | "orphan";
    sizeBytes: number;
  }[];
}

export interface CleanupExecuteResult {
  run: CleanupRunRecord;
  items: {
    id: string;
    fileName: string;
    outcome: "deleted" | "skipped" | "failed";
    reason?: string;
    reclaimedBytes?: number;
  }[];
}

export interface StorageReconciliationReport {
  checkedAt: string;
  missingFiles: { id: string; fileName: string; sizeBytes: number }[];
  untrackedFilesCount: number;
  untrackedFilesBytes: number;
  sizeMismatches: {
    id: string;
    fileName: string;
    metadataBytes: number;
    actualBytes: number;
  }[];
  unreferencedAssets: { id: string; fileName: string; sizeBytes: number }[];
  incompleteDeletions: {
    id: string;
    fileName: string;
    deletionState: string;
    deletionError: string | null;
  }[];
}

export interface AssetManagementResponse {
  overview: AssetOverviewStats;
  assets: ManagedAssetItem[];
  settings: AssetRetentionSettings;
  health: StorageHealthStatus;
  history: CleanupRunRecord[];
  providers: StorageProviderOptionInfo[];
  activeMigration?: StorageMigrationSummary | null;
  migrations?: StorageMigrationSummary[];
  retainedCopies?: RetainedSourceSummary;
}
