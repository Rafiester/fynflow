import * as React from "react";
import { LoaderCircle } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils/cn";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control border border-transparent text-body font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring transition-colors duration-(--motion-control) disabled:cursor-not-allowed disabled:border-transparent disabled:bg-muted disabled:text-text-disabled [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "shadow-panel disabled:shadow-none bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed",
        secondary: "border-border bg-secondary text-foreground hover:bg-hover-surface active:bg-pressed-surface",
        outline: "shadow-panel disabled:shadow-none border-input-border bg-input-bg text-foreground hover:border-input-border-hover hover:bg-hover-surface active:bg-pressed-surface",
        ghost: "bg-transparent text-text-secondary hover:bg-hover-surface hover:text-foreground active:bg-pressed-surface",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive-hover active:bg-destructive-pressed",
        "destructive-outline": "border-status-danger-border bg-status-danger-surface text-status-danger-foreground hover:bg-status-danger-hover",
      },
      size: {
        xs: "min-h-control-compact gap-1.5 px-2.5 text-support",
        sm: "min-h-control px-3",
        md: "min-h-control-large px-4",
        icon: "size-control p-0",
        "icon-sm": "size-control-compact p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "sm",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", disabled, loading, children, ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  )
);
Button.displayName = "Button";
