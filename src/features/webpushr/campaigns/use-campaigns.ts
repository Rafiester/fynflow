"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import type {
  CampaignAction,
  CampaignListResponse,
  PushCampaign,
} from "./model";

const ENDPOINT = "/api/workspace/webpushr/campaigns";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not complete the campaign request. Try again.",
    );
  }
  return body as T;
}

export function useWebpushrCampaigns(opts: {
  period: string;
  scope: "scheduler" | "history";
  timeZone: string;
  connectionId?: string | null;
  local?: boolean;
}) {
  const { supabaseConfigured, user } = useAuthSession();
  const queryClient = useQueryClient();
  const available = Boolean(opts.local) || (supabaseConfigured && Boolean(user));
  const identity = opts.local ? "local" : user?.id;
  const queryKey = [
    "webpushr-campaigns",
    identity,
    opts.connectionId ?? "none",
    opts.scope,
    opts.period,
    opts.timeZone,
  ];

  const query = useQuery({
    queryKey,
    enabled: available,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        scope: opts.scope,
        period: opts.period,
        timezone: opts.timeZone,
      });
      if (opts.connectionId) {
        qs.set("connectionId", opts.connectionId);
      }
      return readJson<CampaignListResponse>(
        await fetch(`${ENDPOINT}?${qs.toString()}`, {
          signal,
          cache: "no-store",
        }),
      );
    },
  });

  const [busy, setBusy] = useState<CampaignAction["action"] | null>(null);

  async function mutate<T extends { message?: string; campaign?: PushCampaign; deletedIds?: string[]; skipped?: { id: string; reason: string }[] }>(
    command: CampaignAction,
  ): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
    if (busy) return { ok: false, error: "Another operation is in progress." };
    setBusy(command.action);
    try {
      const data = await readJson<T>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(command),
        }),
      );
      await queryClient.invalidateQueries({
        queryKey: ["webpushr-campaigns", identity],
      });
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Could not save campaign.",
      };
    } finally {
      setBusy(null);
    }
  }

  return {
    query,
    mutate,
    busy,
    available,
  };
}
