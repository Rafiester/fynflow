"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";
import {
  computeMarkupAmount,
  MARKUP_PRESETS,
  parseMarkupPctInput,
} from "@/lib/calculations/website-pricing";
import { formatCompactIdr, formatMarkupPct } from "./pricing-format";

interface MarkupPopoverEditorProps {
  value: number;
  baseCost: number;
  ariaLabel: string;
  onCommit: (nextPct: number) => void;
  size?: "sm" | "md";
  align?: "start" | "center" | "end";
  className?: string;
}

/**
 * Compact Atlassian-style inline markup percentage editor with contextual popover.
 * Supports decimals (e.g. 2.5%, 7.5%, 12.75%), quick presets, live preview,
 * Enter to save, and Escape to cancel.
 */
export function MarkupPopoverEditor({
  value,
  baseCost,
  ariaLabel,
  onCommit,
  size = "sm",
  align = "end",
  className,
}: MarkupPopoverEditorProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const hasMarkup = value > 0;
  const parsedDraft = parseMarkupPctInput(draft);
  const previewPct = parsedDraft ?? 0;
  const previewMarkup = computeMarkupAmount(baseCost, previewPct);
  const previewFinal = baseCost + previewMarkup;

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setDraft(String(value > 0 ? Number(value.toFixed(2)) : 0));
      setError(null);
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    if (raw === "" || /^\d{0,4}(\.\d{0,2})?$/.test(raw)) {
      setDraft(raw);
      if (raw === "") {
        setError("Enter a percentage (0–1000).");
      } else {
        const parsed = parseMarkupPctInput(raw);
        setError(parsed === null ? "Enter a value between 0 and 1000%." : null);
      }
    }
  }

  function commitValue(nextPct: number) {
    onCommit(nextPct);
    setError(null);
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function handleSave() {
    const parsed = parseMarkupPctInput(draft);
    if (parsed === null) {
      setError("Enter a valid percentage (0–1000%).");
      return;
    }
    commitValue(parsed);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSave();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setError(null);
      setOpen(false);
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={`${ariaLabel}: ${formatMarkupPct(value)}. Click to edit markup.`}
          title="Click to edit markup percentage"
          className={cn(
            "inline-flex cursor-pointer items-center whitespace-nowrap rounded-control border border-transparent px-1.5 py-1 tabular-nums transition-colors duration-(--motion-control) hover:border-border-strong hover:bg-hover-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
            size === "md" ? "text-[13px]" : "text-[12.5px]",
            hasMarkup
              ? "font-semibold text-status-success-foreground"
              : "font-medium text-text-secondary hover:text-foreground",
            className,
          )}
        >
          <span
            className={cn(
              "border-b border-dashed pb-px",
              hasMarkup
                ? "border-status-success-foreground/60"
                : "border-border-strong/80",
            )}
          >
            {formatMarkupPct(value)}
          </span>
        </button>
      </PopoverTrigger>

      <PopoverContent
        align={align}
        sideOffset={6}
        className="w-64 space-y-3 p-3"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          if (inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
          }
        }}
      >
        <div className="space-y-1.5">
          <label
            htmlFor="item-markup-input"
            className="block text-support font-semibold text-foreground"
          >
            Item Markup
          </label>
          <div
            className={cn(
              "flex h-8 items-center rounded-control border bg-field-surface transition-colors focus-within:border-link focus-within:ring-2 focus-within:ring-ring/20",
              error ? "border-destructive ring-2 ring-destructive/20" : "border-border-strong",
            )}
          >
            <input
              ref={inputRef}
              id="item-markup-input"
              type="text"
              inputMode="decimal"
              aria-label="Markup percentage"
              aria-invalid={Boolean(error) || undefined}
              value={draft}
              placeholder="0"
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              className="h-full w-full min-w-0 bg-transparent pl-2.5 pr-1 text-right text-[13px] font-semibold text-foreground tabular-nums focus:outline-none"
            />
            <span className="select-none pr-2.5 text-support font-medium text-text-secondary">
              %
            </span>
          </div>
          {error ? (
            <p role="alert" className="text-[11px] text-status-danger-foreground">
              {error}
            </p>
          ) : null}
        </div>

        {/* Quick Presets */}
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Markup percentage presets">
          {MARKUP_PRESETS.map((preset) => {
            const active = parsedDraft === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setDraft(String(preset));
                  setError(null);
                  commitValue(preset);
                }}
                className={cn(
                  "flex min-h-7 cursor-pointer items-center justify-center rounded-control border px-1 text-[11.5px] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  active
                    ? "border-primary bg-primary-subtle font-semibold text-primary-deep"
                    : "border-border bg-surface font-medium text-text-secondary hover:border-border-strong hover:bg-hover-surface hover:text-foreground",
                )}
              >
                {preset}%
              </button>
            );
          })}
        </div>

        {/* Live Item Preview */}
        <dl className="space-y-1.5 rounded-panel border border-border bg-surface/80 p-2.5 text-support tabular-nums">
          <div className="flex items-center justify-between text-text-secondary">
            <dt>Base Cost</dt>
            <dd className="font-medium text-foreground">
              {formatCompactIdr(baseCost)}
            </dd>
          </div>
          <div className="flex items-center justify-between text-text-secondary">
            <dt>Markup {formatMarkupPct(previewPct)}</dt>
            <dd
              className={cn(
                "font-semibold",
                previewMarkup > 0 ? "text-status-success-foreground" : "text-text-secondary",
              )}
            >
              +{formatCompactIdr(previewMarkup)}
            </dd>
          </div>
          <div className="flex items-center justify-between border-t border-border/80 pt-1.5 text-foreground">
            <dt className="font-semibold">Final Subtotal</dt>
            <dd className="font-semibold">{formatCompactIdr(previewFinal)}</dd>
          </div>
        </dl>

        <div className="flex items-center justify-end gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              setError(null);
              setOpen(false);
            }}
          >
            Cancel
          </Button>
          <Button type="button" size="xs" onClick={handleSave} disabled={parsedDraft === null}>
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
