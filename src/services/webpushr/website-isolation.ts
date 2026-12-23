import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type {
  WebpushrOwnershipStatus,
} from "@/features/webpushr/connections-model";
import {
  isWebpushrBulkDeliveryEnabled,
  type BatchStatus,
} from "@/features/webpushr/batches/batch-model";
import { isWebpushrDeliveryEnabled } from "@/features/webpushr/campaigns/scheduling-model";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import {
  requireWebsiteConnectionForOperation,
  getRawWebsiteConnectionById,
  type StoredWebpushrWebsiteConnection,
  type WebpushrConnectionsStoreOptions,
} from "./connections-store";
import { WebpushrError } from "./errors";

const WORKSPACE_ID = "default";
const UUID_SCHEMA = z.string().uuid();

export interface ScopedCampaignOwnership {
  id: string;
  connectionId?: string | null;
  connectionOwnershipStatus?: WebpushrOwnershipStatus | null;
  reviewedAt?: string | null;
  providerCampaignId?: string | null;
}

export interface ScopedDeliveryStat {
  campaignId: string;
  connectionId?: string | null;
  providerCampaignId?: string | null;
}

/**
 * Strictly validates an explicit connectionId.
 * Never defaults to a singleton, never trusts client-supplied fingerprints,
 * and never substitutes another website connection.
 */
export function assertExplicitConnectionId(raw: unknown): string {
  const parsed = UUID_SCHEMA.safeParse(typeof raw === "string" ? raw.trim() : raw);
  if (!parsed.success) {
    throw new WebpushrError(
      "An explicit valid website connectionId (UUID) is required.",
      400,
      "validation_error",
    );
  }
  return parsed.data;
}

/**
 * Checks whether a campaign's approval is stale after credential rotation
 * or website verification reset (e.g., URL change).
 */
export function isApprovalStaleForConnection(
  campaign: Pick<ScopedCampaignOwnership, "reviewedAt">,
  connection: Pick<StoredWebpushrWebsiteConnection, "credentialsRotatedAt" | "verifiedAt">,
): boolean {
  if (!connection.verifiedAt) return true;
  if (!connection.credentialsRotatedAt) return false;
  if (!campaign.reviewedAt) return true;
  const rotatedMs = Date.parse(connection.credentialsRotatedAt);
  const reviewedMs = Date.parse(campaign.reviewedAt);
  if (!Number.isFinite(rotatedMs) || !Number.isFinite(reviewedMs)) return true;
  return rotatedMs > reviewedMs;
}

/**
 * Central delivery gate enforcing:
 * 1. Global delivery flag(s) (subordinate to env configuration).
 * 2. Explicit connectionId lookup (no fallback, no client fingerprint trust).
 * 3. Enabled + verified connection + per-connection deliveryEnabled === true.
 * 4. Campaign assigned ownership matching the exact connectionId.
 * 5. Non-stale approval relative to credential rotation / URL verification.
 */
export async function resolveScopedConnectionForDelivery(
  rawConnectionId: unknown,
  campaign: ScopedCampaignOwnership,
  opts: WebpushrConnectionsStoreOptions & {
    bulk?: boolean;
    globalDeliveryEnabled?: boolean;
    globalBulkEnabled?: boolean;
  },
) {
  const globalLive = opts.globalDeliveryEnabled ?? isWebpushrDeliveryEnabled();
  if (!globalLive) {
    throw new WebpushrError(
      "Live campaign delivery is disabled globally (WEBPUSHR_DELIVERY_ENABLED=false).",
      403,
      "configuration_required",
    );
  }
  if (opts.bulk) {
    const bulkLive = opts.globalBulkEnabled ?? isWebpushrBulkDeliveryEnabled();
    if (!bulkLive) {
      throw new WebpushrError(
        "Bulk campaign delivery is disabled globally (WEBPUSHR_BULK_DELIVERY_ENABLED=false).",
        403,
        "configuration_required",
      );
    }
  }

  const connectionId = assertExplicitConnectionId(rawConnectionId);
  if (
    campaign.connectionOwnershipStatus !== "assigned" ||
    !campaign.connectionId
  ) {
    throw new WebpushrError(
      "Campaign has unassigned or ambiguous website ownership. An administrator must assign and reapprove it before delivery.",
      409,
      "conflict",
    );
  }
  if (campaign.connectionId !== connectionId) {
    throw new WebpushrError(
      "Campaign belongs to a different website connection. Cross-website delivery is blocked.",
      409,
      "conflict",
    );
  }

  const resolved = await requireWebsiteConnectionForOperation(connectionId, opts, {
    requireDeliveryEnabled: true,
  });

  if (isApprovalStaleForConnection(campaign, resolved.record)) {
    throw new WebpushrError(
      "Campaign approval is stale after credential rotation or website change. Reapprove before scheduling.",
      409,
      "conflict",
    );
  }

  return resolved;
}

