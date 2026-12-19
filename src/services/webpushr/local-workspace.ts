import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  type WebpushrCredentials,
  type WebpushrPermissions,
  type WebpushrPreferences,
  type WebpushrStatus,
} from "@/features/webpushr/model";
import { WebpushrClient } from "./client";
import { WebpushrError } from "./errors";
import { createLocalWebpushrStore } from "./local-credentials";

export async function loadLocalWebpushrStatus(permissions: WebpushrPermissions): Promise<WebpushrStatus> {
  const store = createLocalWebpushrStore();
  const record = await store.readRecord();
  if (!record || record.state !== "connected") {
    return {
      state: "not_connected",
      connected: false,
      credentialsConfigured: false,
      encryptionReady: true,
      storageMode: "local_encrypted",
      websiteName: null,
      websiteUrl: null,
      timezone: record?.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE,
      defaultDeliveryTime: record?.defaultDeliveryTime ?? DEFAULT_WEBPUSHR_DELIVERY_TIME,
      defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
      verifiedAt: null,
      updatedAt: record?.updatedAt ?? null,
      permissions,
    };
  }
  return {
    state: "connected",
    connected: true,
    credentialsConfigured: true,
    encryptionReady: true,
    storageMode: "local_encrypted",
    websiteName: record.websiteName,
    websiteUrl: record.websiteUrl,
    timezone: record.timezone,
    defaultDeliveryTime: record.defaultDeliveryTime,
    defaultAudience: record.defaultAudience,
    verifiedAt: record.verifiedAt,
    updatedAt: record.updatedAt,
    permissions,
  };
}

export async function testLocalWebpushrConnection(
  candidate?: WebpushrCredentials,
): Promise<{ verifiedAt: string }> {
  const store = createLocalWebpushrStore();
  const credentials = candidate ?? (await store.loadCredentials())?.credentials;
  if (!credentials) {
    throw new WebpushrError(
      "Save Webpushr credentials before testing the connection.",
      400,
      "validation_error",
    );
  }
  const client = new WebpushrClient(credentials);
  return client.verifyAuthentication();
}

export async function saveLocalWebpushrConnection(input: {
  websiteName: string;
  websiteUrl: string;
  credentials: WebpushrCredentials;
  preferences?: WebpushrPreferences;
}): Promise<{ verifiedAt: string }> {
  const client = new WebpushrClient(input.credentials);
  const { verifiedAt } = await client.verifyAuthentication();

  const store = createLocalWebpushrStore();
  const previous = await store.readRecord();
  await store.saveConnection({
    websiteName: input.websiteName,
    websiteUrl: input.websiteUrl,
    credentials: input.credentials,
    verifiedAt,
    timezone: input.preferences?.timezone ?? previous?.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE,
    defaultDeliveryTime:
      input.preferences?.defaultDeliveryTime ?? previous?.defaultDeliveryTime ?? DEFAULT_WEBPUSHR_DELIVERY_TIME,
    defaultAudience: input.preferences?.defaultAudience ?? DEFAULT_WEBPUSHR_AUDIENCE,
  });
  return { verifiedAt };
}

export async function replaceLocalWebpushrCredentials(input: {
  websiteName?: string;
  websiteUrl?: string;
  credentials: WebpushrCredentials;
}): Promise<{ verifiedAt: string }> {
  const store = createLocalWebpushrStore();
  const previous = await store.readRecord();
  const websiteName = input.websiteName ?? (previous?.state === "connected" ? previous.websiteName : undefined);
  const websiteUrl = input.websiteUrl ?? (previous?.state === "connected" ? previous.websiteUrl : undefined);
  if (!websiteName || !websiteUrl) {
    throw new WebpushrError(
      "Enter both Website Name and Website URL before saving credentials.",
      400,
      "validation_error",
    );
  }
  // Validate new credentials BEFORE overwriting local store.
  const client = new WebpushrClient(input.credentials);
  const { verifiedAt } = await client.verifyAuthentication();

  await store.saveConnection({
    websiteName,
    websiteUrl,
    credentials: input.credentials,
    verifiedAt,
    timezone: previous?.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE,
    defaultDeliveryTime: previous?.defaultDeliveryTime ?? DEFAULT_WEBPUSHR_DELIVERY_TIME,
    defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
  });
  return { verifiedAt };
}

export async function updateLocalWebpushrPreferences(input: {
  websiteName?: string;
  websiteUrl?: string;
  timezone: string;
  defaultDeliveryTime: string;
  defaultAudience: typeof DEFAULT_WEBPUSHR_AUDIENCE;
}): Promise<void> {
  const store = createLocalWebpushrStore();
  await store.updatePreferences(input);
}

export async function disconnectLocalWebpushr(): Promise<void> {
  const store = createLocalWebpushrStore();
  await store.disconnect();
}
