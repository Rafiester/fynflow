"use client";

import { useMemo, useState } from "react";
import {
  Check,
  ImageIcon,
  Info,
  RefreshCw,
  SkipForward,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import { cn } from "@/lib/utils/cn";
import { formatPlannedDateLabel } from "../campaigns/calendar-utils";
import {
  CampaignImagePreviewDialog,
  type ImagePreviewTarget,
} from "../campaigns/campaign-image-preview";
import type { BulkProcessedImage } from "../images/bulk-images";
import { formatBytes } from "../images/image-validation";
import { ImagePickerDialog, type ImagePickerOption } from "./image-picker-dialog";
import type {
  CampaignImageMatchResult,
  MatchCandidateCampaign,
  MatchStatus,
} from "./matching-model";

type FilterValue = "all" | "review_group" | "matched_group" | "unused" | MatchStatus;

function matchStatusBadge(status: MatchStatus) {
  switch (status) {
    case "matched":
      return { label: "Matched", variant: "success" as const };
    case "needs_review":
      return { label: "Needs Review", variant: "warning" as const };
    case "ambiguous":
      return { label: "Ambiguous", variant: "warning" as const };
    case "unmatched":
      return { label: "Unmatched", variant: "error" as const };
    case "manual":
      return { label: "Manual", variant: "info" as const };
    case "no_image":
      return { label: "No Image", variant: "neutral" as const };
  }
}

export function ImageMatchingReview({
  campaigns,
  images,
  matches,
  onChangeMatches,
  onAutoMatch,
}: {
  campaigns: readonly MatchCandidateCampaign[];
  images: readonly BulkProcessedImage[];
  matches: readonly CampaignImageMatchResult[];
  onChangeMatches: (next: CampaignImageMatchResult[]) => void;
  onAutoMatch: (forceResetManual: boolean) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<FilterValue>("all");
  const [pickerCampaignId, setPickerCampaignId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<ImagePreviewTarget | null>(null);
  const [expandedDetailId, setExpandedDetailId] = useState<string | null>(null);

  const imageById = useMemo(
    () => new Map(images.map((img) => [img.id, img])),
    [images],
  );
  const matchByCampaignId = useMemo(
    () => new Map(matches.map((m) => [m.campaignId, m])),
    [matches],
  );

  const assignedCountByImage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of matches) {
      if (m.imageId && m.status !== "no_image") {
        counts.set(m.imageId, (counts.get(m.imageId) ?? 0) + 1);
      }
    }
    return counts;
  }, [matches]);

  const summary = useMemo(() => {
    let matched = 0;
    let needsReview = 0;
    let ambiguous = 0;
    let unmatched = 0;
    for (const m of matches) {
      if (m.status === "matched" || m.status === "manual") matched += 1;
      else if (m.status === "needs_review") needsReview += 1;
      else if (m.status === "ambiguous") ambiguous += 1;
      else if (m.status === "unmatched") unmatched += 1;
    }
    const primaryImages = images.filter((i) => !i.duplicateOfId);
    const unusedList = primaryImages.filter((i) => !assignedCountByImage.has(i.id));
    return {
      total: campaigns.length,
      matched,
      needsReview,
      ambiguous,
      reviewTotal: needsReview + ambiguous,
      unmatched,
      unusedImages: unusedList.length,
      unusedList,
    };
  }, [campaigns.length, matches, images, assignedCountByImage]);

  const filteredCampaigns = useMemo(() => {
    if (statusFilter === "all" || statusFilter === "unused") return campaigns;
    if (statusFilter === "matched_group") {
      return campaigns.filter((c) => {
        const st = matchByCampaignId.get(c.id)?.status;
        return st === "matched" || st === "manual";
      });
    }
    if (statusFilter === "review_group") {
      return campaigns.filter((c) => {
        const st = matchByCampaignId.get(c.id)?.status;
        return st === "needs_review" || st === "ambiguous";
      });
    }
    return campaigns.filter((c) => {
      const m = matchByCampaignId.get(c.id);
      return (m?.status ?? "unmatched") === statusFilter;
    });
  }, [campaigns, statusFilter, matchByCampaignId]);

  function updateMatch(
    campaignId: string,
    patch: Partial<CampaignImageMatchResult>,
  ) {
    onChangeMatches(
      matches.map((m) => (m.campaignId === campaignId ? { ...m, ...patch } : m)),
    );
  }

  const pickerOptions: ImagePickerOption[] = useMemo(
    () =>
      images.map((img) => ({
        id: img.id,
        fileName: img.image.originalFileName,
        previewUrl: img.image.previewUrl,
        width: img.image.width,
        height: img.image.height,
        sizeBytes: img.image.optimizedSize,
        duplicateOfId: img.duplicateOfId,
      })),
    [images],
  );

  const pickerCampaign = pickerCampaignId
    ? campaigns.find((c) => c.id === pickerCampaignId) ?? null
    : null;
  const pickerMatch = pickerCampaignId
    ? matchByCampaignId.get(pickerCampaignId) ?? null
    : null;
  const pickerSuggestions = useMemo(() => {
    const map = new Map<string, { score: number; reasons: readonly string[] }>();
    for (const c of pickerMatch?.candidates ?? []) {
      map.set(c.imageId, { score: c.score, reasons: c.reasons });
    }
    return map;
  }, [pickerMatch]);

  const cards: {
    id: FilterValue;
    label: string;
    value: number;
    tone: string;
    sub?: string;
  }[] = [
    {
      id: "all",
      label: "Total Campaigns",
      value: summary.total,
      tone: "border-border bg-card",
    },
    {
      id: "matched_group",
      label: "Matched",
      value: summary.matched,
      tone: "border-status-success-border/60 bg-status-success-surface/35",
    },
    {
      id: "review_group",
      label: "Needs Review",
      value: summary.reviewTotal,
      tone:
        summary.reviewTotal > 0
          ? "border-status-warning-border/80 bg-status-warning-surface/45"
          : "border-border bg-card",
      sub:
        summary.reviewTotal > 0 && summary.ambiguous > 0
          ? `${summary.needsReview} review · ${summary.ambiguous} ambiguous`
          : undefined,
    },
    {
      id: "unmatched",
      label: "Unmatched",
      value: summary.unmatched,
      tone:
        summary.unmatched > 0
          ? "border-status-danger-border/60 bg-status-danger-surface/35"
          : "border-border bg-card",
    },
    {
      id: "unused",
      label: "Unused Images",
      value: summary.unusedImages,
      tone: "border-border bg-card",
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* 5 Compact Clickable Summary Cards */}
      <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-5">
        {cards.map((card) => {
          const active = statusFilter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() =>
                setStatusFilter((prev) => (prev === card.id && card.id !== "all" ? "all" : card.id))
              }
              aria-pressed={active}
              className={cn(
                "flex h-[54px] flex-col justify-center rounded-panel border px-3 py-1.5 text-left transition-colors hover:bg-muted/40",
                card.tone,
                active ? "ring-2 ring-ring" : "",
              )}
            >
              <span className="truncate text-[11px] font-medium text-muted-foreground">
                {card.label}
              </span>
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-semibold leading-tight tabular-nums text-foreground">
                  {card.value}
                </span>
                {card.sub ? (
                  <span className="truncate text-[10px] text-muted-foreground">{card.sub}</span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>

      {/* Compact Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label="Filter by match status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as FilterValue)}
            className="h-8 w-44 text-xs"
          >
            <option value="all">All Statuses</option>
            <option value="matched_group">Matched ({summary.matched})</option>
            <option value="matched">Auto Matched</option>
            <option value="manual">Manual</option>
            <option value="review_group">Needs Review ({summary.reviewTotal})</option>
            <option value="needs_review">Needs Review Only ({summary.needsReview})</option>
            <option value="ambiguous">Ambiguous ({summary.ambiguous})</option>
            <option value="unmatched">Unmatched ({summary.unmatched})</option>
            <option value="no_image">No Image</option>
            <option value="unused">Unused Images ({summary.unusedImages})</option>
          </NativeSelect>
          {statusFilter !== "all" ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setStatusFilter("all")}
            >
              Clear Filter
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {summary.reviewTotal > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => setStatusFilter("review_group")}
            >
              Review {summary.reviewTotal} Image{summary.reviewTotal === 1 ? "" : "s"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={images.length === 0}
            onClick={() => onAutoMatch(false)}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Auto Match</span>
          </Button>
        </div>
      </div>

      {/* Unused Images Grid OR Matching Table */}
      {statusFilter === "unused" ? (
        <div className="min-h-0 flex-1 overflow-y-auto rounded-panel border border-border bg-card p-3">
          {summary.unusedList.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              All uploaded images are assigned to at least one campaign.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {summary.unusedList.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() =>
                    setPreviewTarget({
                      previewUrl: img.image.previewUrl,
                      fileName: img.image.originalFileName,
                      width: img.image.width,
                      height: img.image.height,
                      sizeBytes: img.image.optimizedSize,
                      originalWidth: img.image.originalWidth,
                      originalHeight: img.image.originalHeight,
                      originalSize: img.image.originalSize,
                    })
                  }
                  className="flex items-center gap-2.5 rounded-panel border border-border bg-background p-2 text-left text-xs transition-colors hover:bg-muted/40"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.image.previewUrl}
                    alt={img.image.originalFileName}
                    loading="lazy"
                    className="h-10 w-16 shrink-0 rounded-compact border border-border object-contain bg-muted/30"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-foreground" title={img.image.originalFileName}>
                      {img.image.originalFileName}
                    </p>
                    <p className="text-[10px] tabular-nums text-muted-foreground">
                      {img.image.width}×{img.image.height} · {formatBytes(img.image.optimizedSize)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden rounded-panel border border-border bg-card">
          <TableViewport label="Campaign image matching" className="h-full max-h-full">
            <table className="w-full table-fixed border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-border bg-surface text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="w-[52px] px-2.5 py-2">Row</th>
                  <th className="w-[120px] px-2 py-2">Planned Date</th>
                  <th className="min-w-[200px] px-2 py-2">Campaign Title</th>
                  <th className="w-[280px] px-2 py-2">Matched Image</th>
                  <th className="w-[145px] px-2 py-2">Match Status</th>
                  <th className="sticky right-0 z-20 w-[140px] bg-surface px-2.5 py-2 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredCampaigns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-muted-foreground">
                      No campaigns match the selected filter.
                    </td>
                  </tr>
                ) : (
                  filteredCampaigns.map((campaign) => {
                    const match = matchByCampaignId.get(campaign.id);
                    const status: MatchStatus = match?.status ?? "unmatched";
                    const badge = matchStatusBadge(status);
                    const img = match?.imageId ? imageById.get(match.imageId) : null;
                    const reasonText = match?.reasons.join(" · ") || "No matching details";
                    const isReview = status === "needs_review" || status === "ambiguous";
                    const isExpanded = expandedDetailId === campaign.id || statusFilter === "review_group";

                    return (
                      <tr key={campaign.id} className={cn("h-[60px] hover:bg-muted/30", isReview ? "bg-status-warning-surface/15" : "")}>
                        <td className="px-2.5 py-1.5 tabular-nums text-muted-foreground">
                          {campaign.sourceRowNumber ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">
                          {campaign.plannedDate ? formatPlannedDateLabel(campaign.plannedDate) : "—"}
                        </td>
                        <td className="px-2 py-1.5">
                          <p
                            className="truncate font-medium text-foreground"
                            title={campaign.notificationTitle || campaign.campaignName}
                          >
                            {campaign.notificationTitle || campaign.campaignName}
                          </p>
                          {isExpanded ? (
                            <p
                              className="mt-0.5 truncate text-[10px] text-muted-foreground"
                              title={reasonText}
                            >
                              {reasonText}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-2 py-1.5">
                          {img ? (
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewTarget({
                                    previewUrl: img.image.previewUrl,
                                    fileName: img.image.originalFileName,
                                    width: img.image.width,
                                    height: img.image.height,
                                    sizeBytes: img.image.optimizedSize,
                                    originalWidth: img.image.originalWidth,
                                    originalHeight: img.image.originalHeight,
                                    originalSize: img.image.originalSize,
                                  })
                                }
                                aria-label={`Preview ${img.image.originalFileName}`}
                                title="Preview image"
                                className="block h-10 w-16 shrink-0 overflow-hidden rounded-compact border border-border bg-muted/30"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={img.image.previewUrl}
                                  alt={img.image.originalFileName}
                                  loading="lazy"
                                  className="size-full object-contain"
                                />
                              </button>
                              <div className="min-w-0 flex-1">
                                <p
                                  className="truncate font-medium text-foreground"
                                  title={img.image.originalFileName}
                                >
                                  {img.image.originalFileName}
                                </p>
                                <p className="text-[10px] tabular-nums text-muted-foreground">
                                  {img.image.width}×{img.image.height} · {formatBytes(img.image.optimizedSize)}
                                </p>
                              </div>
                            </div>
                          ) : campaign.existingAssetName ? (
                            <span className="truncate text-[11px] text-muted-foreground">
                              Current: {campaign.existingAssetName}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                              <ImageIcon className="size-3.5" aria-hidden="true" />
                              <span>No image</span>
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1.5" title={reasonText}>
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                            {match && match.score > 0 && status !== "manual" && status !== "no_image" ? (
                              <span className="text-[10px] tabular-nums text-muted-foreground">
                                {match.score}
                              </span>
                            ) : null}
                            <button
                              type="button"
                              aria-label="Toggle match details"
                              title={`Ref: ${campaign.imageReference?.label || campaign.imageReference?.raw || "—"} | ${reasonText}`}
                              onClick={() =>
                                setExpandedDetailId((prev) =>
                                  prev === campaign.id ? null : campaign.id,
                                )
                              }
                              className="inline-flex size-5 items-center justify-center rounded-compact text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <Info className="size-3" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                        <td className="sticky right-0 z-10 bg-card px-2.5 py-1.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            {isReview && match?.imageId ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="xs"
                                title="Confirm Match"
                                aria-label="Confirm match"
                                onClick={() =>
                                  updateMatch(campaign.id, {
                                    status: "manual",
                                    locked: true,
                                    reasons: ["Confirmed by user", ...match.reasons],
                                  })
                                }
                              >
                                <Check className="size-3.5" aria-hidden="true" />
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={images.length === 0}
                              onClick={() => setPickerCampaignId(campaign.id)}
                            >
                              Change
                            </Button>
                            {match?.imageId ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                title="Remove match"
                                aria-label="Remove match"
                                onClick={() =>
                                  updateMatch(campaign.id, {
                                    status: "unmatched",
                                    imageId: null,
                                    locked: false,
                                    reasons: ["Match removed"],
                                  })
                                }
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            ) : status !== "no_image" ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                title="Skip image"
                                aria-label="Skip image"
                                onClick={() =>
                                  updateMatch(campaign.id, {
                                    status: "no_image",
                                    imageId: null,
                                    locked: true,
                                    reasons: ["Skipped by user"],
                                  })
                                }
                              >
                                <SkipForward className="size-3.5" aria-hidden="true" />
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </TableViewport>
        </div>
      )}

      {/* Shared Image Picker Dialog */}
      <ImagePickerDialog
        open={pickerCampaign !== null}
        onOpenChange={(open) => {
          if (!open) setPickerCampaignId(null);
        }}
        subtitle={pickerCampaign?.notificationTitle || pickerCampaign?.campaignName}
        options={pickerOptions}
        currentImageId={pickerMatch?.imageId ?? null}
        assignedCountByImage={assignedCountByImage}
        suggestionsByImage={pickerSuggestions}
        onSelect={(imageId, allowSharedReuse) => {
          if (!pickerCampaignId) return;
          updateMatch(pickerCampaignId, {
            status: "manual",
            imageId,
            locked: true,
            allowSharedReuse,
            conflictWithCampaignIds: [],
            reasons: allowSharedReuse
              ? ["Manually assigned (shared image)"]
              : ["Manually assigned"],
          });
        }}
        onRemove={() => {
          if (!pickerCampaignId) return;
          updateMatch(pickerCampaignId, {
            status: "no_image",
            imageId: null,
            locked: true,
            reasons: ["Skipped by user"],
          });
        }}
      />

      <CampaignImagePreviewDialog
        image={previewTarget}
        open={previewTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewTarget(null);
        }}
      />
    </div>
  );
}
