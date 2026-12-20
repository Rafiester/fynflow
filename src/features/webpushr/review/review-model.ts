import type { ApprovalStatus, ExtractedImageReference } from "../import/import-model";
import type { MatchStatus } from "../matching/matching-model";

export type ReviewMode = "import" | "existing_draft";

export type ReviewValidationStatus =
  | "ready"
  | "warning"
  | "needs_review"
  | "blocked"
  | "duplicate";

export type EditableReviewField =
  | "plannedDate"
  | "plannedTime"
  | "notificationTitle"
  | "notificationMessage"
  | "targetUrl"
  | "campaignName"
  | "remarks";

export const EDITABLE_FIELD_ORDER: readonly EditableReviewField[] = [
  "plannedDate",
  "plannedTime",
  "notificationTitle",
  "notificationMessage",
  "targetUrl",
];

export type ReviewImageRef =
  | { kind: "none" }
  | {
      kind: "temp";
      tempImageId: string;
      previewUrl: string;
      fileName: string;
      width: number;
      height: number;
      sizeBytes: number;
      matchStatus?: MatchStatus;
      matchScore?: number;
      matchReasons?: string[];
    }
  | {
      kind: "asset";
      assetId: string;
      previewUrl: string;
      fileName: string;
      width: number;
      height: number;
      sizeBytes: number;
      matchStatus?: MatchStatus;
      matchScore?: number;
      matchReasons?: string[];
    };

export interface ReviewEditableValues {
  plannedDate: string;
  plannedTime: string;
  timezone: string;
  campaignName: string;
  notificationTitle: string;
  notificationMessage: string;
  targetUrl: string;
  remarks: string;
  image: ReviewImageRef;
  excluded: boolean;
  campaignNameManual: boolean;
}

export interface ReviewRow {
  /** Stable identity (import rowKey or existing campaign UUID). Never array index. */
  rowId: string;
  mode: ReviewMode;
  /** Optimistic concurrency revision (existing_draft mode). */
  revision?: string;
  sourceRowNumber: number | null;
  hidden: boolean;
  sourceApprovalStatus: ApprovalStatus;
  sourceApprovalRaw: string | null;
  imageReference: ExtractedImageReference | null;
  /** Original snapshot preserved for comparison, diffing, Reset, and Modified-After-Approval detection. */
  original: ReviewEditableValues;
  /** Current working editable values. */
  values: ReviewEditableValues;
  /** Optional external duplicate flag (e.g. matching an existing DB campaign in import mode). */
  externalDuplicateReason?: string | null;
  /** Optional import warning inherited from Excel parsing (e.g. formulaMissingCache). */
  sourceWarnings?: string[];
}

export interface ReviewValidationIssue {
  code: string;
  category: "draft" | "import" | "scheduling" | "approval" | "image";
  severity: "warning" | "needs_review" | "blocked" | "duplicate";
  message: string;
}

export interface ComputedRowValidation {
  status: ReviewValidationStatus;
  draftValid: boolean;
  importEligible: boolean;
  schedulingReady: boolean;
  modified: boolean;
  modifiedFields: (keyof ReviewEditableValues)[];
  modifiedAfterApproval: boolean;
  imageMatchPotentiallyStale: boolean;
  missingImage: boolean;
  issues: ReviewValidationIssue[];
}

export interface ReviewSummary {
  total: number;
  ready: number;
  warning: number;
  needsReview: number;
  blocked: number;
  duplicate: number;
  missingImage: number;
  modified: number;
  modifiedAfterApproval: number;
  excluded: number;
}

export type OptionalColumnId =
  | "campaignName"
  | "sourceRow"
  | "imageReference"
  | "imageFilename"
  | "titleChars"
  | "messageChars"
  | "remarks"
  | "timezone"
  | "matchConfidence"
  | "modificationStatus";

export const OPTIONAL_COLUMN_DEFS: readonly {
  id: OptionalColumnId;
  label: string;
}[] = [
  { id: "campaignName", label: "Campaign Name" },
  { id: "sourceRow", label: "Source Row" },
  { id: "imageReference", label: "Original Image Ref" },
  { id: "imageFilename", label: "Image Filename" },
  { id: "titleChars", label: "Title Chars" },
  { id: "messageChars", label: "Message Chars" },
  { id: "remarks", label: "Remarks" },
  { id: "timezone", label: "Timezone" },
  { id: "matchConfidence", label: "Matching Confidence" },
  { id: "modificationStatus", label: "Modification Status" },
];

export type ColumnVisibilityState = Record<OptionalColumnId, boolean>;

export const DEFAULT_COLUMN_VISIBILITY: ColumnVisibilityState = {
  campaignName: false,
  sourceRow: false,
  imageReference: false,
  imageFilename: false,
  titleChars: false,
  messageChars: false,
  remarks: false,
  timezone: false,
  matchConfidence: false,
  modificationStatus: false,
};

const COL_PREFS_KEY = "fynflow:webpushr:review-grid-columns:v1";

/**
 * Persists non-sensitive column visibility preferences only.
 */
export function loadColumnVisibilityPrefs(): ColumnVisibilityState {
  if (typeof window === "undefined") return { ...DEFAULT_COLUMN_VISIBILITY };
  try {
    const raw = window.localStorage.getItem(COL_PREFS_KEY);
    if (!raw) return { ...DEFAULT_COLUMN_VISIBILITY };
    const parsed = JSON.parse(raw) as Partial<Record<OptionalColumnId, unknown>>;
    const next = { ...DEFAULT_COLUMN_VISIBILITY };
    for (const def of OPTIONAL_COLUMN_DEFS) {
      if (typeof parsed[def.id] === "boolean") {
        next[def.id] = parsed[def.id] as boolean;
      }
    }
    return next;
  } catch {
    return { ...DEFAULT_COLUMN_VISIBILITY };
  }
}

export function saveColumnVisibilityPrefs(prefs: ColumnVisibilityState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore privacy/quota storage failures.
  }
}

export function imageRefIdentity(ref: ReviewImageRef): string {
  if (ref.kind === "none") return "none";
  if (ref.kind === "temp") return `temp:${ref.tempImageId}`;
  return `asset:${ref.assetId}`;
}

export function imageRefEquals(a: ReviewImageRef, b: ReviewImageRef): boolean {
  return imageRefIdentity(a) === imageRefIdentity(b);
}
