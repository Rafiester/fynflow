"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import type { WebpushrAction, WebpushrStatus } from "./model";

const ENDPOINT = "/api/workspace/webpushr";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const err = new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not contact the Webpushr integration. Try again.",
    ) as Error & { code?: string };
    if (typeof body?.code === "string") err.code = body.code;
    throw err;
  }
  return body as T;
}

export function useWebpushr(local = false) {
  const { supabaseConfigured, user } = useAuthSession();
  const queryClient = useQueryClient();
  const available = local || (supabaseConfigured && Boolean(user));
  const identity = local ? "local" : user?.id;
  const queryKey = ["webpushr", identity];

  const query = useQuery({
    queryKey,
    enabled: available,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      readJson<WebpushrStatus>(
        await fetch(ENDPOINT, { signal, cache: "no-store" }),
      ),
  });

  const [busy, setBusy] = useState<WebpushrAction["action"] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [lastErrorCode, setLastErrorCode] = useState<string | null>(null);

  async function run(command: WebpushrAction): Promise<boolean> {
    if (busy) return false;
    setMessage("");
    setError("");
    setLastErrorCode(null);
    setBusy(command.action);
    try {
      const result = await readJson<{ message: string; verifiedAt?: string }>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(command),
        }),
      );
      setMessage(result.message);
      return true;
    } catch (failure) {
      const err = failure as Error & { code?: string };
      setError(
        err instanceof Error
          ? err.message
          : "Could not complete the Webpushr request.",
      );
      setLastErrorCode(err.code ?? null);
      return false;
    } finally {
      if (command.action !== "test") {
        await queryClient.invalidateQueries({ queryKey });
      }
      setBusy(null);
    }
  }

  return {
    query,
    run,
    busy,
    message,
    error,
    lastErrorCode,
    available,
    clearFeedback: () => {
      setMessage("");
      setError("");
      setLastErrorCode(null);
    },
  };
}
