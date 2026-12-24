import { z } from "zod";
import { todayJakartaIso } from "./model";

export const ROMAN_MONTHS = [
  "I",
  "II",
  "III",
  "IV",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
  "XI",
  "XII",
] as const;

export type QuotationNumberingMode = "manual" | "automatic";

export interface QuotationNumberingConfig {
  defaultMode: QuotationNumberingMode;
  prefix: string;
  startingSequence: number;
  revisionSuffix: string;
}

export const DEFAULT_NUMBERING_CONFIG: QuotationNumberingConfig = {
  defaultMode: "manual",
  prefix: "Quo.Proj",
  startingSequence: 1,
  revisionSuffix: "R",
};

export const quotationNumberingConfigSchema = z.object({
  defaultMode: z.enum(["manual", "automatic"]).default("manual"),
  prefix: z
    .string()
    .trim()
    .min(1, "Prefix is required.")
    .max(32)
    .transform((v) => v.replace(/[/\\]+/g, "").trim() || "Quo.Proj"),
  startingSequence: z.coerce
    .number()
    .int()
    .min(1, "Starting sequence must be at least 1.")
    .max(999_999),
  revisionSuffix: z
    .string()
    .trim()
    .min(1, "Revision suffix is required.")
    .max(12)
    .transform((v) => v.replace(/[^A-Za-z0-9_-]/g, "") || "R"),
});

/**
 * Extracts year and 1-based month from `YYYY-MM-DD`, falling back safely to today in Asia/Jakarta.
 */
export function parseQuotationDateParts(isoDate?: string): {
  year: number;
  month: number;
  romanMonth: string;
} {
  const safeIso =
    isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())
      ? isoDate.trim()
      : todayJakartaIso();
  const [yStr, mStr] = safeIso.split("-");
  const year = Math.min(2200, Math.max(2000, Number(yStr) || 2026));
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));
  return {
    year,
    month,
    romanMonth: ROMAN_MONTHS[month - 1] ?? "I",
  };
}

export function monthToRoman(month: number): string {
  const idx = Math.trunc(month) - 1;
  if (idx < 0 || idx > 11) {
    throw new RangeError(`Month must be between 1 and 12 (received ${month}).`);
  }
  return ROMAN_MONTHS[idx]!;
}

export function sanitizeProjectCode(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 48);
}

export function sanitizePrefix(raw: string): string {
  const cleaned = raw.trim().replace(/[/\\]+/g, "").slice(0, 32);
  return cleaned || DEFAULT_NUMBERING_CONFIG.prefix;
}

export function sanitizeRevisionSuffix(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12);
  return cleaned || DEFAULT_NUMBERING_CONFIG.revisionSuffix;
}

/**
 * Formats an official quotation number matching the Floothink reference pattern:
 * e.g. `107/Quo.Proj-SISLPJimny3D/XI-2026`
 */
export function formatQuotationNumber(params: {
  sequence: number;
  prefix?: string;
  projectCode?: string;
  quotationDate?: string;
}): string {
  const seq = Math.max(1, Math.trunc(params.sequence));
  const prefix = sanitizePrefix(params.prefix ?? DEFAULT_NUMBERING_CONFIG.prefix);
  const code = sanitizeProjectCode(params.projectCode ?? "");
  const { year, romanMonth } = parseQuotationDateParts(params.quotationDate);
  const head = code ? `${prefix}-${code}` : prefix;
  return `${seq}/${head}/${romanMonth}-${year}`;
}

/**
 * Strips any existing trailing `/R1`, `/Rev2`, etc. from a base quotation number.
 */
export function stripRevisionSuffix(quoteNumber: string, suffix = "R"): string {
  const safeSuffix = sanitizeRevisionSuffix(suffix);
  const escaped = safeSuffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return quoteNumber.trim().replace(new RegExp(`/${escaped}\\d+$`, "i"), "");
}

/**
 * Formats a business revision number:
 * - revisionNumber = 0 -> Original (`107/Quo.Proj-SISLPJimny3D/XI-2026`)
 * - revisionNumber = 1 -> `107/Quo.Proj-SISLPJimny3D/XI-2026/R1`
 * - revisionNumber = 2 -> `107/Quo.Proj-SISLPJimny3D/XI-2026/R2`
 */
export function formatRevisionNumber(
  baseQuoteNumber: string,
  revisionNumber: number,
  revisionSuffix = "R",
): string {
  const cleanBase = baseQuoteNumber.trim();
  const rev = Math.max(0, Math.trunc(revisionNumber));
  if (!cleanBase || rev === 0) return cleanBase;
  const suffix = sanitizeRevisionSuffix(revisionSuffix);
  return `${cleanBase}/${suffix}${rev}`;
}
