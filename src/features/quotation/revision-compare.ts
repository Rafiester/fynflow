import { computeQuotationItemTotal, type QuotationItem } from "./model";
import type { QuotationRecord } from "./persistence-model";

export interface QuotationItemFieldDelta {
  field: string;
  before: string;
  after: string;
}

export interface QuotationItemDiffEntry {
  kind: "added" | "removed" | "modified";
  title: string;
  beforeTotal: number;
  afterTotal: number;
  deltas: QuotationItemFieldDelta[];
}

export interface QuotationFinancialDiff {
  previousSubtotal: number;
  currentSubtotal: number;
  asfChanged: boolean;
  previousAsfLabel: string;
  currentAsfLabel: string;
  previousAsfAmount: number;
  currentAsfAmount: number;
  vatChanged: boolean;
  previousVatLabel: string;
  currentVatLabel: string;
  previousVatAmount: number;
  currentVatAmount: number;
  previousGrandTotal: number;
  currentGrandTotal: number;
  grandTotalDelta: number;
  grandTotalDeltaPct: number | null;
}

export interface QuotationComparisonResult {
  previousLabel: string;
  currentLabel: string;
  headerChanges: QuotationItemFieldDelta[];
  items: QuotationItemDiffEntry[];
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  financial: QuotationFinancialDiff;
}

function fmtPct(pct: number): string {
  return Number.isInteger(pct) ? `${pct}%` : `${Number(pct.toFixed(2))}%`;
}

function itemMatchKey(item: QuotationItem): string {
  return item.title.trim().toLowerCase() || item.id;
}

function compareSingleItem(prev: QuotationItem, curr: QuotationItem): QuotationItemFieldDelta[] {
  const deltas: QuotationItemFieldDelta[] = [];
  if (prev.title.trim() !== curr.title.trim()) {
    deltas.push({ field: "Title", before: prev.title || "—", after: curr.title || "—" });
  }
  if (prev.description.trim() !== curr.description.trim()) {
    deltas.push({
      field: "Description",
      before: prev.description.trim() || "—",
      after: curr.description.trim() || "—",
    });
  }
  if (prev.qty !== curr.qty || prev.qtyUnit !== curr.qtyUnit) {
    deltas.push({
      field: "Quantity",
      before: `${prev.qty} ${prev.qtyUnit}`.trim(),
      after: `${curr.qty} ${curr.qtyUnit}`.trim(),
    });
  }
  if (prev.freq !== curr.freq || prev.freqUnit !== curr.freqUnit) {
    deltas.push({
      field: "Frequency",
      before: `${prev.freq} ${prev.freqUnit}`.trim(),
      after: `${curr.freq} ${curr.freqUnit}`.trim(),
    });
  }
  if (prev.pricePerUnit !== curr.pricePerUnit) {
    deltas.push({
      field: "Unit Price",
      before: String(prev.pricePerUnit),
      after: String(curr.pricePerUnit),
    });
  }
  if (prev.remarks.trim() !== curr.remarks.trim()) {
    deltas.push({
      field: "Remarks",
      before: prev.remarks.trim() || "—",
      after: curr.remarks.trim() || "—",
    });
  }
  const prevScopes = prev.scopeItems.map((s) => s.text.trim()).filter(Boolean).join(" | ");
  const currScopes = curr.scopeItems.map((s) => s.text.trim()).filter(Boolean).join(" | ");
  if (prevScopes !== currScopes) {
    deltas.push({
      field: "Included Scope",
      before: `${prev.scopeItems.filter((s) => s.text.trim()).length} items`,
      after: `${curr.scopeItems.filter((s) => s.text.trim()).length} items`,
    });
  }
  return deltas;
}

/**
 * Pure deterministic diff comparing two revisions of a quotation family.
 */
