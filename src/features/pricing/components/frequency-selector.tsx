"use client";

import { useRef, useState } from "react";
import { Check, ChevronDown, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";
import {
  FREQUENCY_MONTH_PRESETS,
  frequencyEquals,
  getFrequencyPeriodLabel,
  getFrequencyShortLabel,
  MAX_CUSTOM_MONTHS,
  resolveFrequencyRate,
  type PricingBillingBucket,
  type PricingFrequency,
} from "@/lib/calculations/website-pricing";
import { formatCompactIdr } from "./pricing-format";

interface FrequencySelectorProps {
  value: PricingFrequency;
  masterBillingBucket: PricingBillingBucket;
  unitPrice: number;
  ariaLabel: string;
  onChange: (next: PricingFrequency) => void;
  /** Compact inline button (table) vs full-width control (modal form). */
  variant?: "inline" | "field";
  className?: string;
}

const PRESET_OPTIONS: { frequency: PricingFrequency; label: string }[] = [
  { frequency: { kind: "one_time" }, label: "One-Time" },
  ...FREQUENCY_MONTH_PRESETS.map((months) => ({
    frequency: { kind: "monthly" as const, months },
    label: months === 1 ? "1 Month" : `${months} Months`,
  })),
];

/**
 * Unified Frequency Control shared between Selected Items and Custom Item modal.
 * Preserves native yearly basis so annual prices are never multiplied by 12.
 */
export function FrequencySelector({
  value,
  masterBillingBucket,
  unitPrice,
  ariaLabel,
  onChange,
  variant = "inline",
  className,
}: FrequencySelectorProps) {
  const [open, setOpen] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  const isCustomDuration =
    value.kind === "monthly" &&
    !(FREQUENCY_MONTH_PRESETS as readonly number[]).includes(value.months);

  const rateInfo = resolveFrequencyRate({
    masterBillingBucket,
    unitPrice,
    frequency: value,
  });

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setShowCustom(isCustomDuration);
      setCustomDraft(value.kind === "monthly" ? String(value.months) : "");
      setCustomError(null);
    }
  }

  function selectOption(freq: PricingFrequency) {
    onChange(freq);
    setOpen(false);
    setShowCustom(false);
    setCustomError(null);
  }

  function commitCustomMonths() {
    const trimmed = customDraft.trim();
    if (!/^\d+$/.test(trimmed)) {
      setCustomError("Enter a whole number of months (1–120).");
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_CUSTOM_MONTHS) {
      setCustomError(`Enter between 1 and ${MAX_CUSTOM_MONTHS} months.`);
      return;
    }
    onChange({ kind: "monthly", months: parsed });
    setOpen(false);
    setCustomError(null);
  }

  const options =
    masterBillingBucket === "yearly"
      ? [
          { frequency: { kind: "one_time" as const }, label: "One-Time" },
          { frequency: { kind: "yearly" as const }, label: "Yearly (1× annual)" },
          ...FREQUENCY_MONTH_PRESETS.map((months) => ({
            frequency: { kind: "monthly" as const, months },
            label: months === 1 ? "1 Month" : `${months} Months`,
          })),
        ]
      : PRESET_OPTIONS;

  const triggerLabel =
    variant === "field"
      ? getFrequencyPeriodLabel(value)
      : getFrequencyShortLabel(value);

  return (
    <div className={cn("inline-flex items-center gap-1", variant === "field" && "w-full", className)}>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${ariaLabel}: ${getFrequencyPeriodLabel(value)}. Click to change.`}
            className={cn(
              "inline-flex cursor-pointer items-center justify-between gap-1 whitespace-nowrap rounded-control border transition-colors duration-(--motion-control) focus-visible:outline-none focus-visible:border-input-border-focus focus-visible:ring-[3px] focus-visible:ring-input-focus-ring",
              variant === "field"
                ? "h-control w-full border-input-border bg-input-bg px-3 text-[13px] font-medium text-foreground hover:border-input-border-hover"
                : "h-8 border-transparent px-1 text-support font-medium text-foreground hover:border-border-strong hover:bg-hover-surface",
            )}
          >
            <span
              className={cn(
                "tabular-nums",
                variant === "inline" && "border-b border-dashed border-border-strong/75 pb-px",
              )}
            >
              {triggerLabel}
            </span>
            <ChevronDown
              className="size-3.5 shrink-0 text-text-secondary"
              aria-hidden="true"
            />
          </button>
        </PopoverTrigger>

        <PopoverContent
          align={variant === "field" ? "start" : "center"}
          sideOffset={6}
          className="w-60 p-1.5"
        >
          <div role="listbox" aria-label={`Frequency options for ${ariaLabel}`} className="space-y-0.5">
            {options.map((opt) => {
              const selected = frequencyEquals(value, opt.frequency);
              return (
                <button
                  key={`${opt.frequency.kind}-${opt.frequency.kind === "monthly" ? opt.frequency.months : "std"}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => selectOption(opt.frequency)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between rounded-control px-2.5 py-1.5 text-left text-[12.5px] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    selected
                      ? "bg-dropdown-selected font-semibold text-dropdown-selected-text focus-visible:bg-dropdown-selected"
                      : "text-foreground hover:bg-dropdown-hover focus-visible:bg-dropdown-hover",
                  )}
                >
                  <span>{opt.label}</span>
                  {selected ? (
                    <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}

            <div className="my-1 h-px bg-border" />

            <button
              type="button"
              onClick={() => {
                setShowCustom(true);
                setCustomDraft(value.kind === "monthly" ? String(value.months) : "");
                setCustomError(null);
                requestAnimationFrame(() => customInputRef.current?.focus());
              }}
              className={cn(
                "flex w-full cursor-pointer items-center justify-between rounded-control px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
                isCustomDuration || showCustom
                  ? "bg-hover-surface font-semibold text-foreground"
                  : "text-foreground hover:bg-hover-surface",
              )}
            >
              <span>Custom Duration</span>
              {isCustomDuration ? (
                <span className="text-[11.5px] font-medium text-text-secondary tabular-nums">
                  {value.months} mo
                </span>
              ) : null}
            </button>

            {showCustom ? (
              <div className="space-y-1.5 px-2 pb-1.5 pt-1">
                <div className="flex items-center gap-1.5">
                  <div
                    className={cn(
                      "flex h-8 flex-1 items-center rounded-control border bg-input-bg transition-colors focus-within:border-input-border-focus focus-within:ring-[3px] focus-within:ring-input-focus-ring",
                      customError ? "border-input-error-border" : "border-input-border",
                    )}
                  >
                    <input
                      ref={customInputRef}
                      type="text"
                      inputMode="numeric"
                      aria-label="Custom duration in months"
                      placeholder="e.g. 4, 18, 24"
                      value={customDraft}
                      onChange={(e) => {
                        setCustomDraft(e.target.value.replace(/\D/g, ""));
                        setCustomError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitCustomMonths();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setOpen(false);
                        }
                      }}
                      className="h-full w-full min-w-0 bg-transparent px-2 text-[12.5px] font-medium text-foreground tabular-nums focus:outline-none"
                    />
                    <span className="select-none pr-2 text-[11.5px] text-text-secondary">
                      mo
                    </span>
                  </div>
                  <Button type="button" size="xs" onClick={commitCustomMonths}>
                    Apply
                  </Button>
                </div>
                {customError ? (
                  <p role="alert" className="text-[11px] text-status-danger-foreground">
                    {customError}
                  </p>
                ) : (
                  <p className="text-[11px] text-text-secondary">
                    Enter months (e.g. 4, 5, 7, 18, 24, 36).
                  </p>
                )}
              </div>
            ) : null}

            {masterBillingBucket === "yearly" ? (
              <p className="border-t border-border/70 px-2.5 pt-2 text-[11px] leading-snug text-text-secondary">
                Master price is yearly ({formatCompactIdr(unitPrice)}/yr). Monthly durations pro-rate from annual rate without ×12 multiplication.
              </p>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>

      {rateInfo.isConverted && rateInfo.conversionNote && variant === "inline" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              aria-label="Frequency conversion note"
              className="inline-flex cursor-help text-status-info-icon"
            >
              <Info className="size-3.5" aria-hidden="true" />
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-[12px] leading-snug">
            <p className="font-semibold">Converted from {masterBillingBucket === "yearly" ? "Yearly" : "Monthly"} price</p>
            <p className="mt-0.5">{rateInfo.conversionNote}</p>
            <p className="mt-1 tabular-nums text-muted-foreground">
              Unit period cost: {formatCompactIdr(rateInfo.unitPeriodCost)}
            </p>
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
