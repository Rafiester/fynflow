"use client";

import * as React from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

export function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDialog.Content> & {
  showCloseButton?: boolean;
}) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="pm-dialog-overlay fixed inset-0 z-50 bg-(--scrim)" />
      <RadixDialog.Content
        data-lenis-prevent
        className={cn(
          "pm-dialog-content fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-dialog-surface p-4 text-foreground shadow-overlay focus-visible:outline-none max-h-[calc(100dvh-2rem)] sm:p-5 overflow-y-auto overscroll-contain",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <RadixDialog.Close asChild>
            <IconButton label="Close dialog" className="absolute top-3 right-3 sm:top-4 sm:right-4">
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </RadixDialog.Close>
        ) : null}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}

export function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-4 min-w-0 space-y-1.5 pr-10 wrap-anywhere", className)} {...props} />;
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDialog.Title>) {
  return (
    <RadixDialog.Title
      className={cn("text-section font-semibold tracking-tight text-foreground", className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDialog.Description>) {
  return (
    <RadixDialog.Description
      className={cn("text-body font-normal text-muted-foreground", className)}
      {...props}
    />
  );
}

export function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mt-5 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border pt-4",
        className
      )}
      {...props}
    />
  );
}

export function SheetContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDialog.Content>) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="fixed inset-0 z-50 bg-(--scrim)" />
      <RadixDialog.Content
        data-lenis-prevent
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex h-dvh w-full max-w-[560px] flex-col border-l border-border bg-dialog-surface text-foreground shadow-overlay focus-visible:outline-none overscroll-contain",
          className
        )}
        {...props}
      >
        {children}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
