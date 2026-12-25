"use client";

import type { ComponentProps } from "react";
import { Tabs as RadixTabs } from "radix-ui";
import { cn } from "@/lib/utils/cn";

export const Tabs = RadixTabs.Root;
export const TabsContent = RadixTabs.Content;

export function TabsList({ className, ...props }: ComponentProps<typeof RadixTabs.List>) {
  return (
    <RadixTabs.List
      {...props}
      className={cn("flex gap-2 overflow-x-auto overscroll-x-contain sm:gap-4 border-b border-border px-0.5", className)}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof RadixTabs.Trigger>) {
  return (
    <RadixTabs.Trigger
      {...props}
      className={cn(
        "inline-flex min-h-control-large shrink-0 cursor-pointer items-center border-b-2 border-transparent px-2 text-body font-normal text-text-secondary transition-colors duration-(--motion-control) hover:bg-muted hover:text-foreground focus-visible:outline-offset-[-3px] data-[state=active]:border-primary data-[state=active]:font-medium data-[state=active]:text-primary-deep",
        className,
      )}
    />
  );
}
