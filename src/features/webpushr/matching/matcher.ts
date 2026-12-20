import {
  DEFAULT_MATCH_THRESHOLDS,
  DEFAULT_STOPWORDS,
  type CampaignImageMatchResult,
  type MatchCandidateCampaign,
  type MatchCandidateImage,
  type MatchingConfig,
  type ProductAliasEntry,
  type ScoredImageCandidate,
} from "./matching-model";

const EXPORT_SUFFIXES = new Set([
  "banner",
  "final",
  "rev",
  "revisi",
  "resize",
  "resized",
  "compressed",
  "optimized",
  "webp",
  "jpg",
  "jpeg",
  "png",
  "copy",
  "edit",
  "edited",
  "draft",
  "kv",
  "push",
  "notif",
  "notification",
  "v1",
  "v2",
  "v3",
  "v4",
  "fa",
  "hires",
  "lowres",
  "500px",
  "1200x628",
  "1080x1080",
]);

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  mar: 3,
  march: 3,
  maret: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  agustus: 8,
  agt: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  oktober: 10,
  okt: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  desember: 12,
  des: 12,
};

function stripExtension(name: string): string {
  const base = name.split("/").pop() ?? name;
  return base.replace(/\.(webp|jpe?g|png|gif|bmp|avif)$/i, "");
}

function toValidDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export interface NormalizedFilename {
  /** Normalized phrase with dates and export suffixes removed (original filename untouched). */
  normalized: string;
  tokens: string[];
  detectedDate: string | null;
}

/**
 * Extracts a date token separately so wrong filename dates never break exact product matches.
 */
