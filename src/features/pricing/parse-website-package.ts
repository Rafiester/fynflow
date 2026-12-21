import {
  child,
  elements,
  readPackage,
  runs,
} from "@/features/excel/ooxml-package";
import {
  buildPricingItemKey,
  countItemsBySection,
  PRICING_SECTIONS,
  THIRD_PARTY_SECTION,
  WEBSITE_PACKAGE_SHEET_NAME,
  type PricingCatalogItem,
  type PricingInvalidItem,
  type PricingSection,
} from "./model";

export interface ParsedWebsitePackageResult {
  sheetName: string;
  items: PricingCatalogItem[];
  invalid: PricingInvalidItem[];
  countsBySection: Record<PricingSection, number>;
  foundSections: PricingSection[];
  missingSections: PricingSection[];
}

interface ParsedCell {
  ref: string;
  col: number;
  row: number;
  text: string;
  rawValue: string | null;
  type: string;
  hasFormula: boolean;
  hasCachedValue: boolean;
}

const SECTION_LOOKUP = new Map<string, PricingSection>(
  PRICING_SECTIONS.map((s) => [normalizeLabel(s), s]),
);

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx; // 1-based (A=1, B=2, ...)
}

function indexToColLetters(col: number): string {
  let n = col;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) return null;
  return { col: colLettersToIndex(m[1]!), row: Number(m[2]!) };
}

function parseNumericCell(cell: ParsedCell | undefined): {
  value: number | null;
  error?: string;
} {
  if (!cell) return { value: null };
  if (cell.type === "e") {
    return { value: null, error: `Excel formula error in ${cell.ref}.` };
  }
  if (cell.hasFormula && !cell.hasCachedValue) {
    return {
      value: null,
      error: `Formula cell ${cell.ref} has no cached numeric value. Open & save the workbook in Excel/Sheets to populate values.`,
    };
  }
  const raw = (cell.rawValue ?? cell.text).trim();
  if (!raw || raw === "-" || raw === "–" || raw === "—") {
    return { value: null };
  }
  const cleaned = raw.replace(/\s+/g, "").replace(/,/g, "");
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    return {
      value: null,
      error: `Non-numeric or negative price "${raw}" in ${cell.ref}.`,
    };
  }
  return { value: Math.round(num * 100) / 100 };
}

/**
 * Server-only secure parser for sheet `Website Package`.
 * Reuses FynFlow's hardened OOXML reader (`JSZip` + `saxes`) with zero new deps.
 * - Standard sections use `Low` as modal cost (`costBasis: "low"`).
 * - `Website Server Hosting & 3rd Party` uses `Modal IDR` without `+30%` markup.
 * - Missing formula cached values are surfaced as `invalid` items instead of crashing or coercing to 0.
 */
