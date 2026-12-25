"use client";

import * as React from "react";
import { Select as RadixSelect } from "radix-ui";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/controls";
import { fieldClassName, fieldSizeClasses, type FieldSize } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";

export const Select = RadixSelect.Root;
export const SelectGroup = RadixSelect.Group;
export const SelectValue = RadixSelect.Value;

export const SelectLabel = ({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Label>) => (
  <RadixSelect.Label
    className={cn(
      "px-2.5 py-1.5 text-support font-medium text-helper-text",
      className,
    )}
    {...props}
  />
);

export const SelectSeparator = ({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Separator>) => (
  <RadixSelect.Separator
    className={cn("my-1 h-px bg-border", className)}
    {...props}
  />
);

export function SelectTrigger({
  className,
  children,
  density,
  fieldSize,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Trigger> & {
  density?: "standard" | "compact";
  fieldSize?: FieldSize;
}) {
  const resolvedSize: FieldSize =
    fieldSize ?? (density === "compact" ? "compact" : "default");

  return (
    <RadixSelect.Trigger
      className={cn(
        fieldClassName,
        "flex w-full cursor-pointer items-center justify-between gap-2 text-left data-[placeholder]:text-input-placeholder [&>span]:truncate",
        fieldSizeClasses[resolvedSize],
        className,
      )}
      {...props}
    >
      {children}
      <RadixSelect.Icon asChild>
        <ChevronDown
          className="size-4 shrink-0 text-icon transition-transform duration-(--motion-control)"
          aria-hidden="true"
        />
      </RadixSelect.Icon>
    </RadixSelect.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  position = "popper",
  sideOffset = 5,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Content>) {
  return (
    <RadixSelect.Portal>
      <RadixSelect.Content
        data-lenis-prevent
        position={position}
        sideOffset={sideOffset}
        className={cn(
          "pm-dropdown-content z-50 max-h-[min(18rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-dropdown border border-dropdown-border bg-dropdown-bg text-foreground shadow-dropdown",
          position === "popper" &&
            "data-[side=bottom]:translate-y-0.5 data-[side=top]:-translate-y-0.5",
          className,
        )}
        {...props}
      >
        <RadixSelect.Viewport className="p-1">{children}</RadixSelect.Viewport>
      </RadixSelect.Content>
    </RadixSelect.Portal>
  );
}

export function SelectItem({
  className,
  children,
  description,
  icon,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Item> & {
  description?: string;
  icon?: React.ReactNode;
}) {
  return (
    <RadixSelect.Item
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-2 min-h-control-compact rounded-compact py-1.5 pl-2.5 pr-8 text-table text-foreground outline-none transition-colors duration-(--motion-control) min-h-[34px] data-[highlighted]:bg-dropdown-hover data-[state=checked]:bg-dropdown-selected data-[state=checked]:font-medium data-[state=checked]:text-dropdown-selected-text data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      {icon ? <span className="shrink-0 text-icon">{icon}</span> : null}
      <div className="min-w-0 flex-1">
        <RadixSelect.ItemText>{children}</RadixSelect.ItemText>
        {description ? (
          <p className="truncate text-[11px] font-normal text-helper-text">
            {description}
          </p>
        ) : null}
      </div>
      <RadixSelect.ItemIndicator className="absolute right-2 flex size-4 items-center justify-center text-dropdown-selected-text">
        <Check className="size-3.5" aria-hidden="true" />
      </RadixSelect.ItemIndicator>
    </RadixSelect.Item>
  );
}

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  group?: string;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export interface ComboboxProps {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  invalid?: boolean;
  fieldSize?: FieldSize;
  ariaLabel?: string;
  id?: string;
  className?: string;
  contentClassName?: string;
}

/**
 * Accessible searchable dropdown (Combobox) built on existing Radix Popover.
 * Supports keyboard navigation (ArrowDown/Up, Enter, Escape), grouping, icons, and descriptions.
 */
export function Combobox({
  value,
  onValueChange,
  options,
  placeholder = "Select an option…",
  searchPlaceholder = "Search…",
  emptyText = "No matching options.",
  disabled = false,
  invalid = false,
  fieldSize = "default",
  ariaLabel,
  id,
  className,
  contentClassName,
}: ComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const generatedId = React.useId();
  const listboxId = `${id ?? generatedId}-listbox`;

  const selected = options.find((o) => o.value === value) ?? null;

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description?.toLowerCase().includes(q) ?? false) ||
        (o.group?.toLowerCase().includes(q) ?? false),
    );
  }, [options, query]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setQuery("");
      setActiveIndex(Math.max(0, filtered.findIndex((o) => o.value === value)));
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };

  const selectOption = (opt: ComboboxOption) => {
    if (opt.disabled) return;
    onValueChange(opt.value);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn(
            fieldClassName,
            "flex w-full cursor-pointer items-center justify-between gap-2 text-left",
            fieldSizeClasses[fieldSize],
            !selected && "text-input-placeholder",
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            {selected?.icon ? <span className="shrink-0 text-icon">{selected.icon}</span> : null}
            <span className="truncate">{selected ? selected.label : placeholder}</span>
          </span>
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-icon transition-transform duration-(--motion-control)",
              open && "rotate-180",
            )}
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={5}
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-[min(220px,calc(100vw-2rem))] rounded-dropdown border-dropdown-border bg-dropdown-bg p-0 shadow-dropdown",
          contentClassName,
        )}
      >
        <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
          <Search className="size-3.5 shrink-0 text-icon" aria-hidden="true" />
          <input
            ref={searchRef}
            type="text"
            value={query}
            placeholder={searchPlaceholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((prev) => Math.max(0, prev - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const hit = filtered[activeIndex];
                if (hit) selectOption(hit);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            className="w-full min-w-0 bg-transparent text-table text-foreground placeholder:text-input-placeholder focus:outline-none focus-visible:outline-none focus-visible:ring-0"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                searchRef.current?.focus();
              }}
              className="cursor-pointer rounded-compact p-0.5 text-icon hover:bg-hover-surface hover:text-foreground"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div
          id={listboxId}
          role="listbox"
          className="max-h-64 overflow-y-auto overscroll-contain p-1"
          data-lenis-prevent
        >
          {filtered.length === 0 ? (
            <p className="px-2.5 py-4 text-center text-support text-helper-text">
              {emptyText}
            </p>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              const prevGroup = idx > 0 ? filtered[idx - 1]?.group : undefined;
              const showGroup = opt.group && opt.group !== prevGroup;

              return (
                <React.Fragment key={opt.value}>
                  {showGroup ? (
                    <div className="px-2.5 pb-1 pt-2 text-support font-medium text-helper-text">
                      {opt.group}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectOption(opt)}
                    className={cn(
                      "relative flex w-full cursor-pointer select-none items-center gap-2 rounded-control px-2.5 py-1.5 pr-8 text-left text-table transition-colors duration-(--motion-control) min-h-[34px] disabled:pointer-events-none disabled:opacity-50",
                      isSelected
                        ? "bg-dropdown-selected font-medium text-dropdown-selected-text"
                        : isActive
                          ? "bg-dropdown-hover text-foreground"
                          : "text-foreground hover:bg-dropdown-hover",
                    )}
                  >
                    {opt.icon ? <span className="shrink-0 text-icon">{opt.icon}</span> : null}
                    <div className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      {opt.description ? (
                        <span className="block truncate text-[11px] font-normal text-helper-text">
                          {opt.description}
                        </span>
                      ) : null}
                    </div>
                    {isSelected ? (
                      <Check
                        className="absolute right-2 size-3.5 text-dropdown-selected-text"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
