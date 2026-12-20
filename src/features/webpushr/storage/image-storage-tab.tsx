"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Eye,
  ImageIcon,
  Info,
  MoreHorizontal,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  CampaignImagePreviewDialog,
  type ImagePreviewTarget,
} from "../campaigns/campaign-image-preview";
import { formatBytes } from "../images/image-validation";
import Link from "next/link";
import { useObjectStorage } from "@/features/object-storage/use-object-storage";
import { getObjectStoragePreset } from "@/features/object-storage/model";
import { AssetDetailsDialog } from "./asset-details-dialog";
import {
  RETENTION_PERIOD_OPTIONS,
  type AllowedRetentionDays,
  type AssetLifecycleStatus,
  type CleanupPreviewResult,
  type CleanupScope,
  type ManagedAssetItem,
  type StorageProvider,
  type StorageProviderCheckResult,
  type StorageReconciliationReport,
} from "./storage-model";
import { useAssetStorageManagement } from "./use-asset-storage";

type FilterMode =
  | "all"
  | "protected"
  | "unreferenced"
  | "expired"
  | "available"
  | "missing_file";

type SortMode = "uploaded_desc" | "size_desc" | "expiry_asc";

const PAGE_SIZE = 15;

function statusBadgeMeta(status: AssetLifecycleStatus): {
  label: string;
  variant: "neutral" | "success" | "warning" | "error";
} {
  switch (status) {
    case "protected":
      return { label: "Protected", variant: "neutral" };
    case "available":
      return { label: "Available", variant: "success" };
    case "expired":
      return { label: "Expired", variant: "warning" };
    case "unreferenced":
      return { label: "Unreferenced", variant: "warning" };
    case "missing_file":
      return { label: "Missing File", variant: "error" };
    case "deleting":
      return { label: "Deleting", variant: "neutral" };
  }
}

function estimateShorteningCount(
  assets: readonly ManagedAssetItem[],
  nextDays: AllowedRetentionDays,
): number {
  if (nextDays === null) return 0;
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  let count = 0;
  for (const a of assets) {
    if (!a.verifiedDeliveredAt || a.eligibleForCleanup) continue;
    if (a.references.some((r) => r.status === "draft" || r.status === "scheduled" || r.status === "failed")) {
      continue;
    }
    const ms = Date.parse(a.verifiedDeliveredAt);
    if (Number.isFinite(ms) && nowMs >= ms + nextDays * dayMs) {
      count += 1;
    }
  }
  return count;
}

