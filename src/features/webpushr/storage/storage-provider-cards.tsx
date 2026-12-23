"use client";

import Link from "next/link";
import { Cloud, Database, HardDrive } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  getObjectStoragePreset,
  type ObjectStorageConnectionSummary,
} from "@/features/object-storage/model";
import { formatBytes } from "../images/image-validation";
import type {
  AssetOverviewStats,
  AssetRetentionSettings,
  StorageEndpointRef,
  StorageProviderCheckResult,
  StorageProviderOptionInfo,
} from "./storage-model";

export interface StorageProviderCardDescriptor {
  key: string;
  title: string;
  subtitle: string;
  endpoint: StorageEndpointRef;
  isActive: boolean;
  statusLabel: "Active" | "Connected" | "Unverified" | "Unavailable";
  statusVariant: "success" | "info" | "warning" | "error";
  connectionName: string;
  bucket: string;
  quotaBytes: number;
  managedBytes: number;
  imageCount: number;
  retainedCount: number;
  lastVerifiedAt: string | null;
  available: boolean;
  unavailableReason: string | null;
}

export function buildProviderCardDescriptors(input: {
  providers: readonly StorageProviderOptionInfo[];
  connections: readonly ObjectStorageConnectionSummary[];
  settings: AssetRetentionSettings | undefined;
  overview: AssetOverviewStats | undefined;
  isLocal: boolean;
}): StorageProviderCardDescriptor[] {
  const cards: StorageProviderCardDescriptor[] = [];
  const activeProvider = input.settings?.storageProvider ?? (input.isLocal ? "filesystem" : "supabase");
  const activeConnectionId = input.settings?.storageConnectionId ?? null;
  const quotaBytes = input.overview?.storageLimitBytes ?? 0;

  const supabaseInfo = input.providers.find((p) => p.provider === "supabase");
  const supaActive = activeProvider === "supabase";
  const supaAvailable = supabaseInfo?.available ?? false;
  const supaLastVerified =
    supaActive && input.settings?.lastStorageCheckStatus === "verified"
      ? input.settings.lastStorageCheckAt
      : null;

  cards.push({
    key: "supabase",
    title: "Supabase Storage",
    subtitle: "Primary managed private WebP bucket",
    endpoint: {
      provider: "supabase",
      bucket: supabaseInfo?.bucketName ?? "webpushr-campaign-images",
      connectionId: null,
    },
    isActive: supaActive,
    statusLabel: supaActive
      ? "Active"
      : !supaAvailable
        ? "Unavailable"
        : supaLastVerified
          ? "Connected"
          : "Unverified",
    statusVariant: supaActive
      ? "success"
      : !supaAvailable
        ? "warning"
        : supaLastVerified
          ? "info"
          : "warning",
    connectionName: "Workspace Default",
    bucket: supabaseInfo?.bucketName ?? "webpushr-campaign-images",
    quotaBytes,
    managedBytes: input.overview?.byProvider.supabase.bytes ?? 0,
    imageCount: input.overview?.byProvider.supabase.count ?? 0,
    retainedCount: input.overview?.retainedCopies?.byProvider[`supabase:${supabaseInfo?.bucketName ?? "webpushr-campaign-images"}`]?.count ?? 0,
    lastVerifiedAt: supaLastVerified,
    available: supaAvailable,
    unavailableReason: supabaseInfo?.reason ?? null,
  });

  // Dynamic cards for every configured S3-compatible connection (no hardcoded provider names).
  for (const conn of input.connections) {
    const isActive = activeProvider === "object_storage" && activeConnectionId === conn.id;
    const preset = getObjectStoragePreset(conn.provider);
    const connStats = input.overview?.byConnection?.[conn.id];
    const isConnected = conn.enabled && conn.connectionStatus === "connected";
    const isUnavailable = !conn.enabled || conn.connectionStatus === "unavailable";

    cards.push({
      key: `object_storage:${conn.id}`,
      title: conn.name,
      subtitle: `${preset.label} · ${conn.region}`,
      endpoint: {
        provider: "object_storage",
        bucket: conn.bucket,
        connectionId: conn.id,
      },
      isActive,
      statusLabel: isActive
        ? "Active"
        : isUnavailable
          ? "Unavailable"
          : isConnected
            ? "Connected"
            : "Unverified",
      statusVariant: isActive
        ? "success"
        : isUnavailable
          ? "warning"
          : isConnected
            ? "info"
            : "warning",
      connectionName: conn.name,
      bucket: conn.bucket,
      quotaBytes,
      managedBytes: connStats?.bytes ?? 0,
      imageCount: connStats?.count ?? 0,
      retainedCount: connStats?.retainedCount ?? 0,
      lastVerifiedAt: conn.lastVerifiedAt,
      available: conn.enabled,
      unavailableReason: !conn.enabled
        ? "This connection is disabled in Integration Center."
        : null,
    });
  }

  // Surface Local Filesystem only in local dev or when it still holds legacy assets / is active.
  const fsInfo = input.providers.find((p) => p.provider === "filesystem");
  const fsCount = input.overview?.byProvider.filesystem.count ?? 0;
  const fsRetained = input.overview?.retainedCopies?.byProvider["filesystem:"]?.count ?? 0;
  if (input.isLocal || fsCount > 0 || fsRetained > 0 || activeProvider === "filesystem") {
    const fsActive = activeProvider === "filesystem";
    const fsAvailable = fsInfo?.available ?? false;
    cards.push({
      key: "filesystem",
      title: "Local Filesystem",
      subtitle: "Development volume storage",
      endpoint: { provider: "filesystem", bucket: null, connectionId: null },
      isActive: fsActive,
      statusLabel: fsActive ? "Active" : fsAvailable ? "Connected" : "Unavailable",
      statusVariant: fsActive ? "success" : fsAvailable ? "info" : "warning",
      connectionName: "Local Disk",
      bucket: "—",
      quotaBytes,
      managedBytes: input.overview?.byProvider.filesystem.bytes ?? 0,
      imageCount: fsCount,
      retainedCount: 0,
      lastVerifiedAt: fsActive ? input.settings?.lastStorageCheckAt ?? null : null,
      available: fsAvailable,
      unavailableReason: fsInfo?.reason ?? null,
    });
  }

  return cards;
}