export function compareQuotationRevisions(
  previous: QuotationRecord,
  current: QuotationRecord,
): QuotationComparisonResult {
  const headerChanges: QuotationItemFieldDelta[] = [];
  if (previous.quoteNumber !== current.quoteNumber) {
    headerChanges.push({
      field: "Quote Number",
      before: previous.quoteNumber || "—",
      after: current.quoteNumber || "—",
    });
  }
  if (previous.quotationDate !== current.quotationDate) {
    headerChanges.push({
      field: "Date",
      before: previous.quotationDate || "—",
      after: current.quotationDate || "—",
    });
  }
  if (previous.clientName !== current.clientName) {
    headerChanges.push({
      field: "Client",
      before: previous.clientName || "—",
      after: current.clientName || "—",
    });
  }
  if (previous.projectName !== current.projectName) {
    headerChanges.push({
      field: "Project",
      before: previous.projectName || "—",
      after: current.projectName || "—",
    });
  }

  const prevById = new Map<string, QuotationItem>();
  for (const it of previous.snapshot.items) prevById.set(it.id, it);

  const usedPrevIds = new Set<string>();
  const items: QuotationItemDiffEntry[] = [];

  for (const currItem of current.snapshot.items) {
    let matchedPrev = prevById.get(currItem.id);
    if (!matchedPrev) {
      const currKey = itemMatchKey(currItem);
      matchedPrev = previous.snapshot.items.find(
        (p) => !usedPrevIds.has(p.id) && itemMatchKey(p) === currKey,
      );
    }

    const currTotal = computeQuotationItemTotal(currItem);
    if (!matchedPrev) {
      items.push({
        kind: "added",
        title: currItem.title || "Untitled Item",
        beforeTotal: 0,
        afterTotal: currTotal,
        deltas: [],
      });
      continue;
    }

    usedPrevIds.add(matchedPrev.id);
    const prevTotal = computeQuotationItemTotal(matchedPrev);
    const deltas = compareSingleItem(matchedPrev, currItem);
    if (deltas.length > 0 || prevTotal !== currTotal) {
      items.push({
        kind: "modified",
        title: currItem.title || matchedPrev.title || "Untitled Item",
        beforeTotal: prevTotal,
        afterTotal: currTotal,
        deltas,
      });
    }
  }

  for (const prevItem of previous.snapshot.items) {
    if (!usedPrevIds.has(prevItem.id)) {
      items.push({
        kind: "removed",
        title: prevItem.title || "Untitled Item",
        beforeTotal: computeQuotationItemTotal(prevItem),
        afterTotal: 0,
        deltas: [],
      });
    }
  }

  const pf = previous.snapshot.financial;
  const cf = current.snapshot.financial;
  const prevAsfLabel = pf.asfEnabled ? `ASF ${fmtPct(pf.asfPct)}` : "ASF Off";
  const currAsfLabel = cf.asfEnabled ? `ASF ${fmtPct(cf.asfPct)}` : "ASF Off";
  const prevVatLabel = pf.vatEnabled ? `VAT ${fmtPct(pf.vatPct)}` : "VAT Off";
  const currVatLabel = cf.vatEnabled ? `VAT ${fmtPct(cf.vatPct)}` : "VAT Off";

  const prevGrand = previous.totals.grandTotal;
  const currGrand = current.totals.grandTotal;
  const grandTotalDelta = currGrand - prevGrand;
  const grandTotalDeltaPct =
    prevGrand > 0 ? Number(((grandTotalDelta / prevGrand) * 100).toFixed(2)) : null;

  return {
    previousLabel:
      previous.revisionNumber === 0
        ? previous.quoteNumber || "Original"
        : previous.quoteNumber || `R${previous.revisionNumber}`,
    currentLabel:
      current.revisionNumber === 0
        ? current.quoteNumber || "Original"
        : current.quoteNumber || `R${current.revisionNumber}`,
    headerChanges,
    items,
    addedCount: items.filter((i) => i.kind === "added").length,
    removedCount: items.filter((i) => i.kind === "removed").length,
    modifiedCount: items.filter((i) => i.kind === "modified").length,
    financial: {
      previousSubtotal: previous.totals.subtotal,
      currentSubtotal: current.totals.subtotal,
      asfChanged:
        prevAsfLabel !== currAsfLabel ||
        previous.totals.asfAmount !== current.totals.asfAmount,
      previousAsfLabel: prevAsfLabel,
      currentAsfLabel: currAsfLabel,
      previousAsfAmount: previous.totals.asfAmount,
      currentAsfAmount: current.totals.asfAmount,
      vatChanged:
        prevVatLabel !== currVatLabel ||
        previous.totals.vatAmount !== current.totals.vatAmount,
      previousVatLabel: prevVatLabel,
      currentVatLabel: currVatLabel,
      previousVatAmount: previous.totals.vatAmount,
      currentVatAmount: current.totals.vatAmount,
      previousGrandTotal: prevGrand,
      currentGrandTotal: currGrand,
      grandTotalDelta,
      grandTotalDeltaPct,
    },
  };
}
