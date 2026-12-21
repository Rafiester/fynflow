import { z } from "zod";

export const OBJECT_STORAGE_PROVIDERS = [
  "altare_u3",
  "aws_s3",
  "cloudflare_r2",
  "minio",
  "custom_s3",
] as const;

export type ObjectStorageProvider = (typeof OBJECT_STORAGE_PROVIDERS)[number];

export const OBJECT_STORAGE_CONNECTION_STATUSES = [
  "not_configured",
  "connected",
  "verification_failed",
  "unavailable",
  "disabled",
] as const;

export type ObjectStorageConnectionStatus =
  (typeof OBJECT_STORAGE_CONNECTION_STATUSES)[number];

export interface RegionalEndpointPreset {
  id: string;
  label: string;
  region: string;
  endpoint: string;
}

export interface ObjectStorageProviderPreset {
  id: ObjectStorageProvider;
  label: string;
  shortLabel: string;
  description: string;
  defaultRegion: string;
  defaultEndpoint: string;
  defaultForcePathStyle: boolean;
  requiresCustomEndpoint: boolean;
  regions: readonly RegionalEndpointPreset[];
  docsUrl: string | null;
}

export const ALTARE_U3_REGIONS: readonly RegionalEndpointPreset[] = [
  {
    id: "asia",
    label: "Asia",
    region: "asia",
    endpoint: "https://u3-asia.altare.global",
  },
  {
    id: "europe",
    label: "Europe",
    region: "eu",
    endpoint: "https://u3-eu.altare.global",
  },
  {
    id: "us",
    label: "United States",
    region: "us",
    endpoint: "https://u3-us.altare.global",
  },
  {
    id: "world",
    label: "World (Plus/Business)",
    region: "auto",
    endpoint: "https://u3.altare.global",
  },
];

export const OBJECT_STORAGE_PRESETS: readonly ObjectStorageProviderPreset[] = [
  {
    id: "altare_u3",
    label: "Altare U3",
    shortLabel: "Altare U3",
    description: "S3-compatible object storage with Asia, Europe, and US regional endpoints.",
    defaultRegion: "asia",
    defaultEndpoint: "https://u3-asia.altare.global",
    defaultForcePathStyle: true,
    requiresCustomEndpoint: false,
    regions: ALTARE_U3_REGIONS,
    docsUrl: "https://docs.altare.gg/u3",
  },
  {
    id: "aws_s3",
    label: "AWS S3",
    shortLabel: "AWS S3",
    description: "Amazon Simple Storage Service with Signature Version 4.",
    defaultRegion: "ap-southeast-1",
    defaultEndpoint: "https://s3.ap-southeast-1.amazonaws.com",
    defaultForcePathStyle: false,
    requiresCustomEndpoint: false,
    regions: [
      { id: "ap-southeast-1", label: "Asia Pacific (Singapore)", region: "ap-southeast-1", endpoint: "https://s3.ap-southeast-1.amazonaws.com" },
      { id: "ap-southeast-3", label: "Asia Pacific (Jakarta)", region: "ap-southeast-3", endpoint: "https://s3.ap-southeast-3.amazonaws.com" },
      { id: "us-east-1", label: "US East (N. Virginia)", region: "us-east-1", endpoint: "https://s3.us-east-1.amazonaws.com" },
      { id: "eu-central-1", label: "Europe (Frankfurt)", region: "eu-central-1", endpoint: "https://s3.eu-central-1.amazonaws.com" },
    ],
    docsUrl: "https://docs.aws.amazon.com/AmazonS3/latest/API/Welcome.html",
  },
  {
    id: "cloudflare_r2",
    label: "Cloudflare R2",
    shortLabel: "Cloudflare R2",
    description: "Zero-egress S3-compatible object storage. Enter your account endpoint URL.",
    defaultRegion: "auto",
    defaultEndpoint: "",
    defaultForcePathStyle: true,
    requiresCustomEndpoint: true,
    regions: [],
    docsUrl: "https://developers.cloudflare.com/r2/api/s3/api/",
  },
  {
    id: "minio",
    label: "MinIO",
    shortLabel: "MinIO",
    description: "Self-hosted S3-compatible object storage with path-style addressing.",
    defaultRegion: "us-east-1",
    defaultEndpoint: "",
    defaultForcePathStyle: true,
    requiresCustomEndpoint: true,
    regions: [],
    docsUrl: "https://min.io/docs/minio/linux/developers/go/API.html",
  },
  {
    id: "custom_s3",
    label: "Custom S3 Compatible",
    shortLabel: "Custom S3",
    description: "Any trusted HTTPS S3-compatible endpoint supporting Signature Version 4.",
    defaultRegion: "us-east-1",
    defaultEndpoint: "",
    defaultForcePathStyle: true,
    requiresCustomEndpoint: true,
    regions: [],
    docsUrl: null,
  },
];