/**
 * Validates that every campaign in a scheduling batch belongs exclusively to
 * the exact target connectionId with assigned ownership. Rejects mixed batches.
 */
export function validateSingleWebsiteBatch(
  rawConnectionId: unknown,
  campaigns: readonly ScopedCampaignOwnership[],
): { connectionId: string } {
  const connectionId = assertExplicitConnectionId(rawConnectionId);
  if (campaigns.length === 0) {
    throw new WebpushrError("Select at least one campaign for scheduling.", 400, "validation_error");
  }
  for (const c of campaigns) {
    if (c.connectionOwnershipStatus !== "assigned" || !c.connectionId) {
      throw new WebpushrError(
        `Campaign "${c.id}" has unassigned or ambiguous website ownership and cannot be scheduled.`,
        409,
        "conflict",
      );
    }
    if (c.connectionId !== connectionId) {
      throw new WebpushrError(
        "Mixed-website scheduling batches are not allowed. Every campaign must belong to the same website connection.",
        409,
        "conflict",
      );
    }
  }
  return { connectionId };
}

/**
 * Scoped provider identity preventing cross-site numeric ID collisions (e.g. "117").
 */
export function buildScopedProviderIdentityKey(
  connectionId: string,
  providerCampaignId: string,
): string {
  return `${assertExplicitConnectionId(connectionId)}:${providerCampaignId.trim()}`;
}

/**
 * Strict server-side campaign filter scoped to an explicit connectionId.
 * Keeps historical rows readable even when the owning connection is disabled.
 */
export function scopeCampaignsByConnection<T extends ScopedCampaignOwnership>(
  campaigns: readonly T[],
  rawConnectionId: unknown,
): T[] {
  const connectionId = assertExplicitConnectionId(rawConnectionId);
  return campaigns.filter(
    (c) => c.connectionOwnershipStatus === "assigned" && c.connectionId === connectionId,
  );
}

/**
 * Strict server-side delivery stats filter scoped to an explicit connectionId.
 */
export function scopeStatsByConnection<T extends ScopedDeliveryStat>(
  stats: readonly T[],
  rawConnectionId: unknown,
): T[] {
  const connectionId = assertExplicitConnectionId(rawConnectionId);
  return stats.filter((s) => s.connectionId === connectionId);
}

/**
 * Blocks silent cross-website reconciliation in Combined Performance Reports.
 */
export function assertReconciliationSameWebsite(
  campaign: ScopedCampaignOwnership,
  activeConnectionId: string,
): void {
  const connId = assertExplicitConnectionId(activeConnectionId);
  if (campaign.connectionOwnershipStatus !== "assigned" || campaign.connectionId !== connId) {
    throw new WebpushrError(
      "Cannot reconcile a campaign belonging to a different or unassigned website connection.",
      409,
      "conflict",
    );
  }
}

/**
 * Revalidates an in-flight batch's original binding — prevents website switching
 * from redirecting active operations to a different website.
 */
export function assertBatchBindingUnchanged(
  batch: { id: string; connectionId: string | null; status: BatchStatus },
  requestedConnectionId: string,
): void {
  const reqId = assertExplicitConnectionId(requestedConnectionId);
  if (!batch.connectionId) {
    throw new WebpushrError(
      "Legacy batch has no explicit website connection binding.",
      409,
      "conflict",
    );
  }
  if (batch.connectionId !== reqId) {
    throw new WebpushrError(
      "In-flight batch is permanently bound to its original website connection.",
      409,
      "conflict",
    );
  }
}

export interface ClaimV2Params {
  connectionId: string;
  campaignId: string;
  expectedRevision: string;
  operationId: string;
  requestedBy: string | null;
  connectionFingerprint: string;
  sendAtFormatted: string;
  plannedAtIso: string;
  timezone: string;
  imageAssetId: string | null;
}

export async function claimCampaignScheduleV2(
  params: ClaimV2Params,
  dbOverride?: SupabaseClient,
): Promise<{
  claimed: boolean;
  reason?: string;
  attemptId?: string;
  providerCampaignId?: string | null;
}> {
  const db = dbOverride ?? createSupabaseAdminClient();
  const { data, error } = await db.rpc("claim_webpushr_campaign_schedule_v2", {
    p_connection_id: params.connectionId,
    p_campaign_id: params.campaignId,
    p_expected_revision: params.expectedRevision,
    p_operation_id: params.operationId,
    p_requested_by: params.requestedBy,
    p_connection_fingerprint: params.connectionFingerprint,
    p_send_at_formatted: params.sendAtFormatted,
    p_planned_at: params.plannedAtIso,
    p_timezone: params.timezone,
    p_image_asset_id: params.imageAssetId,
  });
  if (error) {
    throw new WebpushrError(
      "Could not claim campaign scheduling slot.",
      503,
      "storage_error",
    );
  }
  const obj = (data ?? {}) as Record<string, unknown>;
  return {
    claimed: Boolean(obj.claimed),
    reason: typeof obj.reason === "string" ? obj.reason : undefined,
    attemptId: typeof obj.attempt_id === "string" ? obj.attempt_id : undefined,
    providerCampaignId:
      typeof obj.provider_campaign_id === "string" ? obj.provider_campaign_id : null,
  };
}

