/**
 * Exact Adobe AFM glyph width tables (1/1000 em) for standard PDF Base14 Type1
 * Helvetica family (metric-compatible with Arial) plus WinAnsi encoding helpers.
 *
 * Used by BOTH the server-side PDF generator and the browser live preview
 * pagination engine so line wrapping, row heights, and page breaks match 1:1.
 */

export type PdfFontVariant = "regular" | "bold" | "italic";

// Standard AFM widths for ASCII 32 (' ') through 126 ('~')
const HELVETICA_REGULAR: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, // 32..41
  389, 584, 278, 333, 278, 278, 556, 556, 556, 556, // 42..51
  556, 556, 556, 556, 556, 556, 278, 278, 584, 584, // 52..61
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, // 62..71
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778, // 72..81
  722, 667, 611, 722, 667, 944, 667, 667, 611, 278, // 82..91
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, // 92..101
  278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // 102..111
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, // 112..121
  500, 334, 260, 334, 584, // 122..126
];

const HELVETICA_BOLD: readonly number[] = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, // 32..41
  389, 584, 278, 333, 278, 278, 556, 556, 556, 556, // 42..51
  556, 556, 556, 556, 556, 556, 333, 333, 584, 584, // 52..61
  584, 611, 975, 722, 722, 722, 722, 667, 611, 778, // 62..71
  722, 278, 556, 722, 611, 833, 722, 778, 667, 778, // 72..81
  722, 667, 611, 722, 667, 944, 667, 667, 611, 333, // 82..91
  278, 333, 584, 556, 333, 556, 611, 556, 611, 556, // 92..101
  333, 611, 611, 278, 278, 556, 278, 889, 611, 611, // 102..111
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, // 112..121
  500, 389, 280, 389, 584, // 122..126
];

// WinAnsi extra code map (Unicode -> [winAnsiByte, regularWidth, boldWidth])
const WIN_ANSI_EXTRAS = new Map<number, readonly [number, number, number]>([
  [0x00a0, [0xa0, 278, 278]], // NBSP
  [0x00a9, [0xa9, 737, 737]], // ©
  [0x00ae, [0xae, 737, 737]], // ®
  [0x00b0, [0xb0, 400, 400]], // °
  [0x00b1, [0xb1, 584, 584]], // ±
  [0x00b2, [0xb2, 333, 333]], // ²
  [0x00b3, [0xb3, 333, 333]], // ³
  [0x00b7, [0xb7, 278, 333]], // ·
  [0x00d7, [0xd7, 584, 584]], // ×
  [0x00f7, [0xf7, 584, 584]], // ÷
  [0x2013, [0x96, 556, 556]], // – en dash
  [0x2014, [0x97, 1000, 1000]], // — em dash
  [0x2018, [0x91, 222, 278]], // ‘
  [0x2019, [0x92, 222, 278]], // ’
  [0x201c, [0x93, 333, 500]], // “
  [0x201d, [0x94, 333, 500]], // ”
  [0x2022, [0x95, 350, 350]], // • bullet
  [0x2026, [0x85, 1000, 1000]], // … ellipsis
  [0x2122, [0x99, 1000, 1000]], // ™
]);

/**
 * Counts characters that fall outside PDF WinAnsi encoding and would be
 * substituted with `?`. Allows callers to surface non-blocking warnings.
 */
export function countUnsupportedWinAnsiChars(text: string): number {
  return collectUnsupportedWinAnsi(text).count;
}

/**
 * Returns total count and unique characters outside PDF WinAnsi encoding.
 * Preserves Unicode surrogate pairs (e.g. emoji) as single visual characters.
 */
export function collectUnsupportedWinAnsi(text: string): {
  count: number;
  uniqueChars: string[];
} {
  let count = 0;
  const seen = new Set<string>();
  const uniqueChars: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      code === 0x200b ||
      code === 0xfeff ||
      WIN_ANSI_EXTRAS.has(code)
    ) {
      continue;
    }
    let ch = text[i]!;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      ch = text.slice(i, i + 2);
      i += 1;
    }
    count += 1;
    if (!seen.has(ch) && uniqueChars.length < 24) {
      seen.add(ch);
      uniqueChars.push(ch);
    }
  }
  return { count, uniqueChars };
}

