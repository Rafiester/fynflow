"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Eye,
  FlaskConical,
  ImageIcon,
  Info,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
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
import { useObjectStorage } from "@/features/object-storage/use-object-storage";
import { useAuthSession } from "@/hooks/use-auth-context";
import { AssetDetailsDialog } from "./asset-details-dialog";
import { CollapsibleStorageSection } from "./collapsible-storage-section";
import {
  MigrationProgressDialog,
  formatEndpointLabel,
} from "./migration-progress-dialog";
import { ProviderSwitchDialog } from "./provider-switch-dialog";
import {
  StorageProviderCards,
  buildProviderCardDescriptors,
  type StorageProviderCardDescriptor,
} from "./storage-provider-cards";
import {
  buildDemoAssetManagementData,
  buildDemoMigrationBatch,
  buildDemoObjectStorageConnections,
  buildDemoPreflight,
  recomputeDemoManagementSnapshot,
} from "./storage-demo-fixtures";
import {
  RETENTION_PERIOD_OPTIONS,
  type AllowedRetentionDays,
  type AssetLifecycleStatus,
  type CleanupPreviewResult,
  type CleanupScope,
  type ManagedAssetItem,
  type RetainedSourceCleanupPreview,
  type StorageMigrationItemView,
  type StorageMigrationPreflight,
  type StorageMigrationSummary,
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
  | "migrating"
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
    case "migrating":
      return { label: "Migrating", variant: "neutral" };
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
  const isDevEnvironment = process.env.NODE_ENV !== "production";
  const { user } = useAuthSession();
  const storage = useAssetStorageManagement(true, local);
  const sectionsStorageKey = `fynflow:webpushr:storage-sections:${local ? "local" : (user?.id ?? "anon")}`;
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(() => {
    const defaults = {
      cleanup: false,
      health: false,
      library: false,
      migrations: false,
      cleanupHistory: false,
    };
    if (typeof window === "undefined") return defaults;
    try {
      const raw = window.localStorage.getItem(sectionsStorageKey);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<typeof defaults>;
      return { ...defaults, ...parsed };
    } catch {
      return defaults;
    }
  });
  const toggleSection = (key: keyof typeof expandedSections) => {
    setExpandedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(sectionsStorageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
      return next;
    });
  };
  const [demoMode, setDemoMode] = useState(false);
  const [demoData, setDemoData] = useState(() => (isDevEnvironment ? buildDemoAssetManagementData() : null));
  const [demoConnections] = useState(() =>
    isDevEnvironment ? buildDemoObjectStorageConnections() : [],
  );
  const data = demoMode && demoData ? demoData : storage.query.data;

  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sort, setSort] = useState<SortMode>("uploaded_desc");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Provider cards & migration state
  const objectStorage = useObjectStorage(local);
  const objectConnections = useMemo(
    () => (demoMode ? demoConnections : (objectStorage.query.data?.connections ?? [])),
    [demoMode, demoConnections, objectStorage.query.data?.connections],
  );
  const connectionNameById = useMemo(
    () => new Map(objectConnections.map((c) => [c.id, c.name])),
    [objectConnections],
  );
  const [usageProviderFilter, setUsageProviderFilter] = useState<string>("all");
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [lastCheckByKey, setLastCheckByKey] = useState<Map<string, StorageProviderCheckResult>>(
    () => new Map(),
  );
  const [switchTarget, setSwitchTarget] = useState<StorageProviderCardDescriptor | null>(null);
  const [switchPreflight, setSwitchPreflight] = useState<StorageMigrationPreflight | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);

  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [activeBatch, setActiveBatch] = useState<StorageMigrationSummary | null>(null);
  const [batchItems, setBatchItems] = useState<StorageMigrationItemView[]>([]);
  const [sourceCleanupPreview, setSourceCleanupPreview] =
    useState<RetainedSourceCleanupPreview | null>(null);
  const steppingRef = useRef(false);

  // Settings form state (dirty overrides over server values)
  const [cleanupEnabledOverride, setCleanupEnabled] = useState<boolean | null>(null);
  const [retentionValueOverride, setRetentionValue] = useState<string | null>(null);
  const [orphanDaysOverride, setOrphanDays] = useState<string | null>(null);
  const [cleanupTimeOverride, setCleanupTime] = useState<string | null>(null);
  const cleanupEnabled = cleanupEnabledOverride ?? data?.settings.cleanupEnabled ?? false;
  const retentionValue =
    retentionValueOverride ??
    (data?.settings.imageRetentionDays === null
      ? "never"
      : String(data?.settings.imageRetentionDays ?? 30));
  const orphanDays = orphanDaysOverride ?? String(data?.settings.orphanRetentionDays ?? 7);
  const cleanupTime = cleanupTimeOverride ?? data?.settings.cleanupTime ?? "02:00";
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

  const notify = useCallback((tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const currentBatch = activeBatch ?? data?.activeMigration ?? null;

  // Bounded client-driven worker stepping (no overlapping calls, stops when paused/unmounted).
  useEffect(() => {
    if (!currentBatch || currentBatch.status !== "running") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || steppingRef.current) return;
      if (demoMode) {
        setBatchItems((prevItems) => {
          const nextIdx = prevItems.findIndex((i) => i.status === "pending");
          if (nextIdx === -1) return prevItems;
          const next = [...prevItems];
          const item = next[nextIdx]!;
          const nowIso = new Date().toISOString();
          const retainedUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();
          next[nextIdx] = {
            ...item,
            status: "migrated",
            verifiedSizeBytes: item.expectedSizeBytes,
            sourceRetainedUntil: retainedUntil,
            attempts: 1,
            completedAt: nowIso,
          };
          const completed = next.filter((i) => i.status === "migrated").length;
          const pending = next.filter((i) => i.status === "pending").length;
          const bytes = next
            .filter((i) => i.status === "migrated")
            .reduce((s, i) => s + (i.verifiedSizeBytes ?? 0), 0);

          const updatedBatch: StorageMigrationSummary = {
            ...currentBatch,
            completedAssets: completed,
            pendingAssets: pending,
            transferredBytes: bytes,
            status: pending === 0 ? "completed" : "running",
            finishedAt: pending === 0 ? nowIso : null,
            updatedAt: nowIso,
            canRollback: pending === 0,
            rollbackEligibleCount: pending === 0 ? completed : 0,
          };
          setActiveBatch(updatedBatch);
          setDemoData((prevData) => {
            if (!prevData) return prevData;
            const nextAssets = prevData.assets.map((a) =>
              a.id === item.assetId
                ? {
                    ...a,
                    storageProvider: item.destinationProvider,
                    storageBucket: item.destinationBucket,
                    storageConnectionId: item.destinationConnectionId,
                    retainedSource: {
                      provider: item.sourceProvider,
                      bucket: item.sourceBucket,
                      connectionId: item.sourceConnectionId,
                      expiresAt: retainedUntil,
                      sizeBytes: item.expectedSizeBytes,
                      canRollback: true,
                    },
                  }
                : a,
            );
            const nextMigrations = (prevData.migrations ?? []).map((m) =>
              m.id === updatedBatch.id ? updatedBatch : m,
            );
            return recomputeDemoManagementSnapshot(
              prevData,
              nextAssets,
              prevData.settings,
              nextMigrations,
            );
          });
          if (pending === 0) {
            notify("success", `Simulated migration completed (${completed} verified).`);
          }
          return next;
        });
        return;
      }
      steppingRef.current = true;
      void storage
        .stepMigration(currentBatch.id, 5)
        .then((res) => {
          if (cancelled) return;
          setActiveBatch(res.batch);
          setBatchItems(res.items);
          if (res.batch.status === "completed") {
            notify("success", `Migration completed (${res.batch.completedAssets} verified).`);
          } else if (res.batch.status === "completed_with_errors") {
            notify("danger", `Migration finished with ${res.batch.failedAssets} failed item(s).`);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            notify("danger", err instanceof Error ? err.message : "Migration step interrupted.");
          }
        })
        .finally(() => {
          steppingRef.current = false;
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentBatch?.id, currentBatch?.status, currentBatch?.completedAssets, currentBatch?.failedAssets, currentBatch?.skippedAssets, demoMode, notify]);

  const assets = useMemo(() => data?.assets ?? [], [data?.assets]);
  const overview = data?.overview;
  const health = data?.health;
  const history = data?.history ?? [];
  const migrations = data?.migrations ?? [];
  const retainedCopies = data?.retainedCopies ?? overview?.retainedCopies;
  const providers = useMemo(() => data?.providers ?? [], [data?.providers]);

  const providerCards = useMemo(
    () =>
      buildProviderCardDescriptors({
        providers,
        connections: objectConnections,
        settings: data?.settings,
        overview,
        isLocal: local && !demoMode,
      }),
    [providers, objectConnections, data?.settings, overview, local, demoMode],
  );
  const activeCard = providerCards.find((c) => c.isActive) ?? null;

  const filteredUsage = useMemo(() => {
    if (!overview) {
      return { bytes: 0, count: 0, retainedCount: 0, retainedBytes: 0, label: "All Providers" };
    }
    if (usageProviderFilter === "all") {
      return {
        bytes: overview.storageUsedBytes,
        count: overview.totalImages,
        retainedCount: retainedCopies?.totalRetainedCount ?? 0,
        retainedBytes: retainedCopies?.totalRetainedBytes ?? 0,
        label: "All Providers",
      };
    }
    if (usageProviderFilter === "supabase") {
      const supaBucket = providers.find((p) => p.provider === "supabase")?.bucketName ?? "webpushr-campaign-images";
      const ret = retainedCopies?.byProvider[`supabase:${supaBucket}`];
      return {
        bytes: overview.byProvider.supabase.bytes,
        count: overview.byProvider.supabase.count,
        retainedCount: ret?.count ?? 0,
        retainedBytes: ret?.bytes ?? 0,
        label: "Supabase Storage",
      };
    }
    if (usageProviderFilter === "filesystem") {
      return {
        bytes: overview.byProvider.filesystem.bytes,
        count: overview.byProvider.filesystem.count,
        retainedCount: 0,
        retainedBytes: 0,
        label: "Local Filesystem",
      };
    }
    if (usageProviderFilter.startsWith("object_storage:")) {
      const connId = usageProviderFilter.slice("object_storage:".length);
      const stats = overview.byConnection?.[connId];
      return {
        bytes: stats?.bytes ?? 0,
        count: stats?.count ?? 0,
        retainedCount: stats?.retainedCount ?? 0,
        retainedBytes: stats?.retainedBytes ?? 0,
        label: connectionNameById.get(connId) ?? "Object Storage",
      };
    }
    return {
      bytes: overview.storageUsedBytes,
      count: overview.totalImages,
      retainedCount: retainedCopies?.totalRetainedCount ?? 0,
      retainedBytes: retainedCopies?.totalRetainedBytes ?? 0,
      label: "All Providers",
    };
  }, [overview, usageProviderFilter, retainedCopies, providers, connectionNameById]);

  async function handleTestCard(card: StorageProviderCardDescriptor) {
    if (demoMode) {
      const check: StorageProviderCheckResult = {
        provider: card.endpoint.provider,
        configured: true,
        available: true,
        readVerified: true,
        writeVerified: true,
        bucketName: card.bucket,
        errorMessage: null,
        checkedAt: new Date().toISOString(),
      };
      setLastCheckByKey((prev) => new Map(prev).set(card.key, check));
      notify("success", `[DEMO] ${card.title}: simulated read & write verified.`);
      return;
    }
    setTestingKey(card.key);
    const res = await storage.testStorage(
      card.endpoint.provider,
      true,
      card.endpoint.connectionId,
    );
    setTestingKey(null);
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setLastCheckByKey((prev) => {
      const next = new Map(prev);
      next.set(card.key, res.check);
      return next;
    });
    if (res.check.readVerified && res.check.writeVerified) {
      notify("success", `${card.title}: read and write access verified.`);
    } else if (res.check.readVerified) {
      notify("danger", res.check.errorMessage ?? "Read access verified, but write test failed.");
    } else {
      notify("danger", res.check.errorMessage ?? "Storage verification failed.");
    }
  }

  async function handleOpenSwitchDialog(card: StorageProviderCardDescriptor) {
    setSwitchTarget(card);
    setSwitchPreflight(null);
    if (demoMode && demoData) {
      setSwitchPreflight(buildDemoPreflight(demoData.settings, card.endpoint, demoData.assets));
      return;
    }
    if ((overview?.totalImages ?? 0) === 0) return;
    setPreflightLoading(true);
    const res = await storage.preflightMigration(card.endpoint);
    setPreflightLoading(false);
    if (res.ok) {
      setSwitchPreflight(res.preflight);
    } else {
      notify("danger", res.error);
    }
  }

  async function handleConfirmSwitchOnly() {
    if (!switchTarget) return;
    const target = switchTarget;
    if (demoMode && demoData) {
      setDemoData({
        ...demoData,
        settings: {
          ...demoData.settings,
          storageProvider: target.endpoint.provider,
          storageConnectionId: target.endpoint.connectionId,
        },
      });
      setSwitchTarget(null);
      notify("success", `[DEMO] New uploads now default to ${target.title}.`);
      return;
    }
    const res = await storage.saveProvider(
      target.endpoint.provider,
      target.endpoint.connectionId,
    );
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setSwitchTarget(null);
    notify("success", `New uploads now default to ${target.title}. Existing assets preserved.`);
  }

  async function handleConfirmSwitchAndMigrate() {
    if (!switchTarget) return;
    const target = switchTarget;
    if (demoMode && demoData) {
      const sim = buildDemoMigrationBatch(demoData.settings, target.endpoint, demoData.assets);
      setDemoData({
        ...demoData,
        settings: {
          ...demoData.settings,
          storageProvider: target.endpoint.provider,
          storageConnectionId: target.endpoint.connectionId,
        },
        migrations: [sim.batch, ...(demoData.migrations ?? [])],
      });
      setSwitchTarget(null);
      setActiveBatch(sim.batch);
      setBatchItems(sim.items);
      setMigrationDialogOpen(true);
      notify("success", `[DEMO] Simulated migration started to ${target.title}.`);
      return;
    }
    const res = await storage.startMigration({
      destination: target.endpoint,
      switchDefault: true,
      retentionDays: 7,
    });
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setSwitchTarget(null);
    setActiveBatch(res.batch);
    setBatchItems([]);
    setMigrationDialogOpen(true);
    notify("success", `Switched default to ${target.title} and started asset migration.`);
  }

  async function openMigrationDetail(batch: StorageMigrationSummary) {
    setActiveBatch(batch);
    setMigrationDialogOpen(true);
    if (demoMode) return;
    try {
      const detail = await storage.getMigrationDetail(batch.id);
      setActiveBatch(detail.batch);
      setBatchItems(detail.items);
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Could not load migration details.");
    }
  }

  async function handleMigrationControl(action: "pause" | "resume" | "retry_failed" | "stop") {
    if (!currentBatch) return;
    if (demoMode) {
      const nextStatus =
        action === "pause"
          ? "paused"
          : action === "resume" || action === "retry_failed"
            ? "running"
            : "stopped";
      setActiveBatch((prev) => (prev ? { ...prev, status: nextStatus } : prev));
      return;
    }
    const res = await storage.controlMigration(currentBatch.id, action);
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setActiveBatch(res.batch);
  }

  async function handleRollback(batchId: string) {
    if (demoMode && demoData) {
      const targetBatch = (demoData.migrations ?? []).find((m) => m.id === batchId);
      if (!targetBatch) return;
      const nowIso = new Date().toISOString();
      const restoredAssets = demoData.assets.map((a) =>
        a.retainedSource
          ? {
              ...a,
              storageProvider: a.retainedSource.provider,
              storageBucket: a.retainedSource.bucket,
              storageConnectionId: a.retainedSource.connectionId,
              retainedSource: null,
            }
          : a,
      );
      const rbBatch: StorageMigrationSummary = {
        ...targetBatch,
        id: `demo-rb-${Date.now()}`,
        kind: "rollback",
        sourceProvider: targetBatch.destinationProvider,
        sourceBucket: targetBatch.destinationBucket,
        sourceConnectionId: targetBatch.destinationConnectionId,
        destinationProvider: targetBatch.sourceProvider,
        destinationBucket: targetBatch.sourceBucket,
        destinationConnectionId: targetBatch.sourceConnectionId,
        status: "completed",
        startedAt: nowIso,
        updatedAt: nowIso,
        finishedAt: nowIso,
        canRollback: false,
        rollbackEligibleCount: 0,
      };
      const updatedMigrations = [
        rbBatch,
        ...(demoData.migrations ?? []).map((m) =>
          m.id === batchId ? { ...m, canRollback: false, rollbackEligibleCount: 0 } : m,
        ),
      ];
      setDemoData(
        recomputeDemoManagementSnapshot(
          demoData,
          restoredAssets,
          {
            ...demoData.settings,
            storageProvider: targetBatch.sourceProvider,
            storageConnectionId: targetBatch.sourceConnectionId,
          },
          updatedMigrations,
        ),
      );
      setActiveBatch(rbBatch);
      setBatchItems([]);
      setMigrationDialogOpen(true);
      notify("success", "[DEMO] Simulated rollback completed. Assets restored to original provider.");
      return;
    }
    const res = await storage.rollbackMigration(batchId);
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setActiveBatch(res.batch);
    setBatchItems([]);
    setMigrationDialogOpen(true);
    notify("success", "Rollback started. Verifying retained originals before switching back.");
  }

  async function handleOpenRetainedCleanupPreview() {
    if (demoMode) {
      notify("success", "[DEMO] Retained recovery copies are protected during the 7-day window.");
      return;
    }
    const res = await storage.previewSourceCleanup();
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setSourceCleanupPreview(res.preview);
  }

  async function handleConfirmRetainedCleanup() {
    if (demoMode) {
      setSourceCleanupPreview(null);
      return;
    }
    setSourceCleanupPreview(null);
    const res = await storage.cleanupSources();
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    notify(
      res.result.failedCount > 0 ? "danger" : "success",
      `Cleaned up ${res.result.deletedCount} retained copy/copies (${formatBytes(res.result.reclaimedBytes)} reclaimed). ${res.result.skippedCount} skipped${res.result.failedCount > 0 ? `, ${res.result.failedCount} failed` : ""}.`,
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

  const quotaBytes = overview?.storageLimitBytes ?? 0;
  const usagePercent =
    quotaBytes > 0
      ? Math.min(100, Math.round((filteredUsage.bytes / quotaBytes) * 10000) / 100)
      : 0;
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
    setCleanupEnabled(null);
    setRetentionValue(null);
    setOrphanDays(null);
    setCleanupTime(null);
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

      {/* Storage Provider Management Cards */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <div className="flex items-center gap-2">
            <CardTitle className="text-sm font-semibold">Storage Provider</CardTitle>
            {demoMode ? <Badge variant="warning">DEMO DATA</Badge> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isDevEnvironment ? (
              demoMode ? (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setDemoMode(false);
                    setActiveBatch(null);
                    setBatchItems([]);
                    setLastCheckByKey(new Map());
                  }}
                >
                  Exit Demo
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setDemoData(buildDemoAssetManagementData());
                    setDemoMode(true);
                    setLastCheckByKey(new Map());
                  }}
                >
                  <FlaskConical className="size-3.5" aria-hidden="true" />
                  <span>Preview Demo Data</span>
                </Button>
              )
            ) : null}
            {currentBatch && (currentBatch.status === "running" || currentBatch.status === "paused") ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => void openMigrationDetail(currentBatch)}
              >
                {currentBatch.status === "running" ? "View Active Migration" : "Resume Migration"}
              </Button>
            ) : null}
            <Badge variant={activeCard?.available ? "success" : "warning"}>
              {activeCard?.title ?? "Unconfigured"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-4">
          <StorageProviderCards
            cards={providerCards}
            busyKey={storage.busy}
            testingKey={testingKey}
            lastCheckByKey={lastCheckByKey}
            disabled={Boolean(storage.busy && storage.busy !== "test_storage")}
            onTest={(card) => void handleTestCard(card)}
            onSwitch={(card) => void handleOpenSwitchDialog(card)}
          />
        </CardContent>
      </Card>

      {/* Single Compact Storage Overview Card */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <CardTitle className="text-sm font-semibold">Storage Usage</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              aria-label="Filter storage usage by provider"
              value={usageProviderFilter}
              onChange={(e) => setUsageProviderFilter(e.target.value)}
              className="h-7 w-48 text-[11px]"
            >
              <option value="all">All Providers</option>
              <option value="supabase">Supabase Storage</option>
              {objectConnections.map((conn) => (
                <option key={conn.id} value={`object_storage:${conn.id}`}>
                  {conn.name}
                </option>
              ))}
              {(local && !demoMode) || (overview?.byProvider.filesystem.count ?? 0) > 0 ? (
                <option value="filesystem">Local Filesystem</option>
              ) : null}
            </NativeSelect>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              App quota (separate from provider capacity)
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
              <span className="font-medium text-foreground">
                {formatBytes(filteredUsage.bytes)} of{" "}
                {formatBytes(quotaBytes)} managed ({filteredUsage.label})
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
              <dt className="text-[11px] text-muted-foreground">Managed Images</dt>
              <dd className="mt-0.5 font-semibold text-foreground tabular-nums">
                {filteredUsage.count}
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

          {(retainedCopies?.totalRetainedCount ?? 0) > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-muted/25 px-3 py-2 text-[11px] tabular-nums">
              <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                <span>
                  Retained migration copies:{" "}
                  <strong className="font-semibold text-foreground">
                    {retainedCopies?.totalRetainedCount} ({formatBytes(retainedCopies?.totalRetainedBytes ?? 0)})
                  </strong>
                </span>
                <span>
                  Reclaimable after recovery:{" "}
                  <strong className="font-semibold text-foreground">
                    {retainedCopies?.reclaimableCount ?? 0} ({formatBytes(retainedCopies?.reclaimableBytes ?? 0)})
                  </strong>
                </span>
              </div>
              <Button
                variant="outline"
                size="xs"
                disabled={Boolean(storage.busy)}
                onClick={() => void handleOpenRetainedCleanupPreview()}
              >
                Clean Up Retained Copies
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Collapsible Secondary Sections (default collapsed, persisted per user) */}
      <CollapsibleStorageSection
        id="wp-storage-cleanup"
        title="Automatic Cleanup"
        badgeLabel={cleanupEnabled ? "Enabled" : "Disabled"}
        badgeVariant={cleanupEnabled ? "warning" : "neutral"}
        summary={
          retentionValue === "never"
            ? "Retention: Never"
            : `Retention: ${retentionValue} days`
        }
        expanded={Boolean(expandedSections.cleanup)}
        onToggle={() => toggleSection("cleanup")}
      >
        <div className="flex flex-1 flex-col gap-3.5 p-4 text-xs">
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
        </div>
      </CollapsibleStorageSection>

      <CollapsibleStorageSection
        id="wp-storage-health"
        title="Storage & Scheduler Health"
        badgeLabel={`${[
          health?.storageConfigured,
          health?.storageAccessible,
          health?.storageWritable,
          health?.automaticCleanupEnabled,
          health?.schedulerConfigured,
        ].filter(Boolean).length}/5 OK`}
        badgeVariant={health?.storageConfigured && health?.storageAccessible ? "success" : "warning"}
        summary={health?.nextScheduledCleanupAt ? "Scheduled" : "Not scheduled"}
        expanded={Boolean(expandedSections.health)}
        onToggle={() => toggleSection("health")}
      >
        <div className="flex flex-1 flex-col gap-2.5 p-4 text-xs">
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
        </div>
      </CollapsibleStorageSection>

      {/* Collapsible Image Library */}
      <CollapsibleStorageSection
        id="wp-storage-library"
        title="Image Library"
        badgeLabel={String(assets.length)}
        summary={formatBytes(overview?.storageUsedBytes ?? 0)}
        expanded={Boolean(expandedSections.library)}
        onToggle={() => toggleSection("library")}
      >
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
              <option value="migrating">Migrating</option>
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
                <th className="px-2 py-2">Provider</th>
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
                  <td colSpan={11} className="px-4 py-10 text-center text-muted-foreground">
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
                      <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <span>
                            {formatEndpointLabel(
                              asset.storageProvider,
                              asset.storageBucket,
                              asset.storageConnectionId
                                ? connectionNameById.get(asset.storageConnectionId)
                                : null,
                            )}
                          </span>
                          {asset.retainedSource ? (
                            <Badge variant="neutral" className="text-[10px]">
                              +copy
                            </Badge>
                          ) : null}
                        </span>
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
      </CollapsibleStorageSection>

      {/* Collapsible Migration History */}
      <CollapsibleStorageSection
        id="wp-storage-migrations"
        title="Migration History"
        badgeLabel={String(migrations.length)}
        summary={migrations[0] ? `Latest: ${migrations[0].status.replace(/_/g, " ")}` : "No runs yet"}
        expanded={Boolean(expandedSections.migrations)}
        onToggle={() => toggleSection("migrations")}
      >
        <TableViewport label="Storage migration history">
          <table className="w-full min-w-[740px] border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-2 py-2">Type</th>
                <th className="px-2 py-2">Route</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Progress</th>
                <th className="px-2 py-2">Transferred</th>
                <th className="px-2 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {migrations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                    No storage migrations recorded yet.
                  </td>
                </tr>
              ) : (
                migrations.map((m) => (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-foreground" suppressHydrationWarning>
                      {formatTimestampJakarta(m.startedAt)}
                    </td>
                    <td className="px-2 py-2 capitalize text-muted-foreground">{m.kind}</td>
                    <td className="max-w-[220px] truncate px-2 py-2 text-foreground">
                      {formatEndpointLabel(
                        m.sourceProvider,
                        m.sourceBucket,
                        m.sourceConnectionId ? connectionNameById.get(m.sourceConnectionId) : null,
                      )}{" "}
                      →{" "}
                      {formatEndpointLabel(
                        m.destinationProvider,
                        m.destinationBucket,
                        m.destinationConnectionId ? connectionNameById.get(m.destinationConnectionId) : null,
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <Badge
                        variant={
                          m.status === "completed"
                            ? "success"
                            : m.status === "completed_with_errors" || m.status === "failed"
                              ? "error"
                              : m.status === "running"
                                ? "info"
                                : "neutral"
                        }
                        className="capitalize"
                      >
                        {m.status.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                      {m.completedAssets}/{m.totalAssets}
                      {m.failedAssets > 0 ? (
                        <span className="text-status-danger-foreground"> ({m.failedAssets} failed)</span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                      {formatBytes(m.transferredBytes)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button variant="ghost" size="xs" onClick={() => void openMigrationDetail(m)}>
                          Details
                        </Button>
                        {m.canRollback ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={Boolean(storage.busy)}
                            onClick={() => void handleRollback(m.id)}
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            <span>Rollback</span>
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableViewport>
      </CollapsibleStorageSection>

      {/* Collapsible Cleanup History */}
      <CollapsibleStorageSection
        id="wp-storage-cleanup-history"
        title="Cleanup History"
        badgeLabel={String(history.length)}
        summary={history[0] ? `Latest: ${history[0].status}` : "No runs yet"}
        expanded={Boolean(expandedSections.cleanupHistory)}
        onToggle={() => toggleSection("cleanupHistory")}
      >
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
      </CollapsibleStorageSection>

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

      {/* Provider Switch Confirmation & Migration Choice */}
      <ProviderSwitchDialog
        key={switchTarget?.key ?? "none"}
        open={switchTarget !== null}
        targetCard={switchTarget}
        sourceLabel={activeCard?.title ?? "Current Provider"}
        totalExistingAssets={overview?.totalImages ?? 0}
        preflight={switchPreflight}
        preflightLoading={preflightLoading}
        busy={storage.busy === "save_provider" || storage.busy === "start_migration"}
        onOpenChange={(o) => !o && setSwitchTarget(null)}
        onConfirmSwitchOnly={() => void handleConfirmSwitchOnly()}
        onConfirmSwitchAndMigrate={() => void handleConfirmSwitchAndMigrate()}
      />

      {/* Persistent Migration Progress Dialog */}
      <MigrationProgressDialog
        open={migrationDialogOpen}
        batch={currentBatch}
        items={batchItems}
        sourceLabel={
          currentBatch
            ? formatEndpointLabel(
                currentBatch.sourceProvider,
                currentBatch.sourceBucket,
                currentBatch.sourceConnectionId
                  ? connectionNameById.get(currentBatch.sourceConnectionId)
                  : null,
              )
            : ""
        }
        destinationLabel={
          currentBatch
            ? formatEndpointLabel(
                currentBatch.destinationProvider,
                currentBatch.destinationBucket,
                currentBatch.destinationConnectionId
                  ? connectionNameById.get(currentBatch.destinationConnectionId)
                  : null,
              )
            : ""
        }
        busy={storage.busy}
        onOpenChange={setMigrationDialogOpen}
        onPause={() => void handleMigrationControl("pause")}
        onResume={() => void handleMigrationControl("resume")}
        onRetryFailed={() => void handleMigrationControl("retry_failed")}
        onStop={() => void handleMigrationControl("stop")}
        onRollback={() => currentBatch && void handleRollback(currentBatch.id)}
        onRefreshDetails={() => currentBatch && void openMigrationDetail(currentBatch)}
      />

      {/* Retained Source Cleanup Dry-Run Confirmation */}
      <Dialog
        open={sourceCleanupPreview !== null}
        onOpenChange={(o) => !o && setSourceCleanupPreview(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {sourceCleanupPreview?.eligibleCount
                ? "Clean up retained migration copies?"
                : "No retained copies eligible"}
            </DialogTitle>
            <DialogDescription>
              Copies within the recovery period, linked to active campaigns, or serving published URLs remain protected.
            </DialogDescription>
          </DialogHeader>
          {sourceCleanupPreview ? (
            <dl className="grid grid-cols-3 gap-2 rounded-panel border border-border bg-muted/30 p-3 text-xs tabular-nums">
              <div>
                <dt className="text-[11px] text-muted-foreground">Eligible</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {sourceCleanupPreview.eligibleCount}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Reclaimable</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {formatBytes(sourceCleanupPreview.reclaimableBytes)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Protected</dt>
                <dd className="mt-0.5 font-semibold text-foreground">
                  {sourceCleanupPreview.protectedSkipped}
                </dd>
              </div>
            </dl>
          ) : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSourceCleanupPreview(null)}>
              Close
            </Button>
            {sourceCleanupPreview && sourceCleanupPreview.eligibleCount > 0 ? (
              <Button
                variant="destructive"
                size="sm"
                disabled={Boolean(storage.busy)}
                onClick={() => void handleConfirmRetainedCleanup()}
              >
                Delete {sourceCleanupPreview.eligibleCount} Retained Cop
                {sourceCleanupPreview.eligibleCount === 1 ? "y" : "ies"}
              </Button>
            ) : null}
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
