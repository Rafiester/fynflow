import {
  type ApprovalStatus,
  type ColumnMapping,
  type ExtractedImageReference,
  type HeaderDetectionResult,
  type ImageReferenceType,
  type ImportFieldKey,
  type RawImportRow,
  type WorksheetRecommendation,
} from "./import-model";

const MONTH_ALIASES: Record<number, string[]> = {
  1: ["january", "januari", "jan"],
  2: ["february", "februari", "feb"],
  3: ["march", "maret", "mar"],
  4: ["april", "apr"],
  5: ["may", "mei"],
  6: ["june", "juni", "jun"],
  7: ["july", "juli", "jul"],
  8: ["august", "agustus", "aug", "agu"],
  9: ["september", "sept", "sep"],
  10: ["october", "oktober", "oct", "okt"],
  11: ["november", "nov"],
  12: ["december", "desember", "dec", "des"],
};

const MONTH_NAME_TO_NUMBER = new Map<string, number>();
for (const [numStr, names] of Object.entries(MONTH_ALIASES)) {
  const num = Number(numStr);
  for (const name of names) {
    MONTH_NAME_TO_NUMBER.set(name, num);
  }
}

function normalizeHeader(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ");
}

function isNumericCountHeader(input: string): boolean {
  const trimmed = input.trim();
  return /^\d{1,4}$/.test(trimmed);
}

const FIELD_ALIASES: { field: ImportFieldKey; aliases: string[] }[] = [
  {
    field: "plannedDate",
    aliases: ["tgl push notif", "tgl push notification", "tanggal", "date", "schedule date", "planned date", "push date"],
  },
  {
    field: "notificationTitle",
    aliases: ["push notif title", "push notification title", "notification title", "title", "judul"],
  },
  {
    field: "notificationMessage",
    aliases: ["push notif desc", "push notification desc", "push notif description", "notification message", "description", "desc", "message", "body", "deskripsi"],
  },
  {
    field: "targetUrl",
    aliases: ["link to", "target url", "destination url", "destination", "url", "link"],
  },
  {
    field: "imageReference",
    aliases: ["image", "gambar", "asset", "image link", "image ref", "image reference"],
  },
  {
    field: "approvalStatus",
    aliases: ["content plan approval", "approval status", "approval", "status approval"],
  },
  {
    field: "remarks",
    aliases: ["remarks", "notes", "catatan", "note", "keterangan"],
  },
  {
    field: "plannedTime",
    aliases: ["time", "jam", "delivery time", "schedule time", "send time"],
  },
  {
    field: "campaignName",
    aliases: ["campaign name", "nama campaign", "campaign"],
  },
];

function matchHeaderToField(header: string): ImportFieldKey | null {
  const norm = normalizeHeader(header);
  if (!norm || isNumericCountHeader(norm)) return null;
  for (const def of FIELD_ALIASES) {
    if (def.aliases.includes(norm)) {
      return def.field;
    }
  }
  return null;
}

