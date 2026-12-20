"use client";

import { useState } from "react";
import { Bell, ImageIcon, Monitor, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import type { ImagePreviewTarget } from "./campaign-image-preview";

export function NotificationPreviewDialog({
  open,
  onOpenChange,
  websiteName,
  websiteDomain,
  title,
  message,
  image,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  websiteName?: string | null;
  websiteDomain?: string | null;
  title: string;
  message: string;
  image: ImagePreviewTarget | null;
}) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");

  const resolvedSiteName = websiteName?.trim() || "Your Website";
  const resolvedDomain = websiteDomain?.trim() || "example.com";
  const hasTitle = title.trim().length > 0;
  const hasMessage = message.trim().length > 0;
  const displayTitle = hasTitle ? title : "Notification title";
  const displayMessage = hasMessage
    ? message
    : "Your notification message will appear here.";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="text-subsection font-semibold">
              Notification Preview
            </DialogTitle>
            <div
              role="group"
              aria-label="Preview device"
              className="inline-flex h-8 items-center rounded-control border border-border bg-muted/40 p-0.5"
            >
              <Button
                type="button"
                variant={device === "desktop" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={device === "desktop"}
                onClick={() => setDevice("desktop")}
                className="h-6 gap-1 px-2"
              >
                <Monitor className="size-3.5" aria-hidden="true" />
                <span>Desktop</span>
              </Button>
              <Button
                type="button"
                variant={device === "mobile" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={device === "mobile"}
                onClick={() => setDevice("mobile")}
                className="h-6 gap-1 px-2"
              >
                <Smartphone className="size-3.5" aria-hidden="true" />
                <span>Mobile</span>
              </Button>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Live preview from your current draft inputs.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-center rounded-panel border border-border bg-muted/35 p-5">
          {device === "desktop" ? (
            <div
              aria-label="Desktop notification mockup"
              className="w-full max-w-[360px] rounded-panel border border-border bg-card p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex size-5 shrink-0 items-center justify-center rounded-compact bg-muted text-muted-foreground">
                    <Bell className="size-3" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-foreground">
                      {resolvedSiteName}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {resolvedDomain}
                    </p>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-compact text-muted-foreground"
                >
                  <X className="size-3.5" />
                </span>
              </div>

              <div className="mt-2.5 flex items-start gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p
                    className={cn(
                      "break-words text-sm font-semibold leading-snug",
                      hasTitle ? "text-foreground" : "italic text-muted-foreground",
                    )}
                  >
                    {displayTitle}
                  </p>
                  <p
                    className={cn(
                      "line-clamp-3 break-words text-xs leading-relaxed",
                      hasMessage ? "text-text-secondary" : "italic text-muted-foreground",
                    )}
                  >
                    {displayMessage}
                  </p>
                </div>
                {image ? (
                  <div className="size-16 shrink-0 overflow-hidden rounded-control border border-border bg-muted/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.previewUrl}
                      alt=""
                      className="size-full object-contain"
                    />
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div
              aria-label="Mobile notification mockup"
              className="w-full max-w-[320px] overflow-hidden rounded-dialog border border-border bg-card"
            >
              <div className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="flex size-4 shrink-0 items-center justify-center rounded-compact bg-muted text-muted-foreground">
                      <Bell className="size-2.5" aria-hidden="true" />
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {resolvedSiteName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{resolvedDomain}</span>
                  </div>
                  <span className="shrink-0 tabular-nums">now</span>
                </div>

                <div className="space-y-0.5">
                  <p
                    className={cn(
                      "break-words text-sm font-semibold leading-snug",
                      hasTitle ? "text-foreground" : "italic text-muted-foreground",
                    )}
                  >
                    {displayTitle}
                  </p>
                  <p
                    className={cn(
                      "line-clamp-4 break-words text-xs leading-relaxed",
                      hasMessage ? "text-text-secondary" : "italic text-muted-foreground",
                    )}
                  >
                    {displayMessage}
                  </p>
                </div>

                {image ? (
                  <div className="mt-2 overflow-hidden rounded-control border border-border bg-muted/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.previewUrl}
                      alt={`Campaign image preview for ${image.fileName}`}
                      className="max-h-56 w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="mt-2 flex h-24 items-center justify-center gap-1.5 rounded-control border border-dashed border-border bg-muted/30 text-xs text-muted-foreground">
                    <ImageIcon className="size-4 shrink-0" aria-hidden="true" />
                    <span>No campaign image selected</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <p className="text-[11px] text-muted-foreground">
          Appearance may vary by browser and device.
        </p>
      </DialogContent>
    </Dialog>
  );
}
