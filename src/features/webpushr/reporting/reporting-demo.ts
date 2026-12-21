import type { ReportRow } from "@/features/push-notifications/model";
import type { PushCampaign } from "../campaigns/model";
import type { CampaignDeliveryStatsRecord } from "../campaigns/status-sync-model";
import { buildAutomaticReportProjection } from "./reporting-engine";
import type {
  AutomaticReportResponse,
  ReportReconciliationLink,
  ReportSource,
} from "./reporting-model";

const DEMO_CONN_FP = "demo-conn-fp";
const DEMO_CONN_KEY = "conn_demo0000000001";

function buildDemoFixtures(period: string) {
  const safePeriod = /^\d{4}-\d{2}$/.test(period) ? period : "2026-12";
  const makeCampaign = (
    idx: number,
    day: number,
    title: string,
    overrides: Partial<PushCampaign> = {},
  ): PushCampaign => {
    const id = `demo-campaign-${String(idx).padStart(3, "0")}`;
    const plannedAt = `${safePeriod}-${String(day).padStart(2, "0")}T04:00:00.000Z`;
    return {
      id,
      campaignName: title,
      notificationTitle: title,
      notificationMessage: `Demo push notification message for ${title}.`,
      targetUrl: `https://demo.example.com/item/${idx}`,
      plannedAt,
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      status: "sent",
      providerCampaignId: `DEMO-${idx}`,
      deliveredAt: null,
      firstObservedSentAt: plannedAt,
      imageAssetId: null,
      imageRetentionRemovedAt: idx === 6 ? `${safePeriod}-28T00:00:00.000Z` : null,
      createdBy: null,
      createdByName: "Demo Preview",
      updatedBy: null,
      updatedByName: "Demo Preview",
      createdAt: plannedAt,
      updatedAt: plannedAt,
      revision: `demo-rev-${String(idx).padStart(3, "0")}`,
      ...overrides,
    };
  };

  // Override eligibility ONLY inside demo builder using synthetic non-demo IDs
  // while keeping providerCampaignId prefixed DEMO- so live APIs can never touch them.
  const campaigns: PushCampaign[] = [
    makeCampaign(1, 16, "Year-End Promo Launch", { id: "demo-rpt-0001-0000-4000-8000-000000000001" }),
    makeCampaign(2, 17, "Winter Maintenance Tips", { id: "demo-rpt-0002-0000-4000-8000-000000000002" }),
    makeCampaign(3, 18, "Product Showcase Spotlight", { id: "demo-rpt-0003-0000-4000-8000-000000000003" }),
    makeCampaign(4, 19, "Zero-Click Announcement", { id: "demo-rpt-0004-0000-4000-8000-000000000004" }),
    makeCampaign(5, 20, "Weekend Guide Highlights", { id: "demo-rpt-0005-0000-4000-8000-000000000005" }),
    makeCampaign(6, 21, "Historical Expired Image Post", { id: "demo-rpt-0006-0000-4000-8000-000000000006" }),
    makeCampaign(7, 22, "Linked Record Example", { id: "demo-rpt-0007-0000-4000-8000-000000000007" }),
  ];

  const statsMap = new Map<string, CampaignDeliveryStatsRecord>([
    [
      campaigns[0]!.id,
      {
        id: "ds-1", workspaceId: "demo", campaignId: campaigns[0]!.id, providerCampaignId: "DEMO-1",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 11643, successfullySent: 11528, failedToSend: 115, delivered: 7672, clicked: 95, closed: 2051,
        lastSuccessfulSyncAt: `${safePeriod}-16T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-16T16:00:00.000Z`,
        lastSyncErrorCode: null, lastSyncErrorMessage: null, consecutiveFailures: 0,
        createdAt: `${safePeriod}-16T16:00:00.000Z`, updatedAt: `${safePeriod}-16T16:00:00.000Z`,
      },
    ],
    [
      campaigns[1]!.id,
      {
        id: "ds-2", workspaceId: "demo", campaignId: campaigns[1]!.id, providerCampaignId: "DEMO-2",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 11580, successfullySent: 11410, failedToSend: 170, delivered: 7120, clicked: 142, closed: 1840,
        lastSuccessfulSyncAt: `${safePeriod}-17T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-17T16:00:00.000Z`,
        lastSyncErrorCode: null, lastSyncErrorMessage: null, consecutiveFailures: 0,
        createdAt: `${safePeriod}-17T16:00:00.000Z`, updatedAt: `${safePeriod}-17T16:00:00.000Z`,
      },
    ],
    [
      campaigns[2]!.id,
      {
        id: "ds-3", workspaceId: "demo", campaignId: campaigns[2]!.id, providerCampaignId: "DEMO-3",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 11490, successfullySent: 11300, failedToSend: 190, delivered: 6850, clicked: 118, closed: 1620,
        lastSuccessfulSyncAt: `${safePeriod}-18T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-19T03:00:00.000Z`,
        lastSyncErrorCode: "timeout", lastSyncErrorMessage: "Timeout during last sync (cached metrics preserved).", consecutiveFailures: 1,
        createdAt: `${safePeriod}-18T16:00:00.000Z`, updatedAt: `${safePeriod}-19T03:00:00.000Z`,
      },
    ],
    [
      campaigns[3]!.id,
      {
        id: "ds-4", workspaceId: "demo", campaignId: campaigns[3]!.id, providerCampaignId: "DEMO-4",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 8420, successfullySent: 8300, failedToSend: 120, delivered: 5100, clicked: 0, closed: 1200,
        lastSuccessfulSyncAt: `${safePeriod}-19T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-19T16:00:00.000Z`,
        lastSyncErrorCode: null, lastSyncErrorMessage: null, consecutiveFailures: 0,
        createdAt: `${safePeriod}-19T16:00:00.000Z`, updatedAt: `${safePeriod}-19T16:00:00.000Z`,
      },
    ],
    [
      campaigns[4]!.id,
      {
        id: "ds-5", workspaceId: "demo", campaignId: campaigns[4]!.id, providerCampaignId: "DEMO-5",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 9100, successfullySent: 8900, failedToSend: 200, delivered: 5400, clicked: null, closed: null,
        lastSuccessfulSyncAt: `${safePeriod}-20T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-20T16:00:00.000Z`,
        lastSyncErrorCode: null, lastSyncErrorMessage: null, consecutiveFailures: 0,
        createdAt: `${safePeriod}-20T16:00:00.000Z`, updatedAt: `${safePeriod}-20T16:00:00.000Z`,
      },
    ],
    [
      campaigns[5]!.id,
      {
        id: "ds-6", workspaceId: "demo", campaignId: campaigns[5]!.id, providerCampaignId: "DEMO-6",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 10200, successfullySent: 10050, failedToSend: 150, delivered: 6900, clicked: 84, closed: 1450,
        lastSuccessfulSyncAt: `${safePeriod}-21T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-21T16:00:00.000Z`,
        lastSyncErrorCode: null, lastSyncErrorMessage: null, consecutiveFailures: 0,
        createdAt: `${safePeriod}-21T16:00:00.000Z`, updatedAt: `${safePeriod}-21T16:00:00.000Z`,
      },
    ],
    [
      campaigns[6]!.id,
      {
        id: "ds-7", workspaceId: "demo", campaignId: campaigns[6]!.id, providerCampaignId: "DEMO-7",
        connectionFingerprint: DEMO_CONN_FP, providerStatus: "Sent", normalizedProviderStatus: "sent",
        totalAttempts: 9800, successfullySent: 9650, failedToSend: 150, delivered: 6200, clicked: 77, closed: 1180,
        lastSuccessfulSyncAt: `${safePeriod}-22T16:00:00.000Z`, lastAttemptedSyncAt: `${safePeriod}-22T16:00:00.000Z`,
        lastSyncErrorCode: null, lastSyncErrorMessage: null, consecutiveFailures: 0,
        createdAt: `${safePeriod}-22T16:00:00.000Z`, updatedAt: `${safePeriod}-22T16:00:00.000Z`,
      },
    ],
  ]);

  // 3 potential duplicates + 1 explicitly linked record for Combined demo mode.
  const manualRows: ReportRow[] = [
    {
      id: "demo-manual-0001-0000-4000-8000-000000000001",
      cells: {
        name: "Year-End Promo Launch",
        sentAt: `${safePeriod}-16 11:00`,
        status: "Sent",
        attempts: "11640",
        sent: "11520",
        failed: "120",
        delivered: "7650",
        clicked: "92",
        closed: "2040",
        sourceCtr: "27.87%",
      },
    },
    {
      id: "demo-manual-0002-0000-4000-8000-000000000002",
      cells: {
        name: "Winter Maintenance Tips",
        sentAt: `${safePeriod}-17 11:00`,
        status: "Sent",
        attempts: "11580",
        sent: "11410",
        failed: "170",
        delivered: "7120",
        clicked: "140",
        closed: "1835",
        sourceCtr: "27.74%",
      },
    },
    {
      id: "demo-manual-0003-0000-4000-8000-000000000003",
      cells: {
        name: "Product Showcase Spotlight",
        sentAt: `${safePeriod}-18 11:00`,
        status: "Sent",
        attempts: "11490",
        sent: "11300",
        failed: "190",
        delivered: "6840",
        clicked: "115",
        closed: "1600",
        sourceCtr: "25.07%",
      },
    },
    {
      id: "demo-manual-0007-0000-4000-8000-000000000007",
      cells: {
        name: "Linked Record Example",
        sentAt: `${safePeriod}-22 11:00`,
        status: "Sent",
        attempts: "9800",
        sent: "9650",
        failed: "150",
        delivered: "6200",
        clicked: "77",
        closed: "1180",
        sourceCtr: "20.27%",
      },
    },
  ];

  const defaultLinks: ReportReconciliationLink[] = [
    {
      manualRowId: manualRows[3]!.id,
      campaignId: campaigns[6]!.id,
      providerCampaignId: "DEMO-7",
      action: "link_records",
    },
  ];

  return { campaigns, statsMap, manualRows, defaultLinks };
}

/**
 * Generates isolated dev-only demo AutomaticReportResponse without touching DB/APIs.
 */
export function buildDemoAutomaticReport(
  period: string,
  source: ReportSource,
  extraLinks: readonly ReportReconciliationLink[] = [],
): AutomaticReportResponse {
  const { campaigns, statsMap, manualRows, defaultLinks } = buildDemoFixtures(period);
  return buildAutomaticReportProjection({
    period,
    timezone: "Asia/Jakarta",
    source,
    campaigns,
    statsByCampaignId: statsMap,
    connectionKeyByFingerprint: new Map([[DEMO_CONN_FP, DEMO_CONN_KEY]]),
    manualRows,
    links: [...defaultLinks, ...extraLinks],
    complete: true,
    warnings: [],
  });
}
