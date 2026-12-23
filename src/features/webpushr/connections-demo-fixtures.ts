import type { WebpushrWebsiteConnectionSummary } from "./connections-model";

export const DEMO_CONN_SUZUKI_PROD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
export const DEMO_CONN_SUZUKI_STAGING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
export const DEMO_CONN_FLOOTHINK_DEV = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";

export interface DemoWebsiteMetrics {
  campaigns: number;
  scheduled: number;
  sent: number;
  delivered: number;
  clicked: number;
}

/**
 * Strictly development-only fixtures — NEVER imported in production runtime paths
 * and NEVER hardcoded into real connection behavior.
 */
export function buildDemoWebsiteConnections(): WebpushrWebsiteConnectionSummary[] {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 2 * 86_400_000).toISOString();
  return [
    {
      id: DEMO_CONN_SUZUKI_PROD,
      websiteName: "Suzuki Indonesia",
      websiteUrl: "https://suzuki.co.id",
      environment: "production",
      credentialsConfigured: true,
      apiKeyMask: "szk••••901",
      encryptionKeyVersion: 1,
      aadVersion: 2,
      connectionStatus: "connected",
      enabled: true,
      deliveryEnabled: false,
      timezone: "Asia/Jakarta",
      defaultDeliveryTime: "11:00",
      defaultAudience: "all_subscribers",
      verifiedAt: now,
      credentialsRotatedAt: null,
      identityAcknowledgedAt: earlier,
      lastErrorCode: null,
      isLegacyMigrated: false,
      createdAt: earlier,
      updatedAt: now,
      revision: "11111111-1111-4111-8111-000000000001",
      usage: { campaignCount: 15, attemptCount: 12, batchCount: 2, batchItemCount: 15, statsCount: 9 },
      canDelete: false,
      deleteBlockReason: "Connection is still referenced by 15 campaign(s), 2 batch(es), and historical records.",
    },
    {
      id: DEMO_CONN_SUZUKI_STAGING,
      websiteName: "Suzuki Staging",
      websiteUrl: "https://staging.suzuki.co.id",
      environment: "staging",
      credentialsConfigured: true,
      apiKeyMask: "stg••••442",
      encryptionKeyVersion: 1,
      aadVersion: 2,
      connectionStatus: "connected",
      enabled: true,
      deliveryEnabled: false,
      timezone: "Asia/Jakarta",
      defaultDeliveryTime: "14:00",
      defaultAudience: "all_subscribers",
      verifiedAt: now,
      credentialsRotatedAt: null,
      identityAcknowledgedAt: earlier,
      lastErrorCode: null,
      isLegacyMigrated: false,
      createdAt: earlier,
      updatedAt: now,
      revision: "11111111-1111-4111-8111-000000000002",
      usage: { campaignCount: 4, attemptCount: 3, batchCount: 1, batchItemCount: 4, statsCount: 2 },
      canDelete: false,
      deleteBlockReason: "Connection is still referenced by 4 campaign(s), 1 batch(es), and historical records.",
    },
    {
      id: DEMO_CONN_FLOOTHINK_DEV,
      websiteName: "Floothink",
      websiteUrl: "https://dev.floothink.id",
      environment: "development",
      credentialsConfigured: true,
      apiKeyMask: "flt••••778",
      encryptionKeyVersion: 1,
      aadVersion: 2,
      connectionStatus: "connected",
      enabled: true,
      deliveryEnabled: false,
      timezone: "Asia/Jakarta",
      defaultDeliveryTime: "09:30",
      defaultAudience: "all_subscribers",
      verifiedAt: earlier,
      credentialsRotatedAt: null,
      identityAcknowledgedAt: earlier,
      lastErrorCode: null,
      isLegacyMigrated: false,
      createdAt: earlier,
      updatedAt: earlier,
      revision: "11111111-1111-4111-8111-000000000003",
      usage: { campaignCount: 0, attemptCount: 0, batchCount: 0, batchItemCount: 0, statsCount: 0 },
      canDelete: true,
      deleteBlockReason: null,
    },
  ];
}

export const DEMO_METRICS_BY_CONNECTION: Record<string, DemoWebsiteMetrics> = {
  [DEMO_CONN_SUZUKI_PROD]: {
    campaigns: 15,
    scheduled: 6,
    sent: 9,
    delivered: 68420,
    clicked: 1124,
  },
  [DEMO_CONN_SUZUKI_STAGING]: {
    campaigns: 4,
    scheduled: 2,
    sent: 2,
    delivered: 120,
    clicked: 19,
  },
  [DEMO_CONN_FLOOTHINK_DEV]: {
    campaigns: 0,
    scheduled: 0,
    sent: 0,
    delivered: 0,
    clicked: 0,
  },
};