export function StorageProviderCards({
  cards,
  busyKey,
  testingKey,
  lastCheckByKey,
  disabled,
  onTest,
  onSwitch,
}: {
  cards: readonly StorageProviderCardDescriptor[];
  busyKey: string | null;
  testingKey: string | null;
  lastCheckByKey: ReadonlyMap<string, StorageProviderCheckResult>;
  disabled: boolean;
  onTest: (card: StorageProviderCardDescriptor) => void;
  onSwitch: (card: StorageProviderCardDescriptor) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {cards.map((card) => {
          const Icon =
            card.endpoint.provider === "supabase"
              ? Database
              : card.endpoint.provider === "object_storage"
                ? Cloud
                : HardDrive;
          const check = lastCheckByKey.get(card.key);
          const isTesting = testingKey === card.key;

          return (
            <div
              key={card.key}
              className={cn(
                "flex flex-col gap-3 rounded-panel border bg-card p-3.5 text-xs transition-colors",
                card.isActive
                  ? "border-primary/60 bg-primary/[0.025]"
                  : "border-border hover:border-border-strong",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <div
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-control border",
                      card.isActive
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border bg-muted/40 text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="truncate text-[13px] font-semibold text-foreground">
                      {card.title}
                    </h4>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {card.subtitle}
                    </p>
                  </div>
                </div>
                <Badge variant={card.statusVariant}>{card.statusLabel}</Badge>
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-control border border-border/70 bg-muted/20 p-2.5 text-[11px]">
                <div className="min-w-0">
                  <dt className="text-muted-foreground">Connection</dt>
                  <dd className="truncate font-medium text-foreground">{card.connectionName}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-muted-foreground">Bucket</dt>
                  <dd className="truncate font-medium text-foreground">{card.bucket}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Managed Usage</dt>
                  <dd className="font-medium text-foreground tabular-nums">
                    {formatBytes(card.managedBytes)} · {card.imageCount} img
                    {card.retainedCount > 0 ? (
                      <span className="text-muted-foreground"> (+{card.retainedCount} copy)</span>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">App Quota (shared cap)</dt>
                  <dd className="font-medium text-foreground tabular-nums">
                    {formatBytes(card.quotaBytes)}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-muted-foreground">Last Verified</dt>
                  <dd className="font-medium text-foreground tabular-nums" suppressHydrationWarning>
                    {card.lastVerifiedAt ? formatTimestampJakarta(card.lastVerifiedAt) : "Not verified"}
                  </dd>
                </div>
              </dl>

              {card.unavailableReason ? (
                <p className="text-[11px] text-status-warning-foreground">
                  {card.unavailableReason}
                </p>
              ) : null}

              {check ? (
                <p
                  className={cn(
                    "text-[11px]",
                    check.readVerified && check.writeVerified
                      ? "text-status-success-foreground"
                      : check.readVerified
                        ? "text-status-warning-foreground"
                        : "text-status-danger-foreground",
                  )}
                >
                  Read: {check.readVerified ? "Verified" : "Failed"} · Write:{" "}
                  {check.writeVerified ? "Verified" : "Failed"}
                  {check.errorMessage ? ` — ${check.errorMessage}` : ""}
                </p>
              ) : null}

              <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-0.5">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={disabled || isTesting || !card.available}
                  onClick={() => onTest(card)}
                >
                  {isTesting ? "Testing…" : "Test Storage"}
                </Button>
                <Button
                  size="xs"
                  variant={card.isActive ? "outline" : "default"}
                  disabled={disabled || card.isActive || !card.available || Boolean(busyKey)}
                  onClick={() => onSwitch(card)}
                >
                  {card.isActive ? "Current Default" : "Switch Storage"}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          Application quota ({formatBytes(cards[0]?.quotaBytes ?? 0)}) is separate from actual provider disk capacity.
        </span>
        <Link
          href="/integration#object-storage"
          className="font-medium text-link hover:underline"
        >
          Manage Object Storage Connections
        </Link>
      </div>
    </div>
  );
}
