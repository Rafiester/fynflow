import type {
  HolidayRecord,
  WeekBucketConfig,
  WeekBucketNumber,
  WorkingCapacity,
} from "@/types/domain";

export const JAKARTA_TIMEZONE = "Asia/Jakarta";
export const DAILY_SYNC_JOB_NAME = "klaarin-daily-sync";
export const DAILY_SYNC_CRON_UTC = "0 2 * * *";
export const DAILY_SYNC_TIME_WIB = "09:00";

/**
 * Computes the next scheduled daily synchronization timestamp at 09:00 AM WIB
 * (Asia/Jakarta, UTC+7, equivalent to UTC cron `0 2 * * *`, running daily including weekends).
 */
export function getNextDailySyncJakarta(referenceDate: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(referenceDate);

  const getPart = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");

  const y = getPart("year");
  const m = getPart("month");
  const d = getPart("day");
  const h = getPart("hour");

  // 09:00 WIB = 02:00 UTC. If current Jakarta hour is >= 9, schedule for tomorrow.
  const targetUtc = new Date(Date.UTC(y, m - 1, d, 2, 0, 0));
  if (h >= 9) {
    targetUtc.setUTCDate(targetUtc.getUTCDate() + 1);
  }

  return targetUtc.toISOString();
}

export const DEFAULT_WEEK_BUCKETS: WeekBucketConfig[] = [
  { week: 1, label: "W1", startDay: 1, endDay: 7 },
  { week: 2, label: "W2", startDay: 8, endDay: 14 },
  { week: 3, label: "W3", startDay: 15, endDay: 21 },
  { week: 4, label: "W4", startDay: 22, endDay: 31 },
];

export interface MonthDescriptor {
  year: number;
  month: number; // 1..12
  key: string; // YYYY-MM
  label: string; // e.g., "December 2026"
  shortLabel: string; // e.g., "Dec 2026"
}

export interface WeekBucketDescriptor {
  year: number;
  month: number;
  week: WeekBucketNumber;
  key: string; // YYYY-MM-W#
  label: string; // W1..W4
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  dateRangeLabel: string; // e.g., "1–7 Dec 2026"
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseIsoDate(iso: string): {
  year: number;
  month: number;
  day: number;
} {
  const parts = iso.split("-").map(Number);
  return {
    year: parts[0] ?? 2026,
    month: parts[1] ?? 1,
    day: parts[2] ?? 1,
  };
}

export function getDayOfWeekUtc(isoDate: string): number {
  const { year, month, day } = parseIsoDate(isoDate);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function formatMonthLabel(
  year: number,
  month: number,
  style: "long" | "short" = "long"
): string {
  const date = new Date(Date.UTC(year, month - 1, 15));
  return new Intl.DateTimeFormat("en-US", {
    month: style,
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatShortDate(isoDate: string): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const date = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatTimestampJakarta(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp || !isoTimestamp.trim()) return "Never";
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime()) || date.getTime() <= 0) return "Never";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: JAKARTA_TIMEZONE,
    hour12: false,
  }).format(date);
}

export function getWeekBucketForDay(
  day: number,
  buckets: WeekBucketConfig[] = DEFAULT_WEEK_BUCKETS
): WeekBucketNumber {
  for (const bucket of buckets) {
    if (day >= bucket.startDay && day <= bucket.endDay) {
      return bucket.week;
    }
  }
  return 4;
}

const shortMonth = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

export function getWeekBucketBounds(
  year: number,
  month: number,
  week: WeekBucketNumber,
  buckets: WeekBucketConfig[] = DEFAULT_WEEK_BUCKETS
): WeekBucketDescriptor {
  const daysInMonth = getDaysInMonth(year, month);
  const config =
    buckets.find((b) => b.week === week) ??
    DEFAULT_WEEK_BUCKETS[week - 1] ?? {
      week,
      label: `W${week}`,
      startDay: 22,
      endDay: 31,
    };

  const startDay = Math.min(config.startDay, daysInMonth);
  const endDay =
    week === 4 ? daysInMonth : Math.min(config.endDay, daysInMonth);

  const monthShort = shortMonth.format(new Date(Date.UTC(year, month - 1, 15)));

  return {
    year,
    month,
    week,
    key: `${year}-${pad2(month)}-W${week}`,
    label: config.label,
    startDate: toIsoDate(year, month, startDay),
    endDate: toIsoDate(year, month, endDay),
    dateRangeLabel: `${startDay}–${endDay} ${monthShort} ${year}`,
  };
}

export const MAX_TIMELINE_MONTHS = 120;

export function getMonthsInRange(
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number,
  limit = 60
): MonthDescriptor[] {
  const result: MonthDescriptor[] = [];
  let y = startYear;
  let m = startMonth;
  let safety = 0;

  while ((y < endYear || (y === endYear && m <= endMonth)) && safety < limit) {
    result.push({
      year: y,
      month: m,
      key: `${y}-${pad2(m)}`,
      label: formatMonthLabel(y, m, "long"),
      shortLabel: formatMonthLabel(y, m, "short"),
    });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    safety += 1;
  }

  return result;
}

export function dateRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  const normalizedAEnd = aEnd >= aStart ? aEnd : aStart;
  const normalizedBEnd = bEnd >= bStart ? bEnd : bStart;
  return aStart <= normalizedBEnd && bStart <= normalizedAEnd;
}

export function enumerateDatesInclusive(
  startDate: string,
  endDate: string
): string[] {
  const dates: string[] = [];
  const start = parseIsoDate(startDate);
  const end = parseIsoDate(endDate >= startDate ? endDate : startDate);
  const cursor = new Date(Date.UTC(start.year, start.month - 1, start.day));
  const limit = new Date(Date.UTC(end.year, end.month - 1, end.day));
  let guard = 0;

  while (cursor <= limit && guard < 1096) {
    dates.push(
      toIsoDate(
        cursor.getUTCFullYear(),
        cursor.getUTCMonth() + 1,
        cursor.getUTCDate()
      )
    );
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }

  return dates;
}

export function getWorkingDatesInRange(
  startDate: string,
  endDate: string,
  capacity: WorkingCapacity
): string[] {
  const workingDaySet = new Set(capacity.workingDays);
  const holidaySet = new Set(capacity.holidays.map((h: HolidayRecord) => h.date));
  return enumerateDatesInclusive(startDate, endDate).filter((iso) => {
    if (holidaySet.has(iso)) return false;
    return workingDaySet.has(getDayOfWeekUtc(iso));
  });
}

export function countWorkingDaysInRange(
  startDate: string,
  endDate: string,
  capacity: WorkingCapacity
): number {
  return getWorkingDatesInRange(startDate, endDate, capacity).length;
}
