"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Images,
  List,
  Plus,
  Send,
  Table2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import { NativeSelect, SearchInput } from "@/components/ui/input";
import { ReportMonthPicker } from "@/components/shared/reporting-tools";
import {
  currentPeriodInTimeZone,
  resolveDefaultPlannedDate,
  shiftPeriod,
} from "./calendar-utils";
import { CampaignCalendar } from "./campaign-calendar";
import { CampaignEditor, type CampaignEditorState } from "./campaign-editor";
import {
  CampaignImagePreviewDialog,
  savedAssetToPreviewTarget,
  type ImagePreviewTarget,
} from "./campaign-image-preview";
import { CampaignTable } from "./campaign-table";
import { ImportCampaignsDialog } from "../import/import-campaigns-dialog";
import { MatchImagesDialog } from "../matching/match-images-dialog";
import { BulkEditDraftsDialog } from "../review/bulk-edit-drafts-dialog";
import type { BatchDetailResponse, ScheduleBatchRecord } from "../batches/batch-model";
import {
  isActiveBatchStatus,
  isTerminalBatchStatus,
  runBatchContinuationLoop,
} from "../batches/batch-controller";
import { BatchProgressDialog } from "../batches/batch-progress-dialog";
import { BatchStatusBadge } from "../batches/batch-status-badge";
import { ScheduleAllDialog } from "../batches/schedule-all-dialog";
import {
  CAMPAIGN_STATUSES,
  type CampaignDraftFields,
  type CampaignStatus,
  type PushCampaign,
} from "./model";
import { useWebpushrCampaigns } from "./use-campaigns";

const STATUS_FILTER_OPTIONS: { value: "all" | CampaignStatus; label: string }[] = [
  { value: "all", label: "All Statuses" },
  ...CAMPAIGN_STATUSES.map((status) => ({
    value: status,
    label: status.charAt(0).toUpperCase() + status.slice(1),
  })),
];

