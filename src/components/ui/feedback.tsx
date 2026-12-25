import type { ComponentProps } from "react";
import { CheckCircle2, CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { IconButton } from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";

const messageStyles = {
  info: {
    icon: Info,
    colors: "border-status-info-border bg-status-info-surface text-status-info-foreground",
    iconColor: "text-status-info-icon",
  },
  success: {
    icon: CheckCircle2,
    colors: "border-status-success-border bg-status-success-surface text-status-success-foreground",
    iconColor: "text-status-success-icon",
  },
  warning: {
    icon: TriangleAlert,
    colors: "border-status-warning-border bg-status-warning-surface text-status-warning-foreground",
    iconColor: "text-status-warning-icon",
  },
  danger: {
    icon: CircleAlert,
    colors: "border-status-danger-border bg-status-danger-surface text-status-danger-foreground",
    iconColor: "text-status-danger-icon",
  },
};

export function SectionMessage({
  tone = "info",
  className,
  children,
  ...props
}: ComponentProps<"div"> & { tone?: keyof typeof messageStyles }) {
  const { icon: Icon, colors, iconColor } = messageStyles[tone];
  return (
    <div
      className={cn("flex items-start gap-2.5 rounded-control border border-s-[3px] px-3 py-2.5 text-table", colors, className)}
      {...props}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", iconColor)} aria-hidden="true" />
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </div>
  );
}

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} aria-hidden="true" className={cn("rounded-control bg-muted motion-safe:animate-pulse", className)} />;
}


export function Toast({
  tone,
  children,
  onDismiss,
}: {
  tone: "success" | "danger";
  children: React.ReactNode;
  onDismiss: () => void;
}) {
  return (
    <div className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 w-[min(24rem,calc(100vw-2rem))] rounded-panel border border-border bg-popover p-1 shadow-overlay">
      <SectionMessage
        tone={tone}
        role={tone === "danger" ? "alert" : "status"}
        className="min-h-control items-center border-0 pr-11"
      >
        {children}
      </SectionMessage>
      <IconButton label="Dismiss notification" onClick={onDismiss} className="absolute right-1.5 top-1/2 -translate-y-1/2">
        <X className="size-4" aria-hidden="true" />
      </IconButton>
    </div>
  );
}
