"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import type {
  ObjectStorageConfigInput,
  ObjectStorageConnectionSummary,
  ObjectStorageCredentials,
  ObjectStorageTestResult,
} from "./model";

const ENDPOINT = "/api/workspace/object-storage";

export interface ObjectStorageListResponse {
  connections: ObjectStorageConnectionSummary[];
  activeWebpushrConnectionId: string | null;
  encryptionConfigured: boolean;
  signingConfigured: boolean;
  canConfigure: boolean;
  databaseReady?: boolean;
  setupErrorCode?: string | null;
  setupError?: string | null;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not complete Object Storage request.",
    );
  }
  return body as T;
}

export function useObjectStorage(local = false) {
  const { user, supabaseConfigured } = useAuthSession();
  const queryClient = useQueryClient();
  const enabled = local || (supabaseConfigured && Boolean(user));
  const queryKey = ["object-storage-connections", local ? "local" : user?.id];

  const query = useQuery({
    queryKey,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      readJson<ObjectStorageListResponse>(
        await fetch(ENDPOINT, { signal, cache: "no-store" }),
      ),
  });

  const [busy, setBusy] = useState<string | null>(null);

  async function mutate<T>(key: string, payload: Record<string, unknown>) {
    setBusy(key);
    try {
      const data = await readJson<T>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      await queryClient.invalidateQueries({ queryKey });
      return { ok: true as const, data };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : "Operation failed.",
      };
    } finally {
      setBusy(null);
    }
  }

  return {
    query,
    available: enabled,
    busy,
    testDraft: (config: ObjectStorageConfigInput, credentials: ObjectStorageCredentials) =>
      mutate<{ result: ObjectStorageTestResult }>("test_draft", {
        action: "test_draft",
        config,
        credentials,
      }),
    createConnection: (config: ObjectStorageConfigInput, credentials: ObjectStorageCredentials) =>
      mutate<{ connection: ObjectStorageConnectionSummary; testResult: ObjectStorageTestResult }>(
        "create",
        { action: "create", config, credentials },
      ),
    updateConnection: (id: string, revision: string, config: ObjectStorageConfigInput) =>
      mutate<{ connection: ObjectStorageConnectionSummary }>("update", {
        action: "update",
        id,
        revision,
        config,
      }),
    replaceCredentials: (id: string, revision: string, credentials: ObjectStorageCredentials) =>
      mutate<{ connection: ObjectStorageConnectionSummary; testResult: ObjectStorageTestResult }>(
        "replace_credentials",
        { action: "replace_credentials", id, revision, credentials },
      ),
    testConnection: (id: string) =>
      mutate<{ result: ObjectStorageTestResult; connection: ObjectStorageConnectionSummary }>(
        `test:${id}`,
        { action: "test", id },
      ),
    disconnectConnection: (id: string, revision: string) =>
      mutate<{ connection: ObjectStorageConnectionSummary }>(`disconnect:${id}`, {
        action: "disconnect",
        id,
        revision,
      }),
    enableConnection: (id: string, revision: string) =>
      mutate<{ connection: ObjectStorageConnectionSummary }>(`enable:${id}`, {
        action: "enable",
        id,
        revision,
      }),
    deleteConnection: (id: string, revision: string) =>
      mutate<{ deleted: boolean }>(`delete:${id}`, {
        action: "delete",
        id,
        revision,
      }),
  };
}
