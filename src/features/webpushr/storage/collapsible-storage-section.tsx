"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils/cn";

export function CollapsibleStorageSection({
  id,
  title,
  summary,
  badgeLabel,
  badgeVariant = "neutral",
  expanded,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary?: string;
  badgeLabel?: string;
  badgeVariant?: "neutral" | "success" | "warning" | "error" | "info";
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const contentId = `${id}-panel`;
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
              !expanded && "-rotate-90",
            )}
            aria-hidden="true"
          />
          <span className="text-sm font-semibold text-foreground">{title}</span>
          {badgeLabel ? <Badge variant={badgeVariant}>{badgeLabel}</Badge> : null}
        </div>
        {summary ? (
          <span className="truncate text-[11px] text-muted-foreground tabular-nums">
            {summary}
          </span>
        ) : null}
      </button>

      {expanded ? (
        <div id={contentId} className="border-t border-border">
          {children}
        </div>
      ) : null}
    </Card>
  );
}