export function CampaignScheduler({
  period,
  onSelectPeriod,
  defaultTimezone,
  defaultDeliveryTime,
  connectionId = null,
  environment,
  websiteName,
  websiteDomain,
  canEdit,
  local,
  onGuardChange,
}: {
  period: string;
  onSelectPeriod: (next: string) => void;
  defaultTimezone: string;
  defaultDeliveryTime: string;
  connectionId?: string | null;
  environment?: "production" | "staging" | "development";
  websiteName?: string | null;
  websiteDomain?: string | null;
  canEdit: boolean;
  local: boolean;
  onGuardChange?: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const { query, mutate, busy, available } = useWebpushrCampaigns({
    period,
    scope: "scheduler",
    timeZone: defaultTimezone,
    connectionId,
    local,
  });

  const [viewMode, setViewMode] = useState<"table" | "calendar">("table");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | CampaignStatus>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<CampaignEditorState | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [matchImagesOpen, setMatchImagesOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<PushCampaign | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [tablePreviewImage, setTablePreviewImage] = useState<ImagePreviewTarget | null>(null);
  const [scheduleAllOpen, setScheduleAllOpen] = useState(false);
  const [activeBatch, setActiveBatch] = useState<BatchDetailResponse | null>(null);
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [batchMinimized, setBatchMinimized] = useState(false);
  const [batchIsSimulation, setBatchIsSimulation] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const continuationAbortRef = useRef<AbortController | null>(null);
  const continuationRunningRef = useRef<string | null>(null);

  const hasUnsavedWork = Boolean(
    (editor && editor.mode !== "view") ||
      importOpen ||
      matchImagesOpen ||
      bulkEditOpen,
  );
  const hasBlockingSubmission = Boolean(busy !== null || batchBusy);

  useEffect(() => {
    onGuardChange?.({ dirty: hasUnsavedWork, busy: hasBlockingSubmission });
  }, [hasUnsavedWork, hasBlockingSubmission, onGuardChange]);

  useEffect(
    () => () => {
      onGuardChange?.({ dirty: false, busy: false });
    },
    [onGuardChange],
  );

  const notify = (tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4000);
  };

  const allCampaigns = useMemo(() => query.data?.campaigns ?? [], [query.data?.campaigns]);
  const summary = query.data?.summary ?? {
    total: 0,
    draft: 0,
    scheduled: 0,
    sent: 0,
    failed: 0,
    cancelled: 0,
  };

  const selectedDrafts = useMemo(
    () =>
      allCampaigns.filter((c) => c.status === "draft" && selectedIds.has(c.id)),
    [allCampaigns, selectedIds],
  );

  const draftCampaignsForMatching = useMemo(() => {
    const drafts = allCampaigns.filter((c) => c.status === "draft");
    if (selectedIds.size === 0) return drafts;
    return selectedDrafts.length > 0 ? selectedDrafts : drafts;
  }, [allCampaigns, selectedIds, selectedDrafts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCampaigns.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.campaignName.toLowerCase().includes(q) ||
        (c.notificationTitle?.toLowerCase().includes(q) ?? false) ||
        (c.notificationMessage?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allCampaigns, search, statusFilter]);

  const campaignNamesById = useMemo(
    () => new Map(allCampaigns.map((c) => [c.id, c.campaignName])),
    [allCampaigns],
  );
  const campaignTimezonesById = useMemo(
    () => new Map(allCampaigns.map((c) => [c.id, c.timezone])),
    [allCampaigns],
  );

  const scheduleAllTargets = useMemo(() => {
    if (selectedDrafts.length > 0) return selectedDrafts;
    return filtered.filter((c) => c.status === "draft");
  }, [selectedDrafts, filtered]);

  const scheduleAllScopeLabel = useMemo(() => {
    if (selectedDrafts.length > 0) return `${selectedDrafts.length} selected drafts`;
    if (search.trim() || statusFilter !== "all") {
      return `Filtered drafts in ${period}`;
    }
    return `All drafts in ${period}`;
  }, [selectedDrafts.length, search, statusFilter, period]);

  const startBatchContinuation = useCallback(
    (batchId: string) => {
      // Single active process request per batch (Strict Mode safe).
      if (continuationRunningRef.current === batchId) return;
      continuationAbortRef.current?.abort();
      const controller = new AbortController();
      continuationAbortRef.current = controller;
      continuationRunningRef.current = batchId;
      setBatchError(null);

      void runBatchContinuationLoop({
        batchId,
        signal: controller.signal,
        processStep: async (id, signal) => {
          const res = await fetch(`/api/workspace/webpushr/batches/${id}/process`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
            signal,
          });
          const body = (await res.json().catch(() => null)) as
            | (BatchDetailResponse & { processedCount?: number; stoppedReason?: string; error?: string })
            | null;
          if (!res.ok || !body?.batch) {
            throw new Error(body?.error ?? "Could not process next scheduling step.");
          }
          return body;
        },
        fetchStatus: async (id, signal) => {
          const res = await fetch(`/api/workspace/webpushr/batches/${id}`, {
            cache: "no-store",
            signal,
          });
          const body = (await res.json().catch(() => null)) as
            | (BatchDetailResponse & { error?: string })
            | null;
          if (!res.ok || !body?.batch) {
            throw new Error(body?.error ?? "Could not load batch status.");
          }
          return body;
        },
        onUpdate: (detail) => {
          setActiveBatch(detail);
          if (isTerminalBatchStatus(detail.batch.status)) {
            void query.refetch();
          }
        },
        onError: (msg) => setBatchError(msg),
      }).finally(() => {
        if (continuationRunningRef.current === batchId) {
          continuationRunningRef.current = null;
        }
      });
    },
    [query],
  );

  // Discover active batch on mount for browser refresh recovery (hosted mode only).
  useEffect(() => {
    if (local || !available) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          "/api/workspace/webpushr/batches?activeOnly=true&limit=1",
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => null)) as
          | { batches?: ScheduleBatchRecord[] }
          | null;
        const found = body?.batches?.[0];
        if (!res.ok || !found || cancelled) return;
        const detailRes = await fetch(`/api/workspace/webpushr/batches/${found.id}`, {
          cache: "no-store",
        });
        const detail = (await detailRes.json().catch(() => null)) as BatchDetailResponse | null;
        if (!detailRes.ok || !detail?.batch || cancelled) return;
        setBatchIsSimulation(false);
        setActiveBatch(detail);
        setBatchMinimized(true);
      } catch {
        // Non-fatal; user can still check Batch History tab.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [local, available]);

  useEffect(() => {
    return () => {
      continuationAbortRef.current?.abort();
    };
  }, []);

  async function handleBatchAction(action: "pause" | "resume" | "stop" | "retry") {
    if (!activeBatch || batchIsSimulation || batchBusy) return;
    setBatchBusy(true);
    setBatchError(null);
    try {
      if (action === "pause" || action === "stop") {
        continuationAbortRef.current?.abort();
        continuationRunningRef.current = null;
      }
      const res = await fetch(
        `/api/workspace/webpushr/batches/${activeBatch.batch.id}/${action}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      const body = (await res.json().catch(() => null)) as
        | (BatchDetailResponse & { error?: string })
        | null;
      if (!res.ok || !body?.batch) {
        setBatchError(body?.error ?? `Could not ${action} batch.`);
        return;
      }
      setActiveBatch(body);
      if (action === "resume" || action === "retry") {
        if (isActiveBatchStatus(body.batch.status) && body.hasMore) {
          startBatchContinuation(body.batch.id);
        }
      } else {
        void query.refetch();
      }
    } catch {
      setBatchError(`Could not ${action} batch.`);
    } finally {
      setBatchBusy(false);
    }
  }

  function openCreate(prefillDate?: string) {
    const resolvedDate =
      prefillDate ??
      resolveDefaultPlannedDate({
        viewedPeriod: period,
        defaultDeliveryTime,
        timeZone: defaultTimezone,
      });
    setEditor({ mode: "create", prefillDate: resolvedDate });
  }

  async function handleSaveCreate(
    draft: CampaignDraftFields,
  ): Promise<PushCampaign | null> {
    const res = await mutate({
      action: "create_draft",
      ...(connectionId ? { connectionId } : {}),
      draft,
    });
    if (!res.ok) {
      notify("danger", res.error);
      return null;
    }
    notify("success", "Draft campaign created.");
    return res.data.campaign ?? null;
  }

  async function handleSaveUpdate(
    id: string,
    revision: string,
    draft: CampaignDraftFields,
  ): Promise<PushCampaign | null> {
    const res = await mutate({ action: "update_draft", id, revision, draft });
    if (!res.ok) {
      notify("danger", res.error);
      return null;
    }
    notify("success", "Draft changes saved.");
    return res.data.campaign ?? null;
  }

  async function handleDuplicate(campaign: PushCampaign) {
    const res = await mutate({ action: "duplicate_draft", id: campaign.id });
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    notify("success", "Draft duplicated.");
    setEditor(null);
  }

  async function handleConfirmDelete() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    const res = await mutate({
      action: "delete_draft",
      id: target.id,
      revision: target.revision,
    });
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(target.id);
      return next;
    });
    if (editor?.campaign?.id === target.id) setEditor(null);
    notify("success", "Draft deleted.");
  }

  async function handleConfirmBulkDelete() {
    setConfirmBulkDelete(false);
    const byId = new Map(allCampaigns.map((c) => [c.id, c]));
    const items = Array.from(selectedIds)
      .map((id) => byId.get(id))
      .filter((c): c is PushCampaign => Boolean(c && c.status === "draft"))
      .map((c) => ({ id: c.id, revision: c.revision }));
    if (items.length === 0) return;

    const res = await mutate({ action: "bulk_delete_drafts", items });
    if (!res.ok) {
      notify("danger", res.error);
      return;
    }
    setSelectedIds(new Set());
    const skippedCount = res.data.skipped?.length ?? 0;
    const deletedCount = res.data.deletedIds?.length ?? 0;
    if (skippedCount > 0) {
      notify(
        deletedCount > 0 ? "success" : "danger",
        `Deleted ${deletedCount} draft${deletedCount === 1 ? "" : "s"}. ${skippedCount} skipped.`,
      );
    } else {
      notify("success", `Deleted ${deletedCount} draft${deletedCount === 1 ? "" : "s"}.`);
    }
  }

  const summaryItems = [
    { label: "Total Campaigns", value: summary.total },
    { label: "Draft", value: summary.draft },
    { label: "Scheduled", value: summary.scheduled },
    { label: "Sent", value: summary.sent },
    { label: "Failed", value: summary.failed },
  ];

  return (
    <div className="space-y-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {/* Minimized / Recovered Active Batch Banner */}
      {activeBatch && batchMinimized && !batchDialogOpen ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-card px-3.5 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <BatchStatusBadge status={activeBatch.batch.status} isSimulation={batchIsSimulation} />
            <span className="font-medium text-foreground">
              {batchIsSimulation ? "SIMULATION · " : ""}
              Batch #{activeBatch.batch.id.slice(0, 8)}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {activeBatch.batch.scheduledCount} {batchIsSimulation ? "simulated" : "scheduled"} ·{" "}
              {activeBatch.batch.failedCount} failed ·{" "}
              {activeBatch.batch.unknownCount} uncertain of {activeBatch.batch.totalCount}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {!batchIsSimulation &&
            activeBatch.batch.status === "paused" &&
            canEdit &&
            activeBatch.hasMore ? (
              <Button
                variant="outline"
                size="xs"
                disabled={batchBusy}
                onClick={() => void handleBatchAction("resume")}
              >
                Resume
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setBatchMinimized(false);
                setBatchDialogOpen(true);
              }}
            >
              View Progress
            </Button>
          </div>
        </div>
      ) : null}

      {/* Compact Summary Strip */}
      <dl
        aria-label="Campaign summary for selected period"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-border bg-border sm:grid-cols-5"
      >
        {summaryItems.map((item) => (
          <div
            key={item.label}
            className="flex min-w-0 flex-wrap items-baseline justify-between gap-1 bg-card px-3 py-3 last:col-span-2 sm:last:col-span-1"
          >
            <dt className="text-support text-muted-foreground">{item.label}</dt>
            <dd className="text-subsection font-semibold text-foreground tabular-nums">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>

      {query.isError ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>{query.error.message}</span>
            <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      <Card className="w-full min-w-0 overflow-hidden">
        {/* Compact Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <IconButton
              label="Previous month"
              onClick={() => onSelectPeriod(shiftPeriod(period, -1))}
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </IconButton>
            <ReportMonthPicker
              period={period}
              onSelectPeriod={onSelectPeriod}
              ariaLabel="Select campaign month"
            />
            <IconButton
              label="Next month"
              onClick={() => onSelectPeriod(shiftPeriod(period, 1))}
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </IconButton>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSelectPeriod(currentPeriodInTimeZone(defaultTimezone))}
            >
              Today
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              aria-label="Search campaigns"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search campaigns…"
              className="w-48"
            />
            <NativeSelect
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | CampaignStatus)}
              className="w-36"
            >
              {STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </NativeSelect>

            <div
              role="group"
              aria-label="Campaign view mode"
              className="inline-flex h-9 items-center rounded-control border border-border bg-muted/40 p-0.5"
            >
              <Button
                variant={viewMode === "table" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={viewMode === "table"}
                onClick={() => setViewMode("table")}
                className="h-7 gap-1"
              >
                <List className="size-3.5" aria-hidden="true" />
                <span>Table</span>
              </Button>
              <Button
                variant={viewMode === "calendar" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={viewMode === "calendar"}
                onClick={() => setViewMode("calendar")}
                className="h-7 gap-1"
              >
                <CalendarDays className="size-3.5" aria-hidden="true" />
                <span>Calendar</span>
              </Button>
            </div>

            {canEdit ? (
              <>
                {selectedDrafts.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!available}
                    onClick={() => setBulkEditOpen(true)}
                  >
                    <Table2 className="size-3.5" aria-hidden="true" />
                    <span>Bulk Edit ({selectedDrafts.length})</span>
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!available || draftCampaignsForMatching.length === 0}
                  onClick={() => setMatchImagesOpen(true)}
                >
                  <Images className="size-3.5" aria-hidden="true" />
                  <span>Match Images</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!available}
                  onClick={() => setImportOpen(true)}
                >
                  <FileSpreadsheet className="size-3.5" aria-hidden="true" />
                  <span>Import Campaigns</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!available}
                  onClick={() => openCreate()}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>New Campaign</span>
                </Button>
                <Button
                  size="sm"
                  disabled={!available || scheduleAllTargets.length === 0}
                  onClick={() => setScheduleAllOpen(true)}
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>
                    {selectedDrafts.length > 0
                      ? `Schedule Selected (${selectedDrafts.length})`
                      : "Schedule All"}
                  </span>
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {viewMode === "table" ? (
          <CampaignTable
            campaigns={filtered}
            loading={available && query.isPending}
            canEdit={canEdit}
            selectedIds={selectedIds}
            onToggleSelect={(id) => {
              setSelectedIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              });
            }}
            onToggleSelectAll={(ids, checked) => {
              setSelectedIds((prev) => {
                const next = new Set(prev);
                for (const id of ids) {
                  if (checked) next.add(id);
                  else next.delete(id);
                }
                return next;
              });
            }}
            onClearSelection={() => setSelectedIds(new Set())}
            onBulkDelete={() => setConfirmBulkDelete(true)}
            onView={(campaign) => setEditor({ mode: "view", campaign })}
            onEdit={(campaign) => setEditor({ mode: "edit", campaign })}
            onDuplicate={(campaign) => void handleDuplicate(campaign)}
            onDelete={(campaign) => setConfirmDelete(campaign)}
            onPreviewImage={(asset) => setTablePreviewImage(savedAssetToPreviewTarget(asset))}
            onCreateNew={() => openCreate()}
          />
        ) : (
          <CampaignCalendar
            period={period}
            timeZone={defaultTimezone}
            campaigns={filtered}
            canEdit={canEdit}
            onSelectCampaign={(campaign) =>
              setEditor({
                mode: canEdit && campaign.status === "draft" ? "edit" : "view",
                campaign,
              })
            }
            onCreateOnDate={(date) => openCreate(date)}
          />
        )}
      </Card>

      <CampaignEditor
        key={[editor?.mode, editor?.campaign?.id, editor?.campaign?.revision, editor?.reviewOnOpen].join("-")}
        state={editor}
        environment={environment}
        connectionId={connectionId}
        onResumeDraft={(campaign, reviewOnOpen) => setEditor({ mode: "edit", campaign, reviewOnOpen })}
        defaultTimezone={defaultTimezone}
        defaultDeliveryTime={defaultDeliveryTime}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
        canEdit={canEdit}
        busy={Boolean(busy)}
        onClose={() => setEditor(null)}
        onSaveCreate={handleSaveCreate}
        onSaveUpdate={handleSaveUpdate}
        onDuplicate={handleDuplicate}
        onDelete={(campaign) => setConfirmDelete(campaign)}
        onScheduleCompleted={() => void query.refetch()}
      />

      <CampaignImagePreviewDialog
        image={tablePreviewImage}
        open={tablePreviewImage !== null}
        onOpenChange={(open) => {
          if (!open) setTablePreviewImage(null);
        }}
      />

      <ImportCampaignsDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        selectedPeriod={period}
        defaultTimezone={defaultTimezone}
        defaultDeliveryTime={defaultDeliveryTime}
        existingCampaigns={allCampaigns}
        onImportCompleted={() => void query.refetch()}
      />

      <MatchImagesDialog
        open={matchImagesOpen}
        onOpenChange={setMatchImagesOpen}
        draftCampaigns={draftCampaignsForMatching}
        onApplied={() => void query.refetch()}
      />

      {bulkEditOpen ? (
        <BulkEditDraftsDialog
          open={bulkEditOpen}
          onOpenChange={setBulkEditOpen}
          drafts={selectedDrafts}
          defaultDeliveryTime={defaultDeliveryTime}
          websiteName={websiteName}
          websiteDomain={websiteDomain}
          onSaved={() => void query.refetch()}
        />
      ) : null}

      <ScheduleAllDialog
        open={scheduleAllOpen}
        onOpenChange={setScheduleAllOpen}
        campaigns={scheduleAllTargets}
        scopeLabel={scheduleAllScopeLabel}
        period={period}
        defaultTimezone={defaultTimezone}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
        local={local}
        onOpenBulkEdit={(targets) => {
          setSelectedIds(new Set(targets.map((t) => t.id)));
          setBulkEditOpen(true);
        }}
        onBatchConfirmed={(detail) => {
          setBatchIsSimulation(false);
          setActiveBatch(detail);
          setBatchMinimized(false);
          setBatchDialogOpen(true);
          if (isActiveBatchStatus(detail.batch.status) && detail.hasMore) {
            startBatchContinuation(detail.batch.id);
          }
        }}
        onSimulationResult={(detail) => {
          setBatchIsSimulation(true);
          setActiveBatch(detail);
          setBatchMinimized(false);
          setBatchDialogOpen(true);
        }}
      />

      <BatchProgressDialog
        open={batchDialogOpen}
        onOpenChange={setBatchDialogOpen}
        detail={activeBatch}
        campaignNamesById={campaignNamesById}
        campaignTimezonesById={campaignTimezonesById}
        canManage={canEdit}
        isSimulation={batchIsSimulation}
        busy={batchBusy}
        error={batchError}
        onMinimize={() => {
          setBatchDialogOpen(false);
          setBatchMinimized(true);
        }}
        onPause={() => void handleBatchAction("pause")}
        onResume={() => void handleBatchAction("resume")}
        onStopRemaining={() => void handleBatchAction("stop")}
        onRetryFailed={() => void handleBatchAction("retry")}
        onDone={() => {
          setBatchDialogOpen(false);
          if (activeBatch && isTerminalBatchStatus(activeBatch.batch.status)) {
            setBatchMinimized(false);
            setActiveBatch(null);
          }
        }}
      />

      {/* Delete Single Draft */}
      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete campaign draft?</DialogTitle>
            <DialogDescription>
              &ldquo;{confirmDelete?.campaignName}&rdquo; will be permanently deleted from this workspace.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy === "delete_draft"}
              onClick={() => void handleConfirmDelete()}
            >
              Delete Draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Selected Drafts */}
      <Dialog open={confirmBulkDelete} onOpenChange={setConfirmBulkDelete}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete selected drafts?</DialogTitle>
            <DialogDescription>
              {selectedIds.size} selected draft{selectedIds.size === 1 ? "" : "s"} will be permanently deleted. Non-draft campaigns cannot be deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmBulkDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy === "bulk_delete_drafts"}
              onClick={() => void handleConfirmBulkDelete()}
            >
              Delete Selected
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