export async function parseWebsitePackageWorkbook(
  buffer: Buffer,
  targetSheetName = WEBSITE_PACKAGE_SHEET_NAME,
): Promise<ParsedWebsitePackageResult> {
  const pkg = await readPackage(buffer);
  const workbook = await pkg.xml("xl/workbook.xml");
  if (!workbook) throw new Error("Invalid workbook: missing xl/workbook.xml.");

  const rels = await pkg.relationships("xl/workbook.xml");
  const relMap = new Map(rels.map((r) => [r.id, r.part]));

  const sheetsNode = child(workbook, "sheets");
  const sheetNodes = elements(sheetsNode, "sheet");
  const targetSheet = sheetNodes.find(
    (s) =>
      normalizeLabel(s.attrs.name ?? "") === normalizeLabel(targetSheetName),
  );
  if (!targetSheet) {
    throw new Error(`Sheet "${targetSheetName}" was not found in the workbook.`);
  }
  const relId = targetSheet.attrs["r:id"] ?? targetSheet.attrs.id;
  const sheetPath = relId ? relMap.get(relId) : undefined;
  if (!sheetPath) {
    throw new Error(`Could not resolve worksheet XML for "${targetSheetName}".`);
  }

  const sharedStrings: string[] = [];
  const ssRel = rels.find((r) => r.type === "sharedstrings");
  if (ssRel) {
    const ssXml = await pkg.xml(ssRel.part);
    for (const si of elements(ssXml, "si")) {
      const directT = child(si, "t");
      sharedStrings.push(directT ? directT.text : runs(si));
    }
  }

  const sheetXml = await pkg.xml(sheetPath);
  const sheetData = child(sheetXml, "sheetData");
  if (!sheetData) {
    throw new Error(`Sheet "${targetSheetName}" contains no cell data.`);
  }

  const grid = new Map<number, Map<number, ParsedCell>>();
  let maxRow = 0;

  for (const rowNode of elements(sheetData, "row")) {
    const rowNum = Number(rowNode.attrs.r);
    if (!Number.isInteger(rowNum) || rowNum <= 0) continue;
    if (rowNum > maxRow) maxRow = rowNum;

    let colMap = grid.get(rowNum);
    if (!colMap) {
      colMap = new Map();
      grid.set(rowNum, colMap);
    }

    for (const cNode of elements(rowNode, "c")) {
      const ref = cNode.attrs.r ?? "";
      const parsedRef = parseCellRef(ref);
      if (!parsedRef) continue;

      const t = cNode.attrs.t ?? "";
      const fNode = child(cNode, "f");
      const vNode = child(cNode, "v");
      const isNode = child(cNode, "is");
      const hasFormula = Boolean(fNode);
      const hasCachedValue = Boolean(vNode && vNode.text.trim() !== "");

      let text = "";
      let rawValue: string | null = vNode ? vNode.text : null;

      if (t === "s" && vNode) {
        const idx = Number(vNode.text);
        text = Number.isInteger(idx) ? (sharedStrings[idx] ?? "") : "";
        rawValue = text;
      } else if (t === "inlineStr" && isNode) {
        const directT = child(isNode, "t");
        text = directT ? directT.text : runs(isNode);
        rawValue = text;
      } else if (t === "str" && vNode) {
        text = vNode.text;
        rawValue = vNode.text;
      } else if (vNode) {
        text = vNode.text;
      }

      colMap.set(parsedRef.col, {
        ref,
        col: parsedRef.col,
        row: parsedRef.row,
        text: text.trim(),
        rawValue: rawValue !== null ? rawValue.trim() : null,
        type: t,
        hasFormula,
        hasCachedValue,
      });
    }
  }

  const sectionStarts: { section: PricingSection; row: number; col: number }[] = [];
  for (const [rowNum, colMap] of grid) {
    for (const [colNum, cell] of colMap) {
      const section = SECTION_LOOKUP.get(normalizeLabel(cell.text));
      if (section) {
        sectionStarts.push({ section, row: rowNum, col: colNum });
      }
    }
  }

  sectionStarts.sort((a, b) => a.row - b.row || a.col - b.col);

  const items: PricingCatalogItem[] = [];
  const invalid: PricingInvalidItem[] = [];
  const seenKeys = new Set<string>();
  const foundSet = new Set<PricingSection>();

  for (const block of sectionStarts) {
    if (foundSet.has(block.section)) continue;
    foundSet.add(block.section);

    const headerRowNum = block.row + 1;
    const headerRow = grid.get(headerRowNum);
    if (!headerRow) {
      invalid.push({
        section: block.section,
        row: headerRowNum,
        reason: `Missing header row directly under "${block.section}".`,
      });
      continue;
    }

    let colCategory = -1;
    let colScope = -1;
    let colBilling = -1;
    let colLow = -1;
    let colMedium = -1;
    let colHigh = -1;
    let colModalUsd = -1;
    let colModalIdr = -1;

    for (let c = block.col; c < block.col + 6; c += 1) {
      const label = normalizeLabel(headerRow.get(c)?.text ?? "");
      if (label === "category") colCategory = c;
      else if (label.includes("item") || label.includes("scope")) colScope = c;
      else if (label.includes("billing")) colBilling = c;
      else if (label === "low") colLow = c;
      else if (label === "medium") colMedium = c;
      else if (label === "high") colHigh = c;
      else if (label === "modal usd") colModalUsd = c;
      else if (label === "modal idr") colModalIdr = c;
    }

    const isThirdParty = block.section === THIRD_PARTY_SECTION;
    if (colCategory < 0 || colScope < 0 || colBilling < 0) {
      invalid.push({
        section: block.section,
        row: headerRowNum,
        reason: `Incomplete column headers (expected Category, Item / Scope, Billing Model) in "${block.section}".`,
      });
      continue;
    }

    const nextBlockRow =
      sectionStarts
        .filter((other) => other.col === block.col && other.row > block.row)
        .map((other) => other.row)
        .sort((a, b) => a - b)[0] ?? maxRow + 1;

    for (let r = headerRowNum + 1; r < nextBlockRow; r += 1) {
      const rowMap = grid.get(r);
      if (!rowMap) continue;

      const category = (rowMap.get(colCategory)?.text ?? "").trim();
      const scope = (rowMap.get(colScope)?.text ?? "").trim();
      const billingModel = (rowMap.get(colBilling)?.text ?? "").trim();

      if (!category && !scope) break;
      if (!category || !scope) {
        invalid.push({
          section: block.section,
          row: r,
          category,
          scope,
          reason: !category ? "Missing Category value." : "Missing Item / Scope value.",
        });
        continue;
      }

      if (isThirdParty) {
        const usdCell = colModalUsd > 0 ? rowMap.get(colModalUsd) : undefined;
        const idrCell = colModalIdr > 0 ? rowMap.get(colModalIdr) : undefined;
        const usdParsed = parseNumericCell(usdCell);
        const idrParsed = parseNumericCell(idrCell);

        if (idrParsed.error) {
          invalid.push({
            section: block.section,
            row: r,
            cell: idrCell?.ref ?? `${indexToColLetters(colModalIdr)}${r}`,
            category,
            scope,
            reason: idrParsed.error,
          });
          continue;
        }
        if (idrParsed.value === null) {
          invalid.push({
            section: block.section,
            row: r,
            cell: idrCell?.ref ?? `${indexToColLetters(colModalIdr)}${r}`,
            category,
            scope,
            reason: "Missing Modal IDR price for third-party item.",
          });
          continue;
        }

        const itemKey = buildPricingItemKey(block.section, category, scope);
        if (seenKeys.has(itemKey)) {
          invalid.push({
            section: block.section,
            row: r,
            category,
            scope,
            reason: "Duplicate item key within the same import sheet.",
          });
          continue;
        }
        seenKeys.add(itemKey);

        items.push({
          itemKey,
          section: block.section,
          category,
          scope,
          billingModel: billingModel || "Monthly",
          costBasis: "modal_idr",
          currency: "IDR",
          modalPrice: idrParsed.value,
          modalUsd: usdParsed.error ? null : usdParsed.value,
          lowPrice: null,
          mediumPrice: null,
          highPrice: null,
          sourceSheet: targetSheet.attrs.name ?? targetSheetName,
          sourceRow: r,
        });
      } else {
        const lowCell = colLow > 0 ? rowMap.get(colLow) : undefined;
        const medCell = colMedium > 0 ? rowMap.get(colMedium) : undefined;
        const highCell = colHigh > 0 ? rowMap.get(colHigh) : undefined;
        const lowParsed = parseNumericCell(lowCell);
        const medParsed = parseNumericCell(medCell);
        const highParsed = parseNumericCell(highCell);

        if (lowParsed.error) {
          invalid.push({
            section: block.section,
            row: r,
            cell: lowCell?.ref ?? `${indexToColLetters(colLow)}${r}`,
            category,
            scope,
            reason: lowParsed.error,
          });
          continue;
        }
        if (lowParsed.value === null) {
          invalid.push({
            section: block.section,
            row: r,
            cell: lowCell?.ref ?? `${indexToColLetters(colLow)}${r}`,
            category,
            scope,
            reason: "Missing Low modal price.",
          });
          continue;
        }

        const itemKey = buildPricingItemKey(block.section, category, scope);
        if (seenKeys.has(itemKey)) {
          invalid.push({
            section: block.section,
            row: r,
            category,
            scope,
            reason: "Duplicate item key within the same import sheet.",
          });
          continue;
        }
        seenKeys.add(itemKey);

        items.push({
          itemKey,
          section: block.section,
          category,
          scope,
          billingModel: billingModel || "One-Time",
          costBasis: "low",
          currency: "IDR",
          modalPrice: lowParsed.value,
          modalUsd: null,
          lowPrice: lowParsed.value,
          mediumPrice: medParsed.error ? null : medParsed.value,
          highPrice: highParsed.error ? null : highParsed.value,
          sourceSheet: targetSheet.attrs.name ?? targetSheetName,
          sourceRow: r,
        });
      }
    }
  }

  const foundSections = Array.from(foundSet);
  const missingSections = PRICING_SECTIONS.filter((s) => !foundSet.has(s));

  return {
    sheetName: targetSheet.attrs.name ?? targetSheetName,
    items,
    invalid,
    countsBySection: countItemsBySection(items),
    foundSections,
    missingSections,
  };
}
