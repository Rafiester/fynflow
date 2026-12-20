"use client";

import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { formatBytes } from "../images/image-validation";
import type { ManagedAssetItem } from "./storage-model";

export function AssetDetailsDialog({
  asset,
  open,
  onOpenChange,
}: {
  asset: ManagedAssetItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!asset) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6 text-subsection font-semibold">
            {asset.fileName}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Campaign image metadata and retention status.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center justify-center overflow-hidden rounded-panel border border-border bg-muted/40 p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={asset.previewUrl}
              alt={asset.fileName}
              className="max-h-52 w-auto max-w-full rounded-control object-contain"
            />
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-[11px] text-muted-foreground">Dimensions</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                {asset.width} × {asset.height} px
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">File Size</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                {formatBytes(asset.sizeBytes)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Storage Provider</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {asset.storageProvider === "supabase"
                  ? asset.storageBucket
                    ? `Supabase (${asset.storageBucket})`
                    : "Supabase Storage"
                  : "Local Filesystem"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Visibility</dt>
              <dd className="mt-0.5">
                <Badge variant={asset.visibility === "published" ? "success" : "neutral"}>
                  {asset.visibility === "published" ? "Published" : "Private"}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Uploaded</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums" suppressHydrationWarning>
                {formatTimestampJakarta(asset.uploadedAt)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Uploaded By</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {asset.uploadedByName ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">References</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                {asset.referenceCount}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Verified Delivery</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums" suppressHydrationWarning>
                {asset.verifiedDeliveredAt
                  ? formatTimestampJakarta(asset.verifiedDeliveredAt)
                  : "Not delivered"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Retention Expires</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums" suppressHydrationWarning>
                {asset.expiresAt ? formatTimestampJakarta(asset.expiresAt) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Protection</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {asset.protectionReason ?? "Eligible for cleanup"}
              </dd>
            </div>
          </dl>

          <div className="space-y-1.5 border-t border-border pt-3">
            <h4 className="text-xs font-semibold text-foreground">
              Referenced Campaigns ({asset.references.length})
            </h4>
            {asset.references.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No campaigns currently reference this image.
              </p>
            ) : (
              <ul className="max-h-36 space-y-1.5 overflow-y-auto text-xs">
                {asset.references.map((ref) => (
                  <li
                    key={ref.campaignId}
                    className="flex items-center justify-between gap-2 rounded-control border border-border bg-muted/25 px-2.5 py-1.5"
                  >
                    <span className="truncate font-medium text-foreground">
                      {ref.campaignName}
                    </span>
                    <Badge variant="neutral" className="shrink-0 capitalize">
                      {ref.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
