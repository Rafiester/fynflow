import { z } from "zod";
import type { ReportRow } from "@/features/push-notifications/model";

export const REPORT_SOURCES = ["manual", "webpushr", "combined"] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];

export const reportSourceSchema = z.enum(REPORT_SOURCES).default("manual");

export const TIMESTAMP_SOURCES = [
  "delivered_at",
  "planned_at",
  "manual_entry",
] as const;
export type TimestampSource = (typeof TIMESTAMP_SOURCES)[number];

export const DATA_COMPLETENESS_LEVELS = [
  "complete",
  "partial",
  "missing",
] as const;
export type DataCompleteness = (typeof DATA_COMPLETENESS_LEVELS)[number];

export const DEDUPE_STATUSES = [
  "unique",
  "linked",
  "needs_review",
  "conflict_resolved",
] as const;
export type DedupeStatus = (typeof DEDUPE_STATUSES)[number];

export const RECONCILIATION_ACTIONS = [
  "use_webpushr",
  "use_manual",
  "keep_both",
  "link_records",
] as const;
export type ReconciliationAction = (typeof RECONCILIATION_ACTIONS)[number];

/**
 * Reconciliation link model prepared for Phase 8.2 UI persistence.
 * Never silently merges records without an explicit operator link.
 */
export interface ReportReconciliationLink {
  manualRowId: string;
  campaignId: string;
  providerCampaignId: string;
  action: ReconciliationAction;
}

export interface DuplicateCandidateRef {
  otherRowId: string;
  otherSource: "manual" | "webpushr";
  reasons: string[];
}

export interface AutomaticReportRow {
  /** Stable deterministic identity (never an array index). */
  rowId: string;
  source: "manual" | "webpushr";
  campaignId: string | null;
  providerCampaignId: string | null;
  /** Opaque non-secret website/connection scope key (never exposes raw internal hash). */
  providerConnectionKey: string | null;
  campaignName: string;
  notificationTitle: string;
  notificationMessage: string | null;
  targetUrl: string | null;
  /** YYYY-MM-DD in reporting timezone (default Asia/Jakarta). */
  reportingDate: string | null;
  /** YYYY-MM in reporting timezone (default Asia/Jakarta). */
  reportingPeriod: string | null;
  plannedAt: string | null;
  actualDeliveredAt: string | null;
  timestampSource: TimestampSource;
  totalAttempts: number | null;
  successfullySent: number | null;
  failedToSend: number | null;
  delivered: number | null;
  clicked: number | null;
  closed: number | null;
  /** Ordinary Notification CTR: clicked / delivered * 100 (null if missing or denominator 0). */
  notificationCtr: number | null;
  /** Existing Workbook CTR: (clicked + closed) / delivered as ratio 0..1 (null if incomplete/0). */
  workbookCtr: number | null;
  lastSuccessfulSyncAt: string | null;
  dataCompleteness: DataCompleteness;
  isStale: boolean;
  isReadOnly: boolean;
  dedupeStatus: DedupeStatus;
  duplicateCandidates: DuplicateCandidateRef[];
  imageRetentionRemovedAt?: string | null;
  reconciliationAction?: ReconciliationAction | null;
  reconciliationManualRowId?: string | null;
  reconciliationCampaignId?: string | null;
}

export interface ReportMetricTotals {
  totalAttempts: number | null;
  successfullySent: number | null;
  failedToSend: number | null;
  delivered: number | null;
  clicked: number | null;
  closed: number | null;
}

export interface ReportMetricCoverage {
  totalAttempts: number;
  successfullySent: number;
  failedToSend: number;
  delivered: number;
  clicked: number;
  closed: number;
  deliveryCtrPairs: number;
  workbookCtrRows: number;
}

export interface ReportAggregationSummary {
  totalRows: number;
  eligibleSentRows: number;
  completeRows: number;
  partialRows: number;
  missingMetricRows: number;
  staleRows: number;
  linkedDuplicates: number;
  needsReviewDuplicates: number;
  hasUnresolvedDuplicates: boolean;
  totals: ReportMetricTotals;
  coverage: ReportMetricCoverage;
  /** Aggregate Delivery CTR: SUM(clicked) / SUM(delivered) * 100 (valid paired rows only). */
  deliveryCtr: number | null;
  /** Aggregate Workbook CTR: SUM(clicked + closed) / SUM(delivered) as ratio 0..1 (exact existing formula). */
  workbookCtr: number | null;
}

export interface AutomaticReportResponse {
  period: string;
  timezone: string;
  source: ReportSource;
  complete: boolean;
  warnings: string[];
  rows: AutomaticReportRow[];
  summary: ReportAggregationSummary;
  /** Normalized rows adapted for existing calculatePushReport(), Top/Bottom 3, Copy Summary & PNG export. */
  legacyRows: ReportRow[];
  pagination: {
    pagesLoaded: number;
    totalRows: number;
  };
}
