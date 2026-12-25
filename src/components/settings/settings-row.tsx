"use client";

import React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export function SettingsRow({
  label,
  description,
  supporting,
  htmlFor,
  disabled,
  className,
  controlClassName,
  children,
}: {
  label: string;
  description?: string;
  supporting?: string;
  htmlFor?: string;
  disabled?: boolean;
  className?: string;
  controlClassName?: string;
  children: React.ReactNode;
}) {
  const LabelTag = htmlFor ? "label" : "div";

  return (
    <div
      data-disabled={disabled || undefined}
      className={cn(
        "flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
        className,
      )}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <LabelTag
          {...(htmlFor ? { htmlFor } : {})}
          className="block text-body font-medium text-foreground"
        >
          {label}
        </LabelTag>
        {description ? (
          <p className="text-table text-muted-foreground">
            {description}
          </p>
        ) : null}
        {supporting ? (
          <p className="pt-0.5 text-xs text-muted-foreground">
            {supporting}
          </p>
        ) : null}
      </div>
      <div
        className={cn(
          "flex min-w-0 max-w-full items-center sm:justify-end",
          controlClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function SettingsSectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-subsection font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 text-table text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

type ThemeOption = "light" | "dark" | "system";

function ThemePreviewSurface({ theme }: { theme: Exclude<ThemeOption, "system"> }) {
  return (
    <div data-preview-theme={theme} className="flex size-full overflow-hidden rounded-control border border-border bg-background">
      <div className="flex w-7 shrink-0 flex-col gap-1.5 border-r border-border bg-sidebar p-1.5">
        <span className="size-2.5 rounded-compact bg-brand" />
        <span className="h-1 w-full rounded-full bg-border" />
        <span className="h-1 w-3/4 rounded-full bg-border" />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2">
        <div className="h-2 w-1/2 rounded-full bg-text-secondary" />
        <div className="flex-1 rounded-compact border border-border bg-card p-1.5">
          <div className="h-1.5 w-2/3 rounded-full bg-border-strong" />
          <div className="mt-1 h-1.5 w-1/2 rounded-full bg-border" />
        </div>
      </div>
    </div>
  );
}

export function ThemePreviewSelector({
  value,
  onChange,
}: {
  value: ThemeOption;
  onChange: (next: ThemeOption) => void;
}) {
  const options: { id: ThemeOption; label: string; description: string }[] = [
    { id: "light", label: "Light", description: "Default bright surface" },
    { id: "dark", label: "Dark", description: "Neutral charcoal workspace" },
    { id: "system", label: "System", description: "Matches OS preference" },
  ];

  return (
    <fieldset>
      <legend className="sr-only">Theme preference</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {options.map((option) => (
          <label key={option.id} className="relative min-w-0 cursor-pointer">
            <input
              type="radio"
              name="theme"
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="peer sr-only"
            />
            <span className="flex h-full flex-col rounded-panel border border-border bg-card p-2.5 transition-colors duration-(--motion-control) hover:bg-muted peer-checked:border-primary peer-checked:ring-1 peer-checked:ring-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
              <span aria-hidden="true" className="block h-16 w-full">
                {option.id === "system" ? (
                  <span className="grid size-full grid-cols-2 gap-px">
                    <ThemePreviewSurface theme="light" />
                    <ThemePreviewSurface theme="dark" />
                  </span>
                ) : <ThemePreviewSurface theme={option.id} />}
              </span>
              <span className="mt-2 flex items-center justify-between gap-2">
                <span>
                  <span className="block text-body font-medium text-foreground">{option.label}</span>
                  <span className="block text-support text-muted-foreground">{option.description}</span>
                </span>
                <span
                  className={cn(
                    "inline-flex size-4 shrink-0 items-center justify-center rounded-full border",
                    value === option.id ? "border-link bg-link text-background" : "border-input",
                  )}
                  aria-hidden="true"
                >
                  {value === option.id ? <Check className="size-2.5" /> : null}
                </span>
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
