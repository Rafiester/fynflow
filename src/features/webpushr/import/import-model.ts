export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_IMPORT_WORKSHEETS = 250;
export const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB archive inflation guard
export const MAX_IMPORT_ROWS = 500;
export const MAX_IMPORT_BATCH_SIZE = 200;

export const SUZUKI_EDITORIAL_TITLE_MAX = 70;
export const SUZUKI_EDITORIAL_MESSAGE_MAX = 90;
export const PROVIDER_TITLE_MAX = 100;
export const PROVIDER_MESSAGE_MAX = 255;
export const PROVIDER_URL_MAX = 255;

export type ImportSourceType = "excel" | "paste";

export type ImportFieldKey =
  | "plannedDate"
  | "plannedTime"
  | "campaignName"
  | "notificationTitle"
  | "notificationMessage"
  | "targetUrl"
  | "imageReference"
  | "approvalStatus"
  | "remarks";

export const IMPORT_FIELD_DEFS: readonly {
  key: ImportFieldKey;
  label: string;
  required: boolean;
  helper?: string;
}[] = [
  { key: "plannedDate", label: "Planned Date", required: true },
  { key: "notificationTitle", label: "Notification Title", required: true },
  { key: "notificationMessage", label: "Notification Message", required: true },
  { key: "targetUrl", label: "Destination URL", required: true },
  { key: "approvalStatus", label: "Approval Status", required: false },
  { key: "imageReference", label: "Image Reference", required: false },
  { key: "remarks", label: "Remarks", required: false },
  { key: "plannedTime", label: "Delivery Time", required: false },
  {
    key: "campaignName",
    label: "Campaign Name",
    required: false,
    helper: "Defaults to Notification Title when unmapped.",
  },
];

export type ColumnMapping = Partial<Record<ImportFieldKey, number>>;

export interface MappingTemplate {
  id: string;
  name: string;
  builtIn: boolean;
  editorialGuidelines?: { titleMax: number; messageMax: number };
  /** Normalized header signature -> column index for resilient matching. */
  headerSignature: Partial<Record<ImportFieldKey, string>>;
  positionalFallback?: ColumnMapping;
  createdAt: string;
}

export const SUZUKI_PRESET_ID = "builtin-suzuki-monthly-push";

export const SUZUKI_PRESET: MappingTemplate = {
  id: SUZUKI_PRESET_ID,
  name: "Suzuki Monthly Push Notification",
  builtIn: true,
  editorialGuidelines: {
    titleMax: SUZUKI_EDITORIAL_TITLE_MAX,
    messageMax: SUZUKI_EDITORIAL_MESSAGE_MAX,
  },
  headerSignature: {
    plannedDate: "tgl push notif",
    imageReference: "image",
    notificationTitle: "push notif title",
    notificationMessage: "push notif desc",
    targetUrl: "link to",
    approvalStatus: "content plan approval",
    remarks: "remarks",
  },
  positionalFallback: {
    plannedDate: 1, // B
    imageReference: 2, // C
    notificationTitle: 3, // D (E empty, F=70 count)
    notificationMessage: 6, // G (H=90 count)
    targetUrl: 8, // I
    approvalStatus: 9, // J
    remarks: 10, // K
  },
  createdAt: "2026-12-21T00:00:00.000Z",
};

export type ApprovalStatus =
  | "approved"
  | "pending"
  | "rejected"
  | "unknown"
  | "missing";

export type ImageReferenceType =
  | "google_drive_folder"
  | "google_drive_file"
  | "direct_image_url"
  | "article_url"
  | "filename"
  | "plain_text"
  | "missing"
  | "unknown";

export interface ExtractedImageReference {
  raw: string | null;
  type: ImageReferenceType;
  label: string | null;
  url: string | null;
  filename: string | null;
}

export interface WorksheetRecommendation {
  name: string;
  index: number;
  score: number;
  reason: string;
  isEmailWorksheet: boolean;
  recommended: boolean;
}

export interface RawImportCell {
  raw: string | number | Date | null;
  text: string;
  formulaMissingCache?: boolean;
}

export interface RawImportRow {
  /** 1-based original row number inside the worksheet or paste input. */
  rowNumber: number;
  hidden: boolean;
  cells: RawImportCell[];
}

export interface ParsedSpreadsheetData {
  sourceType: ImportSourceType;
  fileName: string | null;
  worksheetName: string | null;
  date1904: boolean;
  hasAutoFilter: boolean;
  rows: RawImportRow[];
  columnCount: number;
}

export interface HeaderDetectionResult {
  headerRowIndex: number | null; // 0-based index into ParsedSpreadsheetData.rows
  headerRowNumber: number | null; // 1-based original row number
  headers: string[];
  mapping: ColumnMapping;
  confidence: "high" | "medium" | "low";
  duplicateMappedFields: ImportFieldKey[];
  ignoredNumericColumns: number[];
  warnings: string[];
}

export type ImportValidationSeverity =
  | "ready"
  | "warning"
  | "needs_review"
  | "duplicate"
  | "blocked";

export interface ImportValidationIssue {
  code: string;
  severity: "warning" | "blocked" | "needs_review" | "duplicate";
  message: string;
}

export interface NormalizedImportRow {
  rowKey: string;
  sourceRowNumber: number;
  hidden: boolean;
  campaignName: string;
  notificationTitle: string;
  notificationMessage: string;
  targetUrl: string;
  plannedDate: string | null;
  plannedTime: string;
  plannedAtUtc: string | null;
  timezone: string;
  approvalStatus: ApprovalStatus;
  approvalRaw: string | null;
  remarks: string | null;
  imageReference: ExtractedImageReference;
  titleLength: number;
  messageLength: number;
  duplicateKind: "none" | "exact" | "possible";
  duplicateReason: string | null;
  severity: ImportValidationSeverity;
  issues: ImportValidationIssue[];
  defaultSelected: boolean;
}

export interface ImportPreviewSummary {
  totalRecords: number;
  approved: number;
  readyToImport: number;
  needsReview: number;
  duplicates: number;
  hiddenRows: number;
  missingDates: string[];
  blocked: number;
}

export interface BulkImportRowPayload {
  rowKey: string;
  sourceRowNumber: number;
  campaignName: string;
  notificationTitle: string;
  notificationMessage: string;
  targetUrl: string;
  plannedDate: string;
  plannedTime: string;
  timezone: string;
  approvalStatus: ApprovalStatus;
  approvalRaw: string | null;
  remarks: string | null;
  imageReference: ExtractedImageReference;
  imageAssetId?: string | null;
}

export interface BulkImportResult {
  batchId: string;
  importedCount: number;
  skippedDuplicates: number;
  failedCount: number;
  items: {
    rowKey: string;
    sourceRowNumber: number;
    status: "imported" | "duplicate" | "failed";
    campaignId?: string;
    error?: string;
  }[];
}

export function indexToColumnLetter(index: number): string {
  let n = index;
  let letter = "";
  while (n >= 0) {
    letter = String.fromCharCode((n % 26) + 65) + letter;
    n = Math.floor(n / 26) - 1;
  }
  return letter;
}
