"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils/cn";

interface QuantityStepperProps {
  value: number;
  min?: number;
  label: string;
  onChange: (nextQty: number) => void;
  className?: string;
}

/**
 * Compact ADS-style quantity stepper without native browser number spinners.
 */
export function QuantityStepper({
  value,
  min = 1,
  label,
  onChange,
  className,
}: QuantityStepperProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(String(value));

  function handleDecrement() {
    const next = Math.max(min, value - 1);
    onChange(next);
  }

  function handleIncrement() {
    onChange(value + 1);
  }

  function handleFocus() {
    setDraft(String(value));
    setFocused(true);
  }

  function handleBlur() {
    setFocused(false);
    const parsed = Number.parseInt(draft.replace(/\D/g, ""), 10);
    if (Number.isFinite(parsed) && parsed >= min) {
      if (parsed !== value) onChange(parsed);
    } else {
      setDraft(String(value));
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const digits = e.target.value.replace(/\D/g, "");
    setDraft(digits);
    const parsed = Number.parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed >= min) {
      onChange(parsed);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      handleIncrement();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      handleDecrement();
    } else if (e.key === "Enter") {
      e.currentTarget.blur();
    } else if (e.key === "Escape") {
      setDraft(String(value));
      e.currentTarget.blur();
    }
  }

  return (
    <div
      className={cn(
        "inline-flex h-8 items-center overflow-hidden rounded-control border border-border-strong bg-field-surface transition-colors duration-(--motion-control) focus-within:border-link focus-within:ring-2 focus-within:ring-ring/20",
        className,
      )}
    >
      <button
        type="button"
        aria-label={`Decrease quantity for ${label}`}
        disabled={value <= min}
        onClick={handleDecrement}
        className="flex h-full w-6 shrink-0 cursor-pointer items-center justify-center bg-surface/60 text-foreground/85 transition-colors duration-(--motion-control) hover:bg-hover-surface hover:text-foreground disabled:cursor-not-allowed disabled:bg-transparent disabled:text-text-disabled focus-visible:bg-hover-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Minus className="size-3.5" aria-hidden="true" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={`Quantity for ${label}`}
        value={focused ? draft : String(value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onChange={handleInputChange}
        onKeyDown={handleKeyDown}
        className="h-full w-8 min-w-0 border-x border-border bg-transparent text-center text-table font-medium text-foreground tabular-nums focus:outline-none"
      />
      <button
        type="button"
        aria-label={`Increase quantity for ${label}`}
        onClick={handleIncrement}
        className="flex h-full w-6 shrink-0 cursor-pointer items-center justify-center bg-surface/60 text-foreground/85 transition-colors duration-(--motion-control) hover:bg-hover-surface hover:text-foreground focus-visible:bg-hover-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Plus className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
