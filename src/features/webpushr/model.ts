import { z } from "zod";

export const DEFAULT_WEBPUSHR_TIMEZONE = "Asia/Jakarta";
export const DEFAULT_WEBPUSHR_DELIVERY_TIME = "11:00";
export const DEFAULT_WEBPUSHR_AUDIENCE = "all_subscribers" as const;

export const WEBPUSHR_COMMON_TIMEZONES = [
  { value: "Asia/Jakarta", label: "Asia/Jakarta (WIB, UTC+7)" },
  { value: "Asia/Makassar", label: "Asia/Makassar (WITA, UTC+8)" },
  { value: "Asia/Jayapura", label: "Asia/Jayapura (WIT, UTC+9)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT, UTC+8)" },
  { value: "UTC", label: "UTC (UTC+0)" },
] as const;

export function isValidIanaTimeZone(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function normalizeWebsiteOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname || /\s/.test(parsed.hostname)) return null;
    // Reject non-origin paths/queries only? Prompt asks to normalize to website origin.
    return parsed.origin;
  } catch {
    return null;
  }
}

export const webpushrWebsiteNameSchema = z
  .string()
  .trim()
  .min(1, "Website name is required.")
  .max(120, "Website name must be 120 characters or fewer.");

export const webpushrWebsiteUrlSchema = z
  .string()
  .trim()
  .min(1, "Website URL is required.")
  .max(2048, "Website URL is too long.")
  .transform((val, ctx) => {
    const origin = normalizeWebsiteOrigin(val);
    if (!origin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid HTTPS website URL without embedded credentials.",
      });
      return z.NEVER;
    }
    return origin;
  });

export const webpushrCredentialsSchema = z
  .object({
    apiKey: z
      .string()
      .trim()
      .regex(/^[\x21-\x7E]{1,512}$/, "Enter a valid Webpushr REST API Key."),
    authToken: z
      .string()
      .trim()
      .regex(/^[\x21-\x7E]{1,512}$/, "Enter a valid Webpushr Authentication Token."),
  })
  .strict();

export type WebpushrCredentials = z.infer<typeof webpushrCredentialsSchema>;

export const webpushrTimezoneSchema = z
  .string()
  .trim()
  .min(1, "Timezone is required.")
  .max(100)
  .refine(isValidIanaTimeZone, "Select a valid IANA timezone.");

export const webpushrDeliveryTimeSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM format (e.g. 11:00).");

export const webpushrAudienceSchema = z.literal(DEFAULT_WEBPUSHR_AUDIENCE);

export const webpushrPreferencesSchema = z
  .object({
    timezone: webpushrTimezoneSchema,
    defaultDeliveryTime: webpushrDeliveryTimeSchema,
    defaultAudience: webpushrAudienceSchema,
  })
  .strict();

export type WebpushrPreferences = z.infer<typeof webpushrPreferencesSchema>;

export const webpushrActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("test"),
      credentials: webpushrCredentialsSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("save"),
      websiteName: webpushrWebsiteNameSchema,
      websiteUrl: webpushrWebsiteUrlSchema,
      credentials: webpushrCredentialsSchema,
      preferences: webpushrPreferencesSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("replace_credentials"),
      websiteName: webpushrWebsiteNameSchema.optional(),
      websiteUrl: webpushrWebsiteUrlSchema.optional(),
      credentials: webpushrCredentialsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("update_preferences"),
      websiteName: webpushrWebsiteNameSchema.optional(),
      websiteUrl: webpushrWebsiteUrlSchema.optional(),
      timezone: webpushrTimezoneSchema,
      defaultDeliveryTime: webpushrDeliveryTimeSchema,
      defaultAudience: webpushrAudienceSchema,
    })
    .strict(),
  z.object({ action: z.literal("disconnect") }).strict(),
]);

export type WebpushrAction = z.infer<typeof webpushrActionSchema>;

export type WebpushrConnectionState =
  | "not_connected"
  | "connected"
  | "verification_failed"
  | "configuration_required";

export interface WebpushrPermissions {
  canConfigure: boolean;
  canTest: boolean;
  canUpdatePreferences: boolean;
  canReplaceCredentials: boolean;
  canDisconnect: boolean;
}

export interface WebpushrStatus {
  state: WebpushrConnectionState;
  connected: boolean;
  credentialsConfigured: boolean;
  encryptionReady: boolean;
  storageMode: "hosted_supabase" | "local_encrypted";
  websiteName: string | null;
  websiteUrl: string | null;
  timezone: string;
  defaultDeliveryTime: string;
  defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
  verifiedAt: string | null;
  updatedAt: string | null;
  permissions: WebpushrPermissions;
}
