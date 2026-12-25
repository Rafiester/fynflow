"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  ClipboardCopy,
  ClipboardPaste,
  Columns3,
  FlaskConical,
  GitMerge,
  MousePointerClick,
  Percent,
  Plus,
  RefreshCw,
  Send,
  TrendingUp,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Skeleton, Toast } from "@/components/ui/feedback";
import { Input, Textarea } from "@/components/ui/input";
import {
  ReportEmptyState,
  ReportMetricCard,
  ReportMonthPicker,
  ReportPageHeader,
} from "@/components/shared/reporting-tools";
import { useAuthSession } from "@/hooks/use-auth-context";
import { isReadOnlyViewer } from "@/lib/auth/permissions";
import {
  calculatePushReport,
  CTR_DESCRIPTION,
} from "@/lib/calculations/push-notification-report";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { CampaignMonitoringDrawer } from "@/features/webpushr/campaigns/campaign-monitoring-drawer";
import type { MonitoringRow } from "@/features/webpushr/campaigns/monitoring-model";
import { AutomaticReportTable } from "@/features/webpushr/reporting/automatic-report-table";
import {
  ReconciliationDialog,
  type DuplicatePair,
} from "@/features/webpushr/reporting/reconciliation-dialog";
import { buildDemoAutomaticReport } from "@/features/webpushr/reporting/reporting-demo";
import {
  REPORT_SOURCES,
  reportSourceSchema,
  type AutomaticReportResponse,
  type AutomaticReportRow,
  type ReconciliationAction,
  type ReportReconciliationLink,
  type ReportSource,
} from "@/features/webpushr/reporting/reporting-model";
import {
  FIELDS,
  LABELS,
  METRICS,
  periodSchema,
  rowsSchema,
  type Field,
  type ReportRow,
} from "./model";
import { PasteDialog, type PasteDialogState } from "./paste-dialog";
import {
  applyPaste,
  parseTsv,
  planPaste,
  type PasteField,
} from "./paste";
import { PerformanceHighlights } from "./performance-highlights";
import { formatCount } from "./ranking-visual-data";
import {
  buildHighlightsSummaryText,
  buildMonthlySummaryText,
  buildSpreadsheetSummaryTsv,
  getExportBlockReason,
  type ReportExportSnapshot,
} from "./report-export";
import { formatCtr, ReportGrid } from "./report-grid";
import { useReportDraft } from "./use-report-draft";

type Report = ReturnType<typeof calculatePushReport>;
type StoredLinkRef = ReportReconciliationLink & { id: string; revision: string };

const IS_DEV = process.env.NODE_ENV !== "production";

const SOURCE_META: Record<
  ReportSource,
  { label: string; description: string }
> = {
  manual: {
    label: "Manual",
    description: "Editable spreadsheet report stored in your workspace.",
  },
  webpushr: {
    label: "Webpushr",
    description: "Read-only projection from cached Webpushr delivery snapshots.",
  },
  combined: {
    label: "Combined",
    description:
      "Merged view of Manual and Webpushr rows with explicit duplicate reconciliation.",
  },
};

