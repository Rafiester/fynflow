import type {
  AllowedRetentionDays,
  AssetLifecycleStatus,
  ManagedAssetReference,
} from "@/features/webpushr/storage/storage-model";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface EligibilityAssetInput {
  id: string;
  sizeBytes: number;
  orphanedAt: string | null;
  deletionState: "active" | "deleting" | "deleted" | "failed";
  missingFile?: boolean;
  references: readonly ManagedAssetReference[];
}

export interface EligibilitySettingsInput {
  imageRetentionDays: AllowedRetentionDays;
  orphanRetentionDays: number;
  nowMs?: number;
}

export interface AssetEligibilityResult {
  lifecycleStatus: AssetLifecycleStatus;
  eligibleForCleanup: boolean;
  cleanupCategory: "expired" | "orphan" | null;
  protectionReason: string | null;
  verifiedDeliveredAt: string | null;
  expiresAt: string | null;
  reclaimableBytes: number;
}

const KNOWN_CAMPAIGN_STATUSES = new Set([
  "draft",
  "scheduling",
  "schedule_unknown",
  "scheduled",
  "sent",
  "failed",
  "cancelled",
]);

/**
 * Single authoritative asset protection & retention evaluator shared by UI,
 * manual cleanup preview/execution, and automatic scheduled cleanup.
 * Server always re-runs this check right before claiming deletion.
 */
