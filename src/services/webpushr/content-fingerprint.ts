import { createHash } from "node:crypto";
import { DEFAULT_WEBPUSHR_AUDIENCE } from "@/features/webpushr/model";

export interface SubstantiveContentInput {
  notificationTitle?: string | null;
  notificationMessage?: string | null;
  targetUrl?: string | null;
  imageAssetId?: string | null;
  audience?: string | null;
  connectionFingerprint?: string | null;
}

/**
 * Computes a deterministic server-side SHA-256 fingerprint over substantive
 * notification fields ONLY. Non-substantive fields (campaignName, plannedDate,
 * plannedTime, timezone, remarks) are intentionally excluded so schedule-only
 * adjustments do not invalidate content approval.
 */
export function computeCampaignContentFingerprint(
  input: SubstantiveContentInput,
): string {
  const canonical = JSON.stringify({
    v: 1,
    title: input.notificationTitle ?? "",
    message: input.notificationMessage ?? "",
    url: (input.targetUrl ?? "").trim(),
    imageAssetId: input.imageAssetId ?? null,
    audience: input.audience || DEFAULT_WEBPUSHR_AUDIENCE,
    connectionFingerprint: input.connectionFingerprint ?? null,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Checks whether any substantive copy/image/audience fields changed between
 * two persisted snapshots (ignoring campaignName, date, time, timezone, remarks).
 */
export function hasSubstantiveContentChanged(
  before: Omit<SubstantiveContentInput, "connectionFingerprint">,
  after: Omit<SubstantiveContentInput, "connectionFingerprint">,
): boolean {
  return (
    (before.notificationTitle ?? "") !== (after.notificationTitle ?? "") ||
    (before.notificationMessage ?? "") !== (after.notificationMessage ?? "") ||
    (before.targetUrl ?? "").trim() !== (after.targetUrl ?? "").trim() ||
    (before.imageAssetId ?? null) !== (after.imageAssetId ?? null) ||
    (before.audience || DEFAULT_WEBPUSHR_AUDIENCE) !==
      (after.audience || DEFAULT_WEBPUSHR_AUDIENCE)
  );
}
