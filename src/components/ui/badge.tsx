import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils/cn";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-compact px-2 py-0.5 text-support font-medium border whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-muted text-foreground border-border",
        secondary: "bg-surface text-muted-foreground border-border",
        success: "border-status-success-border bg-status-success-surface text-status-success-foreground",
        warning: "border-status-warning-border bg-status-warning-surface text-status-warning-foreground",
        error: "border-status-danger-border bg-status-danger-surface text-status-danger-foreground",
        info: "border-status-info-border bg-status-info-surface text-status-info-foreground",
        neutral: "border-status-neutral-border bg-status-neutral-surface text-status-neutral-foreground",
        discovery: "border-status-discovery-border bg-status-discovery-surface text-status-discovery-foreground",
        teal: "border-status-teal-border bg-status-teal-surface text-status-teal-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