export function normalizeImageFilename(originalFileName: string): NormalizedFilename {
  let working = stripExtension(originalFileName)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  let detectedDate: string | null = null;

  // YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD
  working = working.replace(/(?:^|[^0-9])(20\d{2})[-_.\s](\d{1,2})[-_.\s](\d{1,2})(?=[^0-9]|$)/g, (m, y, mo, d) => {
    const parsed = toValidDate(Number(y), Number(mo), Number(d));
    if (parsed && !detectedDate) {
      detectedDate = parsed;
      return " ";
    }
    return m;
  });

  // DD-MM-YYYY / DD_MM_YYYY
  working = working.replace(/(?:^|[^0-9])(\d{1,2})[-_.\s](\d{1,2})[-_.\s](20\d{2})(?=[^0-9]|$)/g, (m, d, mo, y) => {
    const parsed = toValidDate(Number(y), Number(mo), Number(d));
    if (parsed && !detectedDate) {
      detectedDate = parsed;
      return " ";
    }
    return m;
  });

  // Compact YYYYMMDD
  working = working.replace(/(?:^|[^0-9])(20\d{2})(\d{2})(\d{2})(?=[^0-9]|$)/g, (m, y, mo, d) => {
    const parsed = toValidDate(Number(y), Number(mo), Number(d));
    if (parsed && !detectedDate) {
      detectedDate = parsed;
      return " ";
    }
    return m;
  });

  // DD Mon YYYY / DD Month
  working = working.replace(
    /(?:^|[^a-z0-9])(\d{1,2})[-_\s]+([a-z]{3,9})(?:[-_\s]+(20\d{2}))?(?=[^a-z0-9]|$)/g,
    (m, d, mon, y) => {
      const month = MONTH_NAME_MAP[mon];
      if (!month) return m;
      const year = y ? Number(y) : 2026;
      const parsed = toValidDate(year, month, Number(d));
      if (parsed && !detectedDate) {
        detectedDate = y ? parsed : `${String(month).padStart(2, "0")}-${String(Number(d)).padStart(2, "0")}`;
        return " ";
      }
      return m;
    },
  );

  // Convert separators to token boundaries while preserving numbers & model identifiers (e.g. xl7, 3, 5).
  working = working
    .replace(/[_.\-/()[\]]+/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const rawTokens = working ? working.split(" ") : [];
  // Strip trailing export suffixes & resolution tokens (e.g. 500x250, 1200x628) without stripping model numbers like "xl7" or "5".
  const filtered = rawTokens.filter((tok) => {
    if (!tok) return false;
    if (/^\d{3,4}x\d{3,4}$/.test(tok)) return false;
    if (EXPORT_SUFFIXES.has(tok)) return false;
    return true;
  });

  // Trim pure leading sequence numbers only when at least one non-numeric token remains.
  let finalTokens = filtered;
  while (
    finalTokens.length > 1 &&
    /^\d{1,2}$/.test(finalTokens[0]!) &&
    finalTokens[1] !== "door" &&
    finalTokens[1] !== "pintu"
  ) {
    finalTokens = finalTokens.slice(1);
  }

  return {
    normalized: finalTokens.join(" "),
    tokens: finalTokens,
    detectedDate,
  };
}

export function normalizePhrase(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_.\-/()[\]:;,!?'"“”‘’]+/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractDistinctiveTokens(
  input: string,
  stopwords: ReadonlySet<string>,
): string[] {
  const norm = normalizePhrase(input);
  if (!norm) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tok of norm.split(" ")) {
    if (!tok || tok.length < 2) continue;
    // Keep short meaningful alphanumeric model tokens like "xl7", "gv", "apv", "3d", "5d".
    if (stopwords.has(tok)) continue;
    if (/^\d+$/.test(tok)) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

/**
 * Extracts meaningful slug tokens from an article URL pathname ONLY (query string ignored).
 */
export function extractUrlSlugTokens(
  urlStr: string,
  stopwords: ReadonlySet<string>,
): string[] {
  if (!urlStr.trim()) return [];
  try {
    const parsed = new URL(urlStr.trim());
    const pathname = decodeURIComponent(parsed.pathname);
    return extractDistinctiveTokens(pathname, stopwords);
  } catch {
    return [];
  }
}

function phraseContains(haystackNorm: string, needleNorm: string): boolean {
  if (!haystackNorm || !needleNorm) return false;
  return ` ${haystackNorm} `.includes(` ${needleNorm} `);
}

function detectCanonicalAliases(
  normalizedText: string,
  aliases: readonly ProductAliasEntry[],
): ProductAliasEntry[] {
  if (!normalizedText || aliases.length === 0) return [];
  const compactHaystack = normalizedText.replace(/\s+/g, "");

  // Sort longest alias first so "ertiga hybrid" matches before "ertiga", "jimny 5 door" before "jimny".
  const flat = aliases
    .flatMap((entry) =>
      entry.aliases.map((alias) => ({
        entry,
        norm: normalizePhrase(alias),
        compact: normalizePhrase(alias).replace(/\s+/g, ""),
      })),
    )
    .filter((a) => a.norm.length >= 2)
    .sort((a, b) => b.norm.length - a.norm.length);

  const matchedCanonicals = new Set<string>();
  const matched: ProductAliasEntry[] = [];
  for (const item of flat) {
    const hit =
      phraseContains(normalizedText, item.norm) ||
      (item.compact.length >= 5 && compactHaystack.includes(item.compact));
    if (!hit) continue;
    // Prevent base model ("ertiga") from also triggering if specific variant ("ertiga hybrid") already matched.
    if (item.entry.variantMarkers.includes("base")) {
      const siblingVariantHit = matched.some(
        (m) =>
          m.canonical.startsWith(`${item.entry.canonical} `) &&
          !m.variantMarkers.includes("base"),
      );
      if (siblingVariantHit) continue;
    }
    if (!matchedCanonicals.has(item.entry.canonical)) {
      matchedCanonicals.add(item.entry.canonical);
      matched.push(item.entry);
    }
  }
  return matched;
}

function checkDateTieBreak(
  campaignDate: string | null,
  imageDate: string | null,
): { same: boolean; mismatch: boolean } {
  if (!campaignDate || !imageDate) return { same: false, mismatch: false };
  if (imageDate.length === 5) {
    // MM-DD comparison
    return campaignDate.slice(5) === imageDate
      ? { same: true, mismatch: false }
      : { same: false, mismatch: true };
  }
  return campaignDate === imageDate
    ? { same: true, mismatch: false }
    : { same: false, mismatch: true };
}

function tokenOverlapRatio(a: readonly string[], b: readonly string[]): { ratio: number; shared: string[] } {
  if (a.length === 0 || b.length === 0) return { ratio: 0, shared: [] };
  const setB = new Set(b);
  const shared = a.filter((t) => setB.has(t));
  const denom = Math.min(a.length, b.length);
  return { ratio: denom > 0 ? shared.length / denom : 0, shared };
}

export function scoreCampaignImagePair(
  campaign: MatchCandidateCampaign,
  image: MatchCandidateImage,
  config: MatchingConfig = {},
): ScoredImageCandidate {
  const stopwords = config.stopwords ?? DEFAULT_STOPWORDS;
  const aliases = config.aliases ?? [];

  const imgNorm = normalizeImageFilename(image.originalFileName);
  const rawImgBaseNorm = normalizePhrase(stripExtension(image.originalFileName));

  const refFilename = campaign.imageReference?.filename
    ? normalizePhrase(stripExtension(campaign.imageReference.filename))
    : "";
  const refLabelNorm = campaign.imageReference?.label
    ? normalizePhrase(campaign.imageReference.label)
    : "";
  const campaignNameNorm = normalizePhrase(campaign.campaignName);
  const titleNorm = normalizePhrase(campaign.notificationTitle);
  const messageNorm = normalizePhrase(campaign.notificationMessage);
  const urlSlugTokens = extractUrlSlugTokens(campaign.targetUrl, stopwords);
  const articleRefSlugTokens =
    campaign.imageReference?.type === "article_url" && campaign.imageReference.url
      ? extractUrlSlugTokens(campaign.imageReference.url, stopwords)
      : [];

  const combinedUrlTokens = Array.from(new Set([...urlSlugTokens, ...articleRefSlugTokens]));
  const titleTokens = extractDistinctiveTokens(campaign.notificationTitle, stopwords);
  const msgTokens = extractDistinctiveTokens(campaign.notificationMessage, stopwords);
  const imgTokens = Array.from(
    new Set(
      imgNorm.tokens.filter(
        (t) => t.length >= 2 && !stopwords.has(t) && !/^\d+$/.test(t),
      ),
    ),
  );

  let score = 0;
  const reasons: string[] = [];
  let exactSignal = false;
  let variantMismatch = false;

  // 1. Exact referenced filename (highest priority)
  if (refFilename && (rawImgBaseNorm === refFilename || imgNorm.normalized === refFilename)) {
    score = Math.max(score, 100);
    reasons.push("Referenced filename matches");
    exactSignal = true;
  }

  // 2. Exact product label from Image column
  const imgAliases = detectCanonicalAliases(imgNorm.normalized, aliases);
  const refLabelAliases = detectCanonicalAliases(refLabelNorm, aliases);
  const titleAliases = detectCanonicalAliases(`${campaignNameNorm} ${titleNorm}`, aliases);
  const campaignAliases = refLabelAliases.length > 0 ? refLabelAliases : titleAliases;

  if (refLabelNorm && imgNorm.normalized) {
    const cleanedRefTokens = extractDistinctiveTokens(refLabelNorm, stopwords);
    const cleanedRef = cleanedRefTokens.join(" ");
    const exactMultiWordSubject =
      imgNorm.tokens.length >= 2 &&
      imgNorm.normalized.length >= 6 &&
      phraseContains(refLabelNorm, imgNorm.normalized);
    if (
      exactMultiWordSubject ||
      (cleanedRef && (imgNorm.normalized === cleanedRef || phraseContains(imgNorm.normalized, cleanedRef)))
    ) {
      // Guard: if campaign label says "ertiga" (base) and image says "ertiga hybrid", flag variant mismatch.
      if (campaignAliases.length > 0 && imgAliases.length > 0) {
        const sameExact = campaignAliases.some((ca) =>
          imgAliases.some((ia) => ia.canonical === ca.canonical),
        );
        if (sameExact) {
          score = Math.max(score, 92);
          reasons.push("Exact product name");
          exactSignal = true;
        } else {
          variantMismatch = true;
          score = Math.max(score, 50);
          reasons.push("Model variant differs");
        }
      } else {
        score = Math.max(score, 92);
        reasons.push("Exact product label match");
        exactSignal = true;
      }
    }
  }

  // 3. Exact normalized product/subject phrase & alias matching
  if (campaignAliases.length > 0 && imgAliases.length > 0) {
    const exactAliasMatch = campaignAliases.find((ca) =>
      imgAliases.some((ia) => ia.canonical === ca.canonical),
    );
    if (exactAliasMatch) {
      if (!exactSignal) {
        score = Math.max(score, refLabelAliases.length > 0 ? 90 : 86);
        reasons.push(`Exact product alias (${exactAliasMatch.canonical})`);
        exactSignal = true;
      }
    } else {
      // Both mention known models, but different models/variants!
      variantMismatch = true;
      reasons.push("Different model or variant");
    }
  }

  // Check exact subject phrase against campaign title/name when no alias rule matched
  if (!exactSignal && !variantMismatch && imgNorm.normalized.length >= 4 && imgTokens.length > 0) {
    if (
      (titleNorm && phraseContains(titleNorm, imgNorm.normalized)) ||
      (campaignNameNorm && phraseContains(campaignNameNorm, imgNorm.normalized))
    ) {
      score = Math.max(score, 86);
      reasons.push("Subject phrase matches campaign title");
      exactSignal = true;
    }
  }

  // 4. Strong article URL slug similarity (pathname only; query string ignored)
  if (!variantMismatch && combinedUrlTokens.length > 0 && imgTokens.length > 0) {
    const slugOverlap = tokenOverlapRatio(combinedUrlTokens, imgTokens);
    if (slugOverlap.shared.length >= 2 && slugOverlap.ratio >= 0.6) {
      const s = Math.min(88, Math.round(58 + slugOverlap.ratio * 30));
      if (s > score) score = s;
      reasons.push(`Article URL slug match (${slugOverlap.shared.slice(0, 3).join(", ")})`);
    } else if (slugOverlap.shared.length >= 1 && imgTokens.length === 1 && slugOverlap.shared[0]!.length >= 4) {
      const s = 68;
      if (s > score) score = s;
      reasons.push(`URL keyword match (${slugOverlap.shared[0]})`);
    }
  }

  // 5. Campaign title keyword similarity (distinctive tokens only)
  if (!variantMismatch && titleTokens.length > 0 && imgTokens.length > 0) {
    const titleOverlap = tokenOverlapRatio(titleTokens, imgTokens);
    if (titleOverlap.shared.length >= 2) {
      const s = Math.min(82, Math.round(48 + titleOverlap.ratio * 34));
      if (s > score) score = s;
      reasons.push(`Title keywords (${titleOverlap.shared.slice(0, 3).join(", ")})`);
    } else if (titleOverlap.shared.length === 1 && titleOverlap.shared[0]!.length >= 4) {
      const s = 64;
      if (s > score) score = s;
      reasons.push(`Title keyword (${titleOverlap.shared[0]})`);
    }
  }

  // 6. Campaign description keyword similarity (weaker signal)
  if (!variantMismatch && msgTokens.length > 0 && imgTokens.length > 0) {
    const msgOverlap = tokenOverlapRatio(msgTokens, imgTokens);
    if (msgOverlap.shared.length >= 2 && score < 60) {
      score = Math.max(score, Math.min(68, Math.round(40 + msgOverlap.ratio * 28)));
      reasons.push(`Description keywords (${msgOverlap.shared.slice(0, 3).join(", ")})`);
    }
  }

  // 7. Folder context (tiny contextual boost only when there is already a real content signal)
  if (score >= 40 && image.folderKind === "push") {
    score = Math.min(100, score + 4);
    reasons.push("Push Notification folder");
  }

  // 8. Filename date as a WEAK tie-breaker only (never creates a match alone; mismatch never drops exact product match)
  const dateCheck = checkDateTieBreak(campaign.plannedDate, imgNorm.detectedDate);
  let dateTieBreakerApplied = false;
  if (score > 0 && dateCheck.same) {
    score = Math.min(100, score + 3);
    dateTieBreakerApplied = true;
    reasons.push("Filename date matches");
  } else if (dateCheck.mismatch) {
    reasons.push("Filename date differs from campaign date");
  }

  // Safety cap: if no content signal matched (only date/folder/stopwords), score stays 0!
  if (variantMismatch && score > 55) {
    score = 55;
  }

  return {
    imageId: image.id,
    fileName: image.originalFileName,
    score: Math.max(0, Math.min(100, score)),
    reasons: reasons.length > 0 ? reasons : ["No distinctive keyword match"],
    filenameDateMismatch: dateCheck.mismatch,
    dateTieBreakerApplied,
    variantMismatch,
    exactSignal,
  };
}

/**
 * Deterministically matches campaigns to processed images.
 * - Preserves locked manual/no_image assignments unless forceResetManual is true.
 * - Deduplicates identical checksums during candidate ranking.
 * - Flags shared-image conflicts as ambiguous rather than silently assigning the same image twice.
 */
export function matchCampaignImages(
  campaigns: readonly MatchCandidateCampaign[],
  images: readonly MatchCandidateImage[],
  previous: ReadonlyMap<string, CampaignImageMatchResult> = new Map(),
  config: MatchingConfig & { forceResetManual?: boolean } = {},
): CampaignImageMatchResult[] {
  const thresholds = {
    highConfidence: config.thresholds?.highConfidence ?? DEFAULT_MATCH_THRESHOLDS.highConfidence,
    reviewConfidence: config.thresholds?.reviewConfidence ?? DEFAULT_MATCH_THRESHOLDS.reviewConfidence,
    minMargin: config.thresholds?.minMargin ?? DEFAULT_MATCH_THRESHOLDS.minMargin,
  };

  // Use canonical non-duplicate images as primary matching candidates to avoid false duplicate ties.
  const primaryImages = images.filter((img) => !img.duplicateOfId);

  const draftResults: CampaignImageMatchResult[] = campaigns.map((campaign) => {
    const prev = previous.get(campaign.id);
    if (prev?.locked && !config.forceResetManual) {
      return { ...prev, conflictWithCampaignIds: [] };
    }

    const candidates = primaryImages
      .map((img) => scoreCampaignImagePair(campaign, img, config))
      .sort((a, b) => b.score - a.score || a.fileName.localeCompare(b.fileName));

    const top = candidates[0];
    const second = candidates[1];

    if (!top || top.score < thresholds.reviewConfidence) {
      return {
        campaignId: campaign.id,
        status: "unmatched",
        imageId: null,
        score: top?.score ?? 0,
        reasons: top && top.score > 0 ? top.reasons : ["No matching image found"],
        candidates: candidates.slice(0, 8),
        conflictWithCampaignIds: [],
        locked: false,
      };
    }

    const margin = second ? top.score - second.score : 100;
    if (second && second.score >= thresholds.reviewConfidence && margin < thresholds.minMargin) {
      return {
        campaignId: campaign.id,
        status: "ambiguous",
        imageId: null,
        score: top.score,
        reasons: ["Multiple plausible image candidates"],
        candidates: candidates.slice(0, 8),
        conflictWithCampaignIds: [],
        locked: false,
      };
    }

    if (top.score >= thresholds.highConfidence && !top.variantMismatch) {
      return {
        campaignId: campaign.id,
        status: "matched",
        imageId: top.imageId,
        score: top.score,
        reasons: top.reasons,
        candidates: candidates.slice(0, 8),
        conflictWithCampaignIds: [],
        locked: false,
      };
    }

    return {
      campaignId: campaign.id,
      status: "needs_review",
      imageId: top.imageId,
      score: top.score,
      reasons: top.reasons,
      candidates: candidates.slice(0, 8),
      conflictWithCampaignIds: [],
      locked: false,
    };
  });

  // Detect shared-image conflicts across auto-matched (non-locked, non-explicit-reuse) campaigns.
  const claimants = new Map<string, string[]>();
  for (const r of draftResults) {
    if (!r.imageId || r.status === "no_image") continue;
    if (r.locked && r.allowSharedReuse) continue;
    const list = claimants.get(r.imageId) ?? [];
    list.push(r.campaignId);
    claimants.set(r.imageId, list);
  }

  for (const r of draftResults) {
    if (!r.imageId) continue;
    const users = claimants.get(r.imageId) ?? [];
    if (users.length > 1) {
      const others = users.filter((id) => id !== r.campaignId);
      r.conflictWithCampaignIds = others;
      // Do not overwrite manual assignments; demote automatic conflicts to ambiguous.
      if (!r.locked) {
        r.status = "ambiguous";
        r.reasons = [
          "Multiple campaigns matched the same image",
          ...r.reasons.filter((x) => x !== "Multiple campaigns matched the same image"),
        ];
      }
    }
  }

  return draftResults;
}
