"use client";

import { useMemo, useState } from "react";
import {
  Calendar,
  CalendarPlus,
  ChevronDown,
  Clock,
  EyeOff,
  ImageOff,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatPlannedDateLabel } from "../campaigns/calendar-utils";
import type { RowValuePatch } from "./review-history";
import type { ReviewMode, ReviewRow } from "./review-model";
import {
  computeBulkSetDate,
  computeBulkSetTime,
  computeBulkShiftDates,
  computeDistributeDaily,
  computeResetRowsPatches,
} from "./review-operations";

export function BulkEditToolbar({
  mode,
  allRows,
  orderedVisibleRows,
  selectedIds,
  hiddenSelectedCount,
  defaultDeliveryTime,
  onApplyPatches,
  onClearSelection,
}: {
  mode: ReviewMode;
  allRows: readonly ReviewRow[];
  orderedVisibleRows: readonly ReviewRow[];
  selectedIds: ReadonlySet<string>;
  hiddenSelectedCount: number;
  defaultDeliveryTime: string;
  onApplyPatches: (label: string, patches: RowValuePatch[]) => void;
  onClearSelection: () => void;
}) {
  const [dateDialog, setDateDialog] = useState(false);
  const [timeDialog, setTimeDialog] = useState(false);
  const [shiftDialog, setShiftDialog] = useState(false);
  const [distributeDialog, setDistributeDialog] = useState(false);

  const [bulkDate, setBulkDate] = useState("");
  const [bulkTime, setBulkTime] = useState(defaultDeliveryTime);
  const [shiftDays, setShiftDays] = useState(1);

  const [distStartDate, setDistStartDate] = useState(() => {
    const first = orderedVisibleRows.find((r) => selectedIds.has(r.rowId));
    return first?.values.plannedDate || "2026-12-17";
  });
  const [distTime, setDistTime] = useState(defaultDeliveryTime);
  const [distIncludeWeekends, setDistIncludeWeekends] = useState(true);
  const [distExcludedInput, setDistExcludedInput] = useState("");

  const distributeExcludedDates = useMemo(() => {
    return new Set(
      distExcludedInput
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }, [distExcludedInput]);

  const distributePreview = useMemo(() => {
    if (!distributeDialog) return { preview: [], patches: [] };
    return computeDistributeDaily(orderedVisibleRows, selectedIds, {
      startDate: distStartDate,
      deliveryTime: distTime,
      includeWeekends: distIncludeWeekends,
      excludedDates: distributeExcludedDates,
    });
  }, [
    distributeDialog,
    orderedVisibleRows,
    selectedIds,
    distStartDate,
    distTime,
    distIncludeWeekends,
    distributeExcludedDates,
  ]);

  if (selectedIds.size === 0) return null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-status-info-border bg-status-info-surface/50 px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
          <span className="tabular-nums">
            {selectedIds.size} selected
          </span>
          {hiddenSelectedCount > 0 ? (
            <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
              ({hiddenSelectedCount} hidden by filter)
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              const first = orderedVisibleRows.find((r) => selectedIds.has(r.rowId));
              setBulkDate(first?.values.plannedDate || "");
              setDateDialog(true);
            }}
          >
            <Calendar className="size-3" aria-hidden="true" />
            <span>Set Date</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              setBulkTime(defaultDeliveryTime);
              setTimeDialog(true);
            }}
          >
            <Clock className="size-3" aria-hidden="true" />
            <span>Set Time</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              const first = orderedVisibleRows.find((r) => selectedIds.has(r.rowId));
              if (first?.values.plannedDate) setDistStartDate(first.values.plannedDate);
              setDistTime(defaultDeliveryTime);
              setDistributeDialog(true);
            }}
          >
            <CalendarPlus className="size-3.5" aria-hidden="true" />
            <span>Distribute Daily</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="xs">
                <span>More Actions</span>
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                onSelect={() => {
                  setShiftDays(1);
                  setShiftDialog(true);
                }}
                className="gap-2 text-xs"
              >
                <CalendarPlus className="size-3.5" aria-hidden="true" />
                <span>Shift Dates</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  const patches = allRows
                    .filter((r) => selectedIds.has(r.rowId) && r.values.image.kind !== "none")
                    .map((r) => ({
                      rowId: r.rowId,
                      before: { image: r.values.image },
                      after: { image: { kind: "none" as const } },
                    }));
                  onApplyPatches("Remove images from selected", patches);
                }}
                className="gap-2 text-xs"
              >
                <ImageOff className="size-3.5" aria-hidden="true" />
                <span>Remove Images</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  onApplyPatches(
                    "Reset selected rows",
                    computeResetRowsPatches(allRows, selectedIds),
                  )
                }
                className="gap-2 text-xs"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>Reset Selected</span>
              </DropdownMenuItem>
              {mode === "import" ? (
                <DropdownMenuItem
                  onSelect={() => {
                    const patches = allRows
                      .filter((r) => selectedIds.has(r.rowId) && !r.values.excluded)
                      .map((r) => ({
                        rowId: r.rowId,
                        before: { excluded: false },
                        after: { excluded: true },
                      }));
                    onApplyPatches("Exclude selected from import", patches);
                    onClearSelection();
                  }}
                  className="gap-2 text-xs"
                >
                  <EyeOff className="size-3.5" aria-hidden="true" />
                  <span>Exclude from Import</span>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onClearSelection}
          >
            <span>Clear Selection</span>
          </Button>
        </div>
      </div>

      {/* Set Date Dialog */}
      <Dialog open={dateDialog} onOpenChange={setDateDialog}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Set Date ({selectedIds.size} rows)</DialogTitle>
            <DialogDescription className="text-xs">
              Apply the same planned date to all selected campaigns.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="date"
            value={bulkDate}
            onChange={(e) => setBulkDate(e.target.value)}
            className="h-9"
          />
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setDateDialog(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              disabled={!bulkDate}
              onClick={() => {
                onApplyPatches(
                  `Set date to ${bulkDate}`,
                  computeBulkSetDate(allRows, selectedIds, bulkDate),
                );
                setDateDialog(false);
              }}
            >
              Apply Date
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Set Time Dialog */}
      <Dialog open={timeDialog} onOpenChange={setTimeDialog}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Set Delivery Time ({selectedIds.size} rows)</DialogTitle>
            <DialogDescription className="text-xs">
              24-hour format (HH:MM). Preserves each campaign&rsquo;s timezone.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="time"
            value={bulkTime}
            onChange={(e) => setBulkTime(e.target.value)}
            className="h-9"
          />
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setTimeDialog(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              disabled={!bulkTime}
              onClick={() => {
                onApplyPatches(
                  `Set time to ${bulkTime}`,
                  computeBulkSetTime(allRows, selectedIds, bulkTime),
                );
                setTimeDialog(false);
              }}
            >
              Apply Time
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shift Dates Dialog */}
      <Dialog open={shiftDialog} onOpenChange={setShiftDialog}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Shift Dates ({selectedIds.size} rows)</DialogTitle>
            <DialogDescription className="text-xs">
              Move selected planned dates forward or backward while keeping delivery time and timezone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {[-7, -1, 1, 7].map((d) => (
                <Button
                  key={d}
                  type="button"
                  variant={shiftDays === d ? "secondary" : "outline"}
                  size="xs"
                  onClick={() => setShiftDays(d)}
                >
                  {d > 0 ? `+${d}d` : `${d}d`}
                </Button>
              ))}
            </div>
            <Input
              type="number"
              value={shiftDays}
              onChange={(e) => setShiftDays(Number(e.target.value))}
              className="h-9"
              aria-label="Custom shift days"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setShiftDialog(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              disabled={!Number.isFinite(shiftDays) || shiftDays === 0}
              onClick={() => {
                onApplyPatches(
                  `Shift dates by ${shiftDays > 0 ? `+${shiftDays}` : shiftDays}d`,
                  computeBulkShiftDates(allRows, selectedIds, shiftDays),
                );
                setShiftDialog(false);
              }}
            >
              Shift Dates
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Distribute Daily Dialog with Preview */}
      <Dialog open={distributeDialog} onOpenChange={setDistributeDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Distribute Daily ({selectedIds.size} rows)</DialogTitle>
            <DialogDescription className="text-xs">
              Assign sequential dates to selected campaigns in current visible order. Review the preview before applying.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-foreground">Start Date</span>
              <Input
                type="date"
                value={distStartDate}
                onChange={(e) => setDistStartDate(e.target.value)}
                className="h-9"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-foreground">Delivery Time</span>
              <Input
                type="time"
                value={distTime}
                onChange={(e) => setDistTime(e.target.value)}
                className="h-9"
              />
            </label>
          </div>
          <div className="space-y-2 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={distIncludeWeekends}
                onChange={(e) => setDistIncludeWeekends(e.target.checked)}
                className="size-3.5 accent-primary"
              />
              <span>Include weekends (Saturday &amp; Sunday)</span>
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-foreground">
                Excluded Dates (optional, YYYY-MM-DD separated by comma)
              </span>
              <Input
                value={distExcludedInput}
                onChange={(e) => setDistExcludedInput(e.target.value)}
                placeholder="2026-12-25, 2026-12-31"
                className="h-9 font-mono text-xs"
              />
            </label>
          </div>
          <div className="max-h-48 overflow-y-auto rounded-panel border border-border text-xs">
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 border-b border-border bg-muted/50 text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5">Campaign</th>
                  <th className="px-2.5 py-1.5">New Date</th>
                  <th className="px-2.5 py-1.5">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {distributePreview.preview.map((item) => (
                  <tr key={item.rowId}>
                    <td className="max-w-[200px] truncate px-2.5 py-1.5 font-medium">
                      {item.title}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums">
                      {formatPlannedDateLabel(item.toDate)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums text-muted-foreground">
                      {item.toTime}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DialogFooter>
            <Button variant="outline" size="xs" onClick={() => setDistributeDialog(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              disabled={distributePreview.patches.length === 0}
              onClick={() => {
                onApplyPatches("Distribute dates daily", distributePreview.patches);
                setDistributeDialog(false);
              }}
            >
              Apply Schedule ({distributePreview.preview.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