/**
 * Administrator-only explicit assignment for legacy_unassigned / ambiguous campaigns.
 * Always resets review_status to 'needs_review' so reapproval is mandatory before delivery.
 */
export async function assignLegacyCampaignsToConnection(
  input: {
    connectionId: string;
    campaignIds: readonly string[];
    actorUserId: string;
    reason?: string;
    confirmOwnership: true;
  },
  opts: WebpushrConnectionsStoreOptions,
): Promise<{ assignedCount: number; skippedIds: string[]; reapprovalRequired: true }> {
  const connectionId = assertExplicitConnectionId(input.connectionId);
  if (input.campaignIds.length === 0) {
    throw new WebpushrError("Select at least one legacy campaign.", 400, "validation_error");
  }
  const targetConn = await getRawWebsiteConnectionById(connectionId, opts);
  if (!targetConn) {
    throw new WebpushrError("Target website connection not found.", 404, "not_found");
  }
  if (!opts.supabaseClientOverride && !getSupabaseSecretKey()) {
    throw new WebpushrError(
      "Legacy campaign assignment requires server-side Supabase configuration.",
      503,
      "configuration_required",
    );
  }

  const db = opts.supabaseClientOverride ?? createSupabaseAdminClient();
  const nowIso = new Date().toISOString();
  const auditNote =
    input.reason?.trim().slice(0, 200) ||
    `Explicitly assigned to ${targetConn.websiteName} (${targetConn.environment}) by administrator.`;

  let assignedCount = 0;
  const skippedIds: string[] = [];

  for (const id of input.campaignIds) {
    const { data, error } = await db
      .from("webpushr_campaigns")
      .update({
        connection_id: connectionId,
        connection_ownership_status: "assigned",
        review_status: "needs_review",
        reviewed_by: input.actorUserId,
        reviewed_at: nowIso,
        review_reason: auditNote,
        updated_by: input.actorUserId,
      })
      .eq("workspace_id", WORKSPACE_ID)
      .eq("id", id)
      .in("connection_ownership_status", ["legacy_unassigned", "ambiguous"])
      .select("id")
      .maybeSingle();

    if (error || !data) {
      skippedIds.push(id);
    } else {
      assignedCount += 1;
    }
  }

  return { assignedCount, skippedIds, reapprovalRequired: true };
}

/**
 * Strict multi-connection resolver for backend operations.
 * - NEVER implicitly selects a website connection, even when only one exists.
 * - NEVER falls back to the legacy singleton table.
 * - When explicitConnectionId is supplied, validates UUID and loads THAT exact
 *   connection strictly (never substituting another website if missing/disabled).
 */
export async function resolveOperationalWebpushrConnection(
  explicitConnectionId?: string | null,
  opts: WebpushrConnectionsStoreOptions & { requireExplicit?: boolean } = { isLocal: false },
): Promise<{
  environment?: "production" | "staging" | "development";
  deliveryEnabled?: boolean;
  updatedAt?: string;
  connected: boolean;
  connectionId: string | null;
  websiteName: string | null;
  websiteUrl: string | null;
  connectionFingerprint: string | null;
  credentials: import("@/features/webpushr/model").WebpushrCredentials | null;
}> {
  if (!explicitConnectionId || !explicitConnectionId.trim()) {
    if (opts.requireExplicit) {
      throw new WebpushrError(
        "An explicit website connectionId (UUID) is required.",
        400,
        "validation_error",
      );
    }
    return {
      connected: false,
      connectionId: null,
      websiteName: null,
      websiteUrl: null,
      connectionFingerprint: null,
      credentials: null,
    };
  }

  const parsedId = assertExplicitConnectionId(explicitConnectionId);
  try {
    const res = await requireWebsiteConnectionForOperation(parsedId, opts);
    return {
      connected: true,
      environment: res.record.environment,
      deliveryEnabled: res.record.deliveryEnabled,
      updatedAt: res.record.updatedAt,
      connectionId: res.record.id,
      websiteName: res.record.websiteName,
      websiteUrl: res.record.websiteUrl,
      connectionFingerprint: res.connectionFingerprint,
      credentials: res.credentials,
    };
  } catch {
    return {
      connected: false,
      connectionId: parsedId,
      websiteName: null,
      websiteUrl: null,
      connectionFingerprint: null,
      credentials: null,
    };
  }
}