function subscribePeriod(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

function subscribePopState(listener: () => void) {
  window.addEventListener("popstate", listener);
  return () => window.removeEventListener("popstate", listener);
}

function getSearchSnapshot() {
  return typeof window === "undefined" ? "" : window.location.search;
}

function formatDeliveryCtrPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(2)}%`;
}

function computeManualDeliveryCtr(report: Report): {
  pct: number | null;
  pairs: number;
} {
  let deliveredSum = 0;
  let clickedSum = 0;
  let pairs = 0;
  for (const detail of report.details) {
    const d = detail.counts.delivered;
    const c = detail.counts.clicked;
    if (d !== null && Number.isFinite(d) && d > 0 && c !== null && Number.isFinite(c) && c >= 0) {
      deliveredSum += d;
      clickedSum += c;
      pairs += 1;
    }
  }
  return {
    pct: deliveredSum > 0 ? (clickedSum / deliveredSum) * 100 : null,
    pairs,
  };
}

function buildDuplicatePairs(
  rows: readonly AutomaticReportRow[],
  storedLinks: readonly StoredLinkRef[],
): DuplicatePair[] {
  const byId = new Map(rows.map((r) => [r.rowId, r]));
  const linkByPair = new Map(
    storedLinks.map((l) => [`${l.manualRowId}::${l.campaignId}`, l]),
  );
  const seen = new Set<string>();
  const pairs: DuplicatePair[] = [];

  for (const row of rows) {
    if (row.source !== "manual" || row.dedupeStatus !== "needs_review") continue;
    const manualId = row.rowId.replace(/^manual:/, "");
    for (const candidate of row.duplicateCandidates) {
      if (candidate.otherSource !== "webpushr") continue;
      const wpRow = byId.get(candidate.otherRowId);
      if (!wpRow || !wpRow.campaignId) continue;
      const pairKey = `${manualId}::${wpRow.campaignId}`;
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      pairs.push({
        manualRow: row,
        webpushrRow: wpRow,
        reasons: candidate.reasons,
        existingAction: linkByPair.get(pairKey)?.action,
      });
    }
  }
  return pairs;
}

function automaticRowToMonitoringRow(
  row: AutomaticReportRow,
  isDemo: boolean,
): MonitoringRow {
  const nowIso = row.lastSuccessfulSyncAt ?? row.plannedAt ?? new Date().toISOString();
  const hasStats =
    row.totalAttempts !== null ||
    row.successfullySent !== null ||
    row.failedToSend !== null ||
    row.delivered !== null ||
    row.clicked !== null ||
    row.closed !== null;
  const campaignId = row.campaignId ?? row.rowId;
  return {
    campaign: {
      id: campaignId,
      campaignName: row.campaignName || row.notificationTitle,
      notificationTitle: row.notificationTitle || row.campaignName,
      notificationMessage: row.notificationMessage,
      targetUrl: row.targetUrl,
      plannedAt: row.plannedAt ?? row.actualDeliveredAt ?? nowIso,
      timezone: "Asia/Jakarta",
      audience: "all_subscribers",
      status: "sent",
      providerCampaignId: row.providerCampaignId,
      deliveredAt: row.actualDeliveredAt,
      firstObservedSentAt: null,
      imageAssetId: null,
      imageRetentionRemovedAt: row.imageRetentionRemovedAt ?? null,
      createdBy: null,
      createdByName: null,
      updatedBy: null,
      updatedByName: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: row.rowId,
    },
    syncView: null,
    stats: hasStats
      ? {
          id: `rpt-stats-${campaignId}`,
          workspaceId: isDemo ? "demo" : "default",
          campaignId,
          providerCampaignId: row.providerCampaignId ?? "",
          connectionFingerprint: row.providerConnectionKey ?? "",
          providerStatus: "Sent",
          normalizedProviderStatus: "sent",
          totalAttempts: row.totalAttempts,
          successfullySent: row.successfullySent,
          failedToSend: row.failedToSend,
          delivered: row.delivered,
          clicked: row.clicked,
          closed: row.closed,
          lastSuccessfulSyncAt: row.lastSuccessfulSyncAt,
          lastAttemptedSyncAt: row.lastSuccessfulSyncAt,
          lastSyncErrorCode: row.isStale ? "provider_unavailable" : null,
          lastSyncErrorMessage: row.isStale
            ? "Last sync failed — cached metrics preserved."
            : null,
          consecutiveFailures: row.isStale ? 1 : 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        }
      : null,
    syncStatus: row.isStale
      ? "error"
      : row.lastSuccessfulSyncAt
        ? "synced"
        : "never_synced",
    eligible: false,
    ctr: row.notificationCtr,
    isDemo,
  };
}

export function PushNotificationReportView({
  initialPeriod,
  embedded = false,
  connectionId = null,
  websiteName = null,
  websiteDomain = null,
  localWebpushr = false,
  onGuardChange,
}: {
  initialPeriod: string;
  embedded?: boolean;
  connectionId?: string | null;
  websiteName?: string | null;
  websiteDomain?: string | null;
  localWebpushr?: boolean;
  onGuardChange?: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const { effectiveRole, user } = useAuthSession();
  const search = useSearchParams();
  const popSearch = useSyncExternalStore(
    subscribePopState,
    getSearchSnapshot,
    () => "",
  );
  const liveParams = useMemo(
    () => (popSearch ? new URLSearchParams(popSearch) : search),
    [popSearch, search],
  );

  const urlPeriod = periodSchema.safeParse(liveParams.get("period")).data;
  const parsedSource = reportSourceSchema.safeParse(
    liveParams.get("source") ?? undefined,
  );
  const reportSource: ReportSource = parsedSource.success
    ? parsedSource.data
    : "manual";

  const [showSentAt, setShowSentAt] = useState(false);
  const [showStatus, setShowStatus] = useState(false);
  const [showSourceCol, setShowSourceCol] = useState(true);
  const key = `pm-cortex:push-notifications:period:v1:${user?.id ?? "local"}`;
  const remembered = useSyncExternalStore(
    subscribePeriod,
    useCallback(() => {
      try {
        return periodSchema.safeParse(localStorage.getItem(key)).data;
      } catch {
        return undefined;
      }
    }, [key]),
    () => undefined,
  );
  const period = urlPeriod ?? remembered ?? initialPeriod;

  useEffect(() => {
    if (!urlPeriod) return;
    try {
      localStorage.setItem(key, urlPeriod);
    } catch {
      // URL retains selection when browser storage is unavailable.
    }
  }, [key, urlPeriod]);

  function selectPeriod(next: string) {
    const parsed = periodSchema.safeParse(next);
    if (!parsed.success) return;
    const url = new URL(window.location.href);
    url.searchParams.set("period", parsed.data);
    if (reportSource !== "manual") {
      url.searchParams.set("source", reportSource);
    }
    window.history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function selectSource(next: ReportSource) {
    const url = new URL(window.location.href);
    url.searchParams.set("period", period);
    url.searchParams.set("source", next);
    window.history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  return (
    <PeriodReport
      key={`${key}:${period}`}
      period={period}
      reportSource={reportSource}
      onSelectPeriod={selectPeriod}
      onSelectSource={selectSource}
      showSentAt={showSentAt}
      showStatus={showStatus}
      showSourceCol={showSourceCol}
      onToggleSentAt={() => setShowSentAt((prev) => !prev)}
      onToggleStatus={() => setShowStatus((prev) => !prev)}
      onToggleSourceCol={() => setShowSourceCol((prev) => !prev)}
      userId={user?.id ?? "local"}
      editable={!isReadOnlyViewer(effectiveRole)}
      embedded={embedded}
      connectionId={connectionId}
      websiteName={websiteName}
      websiteDomain={websiteDomain}
      localWebpushr={localWebpushr}
      onGuardChange={onGuardChange}
    />
  );
}

function PeriodReport({
  period,
  reportSource,
  onSelectPeriod,
  onSelectSource,
  showSentAt,
  showStatus,
  showSourceCol,
  onToggleSentAt,
  onToggleStatus,
  onToggleSourceCol,
  userId,
  editable,
  embedded = false,
  connectionId = null,
  websiteName,
  websiteDomain,
  localWebpushr,
  onGuardChange,
}: {
  period: string;
  reportSource: ReportSource;
  onSelectPeriod: (value: string) => void;
  onSelectSource: (next: ReportSource) => void;
  showSentAt: boolean;
  showStatus: boolean;
  showSourceCol: boolean;
  onToggleSentAt: () => void;
  onToggleStatus: () => void;
  onToggleSourceCol: () => void;
  userId: string;
  editable: boolean;
  embedded?: boolean;
  connectionId?: string | null;
  websiteName: string | null;
  websiteDomain: string | null;
  localWebpushr: boolean;
  onGuardChange?: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const queryClient = useQueryClient();
  const { rows, status, write, reload } = useReportDraft(period, userId);
  const [paste, setPaste] = useState<PasteDialogState | null>(null);
  const [undo, setUndo] = useState<ReportRow[] | null>(null);
  const [remove, setRemove] = useState<ReportRow | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const [pendingSourceSwitch, setPendingSourceSwitch] =
    useState<ReportSource | null>(null);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [showCombinedManualEditor, setShowCombinedManualEditor] = useState(false);

  // Dev-only isolated demo state (strictly client in-memory, never hits API/DB).
  const [demoMode, setDemoMode] = useState(false);
  const [demoLinks, setDemoLinks] = useState<ReportReconciliationLink[]>([]);

  // Reconciliation & inspection dialogs.
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [inspectRow, setInspectRow] = useState<MonitoringRow | null>(null);

  const reportDirty = Boolean(
    paste !== null || reconcileOpen || status.phase === "save-error",
  );
  const reportBusy = Boolean(status.phase === "saving" || reconcileBusy);

  useEffect(() => {
    onGuardChange?.({ dirty: reportDirty, busy: reportBusy });
  }, [reportDirty, reportBusy, onGuardChange]);

  useEffect(
    () => () => {
      onGuardChange?.({ dirty: false, busy: false });
    },
    [onGuardChange],
  );

  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<{
    kind: "success" | "error";
    text: string;
    id: number;
  } | null>(null);

  function showToast(kind: "success" | "error", text: string) {
    const id = ++toastIdRef.current;
    setToast({ kind, text, id });
    window.setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, 3600);
  }

  // Fetch cached automatic report only for Webpushr / Combined modes when NOT in demo.
  const autoQuery = useQuery<AutomaticReportResponse>({
    queryKey: ["webpushr-automatic-report", connectionId ?? "all", period, reportSource],
    enabled: reportSource !== "manual" && !demoMode,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        period,
        source: reportSource,
        timezone: "Asia/Jakarta",
      });
      if (connectionId) qs.set("connectionId", connectionId);
      const res = await fetch(`/api/workspace/webpushr/reports?${qs.toString()}`, {
        signal,
        cache: "no-store",
      });
      const data = (await res.json().catch(() => null)) as
        | (AutomaticReportResponse & { error?: string })
        | null;
      if (!res.ok || !data) {
        throw new Error(data?.error ?? "Could not load automatic report data.");
      }
      return data;
    },
  });

  // Fetch reconciliation link records (with revisions) for optimistic concurrency & undo.
  const linksQuery = useQuery<StoredLinkRef[]>({
    queryKey: ["webpushr-reconciliation-links", period],
    enabled: reportSource === "combined" && !demoMode,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const res = await fetch(
        `/api/workspace/webpushr/reports/reconciliation?period=${encodeURIComponent(period)}`,
        { signal, cache: "no-store" },
      );
      if (!res.ok) return [];
      const data = (await res.json().catch(() => null)) as {
        links?: StoredLinkRef[];
      } | null;
      return Array.isArray(data?.links) ? data.links : [];
    },
  });

  const demoAutoReport = useMemo(
    () =>
      demoMode && IS_DEV && reportSource !== "manual"
        ? buildDemoAutomaticReport(period, reportSource, demoLinks)
        : null,
    [demoMode, period, reportSource, demoLinks],
  );

  const activeAutoReport: AutomaticReportResponse | null =
    reportSource === "manual"
      ? null
      : demoMode
        ? demoAutoReport
        : (autoQuery.data ?? null);

  const report = useMemo(
    () => calculatePushReport(rows, period),
    [rows, period],
  );
  const manualDeliveryCtr = useMemo(
    () => computeManualDeliveryCtr(report),
    [report],
  );

  const activeLegacyCalc = useMemo(
    () =>
      activeAutoReport
        ? calculatePushReport(activeAutoReport.legacyRows, period)
        : null,
    [activeAutoReport, period],
  );

  const duplicatePairs = useMemo(
    () =>
      activeAutoReport && reportSource === "combined"
        ? buildDuplicatePairs(
            activeAutoReport.rows,
            demoMode ? [] : (linksQuery.data ?? []),
          )
        : [],
    [activeAutoReport, reportSource, demoMode, linksQuery.data],
  );

  const lastSyncLabel = useMemo(() => {
    if (!activeAutoReport) return null;
    let latest: string | null = null;
    for (const r of activeAutoReport.rows) {
      if (r.lastSuccessfulSyncAt && (!latest || r.lastSuccessfulSyncAt > latest)) {
        latest = r.lastSuccessfulSyncAt;
      }
    }
    return latest ? formatTimestampJakarta(latest) : null;
  }, [activeAutoReport]);

  const fields = useMemo(
    () =>
      FIELDS.filter((field) => {
        if (field === "sentAt") return showSentAt;
        if (field === "status") return showStatus;
        return true;
      }),
    [showSentAt, showStatus],
  );
  const sourceRow = source ? rows.find((row) => row.id === source) : undefined;
  const sourceDetail = source
    ? report.details[rows.findIndex((row) => row.id === source)]
    : undefined;
  const loaded = status.phase !== "loading" && status.phase !== "load-error";
  const edit = editable && loaded && !demoMode;

  const hasUnsavedManualChanges =
    reportSource === "manual" &&
    (status.phase === "saving" || status.phase === "save-error");

  const isProvisionalOrIncomplete =
    reportSource !== "manual" &&
    activeAutoReport !== null &&
    (duplicatePairs.length > 0 || !activeAutoReport.complete);

  const exportBlockedReason =
    reportSource !== "manual" && activeAutoReport
      ? !activeAutoReport.complete
        ? "Dataset is incomplete. Refresh or resolve load errors before exporting final visuals."
        : duplicatePairs.length > 0
          ? `${duplicatePairs.length} potential ${duplicatePairs.length === 1 ? "duplicate requires" : "duplicates require"} reconciliation before exporting final visuals.`
          : null
      : null;

  function requestSourceSwitch(next: ReportSource) {
    if (next === reportSource) return;
    if (hasUnsavedManualChanges) {
      setPendingSourceSwitch(next);
      return;
    }
    onSelectSource(next);
  }

  function update(next: ReportRow[]) {
    setUndo(null);
    write(next);
  }

  function editCell(id: string, field: Field, value: string) {
    if (!edit) return;
    update(
      rows.map((row) =>
        row.id === id
          ? { ...row, cells: { ...row.cells, [field]: value } }
          : row,
      ),
    );
  }

  function openPasteDialog() {
    if (reportSource === "combined") setShowCombinedManualEditor(true);
    setPaste({
      text: "",
      start:
        rows.findLastIndex((row) =>
          Object.values(row.cells).some((value) => value.trim()),
        ) + 1,
    });
  }

  function addRow() {
    if (reportSource === "combined") setShowCombinedManualEditor(true);
    const id = crypto.randomUUID();
    update([...rows, { id, cells: {} }]);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>(
          `[data-index="${rows.length}"][data-field="name"]`,
        )
        ?.focus(),
    );
  }

  function apply(
    matrix: string[][],
    mapping: readonly PasteField[],
    start: number,
  ) {
    const result = applyPaste(rows, matrix, mapping, start, () =>
      crypto.randomUUID(),
    );
    if (!rowsSchema.safeParse(result.rows).success) {
      setPaste(
        (current) =>
          current && {
            ...current,
            error: "The pasted data contains unsupported characters.",
          },
      );
      showToast("error", "Could not paste the supplied text.");
      return;
    }
    setUndo(result.overwritten ? rows : null);
    write(result.rows);
    setPaste(null);
    if (reportSource === "combined" && !demoMode) {
      void queryClient.invalidateQueries({
        queryKey: ["webpushr-automatic-report", period],
      });
    }
    showToast(
      "success",
      `Pasted ${matrix.length} ${matrix.length === 1 ? "row" : "rows"}.`,
    );
  }

  function preview(state: PasteDialogState) {
    try {
      const plan = planPaste(parseTsv(state.text), state.target);
      if (!plan.rows.length) {
        setPaste({ ...state, error: "There are no data rows to paste." });
      } else if (plan.needsMapping) {
        setPaste({ ...state, plan });
      } else {
        apply(plan.rows, plan.mapping, state.start);
      }
    } catch (error) {
      setPaste({
        ...state,
        error:
          error instanceof Error
            ? error.message
            : "The pasted text could not be read.",
      });
    }
  }

  async function refreshAutomaticData() {
    if (demoMode) return;
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["webpushr-automatic-report", period, reportSource],
      }),
      reportSource === "combined"
        ? queryClient.invalidateQueries({
            queryKey: ["webpushr-reconciliation-links", period],
          })
        : Promise.resolve(),
    ]);
    showToast("success", "Cached report data refreshed.");
  }

  async function handleSaveReconciliation(
    pair: DuplicatePair,
    action: ReconciliationAction,
  ): Promise<boolean> {
    setReconcileError(null);
    const manualRowId = pair.manualRow.rowId.replace(/^manual:/, "");
    const campaignId = pair.webpushrRow.campaignId;
    const providerCampaignId = pair.webpushrRow.providerCampaignId ?? "";
    if (!campaignId) return false;

    if (demoMode) {
      setDemoLinks((prev) => [
        ...prev.filter(
          (l) => !(l.manualRowId === manualRowId && l.campaignId === campaignId),
        ),
        { manualRowId, campaignId, providerCampaignId, action },
      ]);
      showToast("success", "Demo reconciliation updated (temporary).");
      return true;
    }

    const existing = (linksQuery.data ?? []).find(
      (l) => l.manualRowId === manualRowId && l.campaignId === campaignId,
    );
    setReconcileBusy(true);
    try {
      const res = await fetch("/api/workspace/webpushr/reports/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          period,
          manualRowId,
          campaignId,
          providerCampaignId,
          action,
          expectedRevision: existing?.revision ?? null,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setReconcileError(
          body?.error ?? "Could not save reconciliation decision.",
        );
        return false;
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["webpushr-reconciliation-links", period],
        }),
        queryClient.invalidateQueries({
          queryKey: ["webpushr-automatic-report", period, reportSource],
        }),
      ]);
      showToast("success", "Reconciliation decision saved.");
      return true;
    } catch {
      setReconcileError("Network error while saving reconciliation decision.");
      return false;
    } finally {
      setReconcileBusy(false);
    }
  }

  async function handleUndoReconciliation(row: AutomaticReportRow) {
    const manualRowId = row.reconciliationManualRowId;
    const campaignId = row.reconciliationCampaignId;
    if (!manualRowId || !campaignId) return;

    if (demoMode) {
      setDemoLinks((prev) =>
        prev.filter(
          (l) => !(l.manualRowId === manualRowId && l.campaignId === campaignId),
        ),
      );
      showToast("success", "Demo reconciliation undone.");
      return;
    }

    const stored = (linksQuery.data ?? []).find(
      (l) => l.manualRowId === manualRowId && l.campaignId === campaignId,
    );
    if (!stored) {
      showToast("error", "Could not locate saved reconciliation record.");
      return;
    }

    try {
      const res = await fetch("/api/workspace/webpushr/reports/reconciliation", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: stored.id,
          period,
          expectedRevision: stored.revision,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        showToast("error", body?.error ?? "Could not undo reconciliation.");
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["webpushr-reconciliation-links", period],
        }),
        queryClient.invalidateQueries({
          queryKey: ["webpushr-automatic-report", period, reportSource],
        }),
      ]);
      showToast("success", "Reconciliation decision removed.");
    } catch {
      showToast("error", "Network error while removing reconciliation.");
    }
  }

  async function copyFormattedSummary(
    mode: "monthly" | "highlights" | "spreadsheet",
  ) {
    if (exportBlockedReason) {
      showToast("error", exportBlockedReason);
      return;
    }
    const text =
      mode === "monthly"
        ? buildMonthlySummaryText(exportSnapshot)
        : mode === "highlights"
          ? buildHighlightsSummaryText(exportSnapshot)
          : buildSpreadsheetSummaryTsv(exportSnapshot);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(
        "success",
        mode === "monthly"
          ? "Monthly summary copied to clipboard."
          : mode === "highlights"
            ? "Performance highlights copied to clipboard."
            : "Spreadsheet summary (TSV) copied to clipboard.",
      );
    } catch {
      setCopyFallback(text);
    }
  }

  // Active 5 KPI cards driven strictly by active source.
  const kpiData = useMemo(() => {
    if (reportSource === "manual") {
      return {
        notifications: formatCount.format(report.notifications),
        delivered:
          report.totals.delivered === null
            ? "—"
            : formatCount.format(report.totals.delivered),
        deliveredHint: report.missing.delivered
          ? `${report.missing.delivered} named rows incomplete`
          : undefined,
        clicked:
          report.totals.clicked === null
            ? "—"
            : formatCount.format(report.totals.clicked),
        clickedHint: report.missing.clicked
          ? `${report.missing.clicked} named rows incomplete`
          : undefined,
        deliveryCtr: formatDeliveryCtrPct(manualDeliveryCtr.pct),
        deliveryCtrHint:
          manualDeliveryCtr.pairs < report.activeRows
            ? `${manualDeliveryCtr.pairs} of ${report.activeRows} rows included`
            : undefined,
        workbookCtr: formatCtr(report.ctr),
        workbookCtrHint:
          report.ctrRows < report.activeRows
            ? `${report.ctrRows} of ${report.activeRows} rows included`
            : undefined,
      };
    }

    const s = activeAutoReport?.summary;
    if (!s) {
      return {
        notifications: "—",
        delivered: "—",
        deliveredHint: undefined,
        clicked: "—",
        clickedHint: undefined,
        deliveryCtr: "—",
        deliveryCtrHint: undefined,
        workbookCtr: "—",
        workbookCtrHint: undefined,
      };
    }

    return {
      notifications: formatCount.format(s.totalRows),
      delivered:
        s.totals.delivered === null
          ? "—"
          : formatCount.format(s.totals.delivered),
      deliveredHint:
        s.coverage.delivered < s.totalRows
          ? `${s.coverage.delivered} of ${s.totalRows} rows available`
          : undefined,
      clicked:
        s.totals.clicked === null
          ? "—"
          : formatCount.format(s.totals.clicked),
      clickedHint:
        s.coverage.clicked < s.totalRows
          ? `${s.coverage.clicked} of ${s.totalRows} rows available`
          : undefined,
      deliveryCtr: formatDeliveryCtrPct(s.deliveryCtr),
      deliveryCtrHint:
        s.coverage.deliveryCtrPairs < s.totalRows
          ? `${s.coverage.deliveryCtrPairs} of ${s.totalRows} rows included`
          : undefined,
      workbookCtr: formatCtr(s.workbookCtr),
      workbookCtrHint:
        s.coverage.workbookCtrRows < s.totalRows
          ? `${s.coverage.workbookCtrRows} of ${s.totalRows} rows included`
          : undefined,
    };
  }, [reportSource, report, manualDeliveryCtr, activeAutoReport]);

  const showAutoLoading =
    reportSource !== "manual" && !demoMode && autoQuery.isLoading;
  const activeTop = useMemo(
    () => (reportSource === "manual" ? report.top : (activeLegacyCalc?.top ?? [])),
    [reportSource, report.top, activeLegacyCalc],
  );
  const activeBottom = useMemo(
    () =>
      reportSource === "manual"
        ? report.bottom
        : (activeLegacyCalc?.bottom ?? []),
    [reportSource, report.bottom, activeLegacyCalc],
  );
  const canCopySummary =
    reportSource === "manual"
      ? loaded && report.activeRows > 0
      : Boolean(activeAutoReport && activeAutoReport.rows.length > 0);

  const exportSnapshot: ReportExportSnapshot = (() => {
    const partialNotes: string[] = [];
    let staleCount = 0;
    let spreadsheetLines: (string | number | bigint)[][] = [];

    if (reportSource === "manual") {
      if (report.missing.delivered > 0) {
        partialNotes.push(`${report.missing.delivered} rows missing Delivered`);
      }
      if (report.missing.clicked > 0) {
        partialNotes.push(`${report.missing.clicked} rows missing Clicked`);
      }
      if (report.ctrRows < report.activeRows) {
        partialNotes.push(
          `Workbook CTR uses ${report.ctrRows}/${report.activeRows} rows`,
        );
      }
      if (manualDeliveryCtr.pairs < report.activeRows) {
        partialNotes.push(
          `Delivery CTR uses ${manualDeliveryCtr.pairs}/${report.activeRows} rows`,
        );
      }
      spreadsheetLines = [
        ["Push Notification Report", period],
        ["Source", "Manual"],
        ["Notifications", report.notifications],
        ["Metric", "Total", "Named rows incomplete"],
        ...METRICS.map((metric) => [
          LABELS[metric],
          report.totals[metric] ?? "",
          report.missing[metric],
        ]),
        ["Delivery CTR", kpiData.deliveryCtr, ""],
        [
          "Workbook CTR",
          kpiData.workbookCtr,
          `${report.ctrRows} of ${report.activeRows} rows included`,
        ],
        [],
        ["Top 3 Notification Clicked"],
        ["Name", "Clicked"],
        ...report.top.map(({ name, clicked }) => [name, clicked]),
        [],
        ["Bottom 3 Notification Clicked"],
        ["Name", "Clicked"],
        ...report.bottom.map(({ name, clicked }) => [name, clicked]),
      ];
    } else if (activeAutoReport) {
      const s = activeAutoReport.summary;
      staleCount = s.staleRows;
      if (s.coverage.delivered < s.totalRows) {
        partialNotes.push(
          `Delivered ${s.coverage.delivered}/${s.totalRows}`,
        );
      }
      if (s.coverage.clicked < s.totalRows) {
        partialNotes.push(
          `Clicked ${s.coverage.clicked}/${s.totalRows}`,
        );
      }
      if (s.coverage.deliveryCtrPairs < s.totalRows) {
        partialNotes.push(
          `Delivery CTR ${s.coverage.deliveryCtrPairs}/${s.totalRows}`,
        );
      }
      if (s.coverage.workbookCtrRows < s.totalRows) {
        partialNotes.push(
          `Workbook CTR ${s.coverage.workbookCtrRows}/${s.totalRows}`,
        );
      }
      spreadsheetLines = [
        ["Push Notification Report", period],
        ["Source", SOURCE_META[activeAutoReport.source].label],
        ["Notifications", s.totalRows],
        ["Metric", "Total", "Rows available"],
        [
          "Total Attempts",
          s.totals.totalAttempts ?? "",
          `${s.coverage.totalAttempts}/${s.totalRows}`,
        ],
        [
          "Successfully Sent",
          s.totals.successfullySent ?? "",
          `${s.coverage.successfullySent}/${s.totalRows}`,
        ],
        [
          "Failed to Send",
          s.totals.failedToSend ?? "",
          `${s.coverage.failedToSend}/${s.totalRows}`,
        ],
        [
          "Delivered",
          s.totals.delivered ?? "",
          `${s.coverage.delivered}/${s.totalRows}`,
        ],
        [
          "Clicked",
          s.totals.clicked ?? "",
          `${s.coverage.clicked}/${s.totalRows}`,
        ],
        [
          "Closed",
          s.totals.closed ?? "",
          `${s.coverage.closed}/${s.totalRows}`,
        ],
        [
          "Delivery CTR",
          kpiData.deliveryCtr,
          `${s.coverage.deliveryCtrPairs}/${s.totalRows}`,
        ],
        [
          "Workbook CTR",
          kpiData.workbookCtr,
          `${s.coverage.workbookCtrRows}/${s.totalRows}`,
        ],
        [],
        ["Top 3 Notification Clicked"],
        ["Name", "Clicked"],
        ...activeTop.map(({ name, clicked }) => [name, clicked]),
        [],
        ["Bottom 3 Notification Clicked"],
        ["Name", "Clicked"],
        ...activeBottom.map(({ name, clicked }) => [name, clicked]),
      ];
    }

    return {
      period,
      source: reportSource,
      sourceLabel: SOURCE_META[reportSource].label,
      websiteContext: websiteName || websiteDomain || null,
      notifications:
        reportSource === "manual"
          ? report.notifications
          : (activeAutoReport?.summary.totalRows ?? 0),
      deliveredLabel: kpiData.delivered,
      clickedLabel: kpiData.clicked,
      deliveryCtrLabel: kpiData.deliveryCtr,
      workbookCtrLabel: kpiData.workbookCtr,
      partialNotes,
      staleCount,
      isDemo: demoMode && IS_DEV && reportSource !== "manual",
      complete:
        reportSource === "manual" ? true : (activeAutoReport?.complete ?? true),
      hasUnresolvedDuplicates:
        reportSource === "combined" && duplicatePairs.length > 0,
      top: activeTop,
      bottom: activeBottom,
      spreadsheetLines,
    };
  })();

  const snapshotBlockReason = getExportBlockReason(exportSnapshot);
  const contextualStatusParts: string[] = [];
  if (reportSource === "combined" && duplicatePairs.length > 0) {
    contextualStatusParts.push(
      `${duplicatePairs.length} potential ${duplicatePairs.length === 1 ? "duplicate needs" : "duplicates need"} review`,
    );
  }
  if (
    reportSource !== "manual" &&
    activeAutoReport &&
    !activeAutoReport.complete
  ) {
    contextualStatusParts.push(
      activeAutoReport.warnings.join(" ") || "Dataset incomplete",
    );
  }
  if (
    reportSource !== "manual" &&
    activeAutoReport &&
    activeAutoReport.summary.staleRows > 0
  ) {
    const n = activeAutoReport.summary.staleRows;
    contextualStatusParts.push(
      `Showing previously synced data for ${n} ${n === 1 ? "notification" : "notifications"}.`,
    );
  }

  return (
    <div className="w-full min-w-0 space-y-5">
      {toast ? (
        <Toast
          tone={toast.kind === "error" ? "danger" : "success"}
          onDismiss={() => setToast(null)}
        >
          {toast.text}
        </Toast>
      ) : null}

      {!embedded ? (
        <ReportPageHeader
          title="Notifications"
          subtitle="Manage notification data and performance reports."
          actions={
            editable && reportSource !== "webpushr" ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={!edit}
                  onClick={addRow}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Add Row</span>
                </Button>
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={!edit}
                  onClick={openPasteDialog}
                >
                  <ClipboardPaste className="size-3.5" aria-hidden="true" />
                  <span>Paste Data</span>
                </Button>
              </>
            ) : undefined
          }
        />
      ) : null}

      {/* Report Source Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Report data source"
          className="inline-flex max-w-full flex-wrap items-center rounded-control border border-border bg-muted/40 p-0.5"
        >
          {REPORT_SOURCES.map((src) => {
            const active = reportSource === src;
            return (
              <Tooltip key={src}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => requestSourceSwitch(src)}
                    className={cn(
                      "rounded-compact px-3 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {SOURCE_META[src].label}
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  {SOURCE_META[src].description}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {reportSource !== "manual" && lastSyncLabel && !(demoMode && IS_DEV) ? (
            <span>Last sync: {lastSyncLabel}</span>
          ) : null}
          {reportSource !== "manual" && !demoMode && IS_DEV ? (
            <Button
              variant="ghost"
              size="xs"
              className="gap-1"
              onClick={() => setDemoMode(true)}
            >
              <FlaskConical className="size-3" aria-hidden="true" />
              <span>Preview Demo Data</span>
            </Button>
          ) : null}
          {demoMode && IS_DEV && reportSource !== "manual" ? (
            <div className="flex items-center gap-2 rounded-panel border border-status-info-border bg-status-info-surface px-3 py-1 text-xs font-medium text-status-info-foreground">
              <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
              <span>DEMO DATA — Changes are temporary.</span>
              <Button
                variant="outline"
                size="xs"
                className="h-6 bg-background"
                onClick={() => {
                  setDemoMode(false);
                  setDemoLinks([]);
                }}
              >
                Exit Demo
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Manual Save/Load Error */}
      {reportSource === "manual" && status.error ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>{status.error}</span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                if (status.conflict) setConfirmReload(true);
                else if (status.phase === "load-error") reload();
                else write(rows);
              }}
            >
              {status.conflict ? "Load latest" : "Retry"}
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {/* Automatic Report Error */}
      {reportSource !== "manual" && !demoMode && autoQuery.isError ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {autoQuery.error instanceof Error
                ? autoQuery.error.message
                : "Could not load cached Webpushr report data."}
            </span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => void autoQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {/* Single Compact Contextual Status Area (avoids stacked banners & duplicate icons) */}
      {contextualStatusParts.length > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-panel border border-status-warning-border/70 bg-status-warning-surface/50 px-3 py-1.5 text-xs text-status-warning-foreground"
        >
          <AlertTriangle
            className="size-3.5 shrink-0 text-status-warning-icon"
            aria-hidden="true"
          />
          <span>{contextualStatusParts.join(" · ")}</span>
        </div>
      ) : null}

      {(reportSource === "manual" && !loaded) || showAutoLoading ? (
        <div className="space-y-4" role="status">
          <span className="sr-only">Loading notification report…</span>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((slot) => (
              <Skeleton key={slot} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-44" />
        </div>
      ) : (
        <>
          {/* 5 Compact SaaS KPI Summary Cards */}
          <section
            aria-label="Notification summary metrics"
            className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5"
          >
            <ReportMetricCard
              label="Notifications"
              value={kpiData.notifications}
              icon={Bell}
              supporting={
                isProvisionalOrIncomplete ? "Provisional count" : undefined
              }
            />
            <ReportMetricCard
              label={`Total ${LABELS.delivered}`}
              value={kpiData.delivered}
              icon={Send}
              supporting={kpiData.deliveredHint}
            />
            <ReportMetricCard
              label={`Total ${LABELS.clicked}`}
              value={kpiData.clicked}
              icon={MousePointerClick}
              supporting={kpiData.clickedHint}
            />
            <ReportMetricCard
              label="Delivery CTR"
              value={kpiData.deliveryCtr}
              icon={TrendingUp}
              tooltip="SUM(clicked) / SUM(delivered) × 100 across rows with valid paired metrics."
              tooltipLabel="Delivery CTR formula explanation"
              supporting={kpiData.deliveryCtrHint}
            />
            <ReportMetricCard
              label="Workbook CTR"
              value={kpiData.workbookCtr}
              icon={Percent}
              tooltip={`${CTR_DESCRIPTION} Distinct from Delivery CTR (Clicked / Delivered).`}
              tooltipLabel="Workbook CTR formula explanation"
              supporting={kpiData.workbookCtrHint}
            />
          </section>

          {/* Unified Data Table Card with Integrated Source-Aware Toolbar */}
          <Card className="w-full min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <ReportMonthPicker
                  period={period}
                  onSelectPeriod={onSelectPeriod}
                />
                {reportSource === "manual" && report.dateMismatches > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {report.dateMismatches}{" "}
                    {report.dateMismatches === 1
                      ? "timestamp outside period"
                      : "timestamps outside period"}
                  </span>
                ) : null}
                {reportSource !== "manual" && isProvisionalOrIncomplete ? (
                  <Badge variant="warning">Provisional</Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {reportSource === "manual" && undo ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-[30px] px-2 text-xs"
                    onClick={() => {
                      update(undo);
                      showToast("success", "Paste undone.");
                    }}
                  >
                    Undo Paste
                  </Button>
                ) : null}
                {reportSource === "manual" ? (
                  status.phase === "saving" ? (
                    <span className="text-xs text-muted-foreground">
                      Saving…
                    </span>
                  ) : status.phase === "saved" ? (
                    <span className="text-xs text-muted-foreground">Saved</span>
                  ) : null
                ) : null}

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                    >
                      <Columns3
                        className="size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span>Columns</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault();
                        onToggleSentAt();
                      }}
                    >
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border border-border">
                        {showSentAt ? (
                          <Check className="size-2.5 text-primary" />
                        ) : null}
                      </span>
                      <span>
                        {reportSource === "manual" ? "Sent At" : "Date"}
                      </span>
                    </DropdownMenuItem>
                    {reportSource === "manual" ? (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          onToggleStatus();
                        }}
                      >
                        <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border border-border">
                          {showStatus ? (
                            <Check className="size-2.5 text-primary" />
                          ) : null}
                        </span>
                        <span>Status</span>
                      </DropdownMenuItem>
                    ) : null}
                    {reportSource === "combined" ? (
                      <DropdownMenuItem
                        onSelect={(event) => {
                          event.preventDefault();
                          onToggleSourceCol();
                        }}
                      >
                        <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border border-border">
                          {showSourceCol ? (
                            <Check className="size-2.5 text-primary" />
                          ) : null}
                        </span>
                        <span>Source</span>
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>

                {reportSource !== "manual" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                    disabled={demoMode || autoQuery.isFetching}
                    onClick={() => void refreshAutomaticData()}
                  >
                    <RefreshCw
                      className={cn(
                        "size-3.5",
                        autoQuery.isFetching && "animate-spin",
                      )}
                      aria-hidden="true"
                    />
                    <span>Refresh Data</span>
                  </Button>
                ) : null}

                {reportSource === "combined" && duplicatePairs.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                    onClick={() => {
                      setReconcileError(null);
                      setReconcileOpen(true);
                    }}
                  >
                    <GitMerge className="size-3.5" aria-hidden="true" />
                    <span>Review Duplicates ({duplicatePairs.length})</span>
                  </Button>
                ) : null}

                {!canCopySummary || Boolean(exportBlockedReason) ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                          disabled
                        >
                          <ClipboardCopy className="size-3.5" aria-hidden="true" />
                          <span>Copy Summary</span>
                          <ChevronDown className="size-3.5 opacity-75" aria-hidden="true" />
                        </Button>
                      </span>
                    </TooltipTrigger>
                    {exportBlockedReason ? (
                      <TooltipContent className="max-w-xs">
                        {exportBlockedReason}
                      </TooltipContent>
                    ) : null}
                  </Tooltip>
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                      >
                        <ClipboardCopy className="size-3.5" aria-hidden="true" />
                        <span>Copy Summary</span>
                        <ChevronDown className="size-3.5 opacity-75" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuItem
                        onSelect={() => void copyFormattedSummary("monthly")}
                      >
                        Copy Monthly Summary
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => void copyFormattedSummary("highlights")}
                      >
                        Copy Performance Highlights
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => void copyFormattedSummary("spreadsheet")}
                      >
                        Copy Spreadsheet Summary
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}

                {embedded && editable && reportSource !== "webpushr" ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                      disabled={!edit}
                      onClick={addRow}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Add Row</span>
                    </Button>
                    <Button
                      size="sm"
                      className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                      disabled={!edit}
                      onClick={openPasteDialog}
                    >
                      <ClipboardPaste
                        className="size-3.5"
                        aria-hidden="true"
                      />
                      <span>Paste Data</span>
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            {reportSource === "manual" ? (
              <ReportGrid
                rows={rows}
                report={report}
                fields={fields}
                editable={edit}
                onEdit={editCell}
                onPaste={(text, start, target) =>
                  preview({ text, start, target })
                }
                onPasteAction={openPasteDialog}
                onRemove={setRemove}
                onSourceCtr={(row) => setSource(row.id)}
              />
            ) : activeAutoReport && activeAutoReport.rows.length > 0 ? (
              <AutomaticReportTable
                rows={activeAutoReport.rows}
                showSourceColumn={reportSource === "combined" && showSourceCol}
                showSentAt={showSentAt}
                canEdit={editable || demoMode}
                onInspectRow={(row) =>
                  setInspectRow(automaticRowToMonitoringRow(row, demoMode))
                }
                onUndoReconciliation={
                  reportSource === "combined"
                    ? (row) => void handleUndoReconciliation(row)
                    : undefined
                }
              />
            ) : (
              <ReportEmptyState
                icon={Bell}
                title={
                  reportSource === "webpushr"
                    ? "No Webpushr performance data available for this period."
                    : "No report data available for this period."
                }
                description={
                  reportSource === "webpushr"
                    ? localWebpushr
                      ? "Live Webpushr metrics are unavailable in local mode unless demo preview is enabled."
                      : "Confirmed Sent campaigns with cached synchronization metrics will appear here automatically."
                    : "Add manual rows or wait for confirmed Sent Webpushr campaigns to populate this combined report."
                }
                action={
                  IS_DEV && !demoMode ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => setDemoMode(true)}
                    >
                      <FlaskConical className="size-3.5" aria-hidden="true" />
                      <span>Preview Demo Data</span>
                    </Button>
                  ) : undefined
                }
              />
            )}
          </Card>

          {/* Optional Inline Manual Editor strictly for Combined mode */}
          {reportSource === "combined" && showCombinedManualEditor && !demoMode ? (
            <Card className="w-full min-w-0 overflow-hidden">
              <div className="flex items-center justify-between border-b border-border px-3.5 py-2">
                <span className="text-xs font-semibold text-foreground">
                  Manual Report Entries (Saved Separately)
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setShowCombinedManualEditor(false)}
                >
                  Hide
                </Button>
              </div>
              <ReportGrid
                rows={rows}
                report={report}
                fields={fields}
                editable={edit}
                onEdit={editCell}
                onPaste={(text, start, target) =>
                  preview({ text, start, target })
                }
                onPasteAction={openPasteDialog}
                onRemove={setRemove}
                onSourceCtr={(row) => setSource(row.id)}
              />
            </Card>
          ) : null}

          <PerformanceHighlights
            top={activeTop}
            bottom={activeBottom}
            exportSnapshot={exportSnapshot}
            isProvisional={
              reportSource === "combined" && duplicatePairs.length > 0
            }
            exportDisabledReason={exportBlockedReason ?? snapshotBlockReason}
            onNotify={showToast}
          />
        </>
      )}

      {paste ? (
        <PasteDialog
          state={paste}
          onChange={setPaste}
          onClose={() => setPaste(null)}
          onSubmit={preview}
          onApply={apply}
        />
      ) : null}

      <ReconciliationDialog
        open={reconcileOpen}
        onOpenChange={setReconcileOpen}
        pairs={duplicatePairs}
        busy={reconcileBusy}
        error={reconcileError}
        onSaveDecision={handleSaveReconciliation}
      />

      <CampaignMonitoringDrawer
        row={inspectRow}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
        canEdit={false}
        syncEnabled={false}
        local={localWebpushr}
        demoMode={demoMode}
        syncing={false}
        onClose={() => setInspectRow(null)}
        onSyncSingle={() => {}}
      />

      <ConfirmDialog
        open={Boolean(remove)}
        title="Remove notification row?"
        description={
          remove?.cells.name ||
          "This will remove the selected row from the report."
        }
        action="Remove Row"
        onClose={() => setRemove(null)}
        onConfirm={() => {
          update(rows.filter((row) => row.id !== remove?.id));
          setRemove(null);
        }}
      />
      <ConfirmDialog
        open={confirmReload}
        title="Load the latest report?"
        description="Your unsaved edits for this period will be discarded."
        action="Discard Edits"
        onClose={() => setConfirmReload(false)}
        onConfirm={() => {
          setConfirmReload(false);
          setUndo(null);
          reload();
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingSourceSwitch)}
        title="Switch report source?"
        description="Your latest manual edits are still saving or have not been saved. Switching now may leave changes pending."
        action="Switch Source"
        onClose={() => setPendingSourceSwitch(null)}
        onConfirm={() => {
          const target = pendingSourceSwitch;
          setPendingSourceSwitch(null);
          if (target) onSelectSource(target);
        }}
      />

      {sourceRow ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSource(null);
          }}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Source CTR</DialogTitle>
              <DialogDescription>
                {CTR_DESCRIPTION} Calculated CTR is{" "}
                {formatCtr(sourceDetail?.ctr ?? null)}.
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Pasted source CTR"
              value={sourceRow.cells.sourceCtr ?? ""}
              aria-invalid={Boolean(sourceDetail?.errors.sourceCtr)}
              onChange={(event) =>
                editCell(sourceRow.id, "sourceCtr", event.target.value)
              }
            />
            {sourceDetail?.errors.sourceCtr || sourceDetail?.ctrDiffers ? (
              <p className="mt-2 text-xs text-warning">
                {sourceDetail.errors.sourceCtr ??
                  "Source CTR differs from calculated CTR at workbook precision."}
              </p>
            ) : null}
            <DialogFooter>
              <Button onClick={() => setSource(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {copyFallback !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setCopyFallback(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Copy Summary</DialogTitle>
              <DialogDescription>
                Select and copy the summary text.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              aria-label="Summary TSV"
              className="min-h-36"
              value={copyFallback}
              readOnly
              onFocus={(event) => event.target.select()}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function ConfirmDialog({
  open,
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
