"use client";

import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import type {
  WebpushrCreateConnectionInput,
  WebpushrUpdateConnectionInput,
  WebpushrWebsiteConnectionSummary,
} from "./connections-model";
import type { WebpushrCredentials } from "./model";

const ENDPOINT = "/api/workspace/webpushr/connections";

export interface WebpushrConnectionsListResponse {
  connections: WebpushrWebsiteConnectionSummary[];
  encryptionReady: boolean;
  canConfigure: boolean;
  discoverySupported: boolean;
  discoveryNote: string;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not complete Webpushr connection request.",
    );
  }
  return body as T;
}

export function activeConnectionStorageKey(userId: string | null | undefined): string {
  return `fynflow:webpushr:active-connection:${userId || "local"}`;
}

export function readSavedActiveConnectionId(userId: string | null | undefined): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(activeConnectionStorageKey(userId));
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeSavedActiveConnectionId(
  userId: string | null | undefined,
  connectionId: string | null,
): void {
  if (typeof window === "undefined") return;
  try {
    const key = activeConnectionStorageKey(userId);
    if (!connectionId) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, connectionId);
  } catch {
    // Ignore storage quota errors
  }
}

export function useWebpushrConnections(local = false) {
  const { user, supabaseConfigured } = useAuthSession();
  const queryClient = useQueryClient();
  const available = local || (supabaseConfigured && Boolean(user));
  const identity = local ? "local" : user?.id;
  const queryKey = ["webpushr-website-connections", identity];

  const query = useQuery({
    queryKey,
    enabled: available,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      readJson<WebpushrConnectionsListResponse>(
        await fetch(ENDPOINT, { signal, cache: "no-store" }),
      ),
  });

  const [busy, setBusy] = useState<string | null>(null);

  const post = useCallback(
    async <T,>(action: string, payload: Record<string, unknown>) => {
      setBusy(action);
      try {
        const data = await readJson<T>(
          await fetch(ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, ...payload }),
          }),
        );
        if (action !== "test_draft") {
          await queryClient.invalidateQueries({ queryKey });
        }
        return { ok: true as const, data };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "Request failed.",
        };
      } finally {
        setBusy(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient, identity],
  );

  return {
    available,
    query,
    busy,
    queryKey,
    testDraft: (credentials: WebpushrCredentials) =>
      post<{ ok: true; verifiedAt: string; websiteIdentityVerified: false; note: string }>(
        "test_draft",
        { credentials },
      ),
    create: (input: WebpushrCreateConnectionInput) =>
      post<{ connection: WebpushrWebsiteConnectionSummary }>("create", input),
    update: (id: string, revision: string, patch: WebpushrUpdateConnectionInput) =>
      post<{ connection: WebpushrWebsiteConnectionSummary }>("update", {
        id,
        revision,
        ...patch,
      }),
    test: (id: string) =>
      post<{ ok: true; verifiedAt: string; websiteIdentityVerified: false }>("test", { id }),
    replaceCredentials: (
      id: string,
      revision: string,
      credentials: WebpushrCredentials,
      acknowledgeWebsiteIdentity: true,
    ) =>
      post<{
        connection: WebpushrWebsiteConnectionSummary;
        credentialsRotated: true;
        approvalReverificationRequired: true;
      }>("replace_credentials", { id, revision, credentials, acknowledgeWebsiteIdentity }),
    disable: (id: string, revision: string) =>
      post<{ connection: WebpushrWebsiteConnectionSummary }>("disable", { id, revision }),
    enable: (id: string, revision: string) =>
      post<{ connection: WebpushrWebsiteConnectionSummary }>("enable", { id, revision }),
    remove: (id: string, revision: string) =>
      post<{ deleted: true }>("delete", { id, revision }),
    assignLegacyCampaigns: (input: {
      connectionId: string;
      campaignIds: string[];
      reason?: string;
      confirmOwnership: true;
    }) =>
      post<{ assignedCount: number; skippedIds: string[]; reapprovalRequired: true }>(
        "assign_legacy_campaigns",
        input,
      ),
  };
}
