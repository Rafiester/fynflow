import { computeCampaignCtr, type MonitoringRow } from "./monitoring-model";
import type { PushCampaign } from "./model";
import type { CampaignDeliveryStatsRecord } from "./status-sync-model";

const DEMO_CONN_FP = "demo-only-fingerprint";

interface DemoSeed {
  day: number;
  hour: string;
  name: string;
  title?: string;
  message: string;
  url: string;
  status: PushCampaign["status"];
  providerCampaignId: string | null;
  providerStatus: string | null;
  stats: Partial<
    Pick<
      CampaignDeliveryStatsRecord,
      | "totalAttempts"
      | "successfullySent"
      | "failedToSend"
      | "delivered"
      | "clicked"
      | "closed"
      | "lastSuccessfulSyncAt"
      | "lastAttemptedSyncAt"
      | "lastSyncErrorCode"
      | "lastSyncErrorMessage"
      | "consecutiveFailures"
    >
  > | null;
  syncStatus: MonitoringRow["syncStatus"];
  hasImage: boolean;
  batchId?: string | null;
}

const DEMO_SEEDS: readonly DemoSeed[] = [
  {
    day: 16,
    hour: "11:00",
    name: "Year-End Promo Launch",
    title: "Special Year-End Offer Is Live",
    message: "Check out our latest year-end highlights and subscriber-only updates.",
    url: "https://demo.example.com/promo/year-end?utm_source=webpushr&utm_medium=push",
    status: "sent",
    providerCampaignId: "DEMO-101",
    providerStatus: "Sent",
    stats: {
      totalAttempts: 11643,
      successfullySent: 11528,
      failedToSend: 115,
      delivered: 7672,
      clicked: 95,
      closed: 2051,
      lastSuccessfulSyncAt: "2026-12-16T06:00:00.000Z",
      lastAttemptedSyncAt: "2026-12-16T06:00:00.000Z",
    },
    syncStatus: "synced",
    hasImage: true,
    batchId: "batch-demo-01",
  },
  {
    day: 17,
    hour: "11:00",
    name: "Winter Maintenance Tips",
    message: "Simple checklist to keep your equipment running smoothly this season.",
    url: "https://demo.example.com/articles/maintenance-tips?utm_source=webpushr",
    status: "sent",
    providerCampaignId: "DEMO-102",
    providerStatus: "Sent",
    stats: {
      totalAttempts: 11580,
      successfullySent: 11410,
      failedToSend: 170,
      delivered: 7120,
      clicked: 142,
      closed: 1840,
      lastSuccessfulSyncAt: "2026-12-17T06:00:00.000Z",
      lastAttemptedSyncAt: "2026-12-17T06:00:00.000Z",
    },
    syncStatus: "synced",
    hasImage: true,
    batchId: "batch-demo-01",
  },
  {
    day: 18,
    hour: "11:00",
    name: "Product Showcase Spotlight",
    title: "Explore Our Latest Lineup",
    message: "Discover key specifications and book an appointment online.",
    url: "https://demo.example.com/lineup?utm_source=webpushr&ref=dec18",
    status: "sent",
    providerCampaignId: "DEMO-103",
    providerStatus: "Sent",
    stats: {
      totalAttempts: 11490,
      successfullySent: 11300,
      failedToSend: 190,
      delivered: 6850,
      clicked: 118,
      closed: 1620,
      lastSuccessfulSyncAt: "2026-12-18T06:00:00.000Z",
      lastAttemptedSyncAt: "2026-12-19T03:15:00.000Z",
      lastSyncErrorCode: "provider_unavailable",
      lastSyncErrorMessage: "Webpushr status endpoint timed out. Last known metrics preserved.",
      consecutiveFailures: 2,
    },
    syncStatus: "error", // Sync failed WITH cached last-known-good metrics!
    hasImage: true,
    batchId: "batch-demo-01",
  },
  {
    day: 19,
    hour: "11:00",
    name: "Zero-Click Announcement",
    message: "Scheduled service window notice for all registered subscribers.",
    url: "https://demo.example.com/notices/service-window",
    status: "sent",
    providerCampaignId: "DEMO-104",
    providerStatus: "Sent",
    stats: {
      totalAttempts: 8420,
      successfullySent: 8300,
      failedToSend: 120,
      delivered: 5100,
      clicked: 0, // Genuine zero clicks!
      closed: 1200,
      lastSuccessfulSyncAt: "2026-12-19T06:00:00.000Z",
      lastAttemptedSyncAt: "2026-12-19T06:00:00.000Z",
    },
    syncStatus: "synced",
    hasImage: false, // Missing image case!
    batchId: "batch-demo-01",
  },
  {
    day: 20,
    hour: "11:00",
    name: "Weekend Guide & Highlights",
    message: "Read our curated stories and practical tips for the weekend.",
    url: "https://demo.example.com/weekend-guide?utm_source=webpushr",
    status: "sent",
    providerCampaignId: "DEMO-105",
    providerStatus: "Sent",
    stats: {
      totalAttempts: 11200,
      successfullySent: 11050,
      failedToSend: 150,
      delivered: 6400,
      clicked: null, // Partial metrics (clicked missing)
      closed: null,
      lastSuccessfulSyncAt: "2026-12-20T06:00:00.000Z",
      lastAttemptedSyncAt: "2026-12-20T06:00:00.000Z",
    },
    syncStatus: "synced",
    hasImage: true,
    batchId: "batch-demo-01",
  },
  {
    day: 21,
    hour: "11:00",
    name: "Holiday Schedule Reminder",
    message: "Updated holiday operating hours across all service locations.",
    url: "https://demo.example.com/holiday-hours",
    status: "sent",
    providerCampaignId: "DEMO-106",
    providerStatus: "Sent",
    stats: {
      totalAttempts: null,
      successfullySent: null,
      failedToSend: null,
      delivered: null, // Missing metrics case
      clicked: null,
      closed: null,
      lastSuccessfulSyncAt: "2026-12-21T04:10:00.000Z",
      lastAttemptedSyncAt: "2026-12-21T04:10:00.000Z",
    },
    syncStatus: "synced",
    hasImage: false,
    batchId: "batch-demo-01",
  },
  {
    day: 22,
    hour: "11:00",
    name: "Flash Update (Failed Delivery)",
    message: "Provider rejected this scheduling request during validation.",
    url: "https://demo.example.com/flash-update",
    status: "failed",
    providerCampaignId: null,
    providerStatus: null,
    stats: null,
    syncStatus: "not_eligible",
    hasImage: false,
  },
  {
    day: 23,
    hour: "11:00",
    name: "Mid-Week Product Feature",
    message: "See how our newest upgrade improves everyday usability.",
    url: "https://demo.example.com/features/upgrade?utm_source=webpushr",
    status: "scheduled",
    providerCampaignId: "DEMO-108",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
  {
    day: 24,
    hour: "11:00",
    name: "Season Greetings Preview",
    message: "Warm wishes and upcoming community highlights for next year.",
    url: "https://demo.example.com/greetings",
    status: "scheduled",
    providerCampaignId: "DEMO-109",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
  {
    day: 25,
    hour: "11:00",
    name: "Annual Recap Story",
    title: "Look Back at 2026 Milestones",
    message: "Key moments and improvements delivered together this year.",
    url: "https://demo.example.com/recap-2026?utm_source=webpushr",
    status: "scheduled",
    providerCampaignId: "DEMO-110",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
  {
    day: 26,
    hour: "11:00",
    name: "Connection Changed Sample",
    message: "Historical stats captured under a previous website configuration.",
    url: "https://demo.example.com/old-connection",
    status: "sent",
    providerCampaignId: "DEMO-111",
    providerStatus: "Sent",
    stats: {
      totalAttempts: 9100,
      successfullySent: 8900,
      failedToSend: 200,
      delivered: 5400,
      clicked: 81,
      closed: 1100,
      lastSuccessfulSyncAt: "2026-12-26T05:00:00.000Z",
      lastAttemptedSyncAt: "2026-12-26T05:00:00.000Z",
    },
    syncStatus: "connection_mismatch",
    hasImage: false,
  },
  {
    day: 27,
    hour: "11:00",
    name: "Test Drive Booking Open",
    message: "Reserve a convenient slot online at your nearest branch.",
    url: "https://demo.example.com/book-slot?utm_source=webpushr&slot=dec",
    status: "scheduled",
    providerCampaignId: "DEMO-112",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
  {
    day: 28,
    hour: "11:00",
    name: "Service Center Checklist",
    message: "Prepare before your scheduled year-end inspection.",
    url: "https://demo.example.com/service-checklist",
    status: "scheduled",
    providerCampaignId: "DEMO-113",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: false,
    batchId: "batch-demo-02",
  },
  {
    day: 29,
    hour: "11:00",
    name: "Customer Care Notice",
    message: "Reach our support team anytime during the festive period.",
    url: "https://demo.example.com/support-hours",
    status: "scheduled",
    providerCampaignId: "DEMO-114",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
  {
    day: 30,
    hour: "11:00",
    name: "Year-End Countdown",
    title: "Two Days Left for Year-End Highlights",
    message: "Final reminder to browse our year-end editorial guide.",
    url: "https://demo.example.com/countdown?utm_source=webpushr",
    status: "scheduled",
    providerCampaignId: "DEMO-115",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
  {
    day: 31,
    hour: "11:00",
    name: "Happy New Year 2027",
    message: "Thank you for staying connected throughout 2026.",
    url: "https://demo.example.com/new-year-2027",
    status: "scheduled",
    providerCampaignId: "DEMO-116",
    providerStatus: null,
    stats: null,
    syncStatus: "never_synced",
    hasImage: true,
    batchId: "batch-demo-02",
  },
];

/**
 * Generates deterministic, development-only offline demo monitoring rows.
 * Never persisted, never calls any API, and strictly gated to non-production builds.
 */
export function buildDemoMonitoringRows(period: string): MonitoringRow[] {
  const safePeriod = /^\d{4}-\d{2}$/.test(period) ? period : "2026-12";
  const [yearStr, monthStr] = safePeriod.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

  return DEMO_SEEDS.map((seed, idx) => {
    const day = Math.min(seed.day, maxDay);
    const padDay = String(day).padStart(2, "0");
    // 11:00 WIB = 04:00 UTC
    const plannedAt = `${safePeriod}-${padDay}T04:00:00.000Z`;
    const id = `demo-campaign-${String(idx + 1).padStart(3, "0")}`;

    const campaign: PushCampaign = {
      id,
      campaignName: seed.name,
      notificationTitle: seed.title ?? seed.name,
      notificationMessage: seed.message,
      targetUrl: seed.url,
      plannedAt,
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      status: seed.status,
      providerCampaignId: seed.providerCampaignId,
      scheduledAt: plannedAt,
      scheduledBy: null,
      scheduledByName: "Demo Preview",
      imageAssetId: null,
      imageAsset: null,
      createdBy: null,
      createdByName: "Demo Preview",
      updatedBy: null,
      updatedByName: "Demo Preview",
      createdAt: plannedAt,
      updatedAt: seed.stats?.lastAttemptedSyncAt ?? plannedAt,
      revision: `demo-rev-${String(idx + 1).padStart(3, "0")}`,
    };

    const stats: CampaignDeliveryStatsRecord | null = seed.stats
      ? {
          id: `demo-stats-${String(idx + 1).padStart(3, "0")}`,
          workspaceId: "demo",
          campaignId: id,
          providerCampaignId: seed.providerCampaignId ?? `DEMO-${idx + 101}`,
          connectionFingerprint: DEMO_CONN_FP,
          providerStatus: seed.providerStatus,
          normalizedProviderStatus:
            seed.providerStatus?.toLowerCase() === "sent" ? "sent" : "unknown",
          totalAttempts: seed.stats.totalAttempts ?? null,
          successfullySent: seed.stats.successfullySent ?? null,
          failedToSend: seed.stats.failedToSend ?? null,
          delivered: seed.stats.delivered ?? null,
          clicked: seed.stats.clicked ?? null,
          closed: seed.stats.closed ?? null,
          lastSuccessfulSyncAt: seed.stats.lastSuccessfulSyncAt ?? null,
          lastAttemptedSyncAt: seed.stats.lastAttemptedSyncAt ?? null,
          lastSyncErrorCode: seed.stats.lastSyncErrorCode ?? null,
          lastSyncErrorMessage: seed.stats.lastSyncErrorMessage ?? null,
          consecutiveFailures: seed.stats.consecutiveFailures ?? 0,
          createdAt: plannedAt,
          updatedAt: seed.stats.lastAttemptedSyncAt ?? plannedAt,
        }
      : null;

    return {
      campaign,
      syncView: {
        campaignId: id,
        schedulingStatus: campaign.status,
        providerCampaignId: campaign.providerCampaignId,
        providerStatus: seed.providerStatus,
        normalizedProviderStatus:
          seed.providerStatus?.toLowerCase() === "sent" ? "sent" : "unknown",
        syncStatus: seed.syncStatus,
        syncEnabled: false,
        eligible: false,
        eligibilityReason: "Demo preview row — live provider actions disabled.",
        stats,
      },
      stats,
      syncStatus: seed.syncStatus,
      eligible: false,
      ctr: computeCampaignCtr(stats?.delivered, stats?.clicked),
      isDemo: true,
      batchId: seed.batchId ?? null,
    };
  });
}
