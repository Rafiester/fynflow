"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import {
  buildMonthCalendarGrid,
  currentDateInTimeZone,
  formatPlannedDateLabel,
  utcIsoToLocalParts,
} from "./calendar-utils";
import {
  CampaignStatusBadge,
  getCampaignStatusMeta,
} from "./campaign-status-badge";
import type { PushCampaign } from "./model";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MAX_VISIBLE_PER_DAY = 3;

export function CampaignCalendar({
  period,
  timeZone,
  campaigns,
  canEdit,
  onSelectCampaign,
  onCreateOnDate,
}: {
  period: string;
  timeZone: string;
  campaigns: PushCampaign[];
  canEdit: boolean;
  onSelectCampaign: (campaign: PushCampaign) => void;
  onCreateOnDate: (date: string) => void;
}) {
  const [overflowDate, setOverflowDate] = useState<string | null>(null);
  const todayStr = useMemo(() => currentDateInTimeZone(timeZone), [timeZone]);
  const weeks = useMemo(() => buildMonthCalendarGrid(period), [period]);

  const byDate = useMemo(() => {
    const map = new Map<string, PushCampaign[]>();
    for (const c of campaigns) {
      const { date } = utcIsoToLocalParts(c.plannedAt, timeZone);
      const list = map.get(date);
      if (list) list.push(c);
      else map.set(date, [c]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt));
    }
    return map;
  }, [campaigns, timeZone]);

  const overflowCampaigns = overflowDate ? (byDate.get(overflowDate) ?? []) : [];
  const isSixWeeks = weeks.length >= 6;

  return (
    <div className="w-full min-w-0">
      <div className="overflow-x-auto overscroll-x-contain" data-lenis-prevent-horizontal="true">
        <div className="min-w-[720px]">
          <div className="grid grid-cols-7 border-b border-border bg-muted/40">
            {WEEKDAYS.map((day, index) => (
              <div
                key={day}
                className={cn(
                  "px-2 py-2 text-support font-medium text-muted-foreground",
                  index >= 5 && "bg-muted/60",
                )}
              >
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-border/70 border-b border-border/70">
            {weeks.flat().map((cell) => {
              const items = byDate.get(cell.date) ?? [];
              const visible = items.slice(0, MAX_VISIBLE_PER_DAY);
              const overflowCount = items.length - visible.length;
              const isToday = cell.date === todayStr;

              return (
                <div
                  key={cell.date}
                  onClick={(e) => {
                    if (!canEdit || !cell.inCurrentMonth) return;
                    if (e.target === e.currentTarget) {
                      onCreateOnDate(cell.date);
                    }
                  }}
                  className={cn(
                    "group flex flex-col gap-1 p-1.5 transition-colors",
                    isSixWeeks ? "min-h-24 lg:min-h-[96px]" : "min-h-24 lg:min-h-[112px]",
                    !cell.inCurrentMonth && "bg-muted/25 text-muted-foreground/60",
                    cell.inCurrentMonth && cell.isWeekend && "bg-muted/35",
                    canEdit && cell.inCurrentMonth && "cursor-pointer hover:bg-muted/60",
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={cn(
                        "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums",
                        isToday
                          ? "bg-primary font-semibold text-primary-foreground"
                          : cell.inCurrentMonth
                            ? "text-foreground"
                            : "text-muted-foreground/70",
                      )}
                    >
                      {cell.day}
                    </span>
                    {canEdit && cell.inCurrentMonth ? (
                      <button
                        type="button"
                        aria-label={`New campaign on ${cell.date}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCreateOnDate(cell.date);
                        }}
                        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-compact text-muted-foreground opacity-100 transition-opacity pointer-fine:opacity-0 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Plus className="size-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  <div className="flex flex-col gap-1">
                    {visible.map((campaign) => {
                      const { time } = utcIsoToLocalParts(campaign.plannedAt, timeZone);
                      const statusMeta = getCampaignStatusMeta(campaign.status);
                      return (
                        <button
                          key={campaign.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectCampaign(campaign);
                          }}
                          className="flex w-full cursor-pointer items-center gap-1.5 rounded-compact border border-border bg-card px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusMeta.dot)}
                            aria-hidden="true"
                          />
                          <span className="shrink-0 font-medium text-muted-foreground tabular-nums">
                            {time}
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {campaign.notificationTitle || campaign.campaignName}
                          </span>
                        </button>
                      );
                    })}

                    {overflowCount > 0 ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOverflowDate(cell.date);
                        }}
                        className="w-full cursor-pointer rounded-compact px-1.5 py-0.5 text-left text-[11px] font-medium text-link hover:bg-muted"
                      >
                        +{overflowCount} more
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <Dialog
        open={overflowDate !== null}
        onOpenChange={(open) => {
          if (!open) setOverflowDate(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {overflowDate ? formatPlannedDateLabel(overflowDate) : "Campaigns"}
            </DialogTitle>
            <DialogDescription>
              {overflowCampaigns.length} campaign{overflowCampaigns.length === 1 ? "" : "s"} planned for this date.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-1.5 overflow-y-auto">
            {overflowCampaigns.map((c) => {
              const { time } = utcIsoToLocalParts(c.plannedAt, timeZone);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setOverflowDate(null);
                    onSelectCampaign(c);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-panel border border-border bg-card px-3 py-2 text-left hover:bg-muted"
                >
                  <div className="min-w-0">
                    <div className="truncate text-table font-medium text-foreground">
                      {c.campaignName}
                    </div>
                    <div className="truncate text-xs text-muted-foreground tabular-nums">
                      {time} · {c.notificationTitle || "No notification title"}
                    </div>
                  </div>
                  <CampaignStatusBadge status={c.status} />
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
