"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Check, ChevronDown, ExternalLink, Globe, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";
import type {
  WebpushrEnvironment,
  WebpushrWebsiteConnectionSummary,
} from "./connections-model";

export function environmentBadgeMeta(env: WebpushrEnvironment): {
  label: string;
  className: string;
} {
  switch (env) {
    case "production":
      return {
        label: "Production",
        className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
      };
    case "staging":
      return {
        label: "Staging",
        className: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300",
      };
    case "development":
      return {
        label: "Development",
        className: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300",
      };
  }
}

export function formatDomain(origin: string | null | undefined): string {
  if (!origin) return "—";
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
}

export function ActiveWebsiteSelector({
  connections,
  activeConnection,
  canConfigure,
  loading,
  onSelect,
}: {
  connections: readonly WebpushrWebsiteConnectionSummary[];
  activeConnection: WebpushrWebsiteConnectionSummary | null;
  canConfigure: boolean;
  loading?: boolean;
  onSelect: (connectionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter(
      (c) =>
        c.websiteName.toLowerCase().includes(q) ||
        formatDomain(c.websiteUrl).toLowerCase().includes(q) ||
        c.environment.toLowerCase().includes(q),
    );
  }, [connections, search]);

  if (!loading && connections.length === 0) {
    return (
      <div className="flex items-center gap-2 pb-1.5 text-xs">
        <span className="text-muted-foreground">No Webpushr websites configured</span>
        {canConfigure ? (
          <Link
            href="/integration#webpushr"
            className="inline-flex items-center gap-1 font-medium text-link hover:underline"
          >
            <span>Configure Webpushr</span>
            <ExternalLink className="size-3" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    );
  }

  const envMeta = activeConnection ? environmentBadgeMeta(activeConnection.environment) : null;

  return (
    <div className="flex flex-wrap items-center gap-2 pb-1.5 text-xs">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="xs"
            role="combobox"
            aria-expanded={open}
            aria-label="Select active Webpushr website"
            className="h-8 max-w-[340px] justify-between gap-2 px-2.5 text-xs"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              {activeConnection ? (
                <>
                  <span className="truncate font-medium text-foreground">
                    {activeConnection.websiteName}
                  </span>
                  {envMeta ? (
                    <Badge variant="neutral" className={cn("h-4 px-1.5 text-[10px]", envMeta.className)}>
                      {envMeta.label}
                    </Badge>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">
                  {loading ? "Loading websites…" : "Select Website"}
                </span>
              )}
            </span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 p-2">
          <div className="relative mb-2">
            <Search
              className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search websites…"
              className="h-7 pl-8 text-xs"
            />
          </div>
          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                No websites match your search.
              </p>
            ) : (
              filtered.map((conn) => {
                const isSelected = activeConnection?.id === conn.id;
                const meta = environmentBadgeMeta(conn.environment);
                return (
                  <button
                    key={conn.id}
                    type="button"
                    onClick={() => {
                      onSelect(conn.id);
                      setOpen(false);
                      setSearch("");
                    }}
                    className={cn(
                      "flex w-full items-start justify-between gap-2 rounded-control px-2 py-1.5 text-left text-xs transition-colors",
                      isSelected ? "bg-muted font-medium" : "hover:bg-muted/60",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-foreground">{conn.websiteName}</span>
                        <Badge variant="neutral" className={cn("h-4 px-1.5 text-[10px]", meta.className)}>
                          {meta.label}
                        </Badge>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="truncate">{formatDomain(conn.websiteUrl)}</span>
                        <span>·</span>
                        <span className="capitalize">{conn.connectionStatus.replace(/_/g, " ")}</span>
                      </div>
                    </div>
                    {isSelected ? (
                      <Check className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
          {canConfigure ? (
            <div className="mt-2 border-t border-border pt-2">
              <Link
                href="/integration#webpushr"
                onClick={() => setOpen(false)}
                className="flex items-center justify-between rounded-control px-2 py-1 text-[11px] font-medium text-link hover:bg-muted/60"
              >
                <span>Manage Websites</span>
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