/**
 * Converts a string into WinAnsi byte array safe for PDF Type1 standard fonts.
 * Preserves Latin-1 accented characters (`0xA0–0xFF`) and common punctuation.
 */
export function encodeWinAnsi(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
      continue;
    }
    const mapped = WIN_ANSI_EXTRAS.get(code);
    if (mapped) {
      bytes.push(mapped[0]);
      continue;
    }
    if (code >= 0xa0 && code <= 0xff) {
      bytes.push(code);
      continue;
    }
    if (code === 0x09) {
      bytes.push(0x20, 0x20);
      continue;
    }
    // Skip zero-width / CR characters cleanly
    if (code === 0x0d || code === 0x200b || code === 0xfeff) {
      continue;
    }
    // Handle surrogate pair cleanly as single '?'
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      i += 1;
    }
    bytes.push(0x3f); // '?'
  }
  return Uint8Array.from(bytes);
}

/**
 * Escapes WinAnsi bytes for inclusion inside a PDF literal string `(...)`.
 */
export function escapePdfLiteralString(text: string): string {
  const bytes = encodeWinAnsi(text);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!;
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      out += `\\${String.fromCharCode(b)}`;
    } else if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else {
      out += `\\${b.toString(8).padStart(3, "0")}`;
    }
  }
  return out;
}

export function charWidthEm(charCode: number, variant: PdfFontVariant): number {
  const isBold = variant === "bold";
  if (charCode >= 32 && charCode <= 126) {
    const table = isBold ? HELVETICA_BOLD : HELVETICA_REGULAR;
    return table[charCode - 32] ?? 556;
  }
  const extra = WIN_ANSI_EXTRAS.get(charCode);
  if (extra) return isBold ? extra[2] : extra[1];
  return 556;
}

export function measureTextWidthPt(
  text: string,
  fontSizePt: number,
  variant: PdfFontVariant = "regular",
): number {
  let sum = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x0d) continue;
    sum += charWidthEm(code, variant);
  }
  // Tiny safety factor (1.5%) prevents browser Arial vs Helvetica sub-pixel drift
  return (sum / 1000) * fontSizePt * 1.015;
}

function splitLongToken(
  token: string,
  maxWidthPt: number,
  fontSizePt: number,
  variant: PdfFontVariant,
): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i]!;
    const candidate = current + ch;
    if (current.length > 0 && measureTextWidthPt(candidate, fontSizePt, variant) > maxWidthPt) {
      parts.push(current);
      current = ch;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  return parts.length > 0 ? parts : [""];
}

/**
 * Deterministically wraps text into lines fitting `maxWidthPt` at `fontSizePt`.
 * Preserves explicit newlines and safely breaks long unspaced tokens (URLs, IDs).
 */
export function wrapTextLines(
  rawText: string,
  maxWidthPt: number,
  fontSizePt: number,
  variant: PdfFontVariant = "regular",
): string[] {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const safeMax = Math.max(8, maxWidthPt);
  const paragraphs = normalized.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmedRight = para.replace(/\s+$/, "");
    if (!trimmedRight.trim()) {
      lines.push("");
      continue;
    }

    const words = trimmedRight.split(/(\s+)/).filter((w) => w.length > 0);
    let current = "";

    for (const token of words) {
      const isSpace = /^\s+$/.test(token);
      if (isSpace) {
        if (!current) continue;
        const next = current + " ";
        if (measureTextWidthPt(next, fontSizePt, variant) <= safeMax) {
          current = next;
        } else {
          lines.push(current.replace(/\s+$/, ""));
          current = "";
        }
        continue;
      }

      const candidate = current + token;
      if (measureTextWidthPt(candidate, fontSizePt, variant) <= safeMax) {
        current = candidate;
        continue;
      }

      if (current.trim().length > 0) {
        lines.push(current.replace(/\s+$/, ""));
        current = "";
      }

      if (measureTextWidthPt(token, fontSizePt, variant) <= safeMax) {
        current = token;
      } else {
        const chunks = splitLongToken(token, safeMax, fontSizePt, variant);
        for (let c = 0; c < chunks.length - 1; c += 1) {
          lines.push(chunks[c]!);
        }
        current = chunks[chunks.length - 1] ?? "";
      }
    }

    if (current.trim().length > 0) {
      lines.push(current.replace(/\s+$/, ""));
    }
  }

  return lines.length > 0 ? lines : [""];
}
