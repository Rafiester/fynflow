"use client";

import React, { useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const monthYearFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function formatMonthYearLabel(period: string): string {
  const [year, month] = period.split("-");
  if (!year || !month) return period;
  const date = new Date(`${year}-${month}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? period : monthYearFormat.format(date);
}

export function ReportPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="text-section font-semibold text-foreground">
          {title}
        </h2>
        {subtitle ? (
          <div className="mt-1 text-body text-muted-foreground">
            {subtitle}
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

export function ReportSectionHeader({
  title,
  description,
  actions,
  headingId,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  headingId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h3
          id={headingId}
          className="text-subsection font-semibold text-foreground"
        >
          {title}
        </h3>
        {description ? (
          <p className="mt-0.5 text-table text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function ReportMetricCard({
  label,
  value,
  icon: Icon,
  supporting,
  tooltip,
  tooltipLabel,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  supporting?: string;
  tooltip?: string;
  tooltipLabel?: string;
}) {
  return (
    <div className="flex min-h-24 flex-col justify-between gap-2 rounded-panel border border-border bg-card p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-table font-medium text-muted-foreground">
            {label}
          </span>
          {tooltip ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={tooltipLabel ?? `${label} formula`}
                  className="inline-flex size-target shrink-0 cursor-pointer items-center justify-center rounded-compact text-icon hover:bg-muted hover:text-foreground"
                >
                  <Info className="size-3.5" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <Icon
          className="size-4 shrink-0 text-icon"
          aria-hidden={true}
        />
      </div>
      <div className="space-y-1">
        <p className="text-title font-semibold leading-tight text-foreground tabular-nums">
          {value}
        </p>
        <p className="min-h-4 text-xs font-normal leading-4 text-muted-foreground tabular-nums">
          {supporting || "\u00A0"}
        </p>
      </div>
    </div>
  );
}

export function ReportMonthPicker({
  period,
  allMonths = false,
  allowAllMonths = false,
  onSelectPeriod,
  onSelectAllMonths,
  ariaLabel = "Select reporting month",
}: {
  period: string;
  allMonths?: boolean;
  allowAllMonths?: boolean;
  onSelectPeriod: (nextPeriod: string) => void;
  onSelectAllMonths?: () => void;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(
    () => Number(period.slice(0, 4)) || new Date().getUTCFullYear(),
  );
  const selectedYearNum = Number(period.slice(0, 4));
  const selectedMonthNum = Number(period.slice(5, 7));

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen && !allMonths) {
          setPickerYear(
            Number(period.slice(0, 4)) || new Date().getUTCFullYear(),
          );
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={`${ariaLabel}: ${allMonths ? "All Months" : formatMonthYearLabel(period)}`}
          className="gap-1.5"
        >
          <Calendar
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <span>{allMonths ? "All Months" : formatMonthYearLabel(period)}</span>
          <ChevronDown
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64" aria-label={ariaLabel}>
        <div className="mb-2.5 flex items-center justify-between">
          <IconButton
            label="Previous year"
            onClick={() => setPickerYear((y) => y - 1)}
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
          </IconButton>
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {pickerYear}
          </span>
          <IconButton
            label="Next year"
            onClick={() => setPickerYear((y) => y + 1)}
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MONTHS_SHORT.map((label, index) => {
            const monthNumber = index + 1;
            const isSelected =
              !allMonths &&
              pickerYear === selectedYearNum &&
              monthNumber === selectedMonthNum;
            return (
              <button
                key={label}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  const mm = String(monthNumber).padStart(2, "0");
                  onSelectPeriod(`${pickerYear}-${mm}`);
                  setOpen(false);
                }}
                className={cn(
                  "h-8 rounded-md text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  isSelected
                    ? "bg-status-info-surface font-semibold text-status-info-foreground"
                    : "text-foreground hover:bg-muted",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        {allowAllMonths && onSelectAllMonths ? (
          <div className="mt-2.5 border-t border-border pt-2">
            <button
              type="button"
              aria-pressed={allMonths}
              onClick={() => {
                onSelectAllMonths();
                setOpen(false);
              }}
              className={cn(
                "flex h-8 w-full items-center justify-between rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                allMonths
                  ? "bg-status-info-surface font-semibold text-status-info-foreground"
                  : "text-foreground hover:bg-muted",
              )}
            >
              <span>All Months</span>
              {allMonths ? (
                <Check className="size-3.5" aria-hidden="true" />
              ) : null}
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export function ReportEmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-4 py-8 text-center",
        className,
      )}
    >
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-panel bg-muted text-icon">
        <Icon className="size-4" aria-hidden={true} />
      </span>
      <h4 className="mt-2.5 text-body font-medium text-foreground">
        {title}
      </h4>
      {description ? (
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-3.5">{action}</div> : null}
    </div>
  );
}
