"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { cn } from "@/lib/utils/cn";

const KlaarinWorkloadDashboard = dynamic(
  () => import("./klaarin-workload-dashboard").then((m) => m.KlaarinWorkloadDashboard),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

const HistoricalManualWorkloadView = dynamic(
  () => import("./manual-workload-baseline-view").then((m) => m.HistoricalManualWorkloadView),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

export function TeamWorkloadView() {
  const { supabaseConfigured } = useAuthSession();
  const [sourceMode, setSourceMode] = useState<"klaarin" | "manual">(
    supabaseConfigured ? "klaarin" : "manual",
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border">
        <div
          role="tablist"
          aria-label="Workload data source"
          className="flex items-center gap-1"
        >
          {supabaseConfigured ? (
            <button
              type="button"
              role="tab"
              aria-selected={sourceMode === "klaarin"}
              onClick={() => setSourceMode("klaarin")}
              className={cn(
                "relative cursor-pointer px-3 py-2.5 text-table font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                sourceMode === "klaarin"
                  ? "text-primary-deep after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Klaarin Operational Workload
            </button>
          ) : null}
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "manual"}
            onClick={() => setSourceMode("manual")}
            className={cn(
              "relative cursor-pointer px-3 py-2.5 text-table font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              sourceMode === "manual"
                ? "text-primary-deep after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {supabaseConfigured ? "Historical Manual Baseline" : "Workspace Workload Baseline (Demo)"}
          </button>
        </div>

        <span className="pb-1 text-xs text-muted-foreground">
          {sourceMode === "klaarin"
            ? "Synchronized Klaarin teams, time reports, capacity, and holidays"
            : "Isolated manual & Excel baseline reporting"}
        </span>
      </div>

      {sourceMode === "klaarin" && supabaseConfigured ? (
        <KlaarinWorkloadDashboard />
      ) : (
        <HistoricalManualWorkloadView />
      )}
    </div>
  );
}