export function ImageStorageTab({ local = false }: { local?: boolean }) {
  const storage = useAssetStorageManagement(true, local);
  const data = storage.query.data;

  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sort, setSort] = useState<SortMode>("uploaded_desc");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Provider selector state
  const objectStorage = useObjectStorage(local);
  const objectConnections = useMemo(
    () => (objectStorage.query.data?.connections ?? []).filter((c) => c.enabled),
    [objectStorage.query.data?.connections],
  );
  const [selectedProvider, setSelectedProvider] = useState<StorageProvider>("supabase");
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>("");
  const [confirmProviderSwitch, setConfirmProviderSwitch] = useState<StorageProvider | null>(null);
  const [lastCheckResult, setLastCheckResult] = useState<StorageProviderCheckResult | null>(null);

  // Settings form state
  const [cleanupEnabled, setCleanupEnabled] = useState(false);
  const [retentionValue, setRetentionValue] = useState<string>("30");
  const [orphanDays, setOrphanDays] = useState("7");
  const [cleanupTime, setCleanupTime] = useState("02:00");
  const [confirmShorten, setConfirmShorten] = useState<{
    eligibleCount: number;
    nextDays: AllowedRetentionDays;
  } | null>(null);

  // Dialogs
  const [previewImage, setPreviewImage] = useState<ImagePreviewTarget | null>(null);
  const [detailsAsset, setDetailsAsset] = useState<ManagedAssetItem | null>(null);
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreviewResult | null>(null);
  const [cleanupPreviewIds, setCleanupPreviewIds] = useState<string[] | undefined>(undefined);
  const [reconReport, setReconReport] = useState<StorageReconciliationReport | null>(null);

  useEffect(() => {
    if (!data?.settings) return;
    setSelectedProvider(data.settings.storageProvider);
    setSelectedConnectionId(data.settings.storageConnectionId ?? "");
    setCleanupEnabled(data.settings.cleanupEnabled);
    setRetentionValue(
      data.settings.imageRetentionDays === null
        ? "never"
        : String(data.settings.imageRetentionDays),
    );
    setOrphanDays(String(data.settings.orphanRetentionDays));
    setCleanupTime(data.settings.cleanupTime);
  }, [data?.settings]);

  const notify = (tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  const assets = useMemo(() => data?.assets ?? [], [data?.assets]);
  const overview = data?.overview;
  const health = data?.health;
  const history = data?.history ?? [];
  const providers = useMemo(() => data?.providers ?? [], [data?.providers]);
  const activeProvider = data?.settings.storageProvider ?? "supabase";
  const activeConnectionId = data?.settings.storageConnectionId ?? "";
  const activeConnection = objectConnections.find((c) => c.id === activeConnectionId) ?? null;
  const selectedProviderInfo = providers.find((p) => p.provider === selectedProvider);
  const activeProviderInfo = providers.find((p) => p.provider === activeProvider);
  const providerChanged =
    selectedProvider !== activeProvider ||
    (selectedProvider === "object_storage" && selectedConnectionId !== activeConnectionId);

  async function handleTestStorage() {
    const res = await storage.testStorage(
      selectedProvider,
      true,
      selectedProvider === "object_storage" ? selectedConnectionId || null : null,
    );
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setLastCheckResult(res.check);
    if (res.check.readVerified && res.check.writeVerified) {
      notify("success", "Storage read and write access verified.");
    } else if (res.check.readVerified) {
      notify("danger", res.check.errorMessage ?? "Read access verified, but write test failed.");
    } else {
      notify("danger", res.check.errorMessage ?? "Storage verification failed.");
    }
  }

  function handleSaveProviderClick() {
    if (!providerChanged) return;
    setConfirmProviderSwitch(selectedProvider);
  }

  async function confirmSaveProvider() {
    if (!confirmProviderSwitch) return;
    const next = confirmProviderSwitch;
    const nextConnId = next === "object_storage" ? selectedConnectionId || null : null;
    setConfirmProviderSwitch(null);
    const res = await storage.saveProvider(next, nextConnId);
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setLastCheckResult(null);
    notify(
      "success",
      `Storage provider switched to ${
        next === "supabase"
          ? "Supabase Storage"
          : next === "object_storage"
            ? "Object Storage"
            : "Local Filesystem"
      } for new uploads.`,
    );
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = assets.filter((a) => {
      if (filter !== "all" && a.lifecycleStatus !== filter) return false;
      if (!q) return true;
      return a.fileName.toLowerCase().includes(q);
    });
    list.sort((a, b) => {
      if (sort === "size_desc") return b.sizeBytes - a.sizeBytes;
      if (sort === "expiry_asc") {
        const ae = a.expiresAt ? Date.parse(a.expiresAt) : Number.POSITIVE_INFINITY;
        const be = b.expiresAt ? Date.parse(b.expiresAt) : Number.POSITIVE_INFINITY;
        return ae - be;
      }
      return Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt);
    });
    return list;
  }, [assets, search, filter, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const usagePercent = overview?.usagePercent ?? 0;
  const barColor =
    usagePercent >= 90
      ? "bg-status-danger-icon"
      : usagePercent >= 75
        ? "bg-status-warning-icon"
        : "bg-status-success-icon";

  async function commitSettings(nextDays: AllowedRetentionDays) {
    const parsedOrphan = Math.max(1, Math.min(90, Number(orphanDays) || 7));
    const res = await storage.saveSettings({
      cleanupEnabled,
      imageRetentionDays: nextDays,
      orphanRetentionDays: parsedOrphan,
      cleanupTime,
    });
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setConfirmShorten(null);
    notify("success", "Retention preferences saved.");
  }

  function handleSavePreferences() {
    const nextDays: AllowedRetentionDays =
      retentionValue === "never" ? null : (Number(retentionValue) as AllowedRetentionDays);
    const prevDays = data?.settings.imageRetentionDays ?? 30;
    const isShortening =
      nextDays !== null && (prevDays === null || nextDays < prevDays);
    if (isShortening) {
      const eligibleCount = estimateShorteningCount(assets, nextDays);
      if (eligibleCount > 0) {
        setConfirmShorten({ eligibleCount, nextDays });
        return;
      }
    }
    void commitSettings(nextDays);
  }

  async function openCleanupPreview(scope: CleanupScope, ids?: string[]) {
    const res = await storage.previewCleanup(scope, ids);
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setCleanupPreviewIds(ids);
    setCleanupPreview(res.preview);
  }

  async function confirmExecuteCleanup() {
    if (!cleanupPreview) return;
    const scope = cleanupPreview.scope;
    const ids = cleanupPreviewIds;
    setCleanupPreview(null);
    const res = await storage.executeCleanup(scope, ids);
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setSelectedIds(new Set());
    const { run } = res.result;
    notify(
      run.failedDeletions > 0 ? "danger" : "success",
      `Deleted ${run.imagesDeleted} image${run.imagesDeleted === 1 ? "" : "s"} (${formatBytes(run.storageReclaimedBytes)} reclaimed). ${run.protectedSkipped} skipped${run.failedDeletions > 0 ? `, ${run.failedDeletions} failed` : ""}.`,
    );
  }

  async function handleCheckStorage() {
    const res = await storage.reconcileStorage();
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setReconReport(res.report);
  }

  const allPageSelected =
    pageItems.length > 0 && pageItems.every((item) => selectedIds.has(item.id));

  return (
    <div className="space-y-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {storage.query.isError ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>{storage.query.error.message}</span>
            <Button variant="outline" size="xs" onClick={() => void storage.query.refetch()}>
              Retry
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {/* Storage Provider Selection */}
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <CardTitle className="text-sm font-semibold">Storage Provider</CardTitle>
          <Badge variant={activeProviderInfo?.available ? "success" : "warning"}>
            {activeProviderInfo?.available ? "Available" : "Unavailable"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3.5 p-4 text-xs">
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-12">
            <div className="space-y-1 sm:col-span-6">
              <label htmlFor="storage-provider-select" className="block font-medium text-foreground">
                Active Storage for New Uploads
              </label>
              <NativeSelect
                id="storage-provider-select"
                value={selectedProvider}
                disabled={Boolean(storage.busy)}
                onChange={(e) => {
                  setLastCheckResult(null);
                  setSelectedProvider(e.target.value as StorageProvider);
                }}
              >
                {providers.length > 0 ? (
                  providers.map((opt) => (
                    <option key={opt.provider} value={opt.provider} disabled={!opt.available}>
                      {opt.label}
                      {!opt.available ? " (Unavailable)" : ""}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="supabase">Supabase Storage</option>
                    <option value="filesystem">Local Filesystem</option>
                  </>
                )}
              </NativeSelect>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-6 sm:justify-end">
              <Button
                variant="outline"
                size="sm"
                disabled={
                  Boolean(storage.busy) ||
                  (selectedProvider === "object_storage" && !selectedConnectionId)
                }
                onClick={() => void handleTestStorage()}
              >
                {storage.busy === "test_storage" ? "Testing…" : "Test Storage"}
              </Button>
              <Button
                size="sm"
                disabled={
                  Boolean(storage.busy) ||
                  !providerChanged ||
                  selectedProviderInfo?.available === false ||
                  (selectedProvider === "object_storage" && !selectedConnectionId)
                }
                onClick={handleSaveProviderClick}
              >
                {storage.busy === "save_provider" ? "Saving…" : "Save Provider"}
              </Button>
            </div>
          </div>

          {selectedProvider === "object_storage" ? (
            <div className="space-y-1.5 rounded-panel border border-border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="storage-connection-select" className="font-medium text-foreground">
                  Storage Connection
                </label>
                <Link
                  href="/integration#object-storage"
                  className="text-[11px] font-medium text-link hover:underline"
                >
                  Manage Storage Connections
                </Link>
              </div>
              {objectConnections.length > 0 ? (
                <NativeSelect
                  id="storage-connection-select"
                  value={selectedConnectionId}
                  disabled={Boolean(storage.busy)}
                  onChange={(e) => {
                    setLastCheckResult(null);
                    setSelectedConnectionId(e.target.value);
                  }}
                >
                  <option value="">Select a connection…</option>
                  {objectConnections.map((conn) => (
                    <option key={conn.id} value={conn.id}>
                      {conn.name} ({getObjectStoragePreset(conn.provider).shortLabel} · {conn.bucket})
                    </option>
                  ))}
                </NativeSelect>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  Add an object storage connection in Integration Center to use this provider.
                </p>
              )}
            </div>
          ) : null}

          <dl className="grid grid-cols-2 gap-3 rounded-panel border border-border bg-muted/25 p-3 sm:grid-cols-4">
            <div>
              <dt className="text-[11px] text-muted-foreground">Active Provider</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {activeProvider === "supabase"
                  ? "Supabase Storage"
                  : activeProvider === "object_storage"
                    ? activeConnection?.name ?? "Object Storage"
                    : "Local Filesystem"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Bucket</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {activeProvider === "supabase"
                  ? activeProviderInfo?.bucketName ?? "webpushr-campaign-images"
                  : activeProvider === "object_storage"
                    ? activeConnection?.bucket ?? "—"
                    : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Application Quota</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                {formatBytes(overview?.storageLimitBytes ?? 0)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Last Checked</dt>
              <dd className="mt-0.5 font-medium text-foreground tabular-nums" suppressHydrationWarning>
                {data?.settings.lastStorageCheckAt
                  ? formatTimestampJakarta(data.settings.lastStorageCheckAt)
                  : "Never"}
              </dd>
            </div>
          </dl>

          {selectedProviderInfo && !selectedProviderInfo.available && selectedProviderInfo.reason ? (
            <p className="text-[11px] text-status-warning-foreground">
              {selectedProviderInfo.reason}
            </p>
          ) : null}

          {lastCheckResult ? (
            <p
              className={cn(
                "text-[11px]",
                lastCheckResult.readVerified && lastCheckResult.writeVerified
                  ? "text-status-success-foreground"
                  : lastCheckResult.readVerified
                    ? "text-status-warning-foreground"
                    : "text-status-danger-foreground",
              )}
            >
              Read access: {lastCheckResult.readVerified ? "Verified" : "Failed"} · Write access:{" "}
              {lastCheckResult.writeVerified ? "Verified" : "Failed"}
              {lastCheckResult.errorMessage ? ` — ${lastCheckResult.errorMessage}` : ""}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {/* Single Compact Storage Overview Card */}
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <CardTitle className="text-sm font-semibold">Storage Usage</CardTitle>
          <span className="text-xs text-muted-foreground tabular-nums">
            Application quota (separate from physical disk)
          </span>
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
              <span className="font-medium text-foreground">
                {formatBytes(overview?.storageUsedBytes ?? 0)} of{" "}
                {formatBytes(overview?.storageLimitBytes ?? 0)} used
              </span>
              <span
                className={cn(
                  "font-semibold",
                  usagePercent >= 90
                    ? "text-status-danger-foreground"
                    : usagePercent >= 75
                      ? "text-status-warning-foreground"
                      : "text-foreground",
                )}
              >
                {usagePercent.toFixed(2)}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(usagePercent)}
              aria-label="Campaign image storage quota usage"
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn("h-full transition-all", barColor)}
                style={{ width: `${Math.min(100, usagePercent)}%` }}
              />
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4 lg:grid-cols-7">
            <div>
              <dt className="text-[11px] text-muted-foreground">Available Quota</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {formatBytes(overview?.availableQuotaBytes ?? 0)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Total Images</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {overview?.totalImages ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Protected</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {overview?.protectedImages ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Unreferenced</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {overview?.unreferencedImages ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Expired</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {overview?.expiredImages ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Missing File</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {overview?.missingFiles ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Reclaimable Space</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {formatBytes(overview?.reclaimableBytes ?? 0)}
              </dd>
            </div>
          </dl>

          {overview &&
          overview.byProvider.supabase.count > 0 &&
          overview.byProvider.filesystem.count > 0 ? (
            <div className="flex flex-wrap items-center gap-4 border-t border-border pt-2.5 text-[11px] text-muted-foreground tabular-nums">
              <span>
                Supabase Storage:{" "}
                <strong className="font-medium text-foreground">
                  {overview.byProvider.supabase.count} images ({formatBytes(overview.byProvider.supabase.bytes)})
                </strong>
              </span>
              <span>
                Local Filesystem:{" "}
                <strong className="font-medium text-foreground">
                  {overview.byProvider.filesystem.count} images ({formatBytes(overview.byProvider.filesystem.bytes)})
                </strong>
              </span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Retention Settings + Storage & Scheduler Health */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        <Card className="flex flex-col lg:col-span-7">
          <CardHeader className="border-b border-border px-4 py-2.5">
            <CardTitle className="text-sm font-semibold">Automatic Cleanup</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3.5 p-4 text-xs">
            <label className="flex items-center justify-between gap-3">
              <div>
                <span className="block font-medium text-foreground">
                  Enable Automatic Cleanup
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Requires a configured server scheduler. Protected images are never deleted.
                </span>
              </div>
              <input
                type="checkbox"
                checked={cleanupEnabled}
                disabled={Boolean(storage.busy)}
                onChange={(e) => setCleanupEnabled(e.target.checked)}
                className="size-4 accent-primary"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label htmlFor="ret-days" className="block font-medium text-foreground">
                  Image Retention
                </label>
                <NativeSelect
                  id="ret-days"
                  value={retentionValue}
                  disabled={Boolean(storage.busy)}
                  onChange={(e) => setRetentionValue(e.target.value)}
                >
                  {RETENTION_PERIOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <label htmlFor="orphan-days" className="block font-medium text-foreground">
                  Orphan Grace Period (days)
                </label>
                <Input
                  id="orphan-days"
                  type="number"
                  min={1}
                  max={90}
                  value={orphanDays}
                  disabled={Boolean(storage.busy)}
                  onChange={(e) => setOrphanDays(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="cleanup-time" className="block font-medium text-foreground">
                  Execution Time (WIB)
                </label>
                <Input
                  id="cleanup-time"
                  type="time"
                  value={cleanupTime}
                  disabled={Boolean(storage.busy)}
                  onChange={(e) => setCleanupTime(e.target.value)}
                />
              </div>
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="text-[11px] text-muted-foreground tabular-nums" suppressHydrationWarning>
                Last cleanup:{" "}
                {data?.settings.lastCleanupAt
                  ? formatTimestampJakarta(data.settings.lastCleanupAt)
                  : "Never"}
                {data?.settings.lastCleanupStatus
                  ? ` (${data.settings.lastCleanupStatus})`
                  : ""}
              </div>
              <Button
                size="sm"
                disabled={Boolean(storage.busy)}
                onClick={handleSavePreferences}
              >
                {storage.busy === "save_settings" ? "Saving…" : "Save Preferences"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="flex flex-col lg:col-span-5">
          <CardHeader className="border-b border-border px-4 py-2.5">
            <CardTitle className="text-sm font-semibold">
              Storage &amp; Scheduler Health
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-2.5 p-4 text-xs">
            {[
              { label: "Storage Configured", ok: Boolean(health?.storageConfigured) },
              { label: "Directory Accessible", ok: Boolean(health?.storageAccessible) },
              { label: "Directory Writable", ok: Boolean(health?.storageWritable) },
              { label: "Automatic Cleanup Toggle", ok: Boolean(health?.automaticCleanupEnabled) },
              { label: "Scheduler Configured", ok: Boolean(health?.schedulerConfigured) },
            ].map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{item.label}</span>
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  {item.ok ? (
                    <>
                      <CheckCircle2 className="size-3.5 text-status-success-icon" aria-hidden="true" />
                      <span>Yes</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>No</span>
                    </>
                  )}
                </span>
              </div>
            ))}
            <div className="mt-auto space-y-1 border-t border-border pt-2.5 text-[11px] text-muted-foreground tabular-nums">
              <p suppressHydrationWarning>
                Next scheduled:{" "}
                {health?.nextScheduledCleanupAt
                  ? formatTimestampJakarta(health.nextScheduledCleanupAt)
                  : "Not scheduled"}
              </p>
              {health?.lastCleanupError ? (
                <p className="text-status-danger-foreground">{health.lastCleanupError}</p>
              ) : null}
              {health?.errorMessage ? (
                <p className="text-status-warning-foreground">{health.errorMessage}</p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Asset Management Table */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              aria-label="Search images by filename"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search filename…"
              className="w-48"
            />
            <NativeSelect
              aria-label="Filter image status"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as FilterMode);
                setPage(1);
              }}
              className="w-36"
            >
              <option value="all">All Images</option>
              <option value="protected">Protected</option>
              <option value="unreferenced">Unreferenced</option>
              <option value="expired">Expired</option>
              <option value="available">Available</option>
              <option value="missing_file">Missing File</option>
            </NativeSelect>
            <NativeSelect
              aria-label="Sort images"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortMode)}
              className="w-36"
            >
              <option value="uploaded_desc">Newest Upload</option>
              <option value="size_desc">Largest Size</option>
              <option value="expiry_asc">Soonest Expiry</option>
            </NativeSelect>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {selectedIds.size > 0 ? (
              <>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear ({selectedIds.size})
                </Button>
                <Button
                  variant="destructive"
                  size="xs"
                  disabled={Boolean(storage.busy)}
                  onClick={() => void openCleanupPreview("selected", Array.from(selectedIds))}
                >
                  Delete Selected
                </Button>
              </>
            ) : null}
            <Button
              variant="outline"
              size="xs"
              disabled={Boolean(storage.busy)}
              onClick={() => void openCleanupPreview("all")}
            >
              Preview Cleanup
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={Boolean(storage.busy)}
              onClick={() => void openCleanupPreview("expired")}
            >
              Clear Expired Images
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={Boolean(storage.busy)}
              onClick={() => void openCleanupPreview("orphan")}
            >
              Clear Orphaned Images
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={Boolean(storage.busy)}
              onClick={() => void handleCheckStorage()}
            >
              Check Storage
            </Button>
            <IconButton
              label="Refresh asset list"
              onClick={() => void storage.query.refetch()}
            >
              <RefreshCw
                className={cn("size-3.5", storage.query.isFetching && "animate-spin")}
                aria-hidden="true"
              />
            </IconButton>
          </div>
        </div>

        <TableViewport label="Webpushr campaign image assets">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-9 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all images on page"
                    checked={allPageSelected}
                    disabled={pageItems.length === 0}
                    onChange={(e) => {
                      const next = new Set(selectedIds);
                      for (const item of pageItems) {
                        if (e.target.checked) next.add(item.id);
                        else next.delete(item.id);
                      }
                      setSelectedIds(next);
                    }}
                    className="size-3.5 accent-primary"
                  />
                </th>
                <th className="w-20 px-2 py-2">Image</th>
                <th className="px-2 py-2">Filename</th>
                <th className="px-2 py-2">Dimensions</th>
                <th className="px-2 py-2">Size</th>
                <th className="px-2 py-2">Campaigns</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Uploaded</th>
                <th className="px-2 py-2">Expires</th>
                <th className="w-10 px-2 py-2 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-muted-foreground">
                    <ImageIcon className="mx-auto mb-2 size-5 opacity-60" aria-hidden="true" />
                    <p>{storage.query.isPending ? "Loading images…" : "No images match the current filter."}</p>
                  </td>
                </tr>
              ) : (
                pageItems.map((asset) => {
                  const meta = statusBadgeMeta(asset.lifecycleStatus);
                  return (
                    <tr key={asset.id} className="hover:bg-muted/25">
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={`Select ${asset.fileName}`}
                          checked={selectedIds.has(asset.id)}
                          onChange={() => {
                            const next = new Set(selectedIds);
                            if (next.has(asset.id)) next.delete(asset.id);
                            else next.add(asset.id);
                            setSelectedIds(next);
                          }}
                          className="size-3.5 accent-primary"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              fileName: asset.fileName,
                              previewUrl: asset.previewUrl,
                              width: asset.width,
                              height: asset.height,
                              sizeBytes: asset.sizeBytes,
                            })
                          }
                          className="block h-9 w-14 overflow-hidden rounded-compact border border-border bg-muted/40"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={asset.previewUrl}
                            alt={asset.fileName}
                            loading="lazy"
                            className="size-full object-cover"
                          />
                        </button>
                      </td>
                      <td className="max-w-[200px] truncate px-2 py-2 font-medium text-foreground" title={asset.fileName}>
                        {asset.fileName}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums text-muted-foreground">
                        {asset.width} × {asset.height}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums text-foreground">
                        {formatBytes(asset.sizeBytes)}
                      </td>
                      <td className="px-2 py-2 tabular-nums text-foreground">
                        {asset.referenceCount}
                      </td>
                      <td className="px-2 py-2">
                        <Badge variant={meta.variant}>{meta.label}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums text-muted-foreground" suppressHydrationWarning>
                        {formatTimestampJakarta(asset.uploadedAt)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums text-muted-foreground" suppressHydrationWarning>
                        {asset.expiresAt ? formatTimestampJakarta(asset.expiresAt) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <IconButton label={`Actions for ${asset.fileName}`}>
                              <MoreHorizontal className="size-4" aria-hidden="true" />
                            </IconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem
                              onSelect={() =>
                                setPreviewImage({
                                  fileName: asset.fileName,
                                  previewUrl: asset.previewUrl,
                                  width: asset.width,
                                  height: asset.height,
                                  sizeBytes: asset.sizeBytes,
                                })
                              }
                            >
                              <Eye className="size-3.5" aria-hidden="true" />
                              <span>Preview Image</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setDetailsAsset(asset)}>
                              <Info className="size-3.5" aria-hidden="true" />
                              <span>View Asset Details</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setDetailsAsset(asset)}>
                              <ShieldAlert className="size-3.5" aria-hidden="true" />
                              <span>View Referenced Campaigns</span>
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={!asset.eligibleForCleanup || Boolean(storage.busy)}
                              className="text-status-danger-foreground"
                              onSelect={() => void openCleanupPreview("selected", [asset.id])}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              <span>Delete Image</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableViewport>

        {totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-border px-3.5 py-2 text-xs text-muted-foreground">
            <span className="tabular-nums">
              Page {currentPage} of {totalPages} ({filtered.length} images)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="xs"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {/* Cleanup History (max 20 records) */}
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border px-4 py-2.5">
          <CardTitle className="text-sm font-semibold">Cleanup History</CardTitle>
        </CardHeader>
        <TableViewport label="Asset cleanup execution history">
          <table className="w-full min-w-[700px] border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-2 py-2">Trigger</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Evaluated</th>
                <th className="px-2 py-2">Deleted</th>
                <th className="px-2 py-2">Skipped</th>
                <th className="px-2 py-2">Failed</th>
                <th className="px-2 py-2">Reclaimed</th>
                <th className="px-2 py-2">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-muted-foreground">
                    No cleanup runs recorded yet.
                  </td>
                </tr>
              ) : (
                history.map((run) => (
                  <tr key={run.id}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-foreground" suppressHydrationWarning>
                      {formatTimestampJakarta(run.startedAt)}
                    </td>
                    <td className="px-2 py-2 capitalize text-muted-foreground">{run.trigger.replace("_", " ")}</td>
                    <td className="px-2 py-2">
                      <Badge
                        variant={
                          run.status === "succeeded"
                            ? "success"
                            : run.status === "partial"
                              ? "warning"
                              : run.status === "failed"
                                ? "error"
                                : "neutral"
                        }
                        className="capitalize"
                      >
                        {run.status}
                      </Badge>
                    </td>
                    <td className="px-2 py-2 tabular-nums">{run.imagesEvaluated}</td>
                    <td className="px-2 py-2 tabular-nums">{run.imagesDeleted}</td>
                    <td className="px-2 py-2 tabular-nums">{run.protectedSkipped}</td>
                    <td className="px-2 py-2 tabular-nums">{run.failedDeletions}</td>
                    <td className="px-2 py-2 tabular-nums">{formatBytes(run.storageReclaimedBytes)}</td>
                    <td className="px-2 py-2 tabular-nums text-muted-foreground">{run.durationMs} ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableViewport>
      </Card>

      <CampaignImagePreviewDialog
        image={previewImage}
        open={previewImage !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewImage(null);
        }}
      />

      <AssetDetailsDialog
        asset={detailsAsset}
        open={detailsAsset !== null}
        onOpenChange={(open) => {
          if (!open) setDetailsAsset(null);
        }}
      />

      {/* Provider Switch Confirmation */}
      <Dialog
        open={confirmProviderSwitch !== null}
        onOpenChange={(o) => !o && setConfirmProviderSwitch(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Switch storage provider?</DialogTitle>
            <DialogDescription>
              Changing the storage provider only affects new uploads. Existing images will remain in their original storage.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmProviderSwitch(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void confirmSaveProvider()}>
              Confirm Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shortening Retention Confirmation */}
      <Dialog open={confirmShorten !== null} onOpenChange={(o) => !o && setConfirmShorten(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Shorten retention period?</DialogTitle>
            <DialogDescription>
              Reducing retention to {confirmShorten?.nextDays} days will make approximately{" "}
              {confirmShorten?.eligibleCount} delivered image
              {confirmShorten?.eligibleCount === 1 ? "" : "s"} eligible for cleanup.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmShorten(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => confirmShorten && void commitSettings(confirmShorten.nextDays)}
            >
              Confirm &amp; Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cleanup Preview & Confirmation Dialog */}
      <Dialog open={cleanupPreview !== null} onOpenChange={(o) => !o && setCleanupPreview(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {cleanupPreview?.eligibleCount ? "Confirm image cleanup" : "No eligible images"}
            </DialogTitle>
            <DialogDescription>
              Campaign history, delivery records, and performance reports will never be deleted.
            </DialogDescription>
          </DialogHeader>
          {cleanupPreview ? (
            <dl className="grid grid-cols-3 gap-2 rounded-panel border border-border bg-muted/30 p-3 text-xs tabular-nums">
              <div>
                <dt className="text-[11px] text-muted-foreground">Eligible</dt>
                <dd className="mt-0.5 font-semibold text-foreground">{cleanupPreview.eligibleCount}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Reclaimable</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {formatBytes(cleanupPreview.reclaimableBytes)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Protected Skipped</dt>
                <dd className="mt-0.5 font-semibold text-foreground">{cleanupPreview.protectedSkipped}</dd>
              </div>
            </dl>
          ) : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCleanupPreview(null)}>
              Close
            </Button>
            {cleanupPreview && cleanupPreview.eligibleCount > 0 ? (
              <Button
                variant="destructive"
                size="sm"
                disabled={Boolean(storage.busy)}
                onClick={() => void confirmExecuteCleanup()}
              >
                Delete {cleanupPreview.eligibleCount} Image
                {cleanupPreview.eligibleCount === 1 ? "" : "s"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Storage Reconciliation Report Dialog */}
      <Dialog open={reconReport !== null} onOpenChange={(o) => !o && setReconReport(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Storage Reconciliation Report</DialogTitle>
            <DialogDescription>
              Read-only check. No files were deleted or modified.
            </DialogDescription>
          </DialogHeader>
          {reconReport ? (
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Missing physical files</dt>
                <dd className="font-semibold tabular-nums">{reconReport.missingFiles.length}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Untracked physical files</dt>
                <dd className="font-semibold tabular-nums">
                  {reconReport.untrackedFilesCount} ({formatBytes(reconReport.untrackedFilesBytes)})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Size mismatches</dt>
                <dd className="font-semibold tabular-nums">{reconReport.sizeMismatches.length}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Unreferenced metadata records</dt>
                <dd className="font-semibold tabular-nums">{reconReport.unreferencedAssets.length}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Incomplete deletions</dt>
                <dd className="font-semibold tabular-nums">{reconReport.incompleteDeletions.length}</dd>
              </div>
            </dl>
          ) : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setReconReport(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
