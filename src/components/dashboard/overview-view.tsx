"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Info } from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";

const ManagementOverviewDashboard = dynamic(
  () =>
    import("@/components/dashboard/management-overview-dashboard").then(
      (m) => m.ManagementOverviewDashboard,
    ),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

const BaselineOverviewView = dynamic(
  () =>
    import("@/components/dashboard/baseline-overview-view").then(
      (m) => m.BaselineOverviewView,
    ),
  {
    loading: () => (
      <div className="space-y-4 py-4" role="status">
        <div className="h-10 w-64 rounded-md bg-muted motion-safe:animate-pulse" />
        <div className="h-44 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
      </div>
    ),
  },
);

export function OverviewView() {
  const { supabaseConfigured } = useAuthSession();
  const [sourceMode, setSourceMode] = useState<"management" | "baseline">(
    supabaseConfigured ? "management" : "baseline",
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-border">
        <div
          role="tablist"
          aria-label="Dashboard reporting view"
          className="flex items-center gap-1"
        >
          {supabaseConfigured ? (
            <button
              type="button"
              role="tab"
              aria-selected={sourceMode === "management"}
              onClick={() => setSourceMode("management")}
              className={cn(
                "relative cursor-pointer px-3 py-2.5 text-table font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                sourceMode === "management"
                  ? "text-primary-deep after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Operations
            </button>
          ) : null}
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === "baseline"}
            onClick={() => setSourceMode("baseline")}
            className={cn(
              "relative cursor-pointer px-3 py-2.5 text-table font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              sourceMode === "baseline"
                ? "text-primary-deep after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {supabaseConfigured ? "Executive Summary" : "Executive Summary (Demo)"}
          </button>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="About dashboard data sources"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-xs text-xs leading-relaxed">
            {sourceMode === "management"
              ? "Operations: Deterministic project health, deadlines, bottlenecks, and workload derived from synchronized Klaarin data."
              : "Executive Summary: Consolidated Master Timeline Excel and manual baseline reporting overview."}
          </TooltipContent>
        </Tooltip>
      </div>

      {sourceMode === "management" && supabaseConfigured ? (
        <ManagementOverviewDashboard />
      ) : (
        <BaselineOverviewView />
      )}
    </div>
  );
}
