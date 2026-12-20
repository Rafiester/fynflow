import { DEFAULT_WEBPUSHR_TIMEZONE } from "@/features/webpushr/model";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function readLocalComponents(date: Date, timeZone: string) {
  const parts = getPartsFormatter(timeZone).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const rawHour = get("hour");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: get("minute"),
    second: get("second"),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Converts a wall-clock date ("YYYY-MM-DD") and time ("HH:MM") in an IANA timezone
 * into a canonical UTC ISO timestamp without external date libraries.
 */
export function localDateTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone = DEFAULT_WEBPUSHR_TIMEZONE,
): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  if (!y || !m || !d || hh === undefined || mm === undefined) {
    throw new Error("Invalid planned date or time.");
  }

  const targetAsUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  // Two-pass offset convergence handles DST transitions cleanly.
  let guessMs = targetAsUtcMs;
  for (let i = 0; i < 2; i += 1) {
    const local = readLocalComponents(new Date(guessMs), timeZone);
    const localAsUtcMs = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
      0,
    );
    const diff = targetAsUtcMs - localAsUtcMs;
    if (diff === 0) break;
    guessMs += diff;
  }
  return new Date(guessMs).toISOString();
}

/**
 * Formats a UTC ISO timestamp as local YYYY-MM-DD and HH:MM in the requested timezone.
 */
export function utcIsoToLocalParts(
  iso: string,
  timeZone = DEFAULT_WEBPUSHR_TIMEZONE,
): { date: string; time: string } {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return { date: "", time: "" };
  }
  const local = readLocalComponents(parsed, timeZone);
  return {
    date: `${local.year}-${pad2(local.month)}-${pad2(local.day)}`,
    time: `${pad2(local.hour)}:${pad2(local.minute)}`,
  };
}

export function currentDateInTimeZone(
  timeZone = DEFAULT_WEBPUSHR_TIMEZONE,
  now = new Date(),
): string {
  return utcIsoToLocalParts(now.toISOString(), timeZone).date;
}

export function currentPeriodInTimeZone(
  timeZone = DEFAULT_WEBPUSHR_TIMEZONE,
  now = new Date(),
): string {
  return currentDateInTimeZone(timeZone, now).slice(0, 7);
}

export function shiftPeriod(period: string, deltaMonths: number): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  const total = y * 12 + (m - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12 + 12) % 12 + 1;
  return `${nextYear}-${pad2(nextMonth)}`;
}

/**
 * Resolves the default planned date for the "New Campaign" button:
 * - Future viewed month -> 1st day of that month.
 * - Current (or non-future) month -> today if defaultDeliveryTime has not passed, else tomorrow.
 */
export function resolveDefaultPlannedDate(opts: {
  viewedPeriod: string;
  defaultDeliveryTime: string;
  timeZone?: string;
  now?: Date;
}): string {
  const timeZone = opts.timeZone ?? DEFAULT_WEBPUSHR_TIMEZONE;
  const now = opts.now ?? new Date();
  const todayStr = currentDateInTimeZone(timeZone, now);
  const currentPeriod = todayStr.slice(0, 7);

  if (opts.viewedPeriod > currentPeriod) {
    return `${opts.viewedPeriod}-01`;
  }

  const todayDefaultUtcMs = Date.parse(
    localDateTimeToUtcIso(todayStr, opts.defaultDeliveryTime, timeZone),
  );
  if (todayDefaultUtcMs > now.getTime()) {
    return todayStr;
  }

  const [y, m, d] = todayStr.split("-").map(Number);
  const tomorrowUtc = new Date(Date.UTC(y!, m! - 1, d! + 1));
  return `${tomorrowUtc.getUTCFullYear()}-${pad2(tomorrowUtc.getUTCMonth() + 1)}-${pad2(tomorrowUtc.getUTCDate())}`;
}

/**
 * Returns [startUtcIso, endUtcIso) covering a full YYYY-MM month in the specified IANA timezone.
 */
export function periodBoundsInTimeZone(
  period: string,
  timeZone = DEFAULT_WEBPUSHR_TIMEZONE,
): { startUtcIso: string; endUtcIso: string } {
  const nextPeriod = shiftPeriod(period, 1);
  return {
    startUtcIso: localDateTimeToUtcIso(`${period}-01`, "00:00", timeZone),
    endUtcIso: localDateTimeToUtcIso(`${nextPeriod}-01`, "00:00", timeZone),
  };
}

export function timezoneShortLabel(timeZone: string): string {
  if (timeZone === "Asia/Jakarta") return "WIB";
  if (timeZone === "Asia/Makassar") return "WITA";
  if (timeZone === "Asia/Jayapura") return "WIT";
  if (timeZone === "Asia/Singapore") return "SGT";
  if (timeZone === "UTC") return "UTC";
  return timeZone;
}

/**
 * Formats a canonical UTC ISO timestamp into Webpushr's required `send_at` string:
 *   "YYYY-MM-DD HH:MM ±HH:MM"
 * Computed purely via Intl.DateTimeFormat in the campaign's IANA timezone,
 * independent of browser or server local timezone.
 */
export function formatWebpushrSendAt(
  utcIso: string,
  timeZone = DEFAULT_WEBPUSHR_TIMEZONE,
): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid planned UTC timestamp.");
  }
  const local = readLocalComponents(date, timeZone);
  const localAsUtcMs = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    0,
    0,
  );
  const utcMinuteMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    0,
    0,
  );
  const offsetMinutes = Math.round((localAsUtcMs - utcMinuteMs) / 60_000);
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMinutes = Math.abs(offsetMinutes);
  const offH = pad2(Math.floor(absMinutes / 60));
  const offM = pad2(absMinutes % 60);
  return `${local.year}-${pad2(local.month)}-${pad2(local.day)} ${pad2(local.hour)}:${pad2(local.minute)} ${sign}${offH}:${offM}`;
}

export function formatPlannedDateLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export interface CalendarDayCell {
  date: string;
  day: number;
  inCurrentMonth: boolean;
  isWeekend: boolean;
}

/**
 * Generates a full Monday–Sunday calendar grid (5–6 rows of 7 days) for YYYY-MM.
 */
export function buildMonthCalendarGrid(period: string): CalendarDayCell[][] {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return [];
  const firstOfMonth = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  // Monday = 0, ..., Sunday = 6
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const weeks: CalendarDayCell[][] = [];
  for (let i = 0; i < totalCells; i += 7) {
    const row: CalendarDayCell[] = [];
    for (let j = 0; j < 7; j += 1) {
      const cellIndex = i + j;
      const cellDate = new Date(Date.UTC(y, m - 1, 1 - startOffset + cellIndex));
      const cy = cellDate.getUTCFullYear();
      const cm = cellDate.getUTCMonth() + 1;
      const cd = cellDate.getUTCDate();
      const weekday = cellDate.getUTCDay();
      row.push({
        date: `${cy}-${pad2(cm)}-${pad2(cd)}`,
        day: cd,
        inCurrentMonth: cy === y && cm === m,
        isWeekend: weekday === 0 || weekday === 6,
      });
    }
    weeks.push(row);
  }
  return weeks;
}
