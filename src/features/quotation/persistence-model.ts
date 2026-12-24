import { z } from "zod";
import {
  quotationDocumentSchema,
  type QuotationDocument,
} from "./model";
import { type QuotationNumberingMode } from "./numbering";

export const QUOTATION_TEMPLATE_VERSION = "floothink-v1";

export const QUOTATION_STATUSES = [
  "draft",
  "finalized",
  "sent",
  "approved",
  "rejected",
  "archived",
] as const;

export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];
export type NonArchivedQuotationStatus = Exclude<QuotationStatus, "archived">;

export const QUOTATION_STATUS_ACTIONS = [
  "finalize",
  "mark_sent",
  "mark_approved",
  "mark_rejected",
  "archive",
  "restore",
] as const;

export type QuotationStatusAction = (typeof QUOTATION_STATUS_ACTIONS)[number];

export const QUOTATION_STATUS_META: Record<
  QuotationStatus,
  {
    label: string;
    badgeVariant: "neutral" | "info" | "discovery" | "success" | "error" | "secondary";
  }
> = {
  draft: { label: "Draft", badgeVariant: "neutral" },
  finalized: { label: "Finalized", badgeVariant: "info" },
  sent: { label: "Sent", badgeVariant: "discovery" },
  approved: { label: "Approved", badgeVariant: "success" },
  rejected: { label: "Rejected", badgeVariant: "error" },
  archived: { label: "Archived", badgeVariant: "secondary" },
};

/**
 * Only Draft quotations allow direct content editing.
 * Finalized, Sent, Approved, Rejected, and Archived quotations are immutable;
 * changes require creating a new business revision (`R1`, `R2`...).
 */
export function isQuotationContentEditable(status: QuotationStatus): boolean {
  return status === "draft";
}

export function canCreateRevisionFromStatus(status: QuotationStatus): boolean {
  return (
    status === "finalized" ||
    status === "sent" ||
    status === "approved" ||
    status === "rejected"
  );
}

export function getAllowedStatusActions(status: QuotationStatus): QuotationStatusAction[] {
  switch (status) {
    case "draft":
      return ["finalize", "archive"];
    case "finalized":
      return ["mark_sent", "mark_approved", "mark_rejected", "archive"];
    case "sent":
      return ["mark_approved", "mark_rejected", "archive"];
    case "approved":
      return ["archive"];
    case "rejected":
      return ["archive"];
    case "archived":
      return ["restore"];
  }
}

export function resolveNextQuotationStatus(
  currentStatus: QuotationStatus,
  previousStatus: NonArchivedQuotationStatus | null,
  action: QuotationStatusAction,
): { nextStatus: QuotationStatus; nextPreviousStatus: NonArchivedQuotationStatus | null } | null {
  if (!getAllowedStatusActions(currentStatus).includes(action)) return null;

  switch (action) {
    case "finalize":
      return { nextStatus: "finalized", nextPreviousStatus: null };
    case "mark_sent":
      return { nextStatus: "sent", nextPreviousStatus: null };
    case "mark_approved":
      return { nextStatus: "approved", nextPreviousStatus: null };
    case "mark_rejected":
      return { nextStatus: "rejected", nextPreviousStatus: null };
    case "archive":
      return {
        nextStatus: "archived",
        nextPreviousStatus:
          currentStatus === "archived" ? previousStatus : currentStatus,
      };
    case "restore":
      return {
        nextStatus: previousStatus ?? "draft",
        nextPreviousStatus: null,
      };
  }
}

/**
 * Returns true only when the user has entered meaningful content so opening
 * a blank quotation does not create empty database records.
 */
export function hasMeaningfulQuotationContent(doc: QuotationDocument): boolean {
  if (doc.items.length > 0) return true;
  if (doc.header.projectName.trim().length > 0) return true;
  if (doc.header.company.trim().length > 0) return true;
  if (doc.header.attention.trim().length > 0) return true;
  if (doc.header.quoteNumber.trim().length > 0) return true;
  return false;
}

export interface QuotationTotalsSnapshot {
  subtotal: number;
  asfAmount: number;
  totalAfterAsf: number;
  vatAmount: number;
  grandTotal: number;
}

export interface QuotationSummaryRecord {
  id: string;
  workspaceId: string;
  ownerUserId: string;
  /** Optimistic concurrency counter (1, 2, 3...) — separate from business `revisionNumber`. */
  revision: number;
  /** Business revision number (0 = Original, 1 = R1, 2 = R2...). */
  revisionNumber: number;
  parentQuotationId: string | null;
  rootQuotationId: string;
  baseQuoteNumber: string;
  numberingMode: QuotationNumberingMode;
  projectCode: string;
  revisionReason: string;
  sequenceYear: number | null;
  sequenceNumber: number | null;
  status: QuotationStatus;
  previousStatus: NonArchivedQuotationStatus | null;
  templateVersion: string;
  quoteNumber: string;
  clientName: string;
  attention: string;
  projectName: string;
  quotationDate: string;
  totals: QuotationTotalsSnapshot;
  createdBy: string | null;
  updatedBy: string | null;
  finalizedAt: string | null;
  sentAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Present on grouped family list responses. */
  revisionCount?: number;
  isLatestRevision?: boolean;
  familyRevisions?: QuotationSummaryRecord[];
}

export interface QuotationRecord extends QuotationSummaryRecord {
  snapshot: QuotationDocument;
}

export interface QuotationListResponse {
  quotations: QuotationSummaryRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export const quotationSortSchema = z.enum([
  "updated_desc",
  "updated_asc",
  "date_desc",
  "grand_total_desc",
]);

export type QuotationSort = z.infer<typeof quotationSortSchema>;

export const numberingMetaSchema = z
  .object({
    numberingMode: z.enum(["manual", "automatic"]).default("manual"),
    projectCode: z.string().max(48).default(""),
  })
  .optional();

export const createQuotationSchema = z.object({
  document: quotationDocumentSchema,
  numberingMode: z.enum(["manual", "automatic"]).optional(),
  projectCode: z.string().max(48).optional(),
});

export const updateQuotationSchema = z.object({
  expectedRevision: z.number().int().min(1),
  document: quotationDocumentSchema,
  numberingMode: z.enum(["manual", "automatic"]).optional(),
  projectCode: z.string().max(48).optional(),
});

export const transitionQuotationStatusSchema = z.object({
  expectedRevision: z.number().int().min(1),
  action: z.enum(QUOTATION_STATUS_ACTIONS),
  numberingMode: z.enum(["manual", "automatic"]).optional(),
  projectCode: z.string().max(48).optional(),
  prefix: z.string().max(32).optional(),
  manualQuoteNumber: z.string().max(120).optional(),
});

export const duplicateQuotationSchema = z.object({
  keepClientInfo: z.boolean().default(true),
});

export const createRevisionSchema = z.object({
  reason: z.string().max(500).default(""),
});

export const listQuotationsQuerySchema = z.object({
  search: z.string().max(160).optional(),
  status: z.enum(["active", "all", ...QUOTATION_STATUSES]).default("active"),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sort: quotationSortSchema.default("updated_desc"),
  grouped: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v !== "false"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
