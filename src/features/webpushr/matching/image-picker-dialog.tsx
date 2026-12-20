"use client";

import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";

export interface ImagePickerOption {
  id: string;
  fileName: string;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  duplicateOfId?: string | null;
}

export interface ImagePickerSuggestion {
  score: number;
  reasons: readonly string[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function ImagePickerDialog({
  open,
  onOpenChange,
  subtitle,
  options,
  currentImageId,
  assignedCountByImage,
  suggestionsByImage,
  onSelect,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subtitle?: string | null;
  options: readonly ImagePickerOption[];
  currentImageId: string | null;
  assignedCountByImage: ReadonlyMap<string, number>;
  suggestionsByImage?: ReadonlyMap<string, ImagePickerSuggestion>;
  onSelect: (imageId: string, allowSharedReuse: boolean) => void;
  onRemove?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [sharedConfirm, setSharedConfirm] = useState<{
    imageId: string;
    usedByCount: number;
  } | null>(null);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...options]
      .filter((img) => {
        if (q && !img.fileName.toLowerCase().includes(q)) return false;
        if (
          onlyAvailable &&
          img.id !== currentImageId &&
          (assignedCountByImage.get(img.id) ?? 0) > 0
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const sa = suggestionsByImage?.get(a.id)?.score ?? -1;
        const sb = suggestionsByImage?.get(b.id)?.score ?? -1;
        return sb - sa || a.fileName.localeCompare(b.fileName);
      });
  }, [options, search, onlyAvailable, currentImageId, assignedCountByImage, suggestionsByImage]);

  function handlePick(imageId: string) {
    if (imageId === currentImageId) {
      onOpenChange(false);
      return;
    }
    const usedByOthers =
      (assignedCountByImage.get(imageId) ?? 0) - (currentImageId === imageId ? 1 : 0);
    if (usedByOthers > 0) {
      setSharedConfirm({ imageId, usedByCount: usedByOthers });
      return;
    }
    onSelect(imageId, false);
    onOpenChange(false);
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            setSearch("");
            setOnlyAvailable(false);
          }
          onOpenChange(next);
        }}
      >
        <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border px-5 py-3.5">
            <DialogTitle className="text-subsection font-semibold">
              Select Campaign Image
            </DialogTitle>
            {subtitle ? (
              <DialogDescription className="truncate text-xs text-muted-foreground">
                {subtitle}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2.5 text-xs">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search filename…"
              className="w-56"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={onlyAvailable}
                onChange={(e) => setOnlyAvailable(e.target.checked)}
                className="size-3.5 accent-primary"
              />
              <span>Available images only</span>
            </label>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-3">
            {filteredOptions.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                No images match your filter.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {filteredOptions.map((img) => {
                  const usedCount = assignedCountByImage.get(img.id) ?? 0;
                  const suggestion = suggestionsByImage?.get(img.id);
                  const isCurrent = currentImageId === img.id;
                  return (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => handlePick(img.id)}
                      className={cn(
                        "flex items-start gap-2.5 rounded-panel border p-2 text-left text-xs transition-colors hover:bg-muted/40",
                        isCurrent ? "border-ring bg-muted/40" : "border-border bg-card",
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={img.previewUrl}
                        alt={img.fileName}
                        loading="lazy"
                        className="h-12 w-20 shrink-0 rounded-compact border border-border object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate font-medium text-foreground">
                          {img.fileName}
                        </p>
                        <p className="text-[10px] tabular-nums text-muted-foreground">
                          {img.width}×{img.height} · {formatBytes(img.sizeBytes)}
                        </p>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {isCurrent ? (
                            <Badge variant="info" className="text-[9px]">
                              Current
                            </Badge>
                          ) : null}
                          {suggestion && suggestion.score >= 60 ? (
                            <Badge variant="success" className="text-[9px]">
                              Suggested ({suggestion.score})
                            </Badge>
                          ) : null}
                          {usedCount > 0 ? (
                            <Badge variant="warning" className="text-[9px]">
                              Used by {usedCount}
                            </Badge>
                          ) : null}
                          {img.duplicateOfId ? (
                            <Badge variant="neutral" className="text-[9px]">
                              Duplicate bytes
                            </Badge>
                          ) : null}
                        </div>
                        {suggestion?.reasons[0] ? (
                          <p className="truncate text-[10px] text-muted-foreground">
                            {suggestion.reasons[0]}
                          </p>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <DialogFooter className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
            <div>
              {currentImageId && onRemove ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => {
                    onRemove();
                    onOpenChange(false);
                  }}
                >
                  <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                  <span>Remove Image</span>
                </Button>
              ) : null}
            </div>
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={sharedConfirm !== null}
        onOpenChange={(next) => {
          if (!next) setSharedConfirm(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reuse image across campaigns?</DialogTitle>
            <DialogDescription>
              This image is already assigned to {sharedConfirm?.usedByCount} other campaign
              {sharedConfirm?.usedByCount === 1 ? "" : "s"}. Reusing it will share the same stored WebP asset without duplicating files.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSharedConfirm(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (sharedConfirm) {
                  onSelect(sharedConfirm.imageId, true);
                  setSharedConfirm(null);
                  onOpenChange(false);
                }
              }}
            >
              Confirm Reuse
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