export function recommendWorksheets(
  worksheetNames: readonly string[],
  selectedPeriod: string,
): WorksheetRecommendation[] {
  const [yearStr, monthStr] = selectedPeriod.split("-");
  const targetYear = Number(yearStr);
  const targetMonth = Number(monthStr);
  const targetMonthAliases = MONTH_ALIASES[targetMonth] ?? [];

  const recs: WorksheetRecommendation[] = worksheetNames.map((name, index) => {
    const norm = name.trim().toLowerCase().replace(/\s+/g, " ");
    const isPush = /\bpush\s*(notification|notif)\b/.test(norm);
    const isEmail = /\b(email|mailjet|newsletter|edm)\b/.test(norm) && !isPush;
    const hasYear =
      Number.isFinite(targetYear) &&
      new RegExp(`\\b${targetYear}\\b`).test(norm);
    const hasMonth = targetMonthAliases.some((alias) =>
      new RegExp(`\\b${alias}\\b`).test(norm),
    );

    if (isEmail) {
      return {
        name,
        index,
        score: -100,
        reason: "Email Marketing worksheet",
        isEmailWorksheet: true,
        recommended: false,
      };
    }

    let score = 0;
    const reasons: string[] = [];
    if (isPush) {
      score += 50;
      reasons.push("Push Notification");
    }
    if (hasMonth) {
      score += 30;
      reasons.push("Matches month");
    }
    if (hasYear) {
      score += 20;
      reasons.push("Matches year");
    }

    return {
      name,
      index,
      score,
      reason: reasons.length > 0 ? reasons.join(" · ") : "Historical or other worksheet",
      isEmailWorksheet: false,
      recommended: isPush && hasMonth && (hasYear || !/\b20\d{2}\b/.test(norm)),
    };
  });

  // Sort by highest score first, preserving workbook order on ties.
  recs.sort((a, b) => b.score - a.score || a.index - b.index);
  // Guarantee only top Push match is flagged recommended if multiple match.
  const top = recs[0];
  if (top && top.score >= 80 && !top.isEmailWorksheet) {
    return recs.map((r, i) => ({
      ...r,
      recommended: i === 0 || (r.score === top.score && r.score >= 100),
    }));
  }
  return recs.map((r) => ({ ...r, recommended: false }));
}