export function evaluateAssetEligibility(
  asset: EligibilityAssetInput,
  settings: EligibilitySettingsInput,
): AssetEligibilityResult {
  const nowMs = settings.nowMs ?? Date.now();
  const baseMissing = Boolean(asset.missingFile);

  if (asset.deletionState === "deleting") {
    return {
      lifecycleStatus: "deleting",
      eligibleForCleanup: false,
      cleanupCategory: null,
      protectionReason: "Deletion is currently in progress.",
      verifiedDeliveredAt: null,
      expiresAt: null,
      reclaimableBytes: 0,
    };
  }

  // Case 1: Asset has campaign references
  if (asset.references.length > 0) {
    let hasDraft = false;
    let hasScheduled = false;
    let hasFailed = false;
    let hasUnknown = false;
    let hasSentMissingDelivery = false;
    let latestDeliveredMs: number | null = null;

    for (const ref of asset.references) {
      if (!KNOWN_CAMPAIGN_STATUSES.has(ref.status)) {
        hasUnknown = true;
        continue;
      }
      if (ref.status === "draft") hasDraft = true;
      else if (
        ref.status === "scheduled" ||
        ref.status === "scheduling" ||
        ref.status === "schedule_unknown"
      )
        hasScheduled = true;
      else if (ref.status === "failed") hasFailed = true;
      else if (ref.status === "sent") {
        // Retention anchor (TD-33): actual deliveredAt strictly takes precedence
        // over immutable firstObservedSentAt. Never uses plannedAt.
        const anchor = ref.deliveredAt ?? ref.firstObservedSentAt ?? null;
        if (!anchor) {
          hasSentMissingDelivery = true;
        } else {
          const ms = Date.parse(anchor);
          if (!Number.isFinite(ms)) {
            hasSentMissingDelivery = true;
          } else if (latestDeliveredMs === null || ms > latestDeliveredMs) {
            latestDeliveredMs = ms;
          }
        }
      }
    }

    const latestDeliveredIso =
      latestDeliveredMs !== null ? new Date(latestDeliveredMs).toISOString() : null;

    if (hasUnknown) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Campaign reference status could not be verified.",
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }
    if (hasDraft) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Used by a draft campaign.",
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }
    if (hasScheduled) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Used by a scheduled campaign.",
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }
    if (hasFailed) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Used by a failed campaign that may be retried.",
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }

    // Only sent and/or cancelled references remain.
    if (hasSentMissingDelivery) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Awaiting verified delivery timestamp.",
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }

    if (settings.imageRetentionDays === null) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Retention is set to Never.",
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }

    // All references are cancelled (never delivered) — treat cautiously as protected until detached.
    if (latestDeliveredMs === null) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "protected",
        eligibleForCleanup: false,
        cleanupCategory: null,
        protectionReason: "Linked to a cancelled campaign (no verified delivery date).",
        verifiedDeliveredAt: null,
        expiresAt: null,
        reclaimableBytes: 0,
      };
    }

    const expiresMs = latestDeliveredMs + settings.imageRetentionDays * DAY_MS;
    const expiresIso = new Date(expiresMs).toISOString();

    if (nowMs >= expiresMs) {
      return {
        lifecycleStatus: baseMissing ? "missing_file" : "expired",
        eligibleForCleanup: true,
        cleanupCategory: "expired",
        protectionReason: null,
        verifiedDeliveredAt: latestDeliveredIso,
        expiresAt: expiresIso,
        reclaimableBytes: baseMissing ? 0 : asset.sizeBytes,
      };
    }

    return {
      lifecycleStatus: baseMissing ? "missing_file" : "available",
      eligibleForCleanup: false,
      cleanupCategory: null,
      protectionReason: "Within configured delivery retention period.",
      verifiedDeliveredAt: latestDeliveredIso,
      expiresAt: expiresIso,
      reclaimableBytes: 0,
    };
  }

  // Case 2: Unreferenced (orphan) — requires recorded orphanedAt timestamp!
  if (!asset.orphanedAt) {
    return {
      lifecycleStatus: baseMissing ? "missing_file" : "protected",
      eligibleForCleanup: false,
      cleanupCategory: null,
      protectionReason: "Reference loss timestamp is not recorded yet.",
      verifiedDeliveredAt: null,
      expiresAt: null,
      reclaimableBytes: 0,
    };
  }

  const orphanMs = Date.parse(asset.orphanedAt);
  if (!Number.isFinite(orphanMs)) {
    return {
      lifecycleStatus: baseMissing ? "missing_file" : "protected",
      eligibleForCleanup: false,
      cleanupCategory: null,
      protectionReason: "Unverifiable orphan timestamp.",
      verifiedDeliveredAt: null,
      expiresAt: null,
      reclaimableBytes: 0,
    };
  }

  const orphanExpiresMs = orphanMs + settings.orphanRetentionDays * DAY_MS;
  const orphanExpiresIso = new Date(orphanExpiresMs).toISOString();

  if (nowMs >= orphanExpiresMs) {
    return {
      lifecycleStatus: baseMissing ? "missing_file" : "unreferenced",
      eligibleForCleanup: true,
      cleanupCategory: "orphan",
      protectionReason: null,
      verifiedDeliveredAt: null,
      expiresAt: orphanExpiresIso,
      reclaimableBytes: baseMissing ? 0 : asset.sizeBytes,
    };
  }

  return {
    lifecycleStatus: baseMissing ? "missing_file" : "unreferenced",
    eligibleForCleanup: false,
    cleanupCategory: null,
    protectionReason: "Within orphan grace period.",
    verifiedDeliveredAt: null,
    expiresAt: orphanExpiresIso,
    reclaimableBytes: 0,
  };
}

export function estimateShortenedRetentionEligible(
  assets: readonly EligibilityAssetInput[],
  nextRetentionDays: AllowedRetentionDays,
  orphanRetentionDays: number,
  nowMs = Date.now(),
): { eligibleCount: number; reclaimableBytes: number } {
  let eligibleCount = 0;
  let reclaimableBytes = 0;
  for (const asset of assets) {
    const res = evaluateAssetEligibility(asset, {
      imageRetentionDays: nextRetentionDays,
      orphanRetentionDays,
      nowMs,
    });
    if (res.eligibleForCleanup && res.cleanupCategory === "expired") {
      eligibleCount += 1;
      reclaimableBytes += res.reclaimableBytes;
    }
  }
  return { eligibleCount, reclaimableBytes };
}
