import type { ExtractedImageReference } from "../import/import-model";

export type MatchStatus =
  | "matched"
  | "needs_review"
  | "ambiguous"
  | "unmatched"
  | "manual"
  | "no_image";

export interface MatchCandidateCampaign {
  id: string;
  sourceRowNumber: number | null;
  plannedDate: string | null;
  campaignName: string;
  notificationTitle: string;
  notificationMessage: string;
  targetUrl: string;
  imageReference: ExtractedImageReference | null;
  /** Optional existing persisted asset ID (used when matching existing drafts). */
  existingAssetId?: string | null;
  existingAssetName?: string | null;
}

export interface MatchCandidateImage {
  id: string;
  originalFileName: string;
  folderLabel: string | null;
  folderKind: "push" | "email" | "root" | "other";
  checksum: string;
  /** When identical bytes appear more than once in the batch, points to the canonical ID. */
  duplicateOfId: string | null;
}

export interface ScoredImageCandidate {
  imageId: string;
  fileName: string;
  score: number;
  reasons: string[];
  filenameDateMismatch: boolean;
  dateTieBreakerApplied: boolean;
  variantMismatch: boolean;
  exactSignal: boolean;
}

export interface CampaignImageMatchResult {
  campaignId: string;
  status: MatchStatus;
  imageId: string | null;
  score: number;
  reasons: string[];
  candidates: ScoredImageCandidate[];
  conflictWithCampaignIds: string[];
  /** True when the user manually assigned/confirmed/skipped this campaign. */
  locked: boolean;
  /** True when user explicitly confirmed reusing a shared image across multiple campaigns. */
  allowSharedReuse?: boolean;
}

export interface MatchingThresholds {
  highConfidence: number;
  reviewConfidence: number;
  minMargin: number;
}

export const DEFAULT_MATCH_THRESHOLDS: MatchingThresholds = {
  highConfidence: 85,
  reviewConfidence: 60,
  minMargin: 15,
};

/**
 * Provider-neutral generic stopwords that must NEVER drive a confident match alone.
 */
export const DEFAULT_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "your",
  "from",
  "that",
  "this",
  "all",
  "new",
  "now",
  "more",
  "get",
  "info",
  "tips",
  "promo",
  "update",
  "artikel",
  "article",
  "berita",
  "news",
  "mobil",
  "car",
  "cars",
  "auto",
  "drive",
  "image",
  "img",
  "banner",
  "push",
  "notif",
  "notification",
  "webpushr",
  "copy",
  "final",
  "rev",
  "edit",
  "resize",
  "kv",
  "suzuki",
  "indonesia",
  "yang",
  "dan",
  "untuk",
  "dengan",
  "dari",
  "bisa",
  "lebih",
  "cara",
  "ini",
  "itu",
  "yuk",
  "cek",
  "simak",
  "lihat",
  "selengkapnya",
  "fitur",
  "harga",
  "test",
]);

export interface ProductAliasEntry {
  /** Canonical normalized product key (e.g., "ertiga hybrid"). */
  canonical: string;
  /** Variant tokens that distinguish sibling models (e.g. ["hybrid"], ["3 door"], ["5 door"]). */
  variantMarkers: string[];
  /** Normalized alias phrases that refer to this exact product variant. */
  aliases: string[];
}

export interface MatchingConfig {
  thresholds?: Partial<MatchingThresholds>;
  stopwords?: ReadonlySet<string>;
  aliases?: readonly ProductAliasEntry[];
}
