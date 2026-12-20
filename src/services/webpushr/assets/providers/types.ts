export type StorageProvider = "filesystem" | "supabase" | "object_storage";

export interface PhysicalAssetObject {
  storageKey: string;
  sizeBytes: number;
}

export interface ProviderHealthCheckResult {
  provider: StorageProvider;
  connectionId?: string | null;
  configured: boolean;
  available: boolean;
  readVerified: boolean;
  writeVerified: boolean;
  bucketName: string | null;
  errorMessage: string | null;
  checkedAt: string;
}

export interface ProviderAvailabilityInfo {
  provider: StorageProvider;
  label: string;
  available: boolean;
  bucketName: string | null;
  reason: string | null;
}

export interface AssetStorageAdapter {
  readonly provider: StorageProvider;
  readonly bucketName: string | null;
  readonly connectionId?: string | null;
  upload(storageKey: string, bytes: Uint8Array): Promise<void>;
  download(storageKey: string): Promise<Uint8Array>;
  /** Returns true when deleted, false if already absent. Throws on real provider failure. */
  delete(storageKey: string): Promise<boolean>;
  exists(storageKey: string): Promise<boolean>;
  listObjects(): Promise<PhysicalAssetObject[]>;
  calculateUsage(): Promise<number>;
  checkHealth(opts?: { verifyWrite?: boolean }): Promise<ProviderHealthCheckResult>;
}
