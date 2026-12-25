"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Eye,
  FlaskConical,
  Globe,
  ImageIcon,
  Maximize2,
  Minimize2,
  Send,
  Table2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { NativeSelect, SearchInput } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import { cn } from "@/lib/utils/cn";
import { CampaignApprovalBadge } from "../campaigns/approval-badge";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "../campaigns/calendar-utils";
import {
  APPROVAL_BADGE_META,
  evaluateCampaignEligibility,
} from "../campaigns/eligibility";
import { savedAssetToPreviewTarget } from "../campaigns/campaign-image-preview";
import type { PushCampaign } from "../campaigns/model";
import { NotificationPreviewDialog } from "../campaigns/notification-preview";
import {
  estimateBatchDurationMs,
  resolveHistoricalSimulatedNowMs,
  type BatchDetailResponse,
  type BulkPreflightItem,
  type BulkPreflightResult,
  type SimulationMode,
} from "./batch-model";
import { formatDurationCompact } from "./batch-status-badge";

type SimScenario =
  | "all_success"
  | "partial_failure"
  | "timeout"
  | "invalid_campaign"
  | "connection_interruption"
  | "rate_limited";

export function ScheduleAllDialog({
  open,
  onOpenChange,
  campaigns,
  scopeLabel,
  period,
  defaultTimezone,
  websiteName,
  websiteDomain,
  local,
  onOpenBulkEdit,
  onBatchConfirmed,
  onSimulationResult,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaigns: readonly PushCampaign[];
  scopeLabel: string;
  period: string;
  defaultTimezone: string;
  websiteName?: string | null;
  websiteDomain?: string | null;
  local: boolean;
  onOpenBulkEdit?: (targets: PushCampaign[]) => void;
  onBatchConfirmed: (detail: BatchDetailResponse) => void;
  onSimulationResult: (detail: BatchDetailResponse) => void;
}) {
  const [step, setStep] = useState<"preflight" | "confirm">("preflight");
  const [maximized, setMaximized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preflight, setPreflight] = useState<BulkPreflightResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "eligible" | "needs_review" | "blocked" | "duplicate">("all");
  const [includedIds, setIncludedIds] = useState<Set<string>>(new Set());
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [previewCampaign, setPreviewCampaign] = useState<PushCampaign | null>(null);
  const [simMode, setSimMode] = useState<SimulationMode>("actual_schedule");
  const [simScenario, setSimScenario] = useState<SimScenario>("all_success");
  const [simSpeed, setSimSpeed] = useState<"instant" | "fast" | "realistic">("fast");
  const [simRunning, setSimRunning] = useState(false);

  const historicalClockPreview = useMemo(() => {
    if (campaigns.length === 0) return null;
    const ms = resolveHistoricalSimulatedNowMs(campaigns);
    const iso = new Date(ms).toISOString();
    const parts = utcIsoToLocalParts(iso, defaultTimezone);
    return {
      iso,
      label: `${formatPlannedDateLabel(parts.date)}, ${parts.time} ${timezoneShortLabel(defaultTimezone)}`,
    };
  }, [campaigns, defaultTimezone]);

  const byId = useMemo(
    () => new Map(campaigns.map((c) => [c.id, c])),
    [campaigns],
  );

  const runPreflightCheck = async () => {
    setLoading(true);
    setError(null);
    setStep("preflight");
    setAcknowledged(false);

    if (campaigns.length === 0) {
      setPreflight(null);
      setIncludedIds(new Set());
      setLoading(false);
      return;
    }

    // In local loopback dev mode, build a read-only preview preflight without hitting live endpoints.
    if (local) {
      const items: BulkPreflightItem[] = campaigns.map((c) => {
        const eligibility = evaluateCampaignEligibility(c, {
          connected: Boolean(websiteDomain),
          websiteUrl: websiteDomain ? `https://${websiteDomain}` : null,
          requireFingerprintMatch: false,
        });
        const classification: BulkPreflightItem["classification"] = eligibility.schedulingEligible
          ? "eligible"
          : eligibility.approvalBadge === "review_required" ||
              eligibility.approvalBadge === "modified_after_approval" ||
              eligibility.approvalBadge === "manual_draft" ||
              eligibility.approvalBadge === "image_review_required"
            ? "needs_review"
            : "blocked";
        return {
          campaignId: c.id,
          campaignName: c.campaignName,
          plannedAt: c.plannedAt,
          timezone: c.timezone,
          revision: c.revision,
          status: c.status,
          eligible: eligibility.schedulingEligible,
          classification,
          eligibility,
          duplicateWarnings: [],
          hasActiveAttempt: false,
          hasActiveBatchReservation: false,
        };
      });
      const eligible = items.filter((i) => i.eligible).length;
      const result: BulkPreflightResult = {
        deliveryEnabled: false,
        bulkDeliveryEnabled: false,
        connected: Boolean(websiteDomain),
        websiteName: websiteName ?? null,
        websiteUrl: websiteDomain ? `https://${websiteDomain}` : null,
        connectionFingerprint: null,
        connectionConsistent: true,
        items,
        summary: {
          totalSelected: items.length,
          uniqueCampaigns: items.length,
          duplicateSelectionsRemoved: 0,
          eligible,
          warning: 0,
          blocked: items.filter((i) => i.classification === "blocked").length,
          duplicate: 0,
          needsReview: items.filter((i) => i.classification === "needs_review").length,
          estimatedDurationMs: estimateBatchDurationMs(eligible),
        },
      };
      setPreflight(result);
      setIncludedIds(new Set(items.filter((i) => i.eligible).map((i) => i.campaignId)));
      setLoading(false);
      return;
    }

    try {
      const res = await fetch("/api/workspace/webpushr/batches/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: campaigns.map((c) => ({
            campaignId: c.id,
            expectedRevision: c.revision,
          })),
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | (BulkPreflightResult & { error?: string })
        | null;
      if (!res.ok || !body) {
        setError(body?.error ?? "Could not run scheduling preflight.");
        setPreflight(null);
        return;
      }
      setPreflight(body);
      setIncludedIds(new Set(body.items.filter((i) => i.eligible).map((i) => i.campaignId)));
    } catch {
      setError("Could not reach the server to run preflight.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void runPreflightCheck();
    } else {
      setStep("preflight");
      setAcknowledged(false);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, campaigns]);

  const filteredItems = useMemo(() => {
    const list = preflight?.items ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      if (filter !== "all" && item.classification !== filter) return false;
      if (!q) return true;
      const full = byId.get(item.campaignId);
      return (
        item.campaignName.toLowerCase().includes(q) ||
        (full?.notificationTitle?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [preflight, search, filter, byId]);

  const selectedEligibleItems = useMemo(
    () => (preflight?.items ?? []).filter((i) => i.eligible && includedIds.has(i.campaignId)),
    [preflight, includedIds],
  );
  const excludedCount = Math.max(
    0,
    (preflight?.items.length ?? 0) - selectedEligibleItems.length,
  );
  const liveFlagsEnabled = Boolean(
    preflight?.deliveryEnabled && preflight?.bulkDeliveryEnabled,
  );

  const dateRangeLabel = useMemo(() => {
    const dates = selectedEligibleItems
      .map((i) => Date.parse(i.plannedAt))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (dates.length === 0) return period;
    const first = utcIsoToLocalParts(new Date(dates[0]!).toISOString(), defaultTimezone).date;
    const last = utcIsoToLocalParts(
      new Date(dates[dates.length - 1]!).toISOString(),
      defaultTimezone,
    ).date;
    return first === last
      ? formatPlannedDateLabel(first)
      : `${formatPlannedDateLabel(first)} – ${formatPlannedDateLabel(last)}`;
  }, [selectedEligibleItems, defaultTimezone, period]);

  const estimatedMs = estimateBatchDurationMs(selectedEligibleItems.length);

  async function handleConfirmBulkSchedule() {
    if (!preflight || !liveFlagsEnabled || !acknowledged || selectedEligibleItems.length === 0 || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const opId = crypto.randomUUID();
      const createRes = await fetch("/api/workspace/webpushr/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operationId: opId,
          items: selectedEligibleItems.map((i) => ({
            campaignId: i.campaignId,
            expectedRevision: i.revision,
          })),
          ...(preflight.connectionFingerprint
            ? { connectionFingerprint: preflight.connectionFingerprint }
            : {}),
        }),
      });
      const created = (await createRes.json().catch(() => null)) as
        | (BatchDetailResponse & { error?: string })
        | null;
      if (!createRes.ok || !created?.batch) {
        setError(created?.error ?? "Could not create scheduling batch.");
        return;
      }

      const confirmRes = await fetch(
        `/api/workspace/webpushr/batches/${created.batch.id}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmed: true,
            ...(preflight.connectionFingerprint
              ? { connectionFingerprint: preflight.connectionFingerprint }
              : {}),
          }),
        },
      );
      const confirmed = (await confirmRes.json().catch(() => null)) as
        | (BatchDetailResponse & { error?: string })
        | null;
      if (!confirmRes.ok || !confirmed?.batch) {
        setError(confirmed?.error ?? "Could not confirm scheduling batch.");
        return;
      }

      onOpenChange(false);
      onBatchConfirmed(confirmed);
    } catch {
      setError("Network error while confirming scheduling batch.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRunSimulation() {
    if (campaigns.length === 0 || simRunning) return;
    setSimRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/workspace/webpushr/batches/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: simMode,
          ...(simMode === "historical_simulation" && historicalClockPreview
            ? { simulatedNowIso: historicalClockPreview.iso }
            : {}),
          scenario: simScenario,
          speed: simSpeed,
          campaigns: campaigns.map((c) => ({
            id: c.id,
            campaignName: c.campaignName,
            notificationTitle: c.notificationTitle,
            notificationMessage: c.notificationMessage,
            targetUrl: c.targetUrl,
            plannedAt: c.plannedAt,
            timezone: c.timezone,
            audience: c.audience,
            status: c.status,
            providerCampaignId: c.providerCampaignId,
            imageAssetId: c.imageAssetId ?? null,
            imageFileName: c.imageAsset?.fileName ?? null,
            sourceProvenance: c.sourceProvenance ?? null,
            sourceApprovalStatus: c.sourceApprovalStatus ?? null,
            sourceApprovalRaw: c.sourceApprovalRaw ?? null,
            sourceApprovedFingerprint: c.sourceApprovedFingerprint ?? null,
            reviewedContentFingerprint: c.reviewedContentFingerprint ?? null,
            originalTitle: c.originalTitle ?? null,
            originalMessage: c.originalMessage ?? null,
            originalTargetUrl: c.originalTargetUrl ?? null,
            originalImageAssetId: c.originalImageAssetId ?? null,
            reviewStatus: c.reviewStatus ?? null,
            imageReviewStatus: c.imageReviewStatus ?? null,
            revision: c.revision,
          })),
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | (BatchDetailResponse & { error?: string })
        | null;
      if (!res.ok || !body?.batch) {
        setError(body?.error ?? "Could not run offline simulation.");
        return;
      }
      onOpenChange(false);
      onSimulationResult(body);
    } catch {
      setError("Could not run offline simulation.");
    } finally {
      setSimRunning(false);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className={cn(
            "flex flex-col gap-0 overflow-hidden p-0 transition-all",
            maximized
              ? "h-[98vh] w-[99vw] max-w-[99vw]"
              : "max-h-[94vh] w-[96vw] max-w-6xl",
          )}
        >
          {/* Sticky Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-surface px-4 py-3">
            <div className="min-w-0">
              <DialogTitle className="text-subsection font-semibold text-foreground">
                {step === "preflight"
                  ? "Review Campaign Schedule"
                  : "Confirm Bulk Scheduling"}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                Scope: {scopeLabel} ({campaigns.length} draft{campaigns.length === 1 ? "" : "s"}) · {period} · {defaultTimezone}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <IconButton
                label={maximized ? "Restore dialog size" : "Maximize dialog"}
                onClick={() => setMaximized((v) => !v)}
              >
                {maximized ? (
                  <Minimize2 className="size-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="size-4" aria-hidden="true" />
                )}
              </IconButton>
              <IconButton label="Close dialog" onClick={() => onOpenChange(false)}>
                <X className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-3.5" data-lenis-prevent="true">
            {!liveFlagsEnabled ? (
              <SectionMessage tone="warning">
                Live scheduling is disabled. You can review campaigns or run a simulation.
              </SectionMessage>
            ) : null}

            {error ? <SectionMessage tone="danger">{error}</SectionMessage> : null}

            {step === "preflight" ? (
              loading ? (
                <div className="space-y-2 py-4" role="status">
                  <span className="sr-only">Running scheduling preflight…</span>
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : !preflight || preflight.items.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No draft campaigns found in the current scope.
                </p>
              ) : (
                <>
                  {/* Compact Target Metadata + Summary Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-muted/30 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className="font-semibold text-foreground">
                        {preflight.websiteName ?? websiteName ?? "Website not connected"}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {websiteDomain ?? "—"}
                      </span>
                      <Badge variant="info">All Subscribers</Badge>
                    </div>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      Est. duration ~{formatDurationCompact(estimatedMs)} · {dateRangeLabel}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {[
                      { label: "Selected", value: preflight.summary.uniqueCampaigns, key: "all" as const },
                      { label: "Eligible", value: preflight.summary.eligible, key: "eligible" as const },
                      { label: "Needs Review", value: preflight.summary.needsReview, key: "needs_review" as const },
                      { label: "Blocked", value: preflight.summary.blocked, key: "blocked" as const },
                      { label: "Duplicate", value: preflight.summary.duplicate, key: "duplicate" as const },
                    ].map((stat) => (
                      <button
                        key={stat.label}
                        type="button"
                        onClick={() => setFilter(stat.key)}
                        className={cn(
                          "flex items-baseline justify-between rounded-panel border px-3 py-2 text-left transition-colors",
                          filter === stat.key
                            ? "border-primary bg-primary/5"
                            : "border-border bg-card hover:bg-muted/40",
                        )}
                      >
                        <dt className="text-xs text-muted-foreground">{stat.label}</dt>
                        <dd className="text-sm font-semibold text-foreground tabular-nums">
                          {stat.value}
                        </dd>
                      </button>
                    ))}
                  </dl>

                  {/* Compact Table Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <SearchInput
                        aria-label="Search preflight campaigns"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search campaigns…"
                        className="w-52"
                      />
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          setIncludedIds(
                            new Set(
                              preflight.items.filter((i) => i.eligible).map((i) => i.campaignId),
                            ),
                          )
                        }
                      >
                        Select Eligible
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setIncludedIds(new Set())}
                      >
                        Clear
                      </Button>
                    </div>
                    {onOpenBulkEdit ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          onOpenChange(false);
                          onOpenBulkEdit([...campaigns]);
                        }}
                      >
                        <Table2 className="size-3.5" aria-hidden="true" />
                        <span>Open Bulk Edit</span>
                      </Button>
                    ) : null}
                  </div>

                  {/* Preflight Table */}
                  <div className="overflow-hidden rounded-panel border border-border">
                    <TableViewport label="Preflight campaigns">
                      <table className="w-full min-w-[860px] border-collapse text-left">
                        <caption className="sr-only">Bulk scheduling preflight table</caption>
                        <thead className="sticky top-0 z-10 border-b border-border bg-surface">
                          <tr>
                            <th scope="col" className="w-9 px-3 py-2" />
                            <th scope="col" className="w-10 px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              No.
                            </th>
                            <th scope="col" className="w-16 px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Image
                            </th>
                            <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Campaign
                            </th>
                            <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Delivery Date
                            </th>
                            <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Time
                            </th>
                            <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Approval
                            </th>
                            <th scope="col" className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Validation
                            </th>
                            <th scope="col" className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Preview
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                          {filteredItems.map((item, idx) => {
                            const c = byId.get(item.campaignId);
                            const parts = utcIsoToLocalParts(item.plannedAt, item.timezone);
                            const firstIssue = item.eligibility.issues.find(
                              (i) => i.severity === "blocked",
                            );
                            const badgeMeta = APPROVAL_BADGE_META[item.eligibility.approvalBadge];
                            return (
                              <tr key={item.campaignId} className="hover:bg-muted/30">
                                <td className="px-3 py-2">
                                  <input
                                    type="checkbox"
                                    aria-label={`Include ${item.campaignName}`}
                                    disabled={!item.eligible}
                                    checked={item.eligible && includedIds.has(item.campaignId)}
                                    onChange={(e) => {
                                      setIncludedIds((prev) => {
                                        const next = new Set(prev);
                                        if (e.target.checked) next.add(item.campaignId);
                                        else next.delete(item.campaignId);
                                        return next;
                                      });
                                    }}
                                    className="size-3.5 accent-primary disabled:opacity-40"
                                  />
                                </td>
                                <td className="px-2 py-2 text-xs text-muted-foreground tabular-nums">
                                  {idx + 1}
                                </td>
                                <td className="px-2 py-2">
                                  {c?.imageAsset ? (
                                    <div className="h-8 w-12 overflow-hidden rounded-compact border border-border bg-muted/40">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={c.imageAsset.previewUrl}
                                        alt={c.imageAsset.fileName}
                                        className="size-full object-cover"
                                      />
                                    </div>
                                  ) : (
                                    <span
                                      title={
                                        c?.imageAssetId
                                          ? "Asset unavailable"
                                          : c?.imageReviewStatus === "needs_review" ||
                                              c?.imageReviewStatus === "ambiguous" ||
                                              c?.imageReviewStatus === "unmatched"
                                            ? "Image awaiting confirmation"
                                            : "No image assigned"
                                      }
                                      className="flex h-8 w-12 items-center justify-center rounded-compact border border-dashed border-border text-muted-foreground/60"
                                    >
                                      <ImageIcon className="size-3.5" aria-hidden="true" />
                                    </span>
                                  )}
                                </td>
                                <td className="max-w-[200px] px-3 py-2">
                                  <div className="truncate text-xs font-medium text-foreground">
                                    {item.campaignName}
                                  </div>
                                  {!c?.notificationTitle?.trim() ||
                                  c.notificationTitle.trim() !== item.campaignName.trim() ? (
                                    <div className="truncate text-[11px] text-muted-foreground">
                                      {c?.notificationTitle || "No notification title"}
                                    </div>
                                  ) : null}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">
                                  {formatPlannedDateLabel(parts.date)}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums">
                                  {parts.time} {timezoneShortLabel(item.timezone)}
                                </td>
                                <td className="px-3 py-2">
                                  {c ? (
                                    <CampaignApprovalBadge campaign={c} />
                                  ) : (
                                    <Badge variant={badgeMeta.variant}>{badgeMeta.label}</Badge>
                                  )}
                                </td>
                                <td className="max-w-[220px] px-3 py-2 text-[11px]">
                                  {item.eligible ? (
                                    <Badge variant="success">Ready to Schedule</Badge>
                                  ) : (
                                    <span className="line-clamp-2 text-status-danger-foreground">
                                      {firstIssue?.message ?? "Ineligible"}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {c ? (
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      onClick={() => setPreviewCampaign(c)}
                                    >
                                      <Eye className="size-3.5" aria-hidden="true" />
                                    </Button>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </TableViewport>
                  </div>

                  {/* Offline Simulation Controls (Local / Test Environments) */}
                  {local ? (
                    <div className="space-y-2 rounded-panel border border-status-info-border bg-status-info-surface/40 px-3 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-medium text-status-info-foreground">
                          <FlaskConical className="size-4 shrink-0" aria-hidden="true" />
                          <span>SIMULATION — No notifications will be sent.</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <NativeSelect
                            aria-label="Simulation mode"
                            value={simMode}
                            onChange={(e) => setSimMode(e.target.value as SimulationMode)}
                            className="h-8 w-48 text-xs"
                          >
                            <option value="actual_schedule">Validate Actual Schedule</option>
                            <option value="historical_simulation">Historical Simulation</option>
                          </NativeSelect>
                          <NativeSelect
                            aria-label="Simulation scenario"
                            value={simScenario}
                            onChange={(e) => setSimScenario(e.target.value as SimScenario)}
                            className="h-8 w-44 text-xs"
                          >
                            <option value="all_success">All successful</option>
                            <option value="partial_failure">Partial failure</option>
                            <option value="timeout">Provider timeout</option>
                            <option value="invalid_campaign">Invalid campaign</option>
                            <option value="connection_interruption">Connection interruption</option>
                            <option value="rate_limited">Rate limited</option>
                          </NativeSelect>
                          <NativeSelect
                            aria-label="Simulation speed"
                            value={simSpeed}
                            onChange={(e) =>
                              setSimSpeed(e.target.value as "instant" | "fast" | "realistic")
                            }
                            className="h-8 w-28 text-xs"
                          >
                            <option value="instant">Instant</option>
                            <option value="fast">Fast</option>
                            <option value="realistic">Realistic</option>
                          </NativeSelect>
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={simRunning || campaigns.length === 0}
                            onClick={() => void handleRunSimulation()}
                          >
                            {simRunning ? "Simulating…" : "Run Simulation"}
                          </Button>
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {simMode === "historical_simulation" && historicalClockPreview
                          ? `Historical simulation · Simulated date: ${historicalClockPreview.label} (original campaign dates & approval rules preserved)`
                          : "Actual schedule validation · Uses current time; past schedules and unapproved drafts are blocked."}
                      </p>
                    </div>
                  ) : null}
                </>
              )
            ) : (
              /* Step 2: Final Confirmation */
              <div className="space-y-4 py-2 text-xs">
                <div className="rounded-panel border border-border bg-muted/35 p-4">
                  <p className="text-sm font-semibold text-foreground">
                    {selectedEligibleItems.length} campaign
                    {selectedEligibleItems.length === 1 ? "" : "s"} will be scheduled for{" "}
                    {preflight?.websiteName ?? websiteName ?? "your Webpushr website"} between{" "}
                    {dateRangeLabel}.
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    Website domain:{" "}
                    <span className="font-mono text-foreground">{websiteDomain ?? "—"}</span> ·
                    Audience: <strong className="text-foreground">All Subscribers</strong>
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-3 rounded-panel border border-border bg-card p-3 sm:grid-cols-4">
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Eligible Included</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                      {selectedEligibleItems.length}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Excluded / Blocked</dt>
                    <dd className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                      {excludedCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Timezone</dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground">
                      {defaultTimezone}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Est. Duration</dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground tabular-nums">
                      ~{formatDurationCompact(estimatedMs)}
                    </dd>
                  </div>
                </dl>

                {excludedCount > 0 ? (
                  <p className="flex items-center gap-1.5 text-xs text-status-warning-foreground">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {excludedCount} campaign{excludedCount === 1 ? "" : "s"} will be excluded from this batch.
                    </span>
                  </p>
                ) : null}

                <label className="flex cursor-pointer items-start gap-2 rounded-panel border border-border bg-muted/25 p-3">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    disabled={submitting}
                    onChange={(e) => setAcknowledged(e.target.checked)}
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span className="font-medium text-foreground">
                    I have reviewed the website, audience, campaign content, and delivery dates.
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <DialogFooter className="shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
            <div className="text-[11px] text-muted-foreground">
              {selectedEligibleItems.length} eligible included
              {excludedCount > 0 ? ` · ${excludedCount} excluded` : ""}
            </div>
            <div className="flex items-center gap-2">
              {step === "confirm" ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={() => setStep("preflight")}
                >
                  <ArrowLeft className="size-3.5" aria-hidden="true" />
                  <span>Back</span>
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
              )}

              {step === "preflight" ? (
                <Button
                  size="sm"
                  disabled={loading || selectedEligibleItems.length === 0}
                  onClick={() => setStep("confirm")}
                >
                  Continue to Confirm
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={
                    !acknowledged ||
                    !liveFlagsEnabled ||
                    selectedEligibleItems.length === 0 ||
                    submitting ||
                    !preflight?.connectionConsistent
                  }
                  onClick={() => void handleConfirmBulkSchedule()}
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>
                    {submitting
                      ? "Creating Batch…"
                      : `Schedule ${selectedEligibleItems.length} Campaign${selectedEligibleItems.length === 1 ? "" : "s"}`}
                  </span>
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <NotificationPreviewDialog
        open={previewCampaign !== null}
        onOpenChange={(next) => {
          if (!next) setPreviewCampaign(null);
        }}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
        title={previewCampaign?.notificationTitle ?? ""}
        message={previewCampaign?.notificationMessage ?? ""}
        image={
          previewCampaign?.imageAsset
            ? savedAssetToPreviewTarget(previewCampaign.imageAsset)
            : null
        }
      />
    </>
  );
}