export function detectHeaderAndMapping(
  rows: readonly RawImportRow[],
  forcedHeaderRowIndex?: number | null,
): HeaderDetectionResult {
  const maxScan = Math.min(rows.length, 20);
  let bestIndex: number | null = forcedHeaderRowIndex ?? null;
  let bestScore = 0;

  if (bestIndex === null) {
    for (let i = 0; i < maxScan; i += 1) {
      const row = rows[i];
      if (!row) continue;
      let score = 0;
      const seen = new Set<ImportFieldKey>();
      for (const cell of row.cells) {
        const matched = matchHeaderToField(cell.text);
        if (matched) {
          score += seen.has(matched) ? 0.5 : 2;
          seen.add(matched);
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
  }

  if (bestIndex === null || (forcedHeaderRowIndex === undefined && bestScore < 4)) {
    const fallbackWidth = rows.reduce((max, r) => Math.max(max, r.cells.length), 0);
    return {
      headerRowIndex: null,
      headerRowNumber: null,
      headers: Array.from({ length: fallbackWidth }, () => ""),
      mapping: {},
      confidence: "low",
      duplicateMappedFields: [],
      ignoredNumericColumns: [],
      warnings: [
        "Could not confidently detect column headers. Select the header row or map columns manually.",
      ],
    };
  }

  const headerRow = rows[bestIndex]!;
  const headers = headerRow.cells.map((c) => c.text.trim());
  const mapping: ColumnMapping = {};
  const duplicateMappedFields: ImportFieldKey[] = [];
  const ignoredNumericColumns: number[] = [];

  for (let col = 0; col < headers.length; col += 1) {
    const label = headers[col] ?? "";
    if (!label) continue;
    if (isNumericCountHeader(label)) {
      ignoredNumericColumns.push(col);
      continue;
    }
    const matched = matchHeaderToField(label);
    if (!matched) continue;
    if (mapping[matched] !== undefined) {
      if (!duplicateMappedFields.includes(matched)) {
        duplicateMappedFields.push(matched);
      }
    } else {
      mapping[matched] = col;
    }
  }

  const requiredMatched = (
    ["plannedDate", "notificationTitle", "notificationMessage", "targetUrl"] as ImportFieldKey[]
  ).filter((f) => mapping[f] !== undefined).length;

  const warnings: string[] = [];
  if (duplicateMappedFields.length > 0) {
    warnings.push(
      `Duplicate header matches found for: ${duplicateMappedFields.join(", ")}. Confirm mapping manually.`,
    );
  }
  if (requiredMatched < 4) {
    warnings.push(
      "Some required campaign fields could not be mapped automatically.",
    );
  }

  const confidence: "high" | "medium" | "low" =
    requiredMatched === 4 && duplicateMappedFields.length === 0
      ? "high"
      : requiredMatched >= 2
        ? "medium"
        : "low";

  return {
    headerRowIndex: bestIndex,
    headerRowNumber: headerRow.rowNumber,
    headers,
    mapping,
    confidence,
    duplicateMappedFields,
    ignoredNumericColumns,
    warnings,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Explicit, unambiguous date normalization returning YYYY-MM-DD (or null).
 * Supports Excel 1900/1904 serials, Date objects, ISO, EN/ID month names, DD/MM/YYYY, DD-MM-YYYY.
 */
export function parseImportDate(
  raw: string | number | Date | null | undefined,
  opts: { date1904?: boolean } = {},
): { date: string | null; ambiguous: boolean } {
  if (raw === null || raw === undefined) return { date: null, ambiguous: false };

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { date: null, ambiguous: false };
    const y = raw.getUTCFullYear();
    const m = raw.getUTCMonth() + 1;
    const d = raw.getUTCDate();
    return isValidCalendarDate(y, m, d)
      ? { date: `${y}-${pad2(m)}-${pad2(d)}`, ambiguous: false }
      : { date: null, ambiguous: false };
  }

  if (typeof raw === "number" && Number.isFinite(raw) && raw > 1 && raw < 100_000) {
    const epochMs = opts.date1904
      ? Date.UTC(1904, 0, 1)
      : Date.UTC(1899, 11, 30); // Accounts for Excel 1900 leap-year bug
    const wholeDays = Math.floor(raw);
    const dt = new Date(epochMs + wholeDays * 86_400_000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    return isValidCalendarDate(y, m, d)
      ? { date: `${y}-${pad2(m)}-${pad2(d)}`, ambiguous: false }
      : { date: null, ambiguous: false };
  }

  const text = String(raw).trim();
  if (!text) return { date: null, ambiguous: false };

  // Numeric serial passed as string
  if (/^\d{4,5}(\.\d+)?$/.test(text)) {
    return parseImportDate(Number(text), opts);
  }

  // ISO: YYYY-MM-DD (optional time suffix ignored here)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return isValidCalendarDate(y, m, d)
      ? { date: `${y}-${pad2(m)}-${pad2(d)}`, ambiguous: false }
      : { date: null, ambiguous: false };
  }

  // DD/MM/YYYY or DD-MM-YYYY (Indonesian/owner standard)
  const slashMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (isValidCalendarDate(y, second, first)) {
      return { date: `${y}-${pad2(second)}-${pad2(first)}`, ambiguous: false };
    }
    return { date: null, ambiguous: first <= 12 && second <= 12 };
  }

  // "16 December 2026" / "16 Desember 2026" / "16 Dec 2026"
  const namedMatch = /^(\d{1,2})[\s,.-]+([A-Za-z]+)[\s,.-]+(\d{4})$/.exec(text);
  if (namedMatch) {
    const d = Number(namedMatch[1]);
    const mName = namedMatch[2]!.toLowerCase();
    const y = Number(namedMatch[3]);
    const m = MONTH_NAME_TO_NUMBER.get(mName);
    if (m && isValidCalendarDate(y, m, d)) {
      return { date: `${y}-${pad2(m)}-${pad2(d)}`, ambiguous: false };
    }
  }

  return { date: null, ambiguous: false };
}

export function parseImportTime(
  raw: string | number | Date | null | undefined,
  defaultTime: string,
): { time: string; valid: boolean } {
  if (raw === null || raw === undefined) return { time: defaultTime, valid: true };
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return {
      time: `${pad2(raw.getUTCHours())}:${pad2(raw.getUTCMinutes())}`,
      valid: true,
    };
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw < 1) {
    const totalMinutes = Math.round(raw * 24 * 60);
    const hh = Math.floor(totalMinutes / 60) % 24;
    const mm = totalMinutes % 60;
    return { time: `${pad2(hh)}:${pad2(mm)}`, valid: true };
  }
  const text = String(raw).trim();
  if (!text) return { time: defaultTime, valid: true };
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?:\s*(?:wib|wita|wit|utc))?$/i.exec(text);
  if (match) {
    return { time: `${pad2(Number(match[1]))}:${match[2]}`, valid: true };
  }
  return { time: defaultTime, valid: false };
}

/**
 * Deterministic approval classifier.
 * Checks negations BEFORE positive matches so "Not Approved" is NEVER approved.
 */
export function classifyApproval(
  raw: string | null | undefined,
): { status: ApprovalStatus; raw: string | null } {
  if (raw === null || raw === undefined) {
    return { status: "missing", raw: null };
  }
  const original = raw;
  const norm = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!norm) return { status: "missing", raw: null };

  // Strict negation / rejection checks FIRST!
  if (
    /\b(not\s*approved|unapproved|disapproved|rejected|reject|declined|belum\s*approved|belum\s*disetujui|tidak\s*disetujui|ditolak|need\s*revision|revision|revisi)\b/.test(
      norm,
    )
  ) {
    return { status: "rejected", raw: original };
  }

  if (
    /\b(pending|waiting|review|in\s*review|tbd|draft|menunggu|belum)\b/.test(norm)
  ) {
    return { status: "pending", raw: original };
  }

  if (/\b(approved|approve|disetujui|acc|ok|yes|ready)\b/.test(norm)) {
    return { status: "approved", raw: original };
  }

  return { status: "unknown", raw: original };
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;
const IMAGE_FILENAME_RE = /^[^/\\:*?"<>|\r\n]+\.(?:webp|png|jpe?g|gif)$/i;

export function extractImageReference(
  raw: string | null | undefined,
): ExtractedImageReference {
  if (raw === null || raw === undefined || !raw.trim()) {
    return { raw: null, type: "missing", label: null, url: null, filename: null };
  }
  const original = raw;
  const trimmed = raw.trim();
  const urlMatch = URL_RE.exec(trimmed);

  if (urlMatch) {
    const url = urlMatch[0].replace(/[),.;]+$/, "");
    const labelPart = trimmed
      .replace(urlMatch[0], "")
      .replace(/[:\s-]+$/g, "")
      .trim();
    const label = labelPart.length > 0 ? labelPart : null;

    let type: ImageReferenceType = "unknown";
    let filename: string | null = null;
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      const pathname = parsed.pathname;
      if (host === "drive.google.com" && pathname.includes("/drive/folders/")) {
        type = "google_drive_folder";
      } else if (
        host === "drive.google.com" &&
        (pathname.includes("/file/d/") || parsed.searchParams.has("id"))
      ) {
        type = "google_drive_file";
      } else if (/\.(?:webp|png|jpe?g|gif)$/i.test(pathname)) {
        type = "direct_image_url";
        filename = pathname.split("/").pop() ?? null;
      } else {
        type = "article_url";
      }
    } catch {
      type = "unknown";
    }

    return { raw: original, type, label, url, filename };
  }

  if (IMAGE_FILENAME_RE.test(trimmed)) {
    return {
      raw: original,
      type: "filename",
      label: null,
      url: null,
      filename: trimmed,
    };
  }

  return {
    raw: original,
    type: "plain_text",
    label: trimmed,
    url: null,
    filename: null,
  };
}

/**
 * Finds gap dates (YYYY-MM-DD) between the earliest and latest valid campaign dates.
 * Informational warning only — does not require daily campaigns.
 */
export function detectMissingDates(dates: readonly string[]): string[] {
  const unique = Array.from(new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort();
  if (unique.length < 2) return [];
  const present = new Set(unique);
  const start = new Date(`${unique[0]!}T00:00:00.000Z`);
  const end = new Date(`${unique[unique.length - 1]!}T00:00:00.000Z`);
  const missing: string[] = [];
  const cursor = new Date(start.getTime() + 86_400_000);
  // Safety cap prevents unbounded loops on wildly erroneous years.
  let guard = 0;
  while (cursor < end && guard < 400) {
    const iso = `${cursor.getUTCFullYear()}-${pad2(cursor.getUTCMonth() + 1)}-${pad2(cursor.getUTCDate())}`;
    if (!present.has(iso)) missing.push(iso);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return missing;
}
