import {
  SUZUKI_PRESET,
  type ColumnMapping,
  type ImportFieldKey,
  type MappingTemplate,
} from "./import-model";

const STORAGE_KEY = "fynflow:webpushr:import-mapping-templates:v1";

/**
 * Stores ONLY column header signatures & mappings — never spreadsheet content or copywriting.
 */
export function loadCustomMappingTemplates(): MappingTemplate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is MappingTemplate =>
          Boolean(t) &&
          typeof t.id === "string" &&
          typeof t.name === "string" &&
          t.builtIn === false &&
          typeof t.headerSignature === "object" &&
          t.headerSignature !== null,
      )
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function saveCustomMappingTemplates(templates: readonly MappingTemplate[]): void {
  if (typeof window === "undefined") return;
  try {
    const customOnly = templates.filter((t) => !t.builtIn).slice(0, 20);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // Ignore storage quota / privacy mode errors gracefully.
  }
}

export function getAllMappingTemplates(): MappingTemplate[] {
  return [SUZUKI_PRESET, ...loadCustomMappingTemplates()];
}

export function buildMappingTemplateFromState(
  name: string,
  headers: readonly string[],
  mapping: ColumnMapping,
): MappingTemplate {
  const headerSignature: Partial<Record<ImportFieldKey, string>> = {};
  for (const [field, colIdx] of Object.entries(mapping) as [ImportFieldKey, number | undefined][]) {
    if (colIdx === undefined) continue;
    const h = (headers[colIdx] ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (h) headerSignature[field] = h;
  }
  return {
    id: `custom-${crypto.randomUUID()}`,
    name: name.trim().slice(0, 80) || "Custom Mapping",
    builtIn: false,
    headerSignature,
    positionalFallback: { ...mapping },
    createdAt: new Date().toISOString(),
  };
}

export function renameCustomMappingTemplate(
  templates: readonly MappingTemplate[],
  templateId: string,
  nextName: string,
): MappingTemplate[] {
  const cleaned = nextName.trim().slice(0, 80);
  if (!cleaned) return [...templates];
  return templates.map((tpl) =>
    tpl.id === templateId && !tpl.builtIn ? { ...tpl, name: cleaned } : tpl,
  );
}

export function applyMappingTemplate(
  template: MappingTemplate,
  headers: readonly string[],
): { mapping: ColumnMapping; usedPositionalFallback: boolean } {
  const normHeaders = headers.map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const mapping: ColumnMapping = {};
  let matchedByHeader = 0;

  for (const [field, sig] of Object.entries(template.headerSignature) as [
    ImportFieldKey,
    string | undefined,
  ][]) {
    if (!sig) continue;
    const idx = normHeaders.findIndex((h) => h === sig.toLowerCase());
    if (idx >= 0) {
      mapping[field] = idx;
      matchedByHeader += 1;
    }
  }

  let usedPositionalFallback = false;
  if (matchedByHeader < 2 && template.positionalFallback) {
    for (const [field, idx] of Object.entries(template.positionalFallback) as [
      ImportFieldKey,
      number | undefined,
    ][]) {
      if (idx !== undefined && idx < headers.length && mapping[field] === undefined) {
        mapping[field] = idx;
        usedPositionalFallback = true;
      }
    }
  }

  return { mapping, usedPositionalFallback };
}
