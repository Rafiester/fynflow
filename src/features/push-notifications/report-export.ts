import type { RankedNotification } from "@/lib/calculations/push-notification-report";
import { tsvCell } from "./paste";
import { formatCount } from "./ranking-visual-data";

export type ExportVisualKind =
  | "overview"
  | "top-3"
  | "bottom-3"
  | "highlights"
  | "full-report";

export interface ReportExportSnapshot {
  period: string;
  source: "manual" | "webpushr" | "combined";
  sourceLabel: string;
  websiteContext?: string | null;
  notifications: number;
  deliveredLabel: string;
  clickedLabel: string;
  deliveryCtrLabel: string;
  workbookCtrLabel: string;
  partialNotes: string[];
  staleCount: number;
  isDemo: boolean;
  complete: boolean;
  hasUnresolvedDuplicates: boolean;
  top: RankedNotification[];
  bottom: RankedNotification[];
  spreadsheetLines: (string | number | bigint)[][];
}

const MONTH_YEAR_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatPeriodLabel(period: string): string {
  const match = period.match(/^(\d{4})-(\d{2})$/);
  if (!match) return period;
  const date = new Date(`${period}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? period : MONTH_YEAR_FORMAT.format(date);
}

/**
 * Formats YYYY-MM-DD (or ISO prefix) as "16 Dec 2026".
 * Returns "—" when missing or invalid.
 */
export function formatShortDateLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return value;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : SHORT_DATE_FORMAT.format(date);
}

/**
 * Formats signed numeric delta (webpushr - manual), e.g. "+22", "-5", "0".
 * Returns null if either side is missing or non-finite.
 */
export function formatSignedCountDelta(
  manualVal: number | null,
  webpushrVal: number | null,
): string | null {
  if (
    manualVal === null ||
    webpushrVal === null ||
    !Number.isFinite(manualVal) ||
    !Number.isFinite(webpushrVal)
  ) {
    return null;
  }
  const diff = Math.trunc(webpushrVal) - Math.trunc(manualVal);
  if (diff === 0) return "0";
  return `${diff > 0 ? "+" : "-"}${formatCount.format(Math.abs(diff))}`;
}

/**
 * Formats signed percentage-point delta (webpushrPct - manualPct), e.g. "+0.12 pp", "-0.35 pp".
 * Both inputs are percentage values on the 0–100 scale. Returns null if either side is missing.
 */
export function formatSignedPpDelta(
  manualPct: number | null,
  webpushrPct: number | null,
): string | null {
  if (
    manualPct === null ||
    webpushrPct === null ||
    !Number.isFinite(manualPct) ||
    !Number.isFinite(webpushrPct)
  ) {
    return null;
  }
  const diff = webpushrPct - manualPct;
  if (Math.abs(diff) < 0.005) return "0.00 pp";
  return `${diff > 0 ? "+" : "-"}${Math.abs(diff).toFixed(2)} pp`;
}

export function getExportVisualFilename(
  period: string,
  kind: ExportVisualKind,
): string {
  const safePeriod = /^\d{4}-\d{2}$/.test(period) ? period : "report";
  return `push-notification-${safePeriod}-${kind}.png`;
}

export function getExportBlockReason(
  snapshot: Pick<ReportExportSnapshot, "complete" | "hasUnresolvedDuplicates">,
): string | null {
  if (!snapshot.complete) {
    return "Dataset is incomplete. Refresh or resolve load errors before exporting final reports.";
  }
  if (snapshot.hasUnresolvedDuplicates) {
    return "Unresolved potential duplicates remain. Reconcile them before exporting final reports.";
  }
  return null;
}

export function buildDisclosureLines(
  snapshot: Pick<ReportExportSnapshot, "isDemo" | "partialNotes" | "staleCount">,
  opts?: { includeDemoText?: boolean },
): string[] {
  const notes: string[] = [];
  if (snapshot.isDemo && (opts?.includeDemoText ?? true)) {
    notes.push("DEMO DATA — Values shown are synthetic preview fixtures.");
  }
  if (snapshot.partialNotes.length > 0) {
    notes.push(`Coverage: ${snapshot.partialNotes.join(" · ")}.`);
  }
  if (snapshot.staleCount > 0) {
    notes.push(
      `Showing previously synced data for ${snapshot.staleCount} ${snapshot.staleCount === 1 ? "notification" : "notifications"}.`,
    );
  }
  return notes;
}

export function buildMonthlySummaryText(snapshot: ReportExportSnapshot): string {
  const lines: string[] = [
    "Push Notification Performance",
    formatPeriodLabel(snapshot.period),
    "",
    `Total Notifications: ${formatCount.format(snapshot.notifications)}`,
    `Total Delivered: ${snapshot.deliveredLabel}`,
    `Total Clicked: ${snapshot.clickedLabel}`,
    `Delivery CTR: ${snapshot.deliveryCtrLabel}`,
    `Workbook CTR: ${snapshot.workbookCtrLabel}`,
    "",
    "Top Performing Notifications",
    ...(snapshot.top.length > 0
      ? snapshot.top.map(
          (item, i) =>
            `${i + 1}. ${item.name} — ${formatCount.format(item.clicked)} ${item.clicked === 1 ? "click" : "clicks"}`,
        )
      : ["—"]),
    "",
    "Lowest Performing Notifications",
    ...(snapshot.bottom.length > 0
      ? snapshot.bottom.map(
          (item, i) =>
            `${i + 1}. ${item.name} — ${formatCount.format(item.clicked)} ${item.clicked === 1 ? "click" : "clicks"}`,
        )
      : ["—"]),
  ];

  const disclosures = buildDisclosureLines(snapshot);
  if (disclosures.length > 0) {
    lines.push("", ...disclosures);
  }
  return lines.join("\n");
}

export function buildHighlightsSummaryText(snapshot: ReportExportSnapshot): string {
  const lines: string[] = [
    "Push Notification Highlights",
    formatPeriodLabel(snapshot.period),
    "",
    "Top Performing Notifications",
    ...(snapshot.top.length > 0
      ? snapshot.top.map(
          (item, i) =>
            `${i + 1}. ${item.name} — ${formatCount.format(item.clicked)} ${item.clicked === 1 ? "click" : "clicks"}`,
        )
      : ["—"]),
    "",
    "Lowest Performing Notifications",
    ...(snapshot.bottom.length > 0
      ? snapshot.bottom.map(
          (item, i) =>
            `${i + 1}. ${item.name} — ${formatCount.format(item.clicked)} ${item.clicked === 1 ? "click" : "clicks"}`,
        )
      : ["—"]),
  ];
  const disclosures = buildDisclosureLines(snapshot);
  if (disclosures.length > 0) {
    lines.push("", ...disclosures);
  }
  return lines.join("\n");
}

export function buildSpreadsheetSummaryTsv(snapshot: ReportExportSnapshot): string {
  return snapshot.spreadsheetLines
    .map((line) => line.map(tsvCell).join("\t"))
    .join("\n");
}
