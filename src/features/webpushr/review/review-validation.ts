import { localDateTimeToUtcIso } from "../campaigns/calendar-utils";
import {
  PROVIDER_MESSAGE_MAX,
  PROVIDER_TITLE_MAX,
  PROVIDER_URL_MAX,
  SUZUKI_EDITORIAL_MESSAGE_MAX,
  SUZUKI_EDITORIAL_TITLE_MAX,
} from "../import/import-model";
import {
  imageRefEquals,
  type ComputedRowValidation,
  type ReviewEditableValues,
  type ReviewRow,
  type ReviewSummary,
  type ReviewValidationIssue,
  type ReviewValidationStatus,
} from "./review-model";

const DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidCalendarDate(val: string): boolean {
  if (!DATE_REGEX.test(val)) return false;
  const [y, m, d] = val.split("-").map(Number);
  if (!y || !m || !d) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

export function isValidTime24(val: string): boolean {
  return TIME_REGEX.test(val);
}

export function isValidHttpUrl(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function getModifiedFields(row: ReviewRow): (keyof ReviewEditableValues)[] {
  const changed: (keyof ReviewEditableValues)[] = [];
  const a = row.original;
  const b = row.values;
  if (a.plannedDate !== b.plannedDate) changed.push("plannedDate");
  if (a.plannedTime !== b.plannedTime) changed.push("plannedTime");
  if (a.timezone !== b.timezone) changed.push("timezone");
  if (a.campaignName !== b.campaignName) changed.push("campaignName");
  if (a.notificationTitle !== b.notificationTitle) changed.push("notificationTitle");
  if (a.notificationMessage !== b.notificationMessage) changed.push("notificationMessage");
  if (a.targetUrl !== b.targetUrl) changed.push("targetUrl");
  if (a.remarks !== b.remarks) changed.push("remarks");
  if (!imageRefEquals(a.image, b.image)) changed.push("image");
  if (a.excluded !== b.excluded) changed.push("excluded");
  return changed;
}

function dupSignature(row: ReviewRow): string | null {
  const d = row.values.plannedDate.trim();
  const t = row.values.plannedTime.trim();
  const title = row.values.notificationTitle.trim().toLowerCase();
  const url = row.values.targetUrl.trim().toLowerCase();
  if (!d || !title || !url) return null;
  return `${d}|${t}|${title}|${url}`;
}

export function computeAllRowValidations(
  rows: readonly ReviewRow[],
  opts: { nowMs?: number } = {},
): {
  byRowId: Map<string, ComputedRowValidation>;
  summary: ReviewSummary;
} {
  const nowMs = opts.nowMs ?? Date.now();
  // Build in-grid duplicate counts for non-excluded rows.
  const sigCounts = new Map<string, number>();
  for (const row of rows) {
    if (row.values.excluded) continue;
    const sig = dupSignature(row);
    if (sig) sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1);
  }

  const byRowId = new Map<string, ComputedRowValidation>();
  const summary: ReviewSummary = {
    total: rows.length,
    ready: 0,
    warning: 0,
    needsReview: 0,
    blocked: 0,
    duplicate: 0,
    missingImage: 0,
    modified: 0,
    modifiedAfterApproval: 0,
    excluded: 0,
  };

  for (const row of rows) {
    const v = row.values;
    const issues: ReviewValidationIssue[] = [];
    const modifiedFields = getModifiedFields(row);
    const modified = modifiedFields.length > 0;

    // Substantive edits after approval (preserves original sourceApprovalStatus!)
    const substantiveChanged =
      v.notificationTitle !== row.original.notificationTitle ||
      v.notificationMessage !== row.original.notificationMessage ||
      v.targetUrl !== row.original.targetUrl ||
      (row.original.image.kind !== "none" && !imageRefEquals(row.original.image, v.image));

    const modifiedAfterApproval =
      row.sourceApprovalStatus === "approved" && substantiveChanged;

    // Auto-match potentially stale when copy changed on an automatic match (not manual!)
    const textChanged =
      v.notificationTitle !== row.original.notificationTitle ||
      v.notificationMessage !== row.original.notificationMessage ||
      v.targetUrl !== row.original.targetUrl;
    const isAutoMatch =
      v.image.kind !== "none" &&
      (v.image.matchStatus === "matched" || v.image.matchStatus === "needs_review");
    const imageMatchPotentiallyStale = isAutoMatch && textChanged;

    if (row.sourceWarnings?.length) {
      for (const w of row.sourceWarnings) {
        issues.push({
          code: "source_warning",
          category: "import",
          severity: "needs_review",
          message: w,
        });
      }
    }

    // Required draft / date / time validation
    let blocked = false;
    if (!isValidCalendarDate(v.plannedDate)) {
      blocked = true;
      issues.push({
        code: "invalid_date",
        category: "draft",
        severity: "blocked",
        message: "Planned date must be a valid YYYY-MM-DD calendar date.",
      });
    }
    if (!isValidTime24(v.plannedTime)) {
      blocked = true;
      issues.push({
        code: "invalid_time",
        category: "draft",
        severity: "blocked",
        message: "Delivery time must use 24-hour HH:MM format.",
      });
    }

    let isPastDate = false;
    if (isValidCalendarDate(v.plannedDate) && isValidTime24(v.plannedTime)) {
      try {
        const utcIso = localDateTimeToUtcIso(v.plannedDate, v.plannedTime, v.timezone);
        if (Date.parse(utcIso) < nowMs) {
          isPastDate = true;
          issues.push({
            code: "past_date",
            category: "scheduling",
            severity: "warning",
            message: "Planned date and time are in the past. Draft can still be imported, but cannot be scheduled until updated.",
          });
        }
      } catch {
        // Invalid timezone handled by scheduling validation.
      }
    }

    const titleTrim = v.notificationTitle.trim();
    const msgTrim = v.notificationMessage.trim();
    const urlTrim = v.targetUrl.trim();

    if (!titleTrim) {
      blocked = true;
      issues.push({
        code: "missing_title",
        category: "import",
        severity: "blocked",
        message: "Notification title is required.",
      });
    } else if (v.notificationTitle.length > PROVIDER_TITLE_MAX) {
      blocked = true;
      issues.push({
        code: "title_provider_limit",
        category: "scheduling",
        severity: "blocked",
        message: `Title exceeds provider limit (${v.notificationTitle.length}/${PROVIDER_TITLE_MAX}).`,
      });
    } else if (v.notificationTitle.length > SUZUKI_EDITORIAL_TITLE_MAX) {
      issues.push({
        code: "title_editorial_limit",
        category: "scheduling",
        severity: "warning",
        message: `Title exceeds ${SUZUKI_EDITORIAL_TITLE_MAX}-char editorial guideline (${v.notificationTitle.length}).`,
      });
    }

    if (!msgTrim) {
      blocked = true;
      issues.push({
        code: "missing_message",
        category: "import",
        severity: "blocked",
        message: "Notification message is required.",
      });
    } else if (v.notificationMessage.length > PROVIDER_MESSAGE_MAX) {
      blocked = true;
      issues.push({
        code: "message_provider_limit",
        category: "scheduling",
        severity: "blocked",
        message: `Message exceeds provider limit (${v.notificationMessage.length}/${PROVIDER_MESSAGE_MAX}).`,
      });
    } else if (v.notificationMessage.length > SUZUKI_EDITORIAL_MESSAGE_MAX) {
      issues.push({
        code: "message_editorial_limit",
        category: "scheduling",
        severity: "warning",
        message: `Message exceeds ${SUZUKI_EDITORIAL_MESSAGE_MAX}-char editorial guideline (${v.notificationMessage.length}).`,
      });
    }

    if (!urlTrim) {
      blocked = true;
      issues.push({
        code: "missing_url",
        category: "import",
        severity: "blocked",
        message: "Destination URL is required.",
      });
    } else if (urlTrim.length > PROVIDER_URL_MAX) {
      blocked = true;
      issues.push({
        code: "url_provider_limit",
        category: "scheduling",
        severity: "blocked",
        message: `URL exceeds provider limit (${urlTrim.length}/${PROVIDER_URL_MAX}).`,
      });
    } else if (!isValidHttpUrl(urlTrim)) {
      blocked = true;
      issues.push({
        code: "invalid_url",
        category: "draft",
        severity: "blocked",
        message: "Destination URL must be a valid HTTP or HTTPS URL.",
      });
    }

    // Approval checks (never erased by editing!)
    if (row.sourceApprovalStatus === "rejected") {
      issues.push({
        code: "approval_rejected",
        category: "approval",
        severity: "needs_review",
        message: `Source approval is Rejected${row.sourceApprovalRaw ? ` ("${row.sourceApprovalRaw}")` : ""}.`,
      });
    } else if (row.sourceApprovalStatus === "pending") {
      issues.push({
        code: "approval_pending",
        category: "approval",
        severity: "needs_review",
        message: "Source approval is still Pending.",
      });
    } else if (modifiedAfterApproval) {
      issues.push({
        code: "modified_after_approval",
        category: "approval",
        severity: "needs_review",
        message: "Substantive content changed after approval. Re-review before scheduling.",
      });
    }

    // Image checks (missing image is NOT a hard error — Webpushr supports text-only notifications)
    const missingImage = v.image.kind === "none";
    if (imageMatchPotentiallyStale) {
      issues.push({
        code: "image_match_stale",
        category: "image",
        severity: "needs_review",
        message: "Content changed after automatic image match. Confirm image is still relevant.",
      });
    } else if (v.image.kind !== "none" && v.image.matchStatus === "needs_review") {
      issues.push({
        code: "image_needs_review",
        category: "image",
        severity: "needs_review",
        message: "Suggested image needs explicit review before scheduling (confidence below auto-match threshold).",
      });
    }

    // Duplicate detection (in-grid or external)
    const sig = dupSignature(row);
    const inGridDup = Boolean(!v.excluded && sig && (sigCounts.get(sig) ?? 0) > 1);
    const isDuplicate = inGridDup || Boolean(row.externalDuplicateReason);
    if (isDuplicate) {
      issues.push({
        code: "duplicate_campaign",
        category: "import",
        severity: "duplicate",
        message:
          row.externalDuplicateReason ||
          "Another row in this review has the same date, time, title, and URL.",
      });
    }

    // Determine primary rollup status
    let status: ReviewValidationStatus = "ready";
    if (blocked) status = "blocked";
    else if (isDuplicate) status = "duplicate";
    else if (issues.some((i) => i.severity === "needs_review")) status = "needs_review";
    else if (issues.some((i) => i.severity === "warning")) status = "warning";

    const draftValid = isValidCalendarDate(v.plannedDate) && isValidTime24(v.plannedTime) && (!urlTrim || isValidHttpUrl(urlTrim));
    const importEligible = !blocked && !v.excluded;
    const schedulingReady =
      !blocked &&
      !isDuplicate &&
      !isPastDate &&
      row.sourceApprovalStatus === "approved" &&
      !modifiedAfterApproval &&
      !(v.image.kind !== "none" && v.image.matchStatus === "needs_review");

    byRowId.set(row.rowId, {
      status,
      draftValid,
      importEligible,
      schedulingReady,
      modified,
      modifiedFields,
      modifiedAfterApproval,
      imageMatchPotentiallyStale,
      missingImage,
      issues,
    });

    if (v.excluded) summary.excluded += 1;
    if (status === "ready") summary.ready += 1;
    else if (status === "warning") summary.warning += 1;
    else if (status === "needs_review") summary.needsReview += 1;
    else if (status === "blocked") summary.blocked += 1;
    else if (status === "duplicate") summary.duplicate += 1;
    if (missingImage) summary.missingImage += 1;
    if (modified) summary.modified += 1;
    if (modifiedAfterApproval) summary.modifiedAfterApproval += 1;
  }

  return { byRowId, summary };
}
