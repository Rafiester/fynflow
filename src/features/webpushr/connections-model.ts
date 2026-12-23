import { z } from "zod";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  webpushrCredentialsSchema,
  webpushrWebsiteNameSchema,
  webpushrWebsiteUrlSchema,
  type WebpushrCredentials,
} from "./model";

export const WEBPUSHR_ENVIRONMENTS = ["production", "staging", "development"] as const;
export type WebpushrEnvironment = (typeof WEBPUSHR_ENVIRONMENTS)[number];

export const WEBPUSHR_CONNECTION_STATUSES = [
  "not_configured",
  "connected",
  "verification_failed",
  "disabled",
] as const;
export type WebpushrWebsiteConnectionStatus = (typeof WEBPUSHR_CONNECTION_STATUSES)[number];

export type WebpushrOwnershipStatus = "assigned" | "legacy_unassigned" | "ambiguous";
export type WebpushrAadVersion = 1 | 2;

export const webpushrEnvironmentSchema = z.enum(WEBPUSHR_ENVIRONMENTS);

export const webpushrConnectionPreferencesSchema = z
  .object({
    timezone: z.string().trim().min(1).max(100).default(DEFAULT_WEBPUSHR_TIMEZONE),
    defaultDeliveryTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM format.")
      .default(DEFAULT_WEBPUSHR_DELIVERY_TIME),
    defaultAudience: z.literal(DEFAULT_WEBPUSHR_AUDIENCE).default(DEFAULT_WEBPUSHR_AUDIENCE),
  })
  .strict();

export const createWebpushrConnectionSchema = z
  .object({
    websiteName: webpushrWebsiteNameSchema,
    websiteUrl: webpushrWebsiteUrlSchema,
    environment: webpushrEnvironmentSchema,
    credentials: webpushrCredentialsSchema,
    preferences: webpushrConnectionPreferencesSchema.optional(),
    /**
     * Required because Webpushr POST /v1/authentication does not return website identity.
     * Authentication success alone never implies verified website ownership.
     */
    acknowledgeWebsiteIdentity: z.literal(true, {
      errorMap: () => ({
        message: "Confirm that these API credentials belong to the specified website URL.",
      }),
    }),
  })
  .strict();

export const updateWebpushrConnectionSchema = z
  .object({
    websiteName: webpushrWebsiteNameSchema.optional(),
    websiteUrl: webpushrWebsiteUrlSchema.optional(),
    environment: webpushrEnvironmentSchema.optional(),
    deliveryEnabled: z.boolean().optional(),
    preferences: webpushrConnectionPreferencesSchema.optional(),
  })
  .strict();

export const replaceWebpushrConnectionCredentialsSchema = z
  .object({
    credentials: webpushrCredentialsSchema,
    acknowledgeWebsiteIdentity: z.literal(true, {
      errorMap: () => ({
        message: "Confirm that the replacement API credentials belong to this website.",
      }),
    }),
  })
  .strict();

export function maskWebpushrApiKey(apiKey: string): string {
  const clean = apiKey.trim();
  if (clean.length <= 6) return "••••••";
  return `${clean.slice(0, 3)}••••${clean.slice(-3)}`;
}

export interface WebpushrConnectionUsageInfo {
  campaignCount: number;
  attemptCount: number;
  batchCount: number;
  batchItemCount: number;
  statsCount: number;
}

/** Client-safe redacted summary — never exposes ciphertext, tokens, or raw API keys. */
export interface WebpushrWebsiteConnectionSummary {
  id: string;
  websiteName: string;
  websiteUrl: string;
  environment: WebpushrEnvironment;
  credentialsConfigured: boolean;
  apiKeyMask: string | null;
  encryptionKeyVersion: number | null;
  aadVersion: WebpushrAadVersion;
  connectionStatus: WebpushrWebsiteConnectionStatus;
  enabled: boolean;
  deliveryEnabled: boolean;
  timezone: string;
  defaultDeliveryTime: string;
  defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
  verifiedAt: string | null;
  credentialsRotatedAt: string | null;
  identityAcknowledgedAt: string | null;
  lastErrorCode: string | null;
  isLegacyMigrated: boolean;
  createdAt: string;
  updatedAt: string;
  revision: string;
  usage: WebpushrConnectionUsageInfo;
  canDelete: boolean;
  deleteBlockReason: string | null;
}

export type WebpushrCreateConnectionInput = z.infer<typeof createWebpushrConnectionSchema>;
export type WebpushrUpdateConnectionInput = z.infer<typeof updateWebpushrConnectionSchema>;
export type WebpushrCredentialsInput = WebpushrCredentials;

/**
 * Deterministic legacy ownership classifier.
 * Never guesses ownership for missing or ambiguous fingerprints.
 */
export function classifyLegacyCampaignOwnership(
  connectionFingerprint: string | null | undefined,
  knownConnections: readonly { id: string; fingerprint: string | null }[],
): { connectionId: string | null; ownershipStatus: WebpushrOwnershipStatus } {
  const fp = connectionFingerprint?.trim() ?? "";
  if (!fp) {
    return { connectionId: null, ownershipStatus: "legacy_unassigned" };
  }
  const matches = knownConnections.filter((c) => c.fingerprint === fp);
  if (matches.length === 1) {
    return { connectionId: matches[0]!.id, ownershipStatus: "assigned" };
  }
  if (matches.length > 1) {
    return { connectionId: null, ownershipStatus: "ambiguous" };
  }
  return { connectionId: null, ownershipStatus: "legacy_unassigned" };
}
