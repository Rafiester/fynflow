import { BrandLogo } from "@/components/shared/brand-logo";
import { cn } from "@/lib/utils/cn";

const stageLabels = {
  authenticating: "Authenticating your session…",
  connecting: "Connecting to your workspace…",
  preparing: "Preparing reporting data…",
  ready: "Workspace ready",
};

export type WorkspaceLoadingStage = keyof typeof stageLabels;

export function WorkspaceLoading({
  stage,
  onComplete,
}: {
  stage: WorkspaceLoadingStage;
  onComplete?: () => void;
}) {
  const text = stageLabels[stage];
  const ready = stage === "ready";
  return (
    <div
      aria-hidden={ready || undefined}
      onAnimationEnd={ready ? onComplete : undefined}
      className={cn(
        "fixed inset-0 z-[70] grid place-items-center bg-background px-6 font-sans",
        ready && "pointer-events-none invisible motion-safe:visible animate-[workspace-loader-exit_180ms_ease-out_forwards]",
      )}
    >
      <div className="w-full max-w-xs text-center">
        <BrandLogo size="lg" subtitle="Less Chaos. More Flow." className="text-left" />
        <p className="mt-5 text-left text-table text-muted-foreground" role="status">{text}</p>
        <div
          className="mt-2 h-1 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Workspace initialization"
          aria-valuenow={ready ? 100 : undefined}
          aria-valuetext={text}
        >
          <div className={cn("h-full rounded-full bg-brand", ready ? "w-full" : "w-1/3 motion-safe:animate-[workspace-loader-progress_1.3s_ease-in-out_infinite_alternate]")} />
        </div>
      </div>
    </div>
  );
}
