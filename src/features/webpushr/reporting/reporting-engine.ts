import type { ReportRow } from "@/features/push-notifications/model";
import { calculateNotification } from "@/lib/calculations/push-notification-report";
import { utcIsoToLocalParts } from "../campaigns/calendar-utils";
import type { PushCampaign } from "../campaigns/model";
import {
  isValidProviderCampaignId,
  type CampaignDeliveryStatsRecord,
} from "../campaigns/status-sync-model";
import {
  type AutomaticReportResponse,
  type AutomaticReportRow,
  type DataCompleteness,
  type DuplicateCandidateRef,
  type ReportAggregationSummary,
  type ReportReconciliationLink,
  type ReportSource,
  type TimestampSource,
} from "./reporting-model";

const DEFAULT_REPORT_TIMEZONE = "Asia/Jakarta";

function normalizeTextForCandidate(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeUrlForCandidate(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    // Preserve meaningful query parameters deterministically (sorted keys).
    const sortedParams = new URLSearchParams(
      Array.from(parsed.searchParams.entries()).sort(([a], [b]) => a.localeCompare(b)),
    );
    const qs = sortedParams.toString();
    return `${parsed.origin.toLowerCase()}${parsed.pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return raw.toLowerCase();
  }
}

/**
 * Only campaigns with verified `status === "sent"` and a valid non-simulation
 * provider campaign ID are eligible for Webpushr-generated reports.
 */
export function isCampaignReportEligible(
  campaign: Pick<PushCampaign, "id" | "status" | "providerCampaignId">,
): boolean {
  if (campaign.id.startsWith("demo-campaign-")) return false;
  if (campaign.status !== "sent") return false;
  return isValidProviderCampaignId(campaign.providerCampaignId);
}

/**
 * Determines reporting period & date strictly in the reporting timezone (default Asia/Jakarta).
 * Priority:
 *   1. Trusted `deliveredAt` (actual delivery timestamp)
 *   2. Original `plannedAt` for confirmed `sent` campaigns
 * NEVER uses `firstObservedSentAt` so end-of-month campaigns do not shift into next month.
 */
export function resolveReportingTimestamp(
  campaign: Pick<PushCampaign, "plannedAt" | "deliveredAt">,
  timeZone = DEFAULT_REPORT_TIMEZONE,
): {
  reportingDate: string | null;
  reportingPeriod: string | null;
  timestampSource: TimestampSource;
  actualDeliveredAt: string | null;
} {
  const deliveredMs = campaign.deliveredAt ? Date.parse(campaign.deliveredAt) : NaN;
  if (campaign.deliveredAt && Number.isFinite(deliveredMs)) {
    const parts = utcIsoToLocalParts(campaign.deliveredAt, timeZone);
    return {
      reportingDate: parts.date || null,
      reportingPeriod: parts.date ? parts.date.slice(0, 7) : null,
      timestampSource: "delivered_at",
      actualDeliveredAt: campaign.deliveredAt,
    };
  }

  const plannedMs = Date.parse(campaign.plannedAt);
  if (Number.isFinite(plannedMs)) {
    const parts = utcIsoToLocalParts(campaign.plannedAt, timeZone);
    return {
      reportingDate: parts.date || null,
      reportingPeriod: parts.date ? parts.date.slice(0, 7) : null,
      timestampSource: "planned_at",
      actualDeliveredAt: null,
    };
  }

  return {
    reportingDate: null,
    reportingPeriod: null,
    timestampSource: "planned_at",
    actualDeliveredAt: null,
  };
}

function classifyCompleteness(
  metrics: readonly (number | null)[],
): DataCompleteness {
  const present = metrics.filter((m) => m !== null).length;
  if (present === 0) return "missing";
  if (present === metrics.length) return "complete";
  return "partial";
}

function computeNotificationCtrPct(
  delivered: number | null,
  clicked: number | null,
): number | null {
  if (
    delivered === null ||
    clicked === null ||
    !Number.isFinite(delivered) ||
    !Number.isFinite(clicked) ||
    delivered <= 0 ||
    clicked < 0
  ) {
    return null;
  }
  return (clicked / delivered) * 100;
}

function computeWorkbookCtrRatio(
  delivered: number | null,
  clicked: number | null,
  closed: number | null,
): number | null {
  if (
    delivered === null ||
    clicked === null ||
    closed === null ||
    !Number.isFinite(delivered) ||
    !Number.isFinite(clicked) ||
    !Number.isFinite(closed) ||
    delivered <= 0 ||
    clicked < 0 ||
    closed < 0
  ) {
    return null;
  }
  return (clicked + closed) / delivered;
}

/**
 * Pure mapping from a confirmed-Sent Webpushr campaign + cached delivery snapshot
 * into a normalized read-only reporting row. Never coerces missing metrics to 0.
 */
export function mapWebpushrCampaignToReportRow(
  campaign: PushCampaign,
  stats: CampaignDeliveryStatsRecord | null,
  opts: {
    timeZone?: string;
    providerConnectionKey?: string | null;
  } = {},
): AutomaticReportRow {
  const timeZone = opts.timeZone ?? DEFAULT_REPORT_TIMEZONE;
  const ts = resolveReportingTimestamp(campaign, timeZone);

  const totalAttempts = stats?.totalAttempts ?? null;
  const successfullySent = stats?.successfullySent ?? null;
  const failedToSend = stats?.failedToSend ?? null;
  const delivered = stats?.delivered ?? null;
  const clicked = stats?.clicked ?? null;
  const closed = stats?.closed ?? null;

  const dataCompleteness = classifyCompleteness([
    totalAttempts,
    successfullySent,
    failedToSend,
    delivered,
    clicked,
    closed,
  ]);

  return {
    rowId: `webpushr:${campaign.id}`,
    source: "webpushr",
    campaignId: campaign.id,
    providerCampaignId: campaign.providerCampaignId ?? null,
    providerConnectionKey: opts.providerConnectionKey ?? null,
    campaignName: campaign.campaignName,
    notificationTitle: campaign.notificationTitle ?? "",
    notificationMessage: campaign.notificationMessage ?? null,
    targetUrl: campaign.targetUrl ?? null,
    reportingDate: ts.reportingDate,
    reportingPeriod: ts.reportingPeriod,
    plannedAt: campaign.plannedAt,
    actualDeliveredAt: ts.actualDeliveredAt,
    timestampSource: ts.timestampSource,
    totalAttempts,
    successfullySent,
    failedToSend,
    delivered,
    clicked,
    closed,
    notificationCtr: computeNotificationCtrPct(delivered, clicked),
    workbookCtr: computeWorkbookCtrRatio(delivered, clicked, closed),
    lastSuccessfulSyncAt: stats?.lastSuccessfulSyncAt ?? null,
    dataCompleteness,
    isStale: Boolean(stats?.lastSyncErrorCode),
    isReadOnly: true,
    dedupeStatus: "unique",
    duplicateCandidates: [],
    imageRetentionRemovedAt: campaign.imageRetentionRemovedAt ?? null,
  };
}

/**
 * Pure adapter from an existing manual Push Notification ReportRow into the shared shape.
 * Preserves existing parse/derivation logic via `calculateNotification()`.
 */
export function mapManualReportRow(
  row: ReportRow,
  timeZone = DEFAULT_REPORT_TIMEZONE,
): AutomaticReportRow {
  const calc = calculateNotification(row);
  const { attempts, sent, failed, delivered, clicked, closed } = calc.counts;
  const name = (row.cells.name ?? "").trim();

  let reportingDate: string | null = null;
  let reportingPeriod: string | null = null;
  let actualDeliveredAt: string | null = null;
  if (calc.sentAt) {
    const display = calc.sentAt.display;
    const dateMatch = display.match(/^(\d{4}-\d{2}-\d{2})/);
    const isoCandidate = display.includes("T") ? display : display.replace(" ", "T");
    const hasOffset = /[zZ]|[+-]\d{2}:?\d{2}$/.test(isoCandidate);
    if (hasOffset && Number.isFinite(Date.parse(isoCandidate))) {
      const parts = utcIsoToLocalParts(isoCandidate, timeZone);
      reportingDate = parts.date || null;
      reportingPeriod = parts.date ? parts.date.slice(0, 7) : calc.sentAt.period;
      actualDeliveredAt = new Date(Date.parse(isoCandidate)).toISOString();
    } else {
      reportingDate = dateMatch?.[1] ?? null;
      reportingPeriod = calc.sentAt.period;
      actualDeliveredAt = display;
    }
  }

  return {
    rowId: `manual:${row.id}`,
    source: "manual",
    campaignId: null,
    providerCampaignId: null,
    providerConnectionKey: null,
    campaignName: name,
    notificationTitle: name,
    notificationMessage: null,
    targetUrl: null,
    reportingDate,
    reportingPeriod,
    plannedAt: null,
    actualDeliveredAt,
    timestampSource: "manual_entry",
    totalAttempts: attempts,
    successfullySent: sent,
    failedToSend: failed,
    delivered,
    clicked,
    closed,
    notificationCtr: computeNotificationCtrPct(delivered, clicked),
    workbookCtr: computeWorkbookCtrRatio(delivered, clicked, closed),
    lastSuccessfulSyncAt: null,
    dataCompleteness: classifyCompleteness([
      attempts,
      sent,
      failed,
      delivered,
      clicked,
      closed,
    ]),
    isStale: false,
    isReadOnly: false,
    dedupeStatus: "unique",
    duplicateCandidates: [],
  };
}

/**
 * Deterministic deduplication & potential-duplicate candidate detection (no AI, no silent merge).
 * Strong identity requires `(providerConnectionKey, providerCampaignId)` or an explicit operator link.
 * Two different websites sharing the same numeric providerCampaignId are NEVER merged.
 */
export function reconcileCombinedReportRows(
  manualRows: readonly AutomaticReportRow[],
  webpushrRows: readonly AutomaticReportRow[],
  links: readonly ReportReconciliationLink[] = [],
): {
  rows: AutomaticReportRow[];
  linkedDuplicates: number;
  needsReviewDuplicates: number;
} {
  // 1. Deduplicate Webpushr rows by strong identity (connection scope + providerCampaignId).
  const seenStrongKeys = new Set<string>();
  const dedupedWp: AutomaticReportRow[] = [];
  let linkedDuplicates = 0;

  for (const wp of webpushrRows) {
    if (wp.providerConnectionKey && wp.providerCampaignId) {
      const strongKey = `${wp.providerConnectionKey}::${wp.providerCampaignId}`;
      if (seenStrongKeys.has(strongKey)) {
        linkedDuplicates += 1;
        continue;
      }
      seenStrongKeys.add(strongKey);
    }
    dedupedWp.push({ ...wp, duplicateCandidates: [] });
  }

  const linkByManualRowId = new Map(links.map((l) => [`manual:${l.manualRowId}`, l]));
  const linkByCampaignId = new Map(links.map((l) => [`webpushr:${l.campaignId}`, l]));

  const keptManual: AutomaticReportRow[] = [];
  const finalWp: AutomaticReportRow[] = [];
  const handledWpIds = new Set<string>();
  const resolvedPairKeys = new Set<string>();

  // 2. Apply explicit reconciliation links (preserving original manual rows in storage).
  for (const m of manualRows) {
    const link = linkByManualRowId.get(m.rowId);
    if (!link) {
      keptManual.push({ ...m, duplicateCandidates: [] });
      continue;
    }
    const matchedWp = dedupedWp.find((wp) => wp.campaignId === link.campaignId);
    if (!matchedWp) {
      keptManual.push({ ...m, duplicateCandidates: [] });
      continue;
    }
    handledWpIds.add(matchedWp.rowId);
    resolvedPairKeys.add(`${m.rowId}::${matchedWp.rowId}`);
    linkedDuplicates += 1;
    if (link.action === "use_manual") {
      keptManual.push({
        ...m,
        dedupeStatus: "conflict_resolved",
        duplicateCandidates: [],
        reconciliationAction: link.action,
        reconciliationManualRowId: link.manualRowId,
        reconciliationCampaignId: link.campaignId,
      });
    } else if (link.action === "keep_both") {
      keptManual.push({
        ...m,
        dedupeStatus: "conflict_resolved",
        duplicateCandidates: [],
        reconciliationAction: link.action,
        reconciliationManualRowId: link.manualRowId,
        reconciliationCampaignId: link.campaignId,
      });
      finalWp.push({
        ...matchedWp,
        dedupeStatus: "conflict_resolved",
        duplicateCandidates: [],
        reconciliationAction: link.action,
        reconciliationManualRowId: link.manualRowId,
        reconciliationCampaignId: link.campaignId,
      });
      linkedDuplicates -= 1;
    } else {
      // Default for "use_webpushr" or "link_records": count once using cached provider metrics.
      finalWp.push({
        ...matchedWp,
        dedupeStatus: "linked",
        duplicateCandidates: [],
        reconciliationAction: link.action,
        reconciliationManualRowId: link.manualRowId,
        reconciliationCampaignId: link.campaignId,
      });
    }
  }

  for (const wp of dedupedWp) {
    if (handledWpIds.has(wp.rowId)) continue;
    if (linkByCampaignId.has(wp.rowId)) continue;
    finalWp.push(wp);
  }

  // 3. Deterministic potential duplicate candidate detection between remaining manual & webpushr rows.
  let needsReviewDuplicates = 0;
  for (const m of keptManual) {
    const mDate = m.reportingDate;
    const mTitle = normalizeTextForCandidate(m.notificationTitle || m.campaignName);
    const mUrl = normalizeUrlForCandidate(m.targetUrl);
    const mMsg = normalizeTextForCandidate(m.notificationMessage);

    for (const wp of finalWp) {
      if (resolvedPairKeys.has(`${m.rowId}::${wp.rowId}`)) continue;
      const wpDate = wp.reportingDate;
      const wpTitle = normalizeTextForCandidate(wp.notificationTitle || wp.campaignName);
      const wpUrl = normalizeUrlForCandidate(wp.targetUrl);
      const wpMsg = normalizeTextForCandidate(wp.notificationMessage);

      const reasons: string[] = [];
      if (mDate && wpDate && mDate === wpDate) reasons.push("same_reporting_date");
      if (mTitle && wpTitle && mTitle === wpTitle) reasons.push("same_normalized_title");
      if (mUrl && wpUrl && mUrl === wpUrl) reasons.push("same_destination_url");
      if (mMsg && wpMsg && mMsg === wpMsg) reasons.push("same_message");

      // Require >= 2 matching signals (or exact same date + title) to avoid noisy false positives.
      if (reasons.length >= 2) {
        const refM: DuplicateCandidateRef = {
          otherRowId: wp.rowId,
          otherSource: "webpushr",
          reasons,
        };
        const refWp: DuplicateCandidateRef = {
          otherRowId: m.rowId,
          otherSource: "manual",
          reasons,
        };
        m.duplicateCandidates.push(refM);
        wp.duplicateCandidates.push(refWp);
        m.dedupeStatus = "needs_review";
        wp.dedupeStatus = "needs_review";
      }
    }
  }

  const combined = [...finalWp, ...keptManual];
  needsReviewDuplicates = combined.filter((r) => r.dedupeStatus === "needs_review").length;

  return {
    rows: sortReportRowsDeterministically(combined),
    linkedDuplicates,
    needsReviewDuplicates,
  };
}

function sortReportRowsDeterministically(
  rows: readonly AutomaticReportRow[],
): AutomaticReportRow[] {
  return [...rows].sort((a, b) => {
    const aDate = a.reportingDate ?? "";
    const bDate = b.reportingDate ?? "";
    if (aDate !== bDate) return aDate.localeCompare(bDate);
    return a.rowId.localeCompare(b.rowId);
  });
}

export function aggregateReportRows(
  rows: readonly AutomaticReportRow[],
  meta: { linkedDuplicates?: number; needsReviewDuplicates?: number } = {},
): ReportAggregationSummary {
  const coverage = {
    totalAttempts: 0,
    successfullySent: 0,
    failedToSend: 0,
    delivered: 0,
    clicked: 0,
    closed: 0,
    deliveryCtrPairs: 0,
    workbookCtrRows: 0,
  };
  let attemptsSum = 0;
  let sentSum = 0;
  let failedSum = 0;
  let deliveredSum = 0;
  let clickedSum = 0;
  let closedSum = 0;

  let deliveryCtrDelivered = 0;
  let deliveryCtrClicked = 0;
  let workbookCtrDelivered = 0;
  let workbookCtrNumerator = 0;

  let completeRows = 0;
  let partialRows = 0;
  let missingMetricRows = 0;
  let staleRows = 0;
  let eligibleSentRows = 0;

  for (const r of rows) {
    if (r.source === "webpushr") eligibleSentRows += 1;
    if (r.dataCompleteness === "complete") completeRows += 1;
    else if (r.dataCompleteness === "partial") partialRows += 1;
    else missingMetricRows += 1;
    if (r.isStale) staleRows += 1;

    if (r.totalAttempts !== null) {
      attemptsSum += r.totalAttempts;
      coverage.totalAttempts += 1;
    }
    if (r.successfullySent !== null) {
      sentSum += r.successfullySent;
      coverage.successfullySent += 1;
    }
    if (r.failedToSend !== null) {
      failedSum += r.failedToSend;
      coverage.failedToSend += 1;
    }
    if (r.delivered !== null) {
      deliveredSum += r.delivered;
      coverage.delivered += 1;
    }
    if (r.clicked !== null) {
      clickedSum += r.clicked;
      coverage.clicked += 1;
    }
    if (r.closed !== null) {
      closedSum += r.closed;
      coverage.closed += 1;
    }

    if (r.delivered !== null && r.delivered > 0 && r.clicked !== null) {
      deliveryCtrDelivered += r.delivered;
      deliveryCtrClicked += r.clicked;
      coverage.deliveryCtrPairs += 1;
    }
    if (
      r.delivered !== null &&
      r.delivered > 0 &&
      r.clicked !== null &&
      r.closed !== null
    ) {
      workbookCtrDelivered += r.delivered;
      workbookCtrNumerator += r.clicked + r.closed;
      coverage.workbookCtrRows += 1;
    }
  }

  const needsReviewDuplicates =
    meta.needsReviewDuplicates ??
    rows.filter((r) => r.dedupeStatus === "needs_review").length;

  return {
    totalRows: rows.length,
    eligibleSentRows,
    completeRows,
    partialRows,
    missingMetricRows,
    staleRows,
    linkedDuplicates: meta.linkedDuplicates ?? 0,
    needsReviewDuplicates,
    hasUnresolvedDuplicates: needsReviewDuplicates > 0,
    totals: {
      totalAttempts: coverage.totalAttempts > 0 ? attemptsSum : null,
      successfullySent: coverage.successfullySent > 0 ? sentSum : null,
      failedToSend: coverage.failedToSend > 0 ? failedSum : null,
      delivered: coverage.delivered > 0 ? deliveredSum : null,
      clicked: coverage.clicked > 0 ? clickedSum : null,
      closed: coverage.closed > 0 ? closedSum : null,
    },
    coverage,
    deliveryCtr:
      deliveryCtrDelivered > 0
        ? (deliveryCtrClicked / deliveryCtrDelivered) * 100
        : null,
    workbookCtr:
      workbookCtrDelivered > 0
        ? workbookCtrNumerator / workbookCtrDelivered
        : null,
  };
}

/**
 * Adapts a normalized AutomaticReportRow to the existing Push Notification ReportRow schema
 * so Summary, Grid, Top/Bottom 3, Copy Summary, and PNG Export work seamlessly.
 * Missing metrics stay "" (never "0") so unmeasured campaigns are never ranked worst.
 */
export function toLegacyReportRow(row: AutomaticReportRow): ReportRow {
  const numStr = (v: number | null) => (v === null ? "" : String(Math.trunc(v)));
  return {
    id: row.rowId,
    cells: {
      name: row.notificationTitle || row.campaignName,
      sentAt: row.actualDeliveredAt ?? row.plannedAt ?? row.reportingDate ?? "",
      status: row.source === "webpushr" ? "Sent" : "",
      attempts: numStr(row.totalAttempts),
      sent: numStr(row.successfullySent),
      failed: numStr(row.failedToSend),
      delivered: numStr(row.delivered),
      clicked: numStr(row.clicked),
      closed: numStr(row.closed),
      sourceCtr:
        row.workbookCtr !== null ? `${(row.workbookCtr * 100).toFixed(4)}%` : "",
    },
  };
}

/**
 * Top-level pure report projection builder supporting `manual`, `webpushr`, and `combined`.
 */
export function buildAutomaticReportProjection(input: {
  period: string;
  timezone?: string;
  source: ReportSource;
  campaigns?: readonly PushCampaign[];
  statsByCampaignId?: ReadonlyMap<string, CampaignDeliveryStatsRecord>;
  connectionKeyByFingerprint?: ReadonlyMap<string, string>;
  manualRows?: readonly ReportRow[];
  links?: readonly ReportReconciliationLink[];
  complete?: boolean;
  warnings?: readonly string[];
  pagesLoaded?: number;
}): AutomaticReportResponse {
  const timezone = input.timezone ?? DEFAULT_REPORT_TIMEZONE;
  const warnings = [...(input.warnings ?? [])];

  const mappedManual = (input.manualRows ?? []).map((r) =>
    mapManualReportRow(r, timezone),
  );

  const mappedWebpushr: AutomaticReportRow[] = [];
  for (const campaign of input.campaigns ?? []) {
    if (!isCampaignReportEligible(campaign)) continue;
    const ts = resolveReportingTimestamp(campaign, timezone);
    // Strict period filtering using actual deliveredAt ?? original plannedAt (never firstObservedSentAt).
    if (ts.reportingPeriod !== input.period) continue;
    const stats = input.statsByCampaignId?.get(campaign.id) ?? null;
    const rawConnFp = stats?.connectionFingerprint ?? null;
    const opaqueKey = rawConnFp
      ? (input.connectionKeyByFingerprint?.get(rawConnFp) ?? null)
      : null;
    mappedWebpushr.push(
      mapWebpushrCampaignToReportRow(campaign, stats, {
        timeZone: timezone,
        providerConnectionKey: opaqueKey,
      }),
    );
  }

  let finalRows: AutomaticReportRow[];
  let linkedDuplicates = 0;
  let needsReviewDuplicates = 0;

  if (input.source === "manual") {
    finalRows = sortReportRowsDeterministically(mappedManual);
  } else if (input.source === "webpushr") {
    // Deduplicate strong identities within Webpushr-only view too.
    const reconciled = reconcileCombinedReportRows([], mappedWebpushr);
    finalRows = reconciled.rows;
    linkedDuplicates = reconciled.linkedDuplicates;
  } else {
    const reconciled = reconcileCombinedReportRows(
      mappedManual,
      mappedWebpushr,
      input.links,
    );
    finalRows = reconciled.rows;
    linkedDuplicates = reconciled.linkedDuplicates;
    needsReviewDuplicates = reconciled.needsReviewDuplicates;
    if (needsReviewDuplicates > 0) {
      warnings.push(
        `${needsReviewDuplicates} row(s) flagged as potential duplicates (needs_review). Combined totals are provisional until reconciled.`,
      );
    }
  }

  const summary = aggregateReportRows(finalRows, {
    linkedDuplicates,
    needsReviewDuplicates,
  });

  return {
    period: input.period,
    timezone,
    source: input.source,
    complete: input.complete ?? true,
    warnings,
    rows: finalRows,
    summary,
    legacyRows: finalRows.map(toLegacyReportRow),
    pagination: {
      pagesLoaded: input.pagesLoaded ?? 1,
      totalRows: finalRows.length,
    },
  };
}
