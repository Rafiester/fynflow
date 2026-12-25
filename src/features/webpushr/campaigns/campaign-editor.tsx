"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Copy, Eye, Send, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  SheetContent,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/controls";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  WEBPUSHR_COMMON_TIMEZONES,
} from "@/features/webpushr/model";
import { cn } from "@/lib/utils/cn";
import {
  localDateTimeToUtcIso,
  resolveDefaultPlannedDate,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import type { ProcessedCampaignImage } from "../images/image-model";
import { disposeProcessedCampaignImage } from "../images/image-processing";
import { CampaignImageField } from "./campaign-image-field";
import {
  CampaignImagePreviewDialog,
  processedImageToPreviewTarget,
  savedAssetToPreviewTarget,
} from "./campaign-image-preview";
import { CampaignApprovalBadge } from "./approval-badge";
import { CampaignStatusBadge } from "./campaign-status-badge";
import { evaluateCampaignEligibility } from "./eligibility";
import { NotificationPreviewDialog } from "./notification-preview";
import { ReviewChangesDialog } from "./review-changes-dialog";
import { ScheduleConfirmationDialog } from "./schedule-confirmation-dialog";
import type { SchedulingReadinessResponse } from "./scheduling-model";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  CAMPAIGN_MESSAGE_MAX,
  CAMPAIGN_NAME_MAX,
  CAMPAIGN_TITLE_MAX,
  CAMPAIGN_URL_MAX,
  campaignDraftFieldsSchema,
  type CampaignDraftFields,
  type CampaignImageAssetSummary,
  type PushCampaign,
} from "./model";

async function uploadOptimizedWebpAsset(file: File): Promise<CampaignImageAssetSummary> {
  const form = new FormData();
  form.append("file", file, file.name);
  const response = await fetch("/api/workspace/webpushr/assets", {
    method: "POST",
    body: form,
  });
  const body = (await response.json().catch(() => null)) as
    | { asset?: CampaignImageAssetSummary; error?: string }
    | null;
  if (!response.ok || !body?.asset) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not upload campaign image. Please try again.",
    );
  }
  return body.asset;
}

export interface CampaignEditorState {
  mode: "create" | "edit" | "view";
  campaign?: PushCampaign;
  prefillDate?: string;
  reviewOnOpen?: boolean;
}