export function getObjectStoragePreset(provider: ObjectStorageProvider): ObjectStorageProviderPreset {
  return OBJECT_STORAGE_PRESETS.find((p) => p.id === provider) ?? OBJECT_STORAGE_PRESETS[0]!;
}

export function normalizeObjectPrefix(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/\\+/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
}

/**
 * Builds the standardized Webpushr object key inside an S3-compatible bucket:
 *   `<prefix>/webpushr/v1/<workspace>/<YYYY>/<MM>/<uuid>.webp`
 */
export function buildPrefixedObjectKey(
  prefix: string | null | undefined,
  relativeKey: string,
  workspaceId = "default",
): string {
  const cleanPrefix = normalizeObjectPrefix(prefix);
  const cleanRel = relativeKey.replace(/^\/+/, "");
  const parts = cleanPrefix ? [cleanPrefix, "webpushr", cleanRel] : ["webpushr", cleanRel];
  // Ensure workspace segment is preserved when relativeKey does not already include it.
  if (!cleanRel.startsWith("v1/")) {
    return `${cleanPrefix ? `${cleanPrefix}/` : ""}webpushr/v1/${workspaceId}/${cleanRel}`;
  }
  return parts.join("/");
}

export const objectStorageCredentialsSchema = z
  .object({
    accessKeyId: z
      .string()
      .trim()
      .min(3, "Access Key ID is required.")
      .max(256, "Access Key ID is too long."),
    secretAccessKey: z
      .string()
      .trim()
      .min(8, "Secret Access Key is required.")
      .max(512, "Secret Access Key is too long."),
  })
  .strict();

export type ObjectStorageCredentials = z.infer<typeof objectStorageCredentialsSchema>;

export const bucketNameSchema = z
  .string()
  .trim()
  .min(3, "Bucket name must be at least 3 characters.")
  .max(63, "Bucket name must be 63 characters or fewer.")
  .regex(
    /^[a-z0-9][a-z0-9.-]*[a-z0-9]$/,
    "Bucket name may only contain lowercase letters, numbers, dots, and hyphens.",
  );

export const objectPrefixSchema = z
  .string()
  .trim()
  .max(120, "Object prefix must be 120 characters or fewer.")
  .refine(
    (v) => !v || (!v.includes("..") && !v.includes("\0") && /^[a-zA-Z0-9/_-]+$/.test(v)),
    "Object prefix may only contain letters, numbers, slashes, underscores, and hyphens.",
  )
  .transform((v) => normalizeObjectPrefix(v));

export const objectStorageConfigSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Connection name is required.")
      .max(80, "Connection name must be 80 characters or fewer."),
    provider: z.enum(OBJECT_STORAGE_PROVIDERS),
    endpoint: z
      .string()
      .trim()
      .min(8, "Endpoint URL is required.")
      .max(300, "Endpoint URL is too long."),
    region: z
      .string()
      .trim()
      .min(1, "Region is required.")
      .max(64, "Region is too long.")
      .regex(/^[a-zA-Z0-9-]+$/, "Region may only contain letters, numbers, and hyphens."),
    bucket: bucketNameSchema,
    objectPrefix: objectPrefixSchema.optional().default(""),
    forcePathStyle: z.boolean().default(true),
  })
  .strict();

export type ObjectStorageConfigInput = z.infer<typeof objectStorageConfigSchema>;

