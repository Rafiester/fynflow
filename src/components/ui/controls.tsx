"use client";

import * as React from "react";
import {
  Checkbox as RadixCheckbox,
  DropdownMenu as RadixDropdown,
  Popover as RadixPopover,
  RadioGroup as RadixRadioGroup,
  Switch as RadixSwitch,
  Tooltip as RadixTooltip,
} from "radix-ui";
import { Check, Minus } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

export function Checkbox({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixCheckbox.Root>) {
  return (
    <RadixCheckbox.Root
      className={cn(
        "peer inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-compact border border-checkbox-border bg-input-bg text-primary-foreground transition-[background-color,border-color,box-shadow] duration-(--motion-control) hover:not-disabled:border-checkbox-hover-border focus-visible:outline-none focus-visible:border-input-border-focus focus-visible:ring-[3px] focus-visible:ring-input-focus-ring data-[state=checked]:border-checkbox-accent data-[state=checked]:bg-checkbox-accent data-[state=indeterminate]:border-checkbox-accent data-[state=indeterminate]:bg-checkbox-accent disabled:cursor-not-allowed disabled:border-input-disabled-border disabled:bg-input-disabled-bg disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <RadixCheckbox.Indicator className="flex items-center justify-center text-current">
        {props.checked === "indeterminate" ? (
          <Minus className="size-3 stroke-[3]" aria-hidden="true" />
        ) : (
          <Check className="size-3 stroke-[3]" aria-hidden="true" />
        )}
      </RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
  );
}

export const RadioGroup = RadixRadioGroup.Root;

export function RadioGroupItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixRadioGroup.Item>) {
  return (
    <RadixRadioGroup.Item
      className={cn(
        "peer inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-checkbox-border bg-input-bg transition-[border-color,box-shadow] duration-(--motion-control) hover:not-disabled:border-checkbox-hover-border focus-visible:outline-none focus-visible:border-input-border-focus focus-visible:ring-[3px] focus-visible:ring-input-focus-ring data-[state=checked]:border-checkbox-accent disabled:cursor-not-allowed disabled:border-input-disabled-border disabled:bg-input-disabled-bg disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <RadixRadioGroup.Indicator className="flex items-center justify-center">
        <span className="size-2 rounded-full bg-checkbox-accent" />
      </RadixRadioGroup.Indicator>
    </RadixRadioGroup.Item>
  );
}

export function Switch({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSwitch.Root>) {
  return (
    <RadixSwitch.Root
      className={cn(
        "peer inline-flex h-[22px] w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-switch-track p-0.5 transition-[background-color,box-shadow] duration-(--motion-control) focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-input-focus-ring data-[state=checked]:bg-checkbox-accent disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <RadixSwitch.Thumb className="pointer-events-none block size-[18px] translate-x-0 rounded-full bg-switch-thumb shadow-sm transition-transform duration-(--motion-control) data-[state=checked]:translate-x-[14px]" />
    </RadixSwitch.Root>
  );
}

export const TooltipProvider = RadixTooltip.Provider;
export const Tooltip = RadixTooltip.Root;
export const TooltipTrigger = RadixTooltip.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixTooltip.Content>) {
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        data-lenis-prevent
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          "pointer-events-none z-50 max-w-[min(20rem,calc(100vw-2rem))] wrap-anywhere rounded-control bg-tooltip-surface px-2.5 py-1.5 text-support text-tooltip-text shadow-overlay",
          className,
        )}
        {...props}
      />
    </RadixTooltip.Portal>
  );
}

export const DropdownMenu = RadixDropdown.Root;
export const DropdownMenuTrigger = RadixDropdown.Trigger;
export const DropdownMenuSeparator = ({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Separator>) => (
  <RadixDropdown.Separator
    className={cn("my-1 h-px bg-border", className)}
    {...props}
  />
);

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Content>) {
  return (
    <RadixDropdown.Portal>
      <RadixDropdown.Content
        data-lenis-prevent
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          "pm-dropdown-content z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain min-w-[192px] rounded-dropdown border border-dropdown-border bg-dropdown-bg p-1 text-popover-foreground shadow-dropdown",
          className,
        )}
        {...props}
      />
    </RadixDropdown.Portal>
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Item>) {
  return (
    <RadixDropdown.Item
      className={cn(
        "relative flex cursor-pointer select-none items-center min-h-control-compact gap-2 rounded-control px-2.5 py-1.5 text-table text-foreground outline-none transition-colors duration-(--motion-control) data-[highlighted]:bg-dropdown-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Label>) {
  return (
    <RadixDropdown.Label
      className={cn(
        "px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-helper-text",
        className,
      )}
      {...props}
    />
  );
}

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;

export function PopoverContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof RadixPopover.Content>) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        data-lenis-prevent
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          "pm-dropdown-content z-50 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain max-w-[calc(100vw-2rem)] rounded-dropdown border border-dropdown-border bg-dropdown-bg p-3 text-popover-foreground shadow-dropdown",
          className,
        )}
        {...props}
      />
    </RadixPopover.Portal>
  );
}

export function IconButton({
  label,
  tooltip = label,
  ...props
}: ButtonProps & { label: string; tooltip?: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" {...props} aria-label={label} />
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
