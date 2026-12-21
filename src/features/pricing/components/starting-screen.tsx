"use client";

import { FilePlus, Layers } from "lucide-react";

interface StartingScreenProps {
  onStartFromScratch: () => void;
  onUsePackage: () => void;
}

/**
 * Compact two-option starting experience (Phase 10.7.4).
 * Shows zero prices and hides Pricing Summary until the user chooses a starting point.
 */
export function StartingScreen({
  onStartFromScratch,
  onUsePackage,
}: StartingScreenProps) {
  return (
    <section
      aria-label="Choose how to start your estimate"
      className="mx-auto w-full max-w-2xl py-6 sm:py-10"
    >
      <div className="mb-5 text-center">
        <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
          Start a New Estimate
        </h2>
        <p className="mt-1 text-[13px] text-text-secondary">
          Choose how you want to begin building your project pricing.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={onStartFromScratch}
          className="group flex cursor-pointer items-start gap-3.5 rounded-panel border border-border bg-background p-4 text-left transition-all duration-(--motion-control) hover:border-border-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-control border border-border bg-surface text-foreground transition-colors group-hover:border-primary/40 group-hover:bg-primary-subtle group-hover:text-primary-deep">
            <FilePlus className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-semibold text-foreground">
              Start from Scratch
            </h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">
              Build a new estimate by selecting individual services and custom items.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onUsePackage}
          className="group flex cursor-pointer items-start gap-3.5 rounded-panel border border-border bg-background p-4 text-left transition-all duration-(--motion-control) hover:border-border-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-control border border-border bg-surface text-foreground transition-colors group-hover:border-primary/40 group-hover:bg-primary-subtle group-hover:text-primary-deep">
            <Layers className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-semibold text-foreground">
              Use Package
            </h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">
              Start with a saved package and customize its items for your project.
            </p>
          </div>
        </button>
      </div>
    </section>
  );
}