export function CampaignEditor({
  state,
  defaultTimezone,
  defaultDeliveryTime,
  websiteName,
  websiteDomain,
  canEdit,
  busy,
  onClose,
  onSaveCreate,
  onSaveUpdate,
  onDuplicate,
  onDelete,
  onScheduleCompleted,
  connectionId,
  environment,
  onResumeDraft,
}: {
  state: CampaignEditorState | null;
  defaultTimezone: string;
  defaultDeliveryTime: string;
  websiteName?: string | null;
  websiteDomain?: string | null;
  canEdit: boolean;
  busy: boolean;
  onClose: () => void;
  onSaveCreate: (draft: CampaignDraftFields) => Promise<PushCampaign | null>;
  onSaveUpdate: (
    id: string,
    revision: string,
    draft: CampaignDraftFields,
  ) => Promise<PushCampaign | null>;
  onDuplicate: (campaign: PushCampaign) => Promise<void>;
  onDelete: (campaign: PushCampaign) => void;
  connectionId?: string | null;
  environment?: "production" | "staging" | "development";
  onResumeDraft: (campaign: PushCampaign, review: boolean) => void;
  onScheduleCompleted?: () => void;
}) {
  const open = state !== null;
  const existing = state?.campaign;
  const isDraft = !existing || existing.status === "draft";
  const isReadOnly = state?.mode === "view" || !canEdit || !isDraft;

  // CampaignScheduler keys each editing session by mode and saved revision.
  const [initialTime] = useState(() => existing
    ? utcIsoToLocalParts(existing.plannedAt, existing.timezone)
    : {
        date: state?.prefillDate ?? resolveDefaultPlannedDate({
          viewedPeriod: "", defaultDeliveryTime, timeZone: defaultTimezone,
        }),
        time: defaultDeliveryTime,
      });
  const [campaignName, setCampaignName] = useState(existing?.campaignName ?? "");
  const [nameManuallyEdited, setNameManuallyEdited] = useState(!!existing);
  const [notificationTitle, setNotificationTitle] = useState(existing?.notificationTitle ?? "");
  const [notificationMessage, setNotificationMessage] = useState(existing?.notificationMessage ?? "");
  const [targetUrl, setTargetUrl] = useState(existing?.targetUrl ?? "");
  const [plannedDate, setPlannedDate] = useState(initialTime.date);
  const [plannedTime, setPlannedTime] = useState(initialTime.time);
  const [timezone, setTimezone] = useState(existing?.timezone ?? defaultTimezone);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [campaignImage, setCampaignImage] = useState<ProcessedCampaignImage | null>(null);
  const savedAsset = existing?.imageAsset ?? null;
  const [removedSavedAsset, setRemovedSavedAsset] = useState(false);
  const [imageProcessing, setImageProcessing] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);
  const [notificationPreviewOpen, setNotificationPreviewOpen] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<"test" | "now" | "schedule">("schedule");
  const [deliveryResult, setDeliveryResult] = useState<{ accepted: boolean; message: string } | null>(null);
  const submittingRef = useRef(false);
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [schedulePreparing, setSchedulePreparing] = useState(false);
  const [scheduleSubmitting, setScheduleSubmitting] = useState(false);
  const [scheduleCampaign, setScheduleCampaign] = useState<PushCampaign | null>(null);
  const [scheduleReadiness, setScheduleReadiness] = useState<SchedulingReadinessResponse | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleOpId, setScheduleOpId] = useState<string>("");
  const [reconcileProviderId, setReconcileProviderId] = useState("");
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(!!state?.reviewOnOpen);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [imageConfirmBusy, setImageConfirmBusy] = useState(false);
  const [imageConfirmError, setImageConfirmError] = useState<string | null>(null);
  const [nowMs] = useState(() => Date.now());
  const campaignImageRef = useRef<ProcessedCampaignImage | null>(null);
  const uploadedAssetRef = useRef<{ source: ProcessedCampaignImage; asset: CampaignImageAssetSummary } | null>(null);

  useEffect(() => {
    campaignImageRef.current = campaignImage;
  }, [campaignImage]);

  useEffect(() => {
    return () => {
      disposeProcessedCampaignImage(campaignImageRef.current);
      campaignImageRef.current = null;
    };
  }, []);

  const snapshot = useMemo(
    () =>
      JSON.stringify({
        campaignName,
        notificationTitle,
        notificationMessage,
        targetUrl,
        plannedDate,
        plannedTime,
        timezone,
      }),
    [
      campaignName,
      notificationTitle,
      notificationMessage,
      targetUrl,
      plannedDate,
      plannedTime,
      timezone,
    ],
  );

  const [initialSnapshot] = useState(snapshot);

  const dirty =
    !isReadOnly &&
    ((initialSnapshot !== "" && snapshot !== initialSnapshot) ||
      campaignImage !== null ||
      removedSavedAsset);

  const previewTarget = useMemo(() => {
    if (campaignImage) return processedImageToPreviewTarget(campaignImage);
    if (savedAsset && !removedSavedAsset) return savedAssetToPreviewTarget(savedAsset);
    return null;
  }, [campaignImage, savedAsset, removedSavedAsset]);

  const validation = useMemo(
    () =>
      campaignDraftFieldsSchema.safeParse({
        campaignName,
        notificationTitle: notificationTitle || null,
        notificationMessage: notificationMessage || null,
        targetUrl: targetUrl || null,
        plannedDate,
        plannedTime,
        timezone,
        audience: DEFAULT_WEBPUSHR_AUDIENCE,
      }),
    [campaignName, notificationTitle, notificationMessage, targetUrl, plannedDate, plannedTime, timezone],
  );

  const fieldError = (field: keyof CampaignDraftFields): string | null => {
    if (isReadOnly || validation.success) return null;
    if (!submitted && !touched[field]) return null;
    return validation.error.issues.find((i) => i.path[0] === field)?.message ?? null;
  };

  const isPastPlannedDate = useMemo(() => {
    if (!isDraft || isReadOnly || !plannedDate || !plannedTime) return false;
    try {
      const plannedMs = Date.parse(localDateTimeToUtcIso(plannedDate, plannedTime, timezone));
      return Number.isFinite(plannedMs) && plannedMs < nowMs;
    } catch {
      return false;
    }
  }, [isDraft, isReadOnly, plannedDate, plannedTime, timezone, nowMs]);

  const timezoneOptions = WEBPUSHR_COMMON_TIMEZONES.some((t) => t.value === timezone)
    ? WEBPUSHR_COMMON_TIMEZONES
    : [{ value: timezone, label: timezone }, ...WEBPUSHR_COMMON_TIMEZONES];

  const markTouched = (field: keyof CampaignDraftFields) => {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  };

  const isSaving =
    busy ||
    uploadingImage ||
    schedulePreparing ||
    scheduleSubmitting ||
    reconcileBusy ||
    reviewBusy ||
    imageConfirmBusy;

  const existingEligibility = useMemo(
    () =>
      existing
        ? evaluateCampaignEligibility(existing, {
            requireFingerprintMatch: false,
            nowMs,
          })
        : null,
    [existing, nowMs],
  );

  async function handleConfirmReview(payload: { reason?: string; confirmImage?: boolean }) {
    if (!existing || reviewBusy) return;
    setReviewBusy(true);
    setReviewError(null);
    try {
      const res = await fetch("/api/workspace/webpushr/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm_review",
          id: existing.id,
          revision: existing.revision,
          confirmed: true,
          ...(payload.reason ? { reason: payload.reason } : {}),
          ...(payload.confirmImage !== undefined ? { confirmImage: payload.confirmImage } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setReviewError(body?.error ?? "Could not confirm content review.");
        return;
      }
      setReviewDialogOpen(false);
      onScheduleCompleted?.();
      onClose();
    } catch {
      setReviewError("Could not confirm content review.");
    } finally {
      setReviewBusy(false);
    }
  }

  async function handleConfirmImage(resolution: "confirm_current" | "confirm_no_image") {
    if (!existing || imageConfirmBusy) return;
    setImageConfirmBusy(true);
    setImageConfirmError(null);
    try {
      const res = await fetch("/api/workspace/webpushr/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm_image",
          id: existing.id,
          revision: existing.revision,
          resolution,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setImageConfirmError(body?.error ?? "Could not update image confirmation status.");
        return;
      }
      onScheduleCompleted?.();
      onClose();
    } catch {
      setImageConfirmError("Could not update image confirmation status.");
    } finally {
      setImageConfirmBusy(false);
    }
  }

  function attemptClose() {
    if (isSaving || imageProcessing) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function saveDraftNow(): Promise<PushCampaign | null> {
    setSubmitted(true);
    setUploadError(null);
    if (!validation.success) return null;

    let imageAssetId: string | null | undefined = undefined;
    if (campaignImage) {
      setUploadingImage(true);
      try {
        const cached =
          uploadedAssetRef.current?.source === campaignImage
            ? uploadedAssetRef.current.asset
            : null;
        const uploaded = cached ?? (await uploadOptimizedWebpAsset(campaignImage.file));
        uploadedAssetRef.current = { source: campaignImage, asset: uploaded };
        imageAssetId = uploaded.id;
      } catch (err) {
        setUploadError(
          err instanceof Error
            ? err.message
            : "Could not upload campaign image. Please try again.",
        );
        return null;
      } finally {
        setUploadingImage(false);
      }
    } else if (removedSavedAsset) {
      imageAssetId = null;
    }

    const payload: CampaignDraftFields =
      imageAssetId !== undefined
        ? { ...validation.data, imageAssetId }
        : validation.data;

    return state?.mode === "edit" && existing
      ? onSaveUpdate(existing.id, existing.revision, payload)
      : onSaveCreate(payload);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isReadOnly || isSaving || imageProcessing) return;
    const saved = await saveDraftNow();
    if (saved) {
      onClose();
    }
  }

  async function handleStartSchedule(mode: typeof deliveryMode = "schedule") {
    if (mode !== "schedule" && (!existing || dirty)) {
      setScheduleError("Save your draft before sending a test or sending now.");
      return;
    }
    setDeliveryMode(mode);
    setDeliveryResult(null);
    if (isReadOnly || isSaving || imageProcessing) return;
    setScheduleError(null);
    setSchedulePreparing(true);
    try {
      let target = existing ?? null;
      if (!target || dirty) {
        const saved = await saveDraftNow();
        if (!saved) return;
        target = saved;
      }
      const res = await fetch(
        `/api/workspace/webpushr/campaigns/${target.id}/schedule`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => null)) as
        | (SchedulingReadinessResponse & { error?: string })
        | null;
      if (!res.ok || !body) {
        setScheduleError(
          typeof body?.error === "string"
            ? body.error
            : "Could not validate campaign for scheduling.",
        );
        return;
      }
      if (mode !== "schedule" && body.connectionId &&
          (body.connectionId !== target.connectionId || body.connectionId !== connectionId)) {
        setScheduleError("Select the website that owns this draft before sending.");
        return;
      }
      setScheduleCampaign(target);
      setScheduleReadiness(body.connectionId || body.deliveryEnabled ? body : {
        ...body, websiteName: websiteName ?? body.websiteName,
        websiteDomain: websiteDomain ?? body.websiteDomain, environment: environment ?? null,
      });
      setScheduleOpId(crypto.randomUUID());
      setScheduleDialogOpen(true);
    } catch {
      setScheduleError("Could not validate campaign for scheduling.");
    } finally {
      setSchedulePreparing(false);
    }
  }

  async function handleConfirmSchedule(sid: string) {
    if (!scheduleCampaign || !scheduleReadiness || submittingRef.current || deliveryResult) return;
    submittingRef.current = true;
    setScheduleSubmitting(true);
    setScheduleError(null);
    try {
      const res = await fetch(
        `/api/workspace/webpushr/campaigns/${scheduleCampaign.id}/schedule`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: deliveryMode === "schedule" ? "schedule" : deliveryMode === "now" ? "send_now" : "send_test",
            ...(deliveryMode === "schedule" ? {} : {
              connectionId, environment: scheduleReadiness.environment,
              ...(deliveryMode === "test" ? { subscriberId: sid } : { audience: "all_subscribers" }),
            }),
            expectedRevision: scheduleCampaign.revision,
            operationId: scheduleOpId,
            confirmed: true,
            ...(scheduleReadiness.connectionFingerprint
              ? { connectionFingerprint: scheduleReadiness.connectionFingerprint }
              : {}),
          }),
        },
      );
      const body = (await res.json().catch(() => null)) as {
        outcome?: string;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok && res.status < 500 && body) {
        setScheduleError(body.message ?? body.error ?? "Check the draft before continuing.");
        return;
      }
      const accepted = res.ok && body?.outcome === "accepted";
      setDeliveryResult({
        accepted,
        message: accepted ? body.message ?? "Webpushr accepted the request."
          : "Delivery is uncertain or already submitted. Check Webpushr before sending again.",
      });
      onScheduleCompleted?.();
    } catch {
      setDeliveryResult({ accepted: false, message: "Delivery is uncertain. Check Webpushr before sending again." });
      onScheduleCompleted?.();
    } finally {
      submittingRef.current = false;
      setScheduleSubmitting(false);
    }
  }

  async function handleReconcile(resolution: "confirm_scheduled" | "confirm_not_created") {
    if (!existing || reconcileBusy) return;
    setReconcileBusy(true);
    setReconcileError(null);
    try {
      const res = await fetch(
        `/api/workspace/webpushr/campaigns/${existing.id}/schedule`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "reconcile_unknown",
            resolution,
            ...(resolution === "confirm_scheduled"
              ? { providerCampaignId: reconcileProviderId.trim() }
              : {}),
          }),
        },
      );
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setReconcileError(body?.error ?? "Could not reconcile campaign status.");
        return;
      }
      onScheduleCompleted?.();
      onClose();
    } catch {
      setReconcileError("Could not reconcile campaign status.");
    } finally {
      setReconcileBusy(false);
    }
  }

  const nameError = fieldError("campaignName");
  const titleError = fieldError("notificationTitle");
  const messageError = fieldError("notificationMessage");
  const urlError = fieldError("targetUrl");
  const dateError = fieldError("plannedDate");
  const timeError = fieldError("plannedTime");

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) attemptClose();
        }}
      >
        <SheetContent className="flex flex-col p-0">
          {/* Sticky Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <DialogTitle className="truncate text-subsection font-semibold text-foreground">
                  {state?.mode === "create"
                    ? "New Campaign Draft"
                    : state?.mode === "view"
                      ? existing?.campaignName ?? "Campaign Details"
                      : "Edit Campaign Draft"}
                </DialogTitle>
                {existing ? <CampaignStatusBadge status={existing.status} /> : null}
                {existing && existing.status === "draft" ? (
                  <CampaignApprovalBadge campaign={existing} />
                ) : null}
              </div>
              <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
                {isReadOnly
                  ? "Read-only campaign overview."
                  : "Incomplete drafts can be saved and updated later."}
              </DialogDescription>
            </div>
            <IconButton label="Close drawer" onClick={attemptClose}>
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>

          {/* Scrollable Body */}
          <form
            id="webpushr-campaign-editor-form"
            onSubmit={handleSubmit}
            noValidate
            className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4"
            data-lenis-prevent="true"
          >
            {/* Section 1: Campaign Details */}
            <div className="space-y-3.5">
              <h3 className="text-subsection font-semibold text-foreground">
                Campaign Details
              </h3>

              <div className="space-y-1">
                <label htmlFor="camp-name" className="block text-xs font-medium text-foreground">
                  Campaign Name <span className="text-status-danger-foreground">*</span>
                </label>
                <Input
                  id="camp-name"
                  value={campaignName}
                  maxLength={CAMPAIGN_NAME_MAX}
                  disabled={isReadOnly || busy}
                  aria-invalid={Boolean(nameError)}
                  placeholder="Internal campaign name"
                  onBlur={() => markTouched("campaignName")}
                  onChange={(e) => {
                    setNameManuallyEdited(true);
                    setCampaignName(e.target.value);
                  }}
                />
                {nameError ? (
                  <p role="alert" className="text-xs text-status-danger-foreground">
                    {nameError}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="camp-title" className="text-xs font-medium text-foreground">
                    Notification Title
                  </label>
                  <span
                    className={cn(
                      "text-support tabular-nums",
                      notificationTitle.length >= CAMPAIGN_TITLE_MAX
                        ? "text-status-warning-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {notificationTitle.length}/{CAMPAIGN_TITLE_MAX}
                  </span>
                </div>
                <Input
                  id="camp-title"
                  value={notificationTitle}
                  maxLength={CAMPAIGN_TITLE_MAX}
                  disabled={isReadOnly || busy}
                  aria-invalid={Boolean(titleError)}
                  placeholder="Optional for draft"
                  onBlur={() => markTouched("notificationTitle")}
                  onChange={(e) => {
                    const next = e.target.value;
                    setNotificationTitle(next);
                    if (!nameManuallyEdited && state?.mode === "create") {
                      setCampaignName(next);
                    }
                  }}
                />
                {titleError ? (
                  <p role="alert" className="text-xs text-status-danger-foreground">
                    {titleError}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="camp-message" className="text-xs font-medium text-foreground">
                    Notification Message
                  </label>
                  <span
                    className={cn(
                      "text-support tabular-nums",
                      notificationMessage.length >= CAMPAIGN_MESSAGE_MAX
                        ? "text-status-warning-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {notificationMessage.length}/{CAMPAIGN_MESSAGE_MAX}
                  </span>
                </div>
                <Textarea
                  id="camp-message"
                  value={notificationMessage}
                  maxLength={CAMPAIGN_MESSAGE_MAX}
                  disabled={isReadOnly || busy}
                  aria-invalid={Boolean(messageError)}
                  rows={4}
                  placeholder="Optional for draft"
                  onBlur={() => markTouched("notificationMessage")}
                  onChange={(e) => setNotificationMessage(e.target.value)}
                />
                {messageError ? (
                  <p role="alert" className="text-xs text-status-danger-foreground">
                    {messageError}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="camp-url" className="text-xs font-medium text-foreground">
                    Destination URL
                  </label>
                  <span className="text-support text-muted-foreground tabular-nums">
                    {targetUrl.length}/{CAMPAIGN_URL_MAX}
                  </span>
                </div>
                <Input
                  id="camp-url"
                  type="url"
                  value={targetUrl}
                  maxLength={CAMPAIGN_URL_MAX}
                  disabled={isReadOnly || busy}
                  aria-invalid={Boolean(urlError)}
                  placeholder="https://example.com/promo"
                  onBlur={() => markTouched("targetUrl")}
                  onChange={(e) => setTargetUrl(e.target.value)}
                />
                {urlError ? (
                  <p role="alert" className="text-xs text-status-danger-foreground">
                    {urlError}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="border-t border-border" />

            {/* Section 2: Campaign Image */}
            <CampaignImageField
              value={campaignImage}
              savedAsset={removedSavedAsset ? null : savedAsset}
              disabled={isReadOnly || isSaving}
              processing={imageProcessing || uploadingImage}
              onChange={(next) => {
                setUploadError(null);
                uploadedAssetRef.current = null;
                campaignImageRef.current = next;
                setCampaignImage(next);
                if (next) setRemovedSavedAsset(false);
              }}
              onRemoveSaved={() => {
                setUploadError(null);
                setRemovedSavedAsset(true);
              }}
              onProcessingChange={setImageProcessing}
              onOpenPreview={() => setImagePreviewOpen(true)}
            />
            {uploadError ? (
              <p role="alert" className="-mt-3 text-xs text-status-danger-foreground">
                {uploadError}
              </p>
            ) : null}

            <div className="border-t border-border" />

            {/* Section 3: Delivery Settings */}
            <div className="space-y-3.5">
              <h3 className="text-subsection font-semibold text-foreground">
                Delivery Settings
              </h3>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="camp-date" className="block text-xs font-medium text-foreground">
                    Planned Date <span className="text-status-danger-foreground">*</span>
                  </label>
                  <Input
                    id="camp-date"
                    type="date"
                    value={plannedDate}
                    disabled={isReadOnly || busy}
                    aria-invalid={Boolean(dateError)}
                    className="tabular-nums"
                    onBlur={() => markTouched("plannedDate")}
                    onChange={(e) => setPlannedDate(e.target.value)}
                  />
                  {dateError ? (
                    <p role="alert" className="text-xs text-status-danger-foreground">
                      {dateError}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <label htmlFor="camp-time" className="block text-xs font-medium text-foreground">
                    Planned Time <span className="text-status-danger-foreground">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="camp-time"
                      type="time"
                      step={60}
                      value={plannedTime}
                      disabled={isReadOnly || busy}
                      aria-invalid={Boolean(timeError)}
                      className="min-w-0 flex-1 tabular-nums"
                      onBlur={() => markTouched("plannedTime")}
                      onChange={(e) => setPlannedTime(e.target.value)}
                    />
                    <Badge variant="neutral" className="shrink-0">
                      {timezoneShortLabel(timezone)}
                    </Badge>
                  </div>
                  {timeError ? (
                    <p role="alert" className="text-xs text-status-danger-foreground">
                      {timeError}
                    </p>
                  ) : null}
                </div>
              </div>

              {isPastPlannedDate ? (
                <p
                  role="status"
                  className="flex items-center gap-1.5 text-xs text-status-warning-foreground"
                >
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>Planned date and time are in the past. You can still save as a draft.</span>
                </p>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="camp-tz" className="block text-xs font-medium text-foreground">
                    Timezone
                  </label>
                  <NativeSelect
                    id="camp-tz"
                    value={timezone}
                    disabled={isReadOnly || busy}
                    onChange={(e) => setTimezone(e.target.value)}
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>

                <div className="space-y-1">
                  <label htmlFor="camp-audience" className="block text-xs font-medium text-foreground">
                    Audience
                  </label>
                  <NativeSelect id="camp-audience" value={DEFAULT_WEBPUSHR_AUDIENCE} disabled>
                    <option value={DEFAULT_WEBPUSHR_AUDIENCE}>All Subscribers</option>
                  </NativeSelect>
                </div>
              </div>
            </div>

            {existing ? (
              <>
                <div className="border-t border-border" />
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="text-support text-muted-foreground">Created By</dt>
                    <dd className="mt-0.5 truncate font-medium text-foreground">
                      {existing.createdByName ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-support text-muted-foreground">Updated By</dt>
                    <dd className="mt-0.5 truncate font-medium text-foreground">
                      {existing.updatedByName ?? "—"}
                    </dd>
                  </div>
                  {existing.providerCampaignId ? (
                    <div className="col-span-2">
                      <dt className="text-support text-muted-foreground">Webpushr Campaign ID</dt>
                      <dd className="mt-0.5 font-mono text-xs text-foreground">
                        {existing.providerCampaignId}
                      </dd>
                    </div>
                  ) : null}
                  {existing.scheduledAt ? (
                    <div>
                      <dt className="text-support text-muted-foreground">Scheduled At</dt>
                      <dd className="mt-0.5 font-medium text-foreground tabular-nums" suppressHydrationWarning>
                        {formatTimestampJakarta(existing.scheduledAt)}
                      </dd>
                    </div>
                  ) : null}
                  {existing.scheduledByName ? (
                    <div>
                      <dt className="text-support text-muted-foreground">Scheduled By</dt>
                      <dd className="mt-0.5 truncate font-medium text-foreground">
                        {existing.scheduledByName}
                      </dd>
                    </div>
                  ) : null}
                </dl>

                {existing.status === "draft" && existingEligibility ? (
                  <div className="space-y-2 rounded-panel border border-border bg-muted/25 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">Approval &amp; Review</span>
                        <CampaignApprovalBadge campaign={existing} showTooltip={false} />
                      </div>
                      {canEdit &&
                      existing.sourceApprovalStatus !== "pending" &&
                      existing.sourceApprovalStatus !== "rejected" ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={isSaving || dirty}
                          onClick={() => {
                            setReviewError(null);
                            setReviewDialogOpen(true);
                          }}
                        >
                          Review Changes
                        </Button>
                      ) : null}
                    </div>
                    {existing.sourceApprovalStatus === "pending" ||
                    existing.sourceApprovalStatus === "rejected" ? (
                      <p className="text-support text-status-danger-foreground">
                        Source approval is {existing.sourceApprovalStatus}. Scheduling is blocked and cannot be bypassed via generic review.
                      </p>
                    ) : !existingEligibility.contentApproved ? (
                      <p className="text-support text-muted-foreground">
                        {dirty
                          ? "Save draft changes before reviewing content for scheduling."
                          : existingEligibility.modifiedAfterApproval
                            ? "Substantive content changed after approval. Re-review before scheduling."
                            : "Review and confirm content before scheduling."}
                      </p>
                    ) : (
                      <p className="text-support text-muted-foreground">
                        Content approved{existing.reviewedByName ? ` · reviewed by ${existing.reviewedByName}` : ""}.
                      </p>
                    )}

                    {canEdit && !existingEligibility.imageConfirmed ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
                        <span className="text-support text-status-warning-foreground">
                          {existing.imageReviewStatus === "unmatched"
                            ? "Expected image is unmatched."
                            : existing.imageReviewStatus === "ambiguous"
                              ? "Image match is ambiguous."
                              : "Campaign image needs confirmation."}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {existing.imageAssetId ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={isSaving || dirty}
                              onClick={() => void handleConfirmImage("confirm_current")}
                            >
                              Confirm Image
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={isSaving || dirty}
                            onClick={() => void handleConfirmImage("confirm_no_image")}
                          >
                            Confirm No Image
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    {imageConfirmError ? (
                      <p role="alert" className="text-xs text-status-danger-foreground">
                        {imageConfirmError}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {existing.status === "schedule_unknown" ? (
                  <div className="space-y-2.5 rounded-panel border border-status-warning-border bg-status-warning-surface p-3 text-xs">
                    <p className="font-medium text-status-warning-foreground">
                      Scheduling status is uncertain. Check Webpushr before submitting again.
                    </p>
                    {canEdit ? (
                      <div className="space-y-2">
                        <Input
                          value={reconcileProviderId}
                          placeholder="Webpushr Campaign ID (if found in dashboard)"
                          disabled={reconcileBusy}
                          onChange={(e) => setReconcileProviderId(e.target.value)}
                        />
                        {reconcileError ? (
                          <p role="alert" className="text-xs text-status-danger-foreground">
                            {reconcileError}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="xs"
                            disabled={reconcileBusy || !reconcileProviderId.trim()}
                            onClick={() => void handleReconcile("confirm_scheduled")}
                          >
                            Confirm Scheduled
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={reconcileBusy}
                            onClick={() => void handleReconcile("confirm_not_created")}
                          >
                            Not Created in Webpushr
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {scheduleError && !scheduleDialogOpen ? (
                  <p role="alert" className="text-xs text-status-danger-foreground">
                    {scheduleError}
                  </p>
                ) : null}
              </>
            ) : scheduleError && !scheduleDialogOpen ? (
              <p role="alert" className="text-xs text-status-danger-foreground">
                {scheduleError}
              </p>
            ) : null}
          </form>

          {/* Sticky Footer */}
          <div className="flex max-h-[35dvh] shrink-0 flex-wrap items-center justify-between gap-2 overflow-y-auto border-t border-border bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={imageProcessing || uploadingImage}
                onClick={() => setNotificationPreviewOpen(true)}
              >
                <Eye className="size-3.5" aria-hidden="true" />
                <span>Preview</span>
              </Button>
              {existing && canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSaving || imageProcessing}
                  onClick={() => void onDuplicate(existing)}
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                  <span>Duplicate</span>
                </Button>
              ) : null}
              {existing && canEdit && isDraft ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-status-danger-foreground hover:bg-status-danger-surface"
                  disabled={isSaving || imageProcessing}
                  onClick={() => onDelete(existing)}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>Delete Draft</span>
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSaving || imageProcessing}
                onClick={attemptClose}
              >
                {isReadOnly ? "Close" : "Cancel"}
              </Button>
              {!isReadOnly ? (
                <>
                  <Button
                    type="submit"
                    form="webpushr-campaign-editor-form"
                    variant="outline"
                    size="sm"
                    disabled={isSaving || imageProcessing}
                  >
                    {imageProcessing
                      ? "Processing…"
                      : uploadingImage
                        ? "Uploading image…"
                        : busy
                          ? "Saving…"
                          : state?.mode === "edit"
                            ? "Save Changes"
                            : "Save Draft"}
                  </Button>
                  {(["test", "now"] as const).map((mode) => (
                    <Button key={mode} type="button" size="sm" variant="outline"
                      disabled={isSaving || imageProcessing}
                      onClick={() => void handleStartSchedule(mode)}>
                      {schedulePreparing && deliveryMode === mode ? "Checking…" : mode === "test" ? "Send Test" : "Send Now"}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSaving || imageProcessing}
                    onClick={() => void handleStartSchedule()}
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    <span>{schedulePreparing && deliveryMode === "schedule" ? "Checking…" : "Schedule"}</span>
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </SheetContent>
      </Dialog>

      <ScheduleConfirmationDialog
        open={scheduleDialogOpen}
        key={scheduleOpId}
        mode={deliveryMode}
        result={deliveryResult}
        onOpenChange={(next) => {
          setScheduleDialogOpen(next);
          if (!next && deliveryResult) onClose();
          else if (!next && scheduleCampaign && (dirty || !existing)) onResumeDraft(scheduleCampaign, false);
        }}
        onReview={() => {
          setScheduleDialogOpen(false);
          if (existing && !dirty) setReviewDialogOpen(true);
          else if (scheduleCampaign) onResumeDraft(scheduleCampaign, true);
        }}
        onEditSchedule={() => {
          setScheduleDialogOpen(false);
          if (scheduleCampaign) onResumeDraft(scheduleCampaign, false);
          requestAnimationFrame(() => document.getElementById("camp-date")?.focus());
        }}
        campaign={scheduleCampaign}
        readiness={scheduleReadiness}
        submitting={scheduleSubmitting}
        submitError={scheduleError}
        onConfirm={handleConfirmSchedule}
      />

      <ReviewChangesDialog
        open={reviewDialogOpen}
        onOpenChange={setReviewDialogOpen}
        campaign={existing ?? null}
        submitting={reviewBusy}
        error={reviewError}
        onConfirm={handleConfirmReview}
      />

      <CampaignImagePreviewDialog
        image={previewTarget}
        open={imagePreviewOpen}
        onOpenChange={setImagePreviewOpen}
      />

      <NotificationPreviewDialog
        open={notificationPreviewOpen}
        onOpenChange={setNotificationPreviewOpen}
        websiteName={websiteName}
        websiteDomain={websiteDomain}
        title={notificationTitle}
        message={notificationMessage}
        image={previewTarget}
      />

      <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              {campaignImage
                ? "You have unsaved edits and an unsubmitted campaign image. Closing will discard them."
                : "You have unsaved edits to this campaign draft. Closing will discard them."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmDiscard(false)}>
              Keep Editing
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setConfirmDiscard(false);
                onClose();
              }}
            >
              Discard Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