export type ObjectStorageErrorCategory =
  | "network"
  | "authentication"
  | "permission_denied"
  | "bucket_not_found"
  | "unsupported_operation"
  | "timeout"
  | "rate_limited"
  | "endpoint_config"
  | "provider_error";

export interface ObjectStorageTestDiagnostics {
  category: ObjectStorageErrorCategory;
  stage: string;
  httpStatus?: number | null;
  providerErrorCode?: string | null;
  networkErrorCode?: string | null;
}

export interface ObjectStorageStageResult {
  connection: boolean;
  authentication: boolean;
  bucketAccess: boolean;
  read: boolean;
  write: boolean;
  delete: boolean;
}

export interface ObjectStorageTestResult {
  ok: boolean;
  status: ObjectStorageConnectionStatus;
  stages: ObjectStorageStageResult;
  failedStage?: keyof ObjectStorageStageResult | null;
  diagnostics?: ObjectStorageTestDiagnostics | null;
  message: string;
  errorCode: string | null;
  checkedAt: string;
  /** True only when live signing dependency is missing (zero external call made). */
  signingUnavailable?: boolean;
}

export function errorCodeCategory(
  code: string | null | undefined,
): ObjectStorageErrorCategory | null {
  if (!code) return null;
  switch (code) {
    case "dns_error":
    case "tls_error":
    case "connection_refused":
    case "connection_reset":
    case "network_error":
      return "network";
    case "timeout":
      return "timeout";
    case "authentication_failed":
    case "signing_error":
      return "authentication";
    case "permission_denied":
    case "access_denied":
      return "permission_denied";
    case "bucket_not_found":
      return "bucket_not_found";
    case "unsupported_operation":
      return "unsupported_operation";
    case "rate_limited":
      return "rate_limited";
    case "invalid_endpoint":
    case "insecure_endpoint":
    case "blocked_endpoint":
    case "untrusted_endpoint":
    case "blocked_redirect":
      return "endpoint_config";
    default:
      return "provider_error";
  }
}

export function errorCategoryLabel(category: ObjectStorageErrorCategory): string {
  switch (category) {
    case "network":
      return "Network / DNS Error";
    case "timeout":
      return "Request Timeout";
    case "authentication":
      return "Authentication Error";
    case "permission_denied":
      return "Permission Denied";
    case "bucket_not_found":
      return "Bucket Not Found";
    case "unsupported_operation":
      return "Unsupported Operation";
    case "rate_limited":
      return "Rate Limited";
    case "endpoint_config":
      return "Endpoint Configuration";
    default:
      return "Provider Error";
  }
}

export interface ObjectStorageUsageInfo {
  referencedAssets: number;
  protectedAssets: number;
  managedBytes: number;
  usedBy: string[];
}

/** Client-safe summary DTO. NEVER includes access keys, secrets, or encrypted envelopes. */
export interface ObjectStorageConnectionSummary {
  id: string;
  name: string;
  provider: ObjectStorageProvider;
  endpoint: string;
  region: string;
  bucket: string;
  objectPrefix: string;
  forcePathStyle: boolean;
  enabled: boolean;
  credentialsConfigured: boolean;
  accessKeyMask: string | null;
  encryptionKeyVersion: string | null;
  connectionStatus: ObjectStorageConnectionStatus;
  lastVerifiedAt: string | null;
  lastErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
  revision: string;
  usage: ObjectStorageUsageInfo;
  hasAssets: boolean;
  canDelete: boolean;
  deleteBlockReason: string | null;
}

export function maskAccessKey(accessKeyId: string): string {
  const clean = accessKeyId.trim();
  if (clean.length <= 4) return "••••";
  return `••••${clean.slice(-4)}`;
}

export function statusBadgeLabel(status: ObjectStorageConnectionStatus): string {
  switch (status) {
    case "connected":
      return "Connected";
    case "verification_failed":
      return "Verification Failed";
    case "unavailable":
      return "Unavailable";
    case "disabled":
      return "Disabled";
    default:
      return "Not Configured";
  }
}

export const DEFAULT_LOCAL_TEST_ENDPOINT = "https://u3-asia.altare.global";
