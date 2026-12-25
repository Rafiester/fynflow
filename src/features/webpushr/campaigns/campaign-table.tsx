"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  AlertTriangle,
  Bell,
  Copy,
  Eye,
  ExternalLink,
  ImageIcon,
  ImageOff,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { TableViewport } from "@/components/ui/table";
import { ReportEmptyState } from "@/components/shared/reporting-tools";
import { Skeleton } from "@/components/ui/feedback";
import { cn } from "@/lib/utils/cn";
import {
  formatPlannedDateLabel,
  timezoneShortLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import { CampaignApprovalBadge } from "./approval-badge";
import { CampaignStatusBadge } from "./campaign-status-badge";
import type { CampaignImageAssetSummary, PushCampaign } from "./model";

export function CampaignTable({
  campaigns,
  loading,
  canEdit,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onClearSelection,
  onBulkDelete,
  onView,
  onEdit,
  onDuplicate,
  onDelete,
  onPreviewImage,
  onCreateNew,
}: {
  campaigns: PushCampaign[];
  loading: boolean;
  canEdit: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (ids: string[], checked: boolean) => void;
  onClearSelection: () => void;
  onBulkDelete: () => void;
  onView: (campaign: PushCampaign) => void;
  onEdit: (campaign: PushCampaign) => void;
  onDuplicate: (campaign: PushCampaign) => void;
  onDelete: (campaign: PushCampaign) => void;
  onPreviewImage?: (asset: CampaignImageAssetSummary) => void;
  onCreateNew?: () => void;
}) {
  const [failedImageIds, setFailedImageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const selectableDraftIds = useMemo(
    () => campaigns.filter((c) => c.status === "draft").map((c) => c.id),
    [campaigns],
  );
  const selectedDraftCount = useMemo(
    () => selectableDraftIds.filter((id) => selectedIds.has(id)).length,
    [selectableDraftIds, selectedIds],
  );
  const allSelected =
    selectableDraftIds.length > 0 &&
    selectedDraftCount === selectableDraftIds.length;
  const someSelected = selectedDraftCount > 0 && !allSelected;

  const columns = useMemo<ColumnDef<PushCampaign>[]>(
    () => [
      {
        id: "select",
        header: () =>
          canEdit ? (
            <input
              type="checkbox"
              aria-label="Select all visible drafts"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected;
              }}
              disabled={selectableDraftIds.length === 0}
              onChange={(e) => onToggleSelectAll(selectableDraftIds, e.target.checked)}
              className="size-3.5 cursor-pointer rounded border-border accent-primary disabled:cursor-not-allowed"
            />
          ) : null,
        cell: ({ row }) => {
          const isDraft = row.original.status === "draft";
          if (!canEdit) return null;
          return (
            <input
              type="checkbox"
              aria-label={`Select ${row.original.campaignName}`}
              checked={selectedIds.has(row.original.id)}
              disabled={!isDraft}
              onChange={() => onToggleSelect(row.original.id)}
              className="size-3.5 cursor-pointer rounded border-border accent-primary disabled:cursor-not-allowed disabled:opacity-40"
            />
          );
        },
        size: 36,
      },
      {
        id: "index",
        header: "No.",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground tabular-nums">
            {row.index + 1}
          </span>
        ),
        size: 48,
      },
      {
        id: "image",
        header: "Image",
        cell: ({ row }) => {
          const c = row.original;
          const asset = c.imageAsset;
          const renderFallback = (
            icon: ReactNode,
            tooltip: string,
            className: string,
          ) => (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  aria-label={tooltip}
                  className={cn(
                    "flex h-9 w-14 shrink-0 items-center justify-center rounded-compact border border-dashed",
                    className,
                  )}
                >
                  {icon}
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
            </Tooltip>
          );

          if (c.imageAssetId && (!asset || asset.missingFile)) {
            return renderFallback(
              <AlertTriangle className="size-3.5" aria-hidden="true" />,
              "Asset unavailable — image file could not be resolved.",
              "border-status-warning-border bg-status-warning-surface/50 text-status-warning-foreground",
            );
          }

          if (asset && failedImageIds.has(asset.id)) {
            return renderFallback(
              <ImageOff className="size-3.5" aria-hidden="true" />,
              "Image failed to load.",
              "border-status-danger-border bg-status-danger-surface/50 text-status-danger-foreground",
            );
          }

          if (!asset) {
            if (
              c.imageReviewStatus === "needs_review" ||
              c.imageReviewStatus === "ambiguous" ||
              c.imageReviewStatus === "unmatched"
            ) {
              const reason =
                c.imageReviewStatus === "ambiguous"
                  ? "Image awaiting confirmation (ambiguous match)."
                  : c.imageReviewStatus === "unmatched"
                    ? "Image awaiting assignment (reference unmatched)."
                    : "Image awaiting confirmation.";
              return renderFallback(
                <AlertTriangle className="size-3.5" aria-hidden="true" />,
                reason,
                "border-status-warning-border bg-status-warning-surface/40 text-status-warning-foreground",
              );
            }
            return renderFallback(
              <ImageIcon className="size-3.5" aria-hidden="true" />,
              "No image assigned.",
              "border-border/80 bg-muted/30 text-muted-foreground/60",
            );
          }

          return (
            <button
              type="button"
              onClick={() => onPreviewImage?.(asset)}
              aria-label={`Preview image for ${c.campaignName}`}
              title={asset.fileName}
              className="block h-9 w-14 shrink-0 overflow-hidden rounded-compact border border-border bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={asset.previewUrl}
                alt={asset.fileName}
                loading="lazy"
                onError={() => {
                  setFailedImageIds((prev) => {
                    if (prev.has(asset.id)) return prev;
                    const next = new Set(prev);
                    next.add(asset.id);
                    return next;
                  });
                }}
                className="size-full object-cover"
              />
            </button>
          );
        },
        size: 68,
      },
      {
        id: "campaign",
        header: "Campaign",
        cell: ({ row }) => {
          const c = row.original;
          const nameTrimmed = c.campaignName.trim();
          const titleTrimmed = (c.notificationTitle ?? "").trim();
          const showSecondaryTitle =
            titleTrimmed.length === 0 || titleTrimmed !== nameTrimmed;
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onView(c)}
                  className="block max-w-[200px] cursor-pointer text-left focus-visible:outline-none focus-visible:underline"
                >
                  <div className="truncate text-table font-medium text-foreground">
                    {c.campaignName}
                  </div>
                  {showSecondaryTitle ? (
                    <div className="truncate text-xs text-muted-foreground">
                      {titleTrimmed || "No notification title"}
                    </div>
                  ) : null}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs whitespace-pre-wrap break-words">
                <div className="font-medium">{c.campaignName}</div>
                {showSecondaryTitle ? (
                  <div className="mt-0.5 text-[11px] opacity-80">
                    {titleTrimmed || "No notification title"}
                  </div>
                ) : null}
              </TooltipContent>
            </Tooltip>
          );
        },
      },
      {
        id: "description",
        header: "Description",
        cell: ({ row }) => {
          const msg = row.original.notificationMessage;
          if (!msg) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="block max-w-[180px] truncate text-xs text-muted-foreground">
                  {msg}
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs whitespace-pre-wrap break-words">
                {msg}
              </TooltipContent>
            </Tooltip>
          );
        },
      },
      {
        id: "destination",
        header: "Destination",
        cell: ({ row }) => {
          const url = row.original.targetUrl;
          if (!url) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex max-w-[140px] items-center gap-1 text-xs text-link hover:underline"
                >
                  <span className="truncate">{url.replace(/^https?:\/\//, "")}</span>
                  <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                </a>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm break-all">{url}</TooltipContent>
            </Tooltip>
          );
        },
      },
      {
        id: "plannedDate",
        header: "Planned Date",
        cell: ({ row }) => {
          const parts = utcIsoToLocalParts(row.original.plannedAt, row.original.timezone);
          return (
            <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
              {formatPlannedDateLabel(parts.date)}
            </span>
          );
        },
      },
      {
        id: "time",
        header: "Time",
        cell: ({ row }) => {
          const parts = utcIsoToLocalParts(row.original.plannedAt, row.original.timezone);
          return (
            <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
              {parts.time} {timezoneShortLabel(row.original.timezone)}
            </span>
          );
        },
      },
      {
        id: "audience",
        header: "Audience",
        cell: () => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            All Subscribers
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => <CampaignStatusBadge status={row.original.status} />,
      },
      {
        id: "approval",
        header: "Approval",
        cell: ({ row }) =>
          row.original.status === "draft" ? (
            <CampaignApprovalBadge campaign={row.original} />
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const c = row.original;
          const isDraft = c.status === "draft";
          return (
            <div className="flex justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label={`Actions for ${c.campaignName}`}>
                    <MoreHorizontal className="size-4" aria-hidden="true" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem onSelect={() => onView(c)}>
                    <Eye className="size-3.5" aria-hidden="true" />
                    <span>View Details</span>
                  </DropdownMenuItem>
                  {canEdit && isDraft ? (
                    <DropdownMenuItem onSelect={() => onEdit(c)}>
                      <Pencil className="size-3.5" aria-hidden="true" />
                      <span>Edit Draft</span>
                    </DropdownMenuItem>
                  ) : null}
                  {canEdit ? (
                    <DropdownMenuItem onSelect={() => onDuplicate(c)}>
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Duplicate</span>
                    </DropdownMenuItem>
                  ) : null}
                  {canEdit && isDraft ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-status-danger-foreground focus:text-status-danger-foreground"
                        onSelect={() => onDelete(c)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>Delete Draft</span>
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
        size: 48,
      },
    ],
    [
      allSelected,
      canEdit,
      failedImageIds,
      onDelete,
      onDuplicate,
      onEdit,
      onPreviewImage,
      onToggleSelect,
      onToggleSelectAll,
      onView,
      selectableDraftIds,
      selectedIds,
      someSelected,
    ],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: campaigns,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  if (loading) {
    return (
      <div className="space-y-2 p-4" role="status">
        <span className="sr-only">Loading campaigns…</span>
        {[0, 1, 2, 3].map((idx) => (
          <Skeleton key={idx} className="h-10 w-full" />
        ))}
      </div>
    );
  }

  if (campaigns.length === 0) {
    return (
      <ReportEmptyState
        icon={Bell}
        title="No campaigns in this period"
        description="Create a draft campaign to plan delivery dates, titles, messages, and destination URLs."
        action={
          canEdit && onCreateNew ? (
            <Button size="sm" onClick={onCreateNew}>
              New Campaign
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="w-full min-w-0">
      {canEdit && selectedDraftCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-status-info-surface/40 px-3.5 py-2 text-xs">
          <span className="font-medium text-foreground">
            {selectedDraftCount} draft{selectedDraftCount === 1 ? "" : "s"} selected
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="xs" onClick={onClearSelection}>
              Clear Selection
            </Button>
            <Button variant="destructive" size="xs" onClick={onBulkDelete}>
              Delete Selected
            </Button>
          </div>
        </div>
      ) : null}

      <TableViewport label="Push notification campaigns">
        <table className="ff-table w-full min-w-[900px] border-collapse text-left text-table">
          <caption className="sr-only">Push notification campaigns</caption>
          <thead className="sticky top-0 z-10 border-b border-border bg-surface">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    scope="col"
                    className={cn(
                      "whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground",
                      header.id === "actions" && "text-right",
                    )}
                    style={
                      header.column.columnDef.size
                        ? { width: header.column.columnDef.size }
                        : undefined
                    }
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-border/70">
            {table.getRowModel().rows.map((row) => {
              const isSelected = selectedIds.has(row.original.id);
              return (
                <tr
                  key={row.id}
                  className={cn(
                    "transition-colors hover:bg-muted/40",
                    isSelected && "bg-status-info-surface/30",
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-2 align-middle">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableViewport>
    </div>
  );
}
