import { localDateTimeToUtcIso } from "../campaigns/calendar-utils";
import type { PushCampaign } from "../campaigns/model";
import {
  PROVIDER_MESSAGE_MAX,
  PROVIDER_TITLE_MAX,
  PROVIDER_URL_MAX,
  SUZUKI_EDITORIAL_MESSAGE_MAX,
  SUZUKI_EDITORIAL_TITLE_MAX,
  type ColumnMapping,
  type ImportPreviewSummary,
  type ImportValidationIssue,
  type ImportValidationSeverity,
  type NormalizedImportRow,
  type ParsedSpreadsheetData,
} from "./import-model";
import {
  classifyApproval,
  detectMissingDates,
  extractImageReference,
  parseImportDate,
  parseImportTime,
} from "./parsers";

function getCell(row: ParsedSpreadsheetData["rows"][number], col: number | undefined) {
  if (col === undefined || col < 0) return null;
  return row.cells[col] ?? null;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !/\s/.test(value.trim())
    );
  } catch {
    return false;
  }
}

export function buildImportPreview(opts: {
  data: ParsedSpreadsheetData;
  headerRowIndex: number | null;
  mapping: ColumnMapping;
  selectedPeriod: string;
  defaultTimezone: string;
  defaultDeliveryTime: string;
  existingCampaigns: readonly PushCampaign[];
  editorialGuidelines?: { titleMax: number; messageMax: number } | null;
  nowMs?: number;
}): { rows: NormalizedImportRow[]; summary: ImportPreviewSummary } {
  const nowMs = opts.nowMs ?? Date.now();
  const startIdx = opts.headerRowIndex === null ? 0 : opts.headerRowIndex + 1;
  const editorial = opts.editorialGuidelines ?? {
    titleMax: SUZUKI_EDITORIAL_TITLE_MAX,
    messageMax: SUZUKI_EDITORIAL_MESSAGE_MAX,
  };

  const rawRecords: NormalizedImportRow[] = [];

  for (let i = startIdx; i < opts.data.rows.length; i += 1) {
    const row = opts.data.rows[i]!;
    const dateCell = getCell(row, opts.mapping.plannedDate);
    const timeCell = getCell(row, opts.mapping.plannedTime);
    const nameCell = getCell(row, opts.mapping.campaignName);
    const titleCell = getCell(row, opts.mapping.notificationTitle);
    const msgCell = getCell(row, opts.mapping.notificationMessage);
    const urlCell = getCell(row, opts.mapping.targetUrl);
    const imgCell = getCell(row, opts.mapping.imageReference);
    const approvalCell = getCell(row, opts.mapping.approvalStatus);
    const remarksCell = getCell(row, opts.mapping.remarks);

    // Skip completely empty trailing/spacer rows.
    const hasAnyContent = [
      dateCell?.text,
      titleCell?.text,
      msgCell?.text,
      urlCell?.text,
      imgCell?.text,
      approvalCell?.text,
      remarksCell?.text,
    ].some((v) => Boolean(v?.trim()));
    if (!hasAnyContent) continue;

    // Preserve exact original copywriting (no auto rewrite, trim, or emoji stripping!).
    const notificationTitle = titleCell?.text ?? "";
    const notificationMessage = msgCell?.text ?? "";
    const targetUrl = urlCell?.text ?? "";
    const campaignNameRaw = nameCell?.text ?? "";
    const campaignName = campaignNameRaw.trim()
      ? campaignNameRaw
      : notificationTitle;

    const issues: ImportValidationIssue[] = [];
    if (
      dateCell?.formulaMissingCache ||
      titleCell?.formulaMissingCache ||
      msgCell?.formulaMissingCache ||
      urlCell?.formulaMissingCache
    ) {
      issues.push({
        code: "formula_missing_cache",
        severity: "blocked",
        message: "Formula cell has no cached value. Re-save workbook in Excel before importing.",
      });
    }

    const parsedDate = parseImportDate(dateCell?.raw ?? dateCell?.text, {
      date1904: opts.data.date1904,
    });
    const parsedTime = parseImportTime(
      timeCell?.raw ?? timeCell?.text,
      opts.defaultDeliveryTime,
    );
    const plannedDate = parsedDate.date;
    const plannedTime = parsedTime.time;

    let plannedAtUtc: string | null = null;
    if (!plannedDate) {
      issues.push({
        code: parsedDate.ambiguous ? "ambiguous_date" : "invalid_date",
        severity: "blocked",
        message: parsedDate.ambiguous
          ? "Date format is ambiguous."
          : "Missing or invalid planned date.",
      });
    } else {
      try {
        plannedAtUtc = localDateTimeToUtcIso(
          plannedDate,
          plannedTime,
          opts.defaultTimezone,
        );
        if (Date.parse(plannedAtUtc) < nowMs) {
          issues.push({
            code: "past_date",
            severity: "warning",
            message: "Planned date and time are in the past.",
          });
        }
        if (
          opts.selectedPeriod &&
          !plannedDate.startsWith(`${opts.selectedPeriod}-`)
        ) {
          issues.push({
            code: "outside_period",
            severity: "warning",
            message: `Date is outside the selected period (${opts.selectedPeriod}).`,
          });
        }
      } catch {
        issues.push({
          code: "invalid_date",
          severity: "blocked",
          message: "Could not convert planned date to workspace timezone.",
        });
      }
    }

    if (!parsedTime.valid) {
      issues.push({
        code: "invalid_time",
        severity: "warning",
        message: `Invalid time value; defaulting to ${opts.defaultDeliveryTime}.`,
      });
    }

    const titleLength = notificationTitle.length;
    const messageLength = notificationMessage.length;

    if (!notificationTitle.trim()) {
      issues.push({
        code: "missing_title",
        severity: "blocked",
        message: "Notification title is required.",
      });
    } else if (titleLength > PROVIDER_TITLE_MAX) {
      issues.push({
        code: "title_provider_limit",
        severity: "blocked",
        message: `Notification title exceeds provider limit (${titleLength}/${PROVIDER_TITLE_MAX}).`,
      });
    } else if (titleLength > editorial.titleMax) {
      issues.push({
        code: "title_editorial_limit",
        severity: "warning",
        message: `Title exceeds editorial guideline (${titleLength}/${editorial.titleMax}).`,
      });
    }

    if (!notificationMessage.trim()) {
      issues.push({
        code: "missing_message",
        severity: "blocked",
        message: "Notification message is required.",
      });
    } else if (messageLength > PROVIDER_MESSAGE_MAX) {
      issues.push({
        code: "message_provider_limit",
        severity: "blocked",
        message: `Notification message exceeds provider limit (${messageLength}/${PROVIDER_MESSAGE_MAX}).`,
      });
    } else if (messageLength > editorial.messageMax) {
      issues.push({
        code: "message_editorial_limit",
        severity: "warning",
        message: `Message exceeds editorial guideline (${messageLength}/${editorial.messageMax}).`,
      });
    }

    if (!targetUrl.trim()) {
      issues.push({
        code: "missing_url",
        severity: "blocked",
        message: "Destination URL is required.",
      });
    } else if (targetUrl.trim().length > PROVIDER_URL_MAX) {
      issues.push({
        code: "url_provider_limit",
        severity: "blocked",
        message: `Destination URL exceeds provider limit (${PROVIDER_URL_MAX} chars).`,
      });
    } else if (!isValidHttpUrl(targetUrl)) {
      issues.push({
        code: "invalid_url",
        severity: "blocked",
        message: "Destination URL must be a valid HTTP or HTTPS URL.",
      });
    }

    const approval = classifyApproval(approvalCell?.text ?? null);
    if (approval.status === "missing") {
      issues.push({
        code: "missing_approval",
        severity: "needs_review",
        message: "Approval status is missing.",
      });
    } else if (approval.status === "pending") {
      issues.push({
        code: "pending_approval",
        severity: "needs_review",
        message: "Content plan approval is still pending.",
      });
    } else if (approval.status === "rejected") {
      issues.push({
        code: "rejected_approval",
        severity: "needs_review",
        message: "Content plan is marked not approved / rejected.",
      });
    } else if (approval.status === "unknown") {
      issues.push({
        code: "unknown_approval",
        severity: "needs_review",
        message: "Approval status could not be classified automatically.",
      });
    }

    const imageReference = extractImageReference(imgCell?.text ?? null);
    if (imageReference.type === "missing") {
      issues.push({
        code: "missing_image_ref",
        severity: "warning",
        message: "No image reference provided (can be attached later).",
      });
    }

    if (row.hidden) {
      issues.push({
        code: "hidden_row",
        severity: "warning",
        message: "Hidden row in Excel worksheet (preserved for review).",
      });
    }

    rawRecords.push({
      rowKey: `row-${row.rowNumber}`,
      sourceRowNumber: row.rowNumber,
      hidden: row.hidden,
      campaignName: campaignName.slice(0, 120),
      notificationTitle,
      notificationMessage,
      targetUrl,
      plannedDate,
      plannedTime,
      plannedAtUtc,
      timezone: opts.defaultTimezone,
      approvalStatus: approval.status,
      approvalRaw: approval.raw,
      remarks: remarksCell?.text?.trim() ? remarksCell.text : null,
      imageReference,
      titleLength,
      messageLength,
      duplicateKind: "none",
      duplicateReason: null,
      severity: "ready",
      issues,
      defaultSelected: false,
    });
  }

  // Duplicate detection: exact & possible against existing FynFlow campaigns and same workbook.
  const existingExact = new Map<string, string>();
  const existingByDateTitle = new Map<string, string>();
  for (const c of opts.existingCampaigns) {
    if (c.status === "cancelled") continue;
    const t = (c.notificationTitle ?? "").trim().toLowerCase();
    const u = (c.targetUrl ?? "").trim().toLowerCase();
    const ms = Date.parse(c.plannedAt);
    if (!Number.isFinite(ms)) continue;
    const dateKey = c.plannedAt.slice(0, 10);
    if (t && u) existingExact.set(`${ms}|${t}|${u}`, c.campaignName);
    if (t) existingByDateTitle.set(`${dateKey}|${t}`, c.campaignName);
  }

  const seenExact = new Map<string, number>();
  const seenByDateTitle = new Map<string, number>();

  for (const row of rawRecords) {
    if (!row.plannedAtUtc || !row.notificationTitle.trim()) continue;
    const t = row.notificationTitle.trim().toLowerCase();
    const u = row.targetUrl.trim().toLowerCase();
    const ms = Date.parse(row.plannedAtUtc);
    const exactKey = `${ms}|${t}|${u}`;
    const possibleKey = `${row.plannedDate ?? ""}|${t}`;

    if (u && existingExact.has(exactKey)) {
      row.duplicateKind = "exact";
      row.duplicateReason = `Matches existing campaign "${existingExact.get(exactKey)}".`;
      row.issues.push({
        code: "duplicate_existing",
        severity: "duplicate",
        message: row.duplicateReason,
      });
    } else if (u && seenExact.has(exactKey)) {
      row.duplicateKind = "exact";
      row.duplicateReason = `Duplicate of row ${seenExact.get(exactKey)} in this import.`;
      row.issues.push({
        code: "duplicate_workbook",
        severity: "duplicate",
        message: row.duplicateReason,
      });
    } else if (existingByDateTitle.has(possibleKey)) {
      row.duplicateKind = "possible";
      row.duplicateReason = `Same date and title as existing campaign "${existingByDateTitle.get(possibleKey)}".`;
      row.issues.push({
        code: "possible_duplicate_existing",
        severity: "duplicate",
        message: row.duplicateReason,
      });
    } else if (seenByDateTitle.has(possibleKey)) {
      row.duplicateKind = "possible";
      row.duplicateReason = `Same date and title as row ${seenByDateTitle.get(possibleKey)} in this import.`;
      row.issues.push({
        code: "possible_duplicate_workbook",
        severity: "duplicate",
        message: row.duplicateReason,
      });
    }

    if (u && !seenExact.has(exactKey)) seenExact.set(exactKey, row.sourceRowNumber);
    if (!seenByDateTitle.has(possibleKey)) seenByDateTitle.set(possibleKey, row.sourceRowNumber);
  }

  // Compute final severity & default selection.
  let approved = 0;
  let readyToImport = 0;
  let needsReview = 0;
  let duplicates = 0;
  let hiddenRows = 0;
  let blocked = 0;

  for (const row of rawRecords) {
    if (row.approvalStatus === "approved") approved += 1;
    if (row.hidden) hiddenRows += 1;

    const hasBlocked = row.issues.some((i) => i.severity === "blocked");
    const hasDuplicate = row.issues.some((i) => i.severity === "duplicate");
    const hasNeedsReview = row.issues.some((i) => i.severity === "needs_review");
    const hasWarning = row.issues.some((i) => i.severity === "warning");

    let severity: ImportValidationSeverity = "ready";
    if (hasBlocked) severity = "blocked";
    else if (hasDuplicate) severity = "duplicate";
    else if (hasNeedsReview) severity = "needs_review";
    else if (hasWarning) severity = "warning";
    row.severity = severity;

    if (severity === "blocked") blocked += 1;
    else if (severity === "duplicate") duplicates += 1;
    else if (severity === "needs_review") needsReview += 1;
    else readyToImport += 1;

    // Default selection: ONLY Approved + non-blocked + non-duplicate!
    row.defaultSelected =
      row.approvalStatus === "approved" && !hasBlocked && !hasDuplicate;
  }

  const missingDates = detectMissingDates(
    rawRecords.map((r) => r.plannedDate).filter((d): d is string => Boolean(d)),
  );

  return {
    rows: rawRecords,
    summary: {
      totalRecords: rawRecords.length,
      approved,
      readyToImport,
      needsReview,
      duplicates,
      hiddenRows,
      missingDates,
      blocked,
    },
  };
}
