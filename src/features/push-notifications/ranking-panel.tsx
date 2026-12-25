"use client";

import { PieChart as PieChartIcon } from "lucide-react";
import {
  Pie,
  PieChart,
  ResponsiveContainer,
  type PieLabelRenderProps,
} from "recharts";
import { Card } from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { ReportEmptyState } from "@/components/shared/reporting-tools";
import {
  CLICK_SHARE_LABEL,
  formatCount,
  type RankingItem,
  type RankingVisual,
  ZERO_CLICKS,
} from "./ranking-visual-data";
import styles from "./ranking-panel.module.css";

function ShareLabel({
  cx,
  cy,
  midAngle,
  innerRadius,
  outerRadius,
  payload,
}: PieLabelRenderProps) {
  const item = payload as RankingItem | undefined;
  if (!item?.labelOnSegment || typeof midAngle !== "number") return null;
  const radius = (Number(innerRadius) + Number(outerRadius)) / 2;
  const angle = (-midAngle * Math.PI) / 180;
  return (
    <text
      x={Number(cx) + radius * Math.cos(angle)}
      y={Number(cy) + radius * Math.sin(angle)}
      fill={item.ink}
      textAnchor="middle"
      dominantBaseline="central"
      className="font-sans text-[11px] font-semibold tabular-nums"
    >
      {item.shareLabel}
    </text>
  );
}

function compactTotalSize(label: string) {
  if (label.length > 12) return 12;
  if (label.length > 7) return 17;
  return 22;
}

export function RankingPanel({ ranking }: { ranking: RankingVisual }) {
  const { title, description, total, totalLabel, items } = ranking;
  const hasClicks = total > 0;

  return (
    <Card className="flex min-w-0 flex-col rounded-[10px] p-4">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold leading-snug tracking-tight text-foreground">
            {title}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        </div>
      </header>

      {!items.length ? (
        <ReportEmptyState
          icon={PieChartIcon}
          title="Awaiting notification data"
          description="Ranked performance will appear once notifications are entered."
          className="py-6"
        />
      ) : (
        <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
          <figure className="mx-auto shrink-0 space-y-1.5 sm:mx-0">
            <div className="relative h-[176px] w-[176px]">
              {hasClicks ? (
                <div
                  role="img"
                  aria-label={`${title} share of clicks chart, ${totalLabel} total clicks`}
                  className={`absolute inset-0 ${styles.entrance}`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart accessibilityLayer={false}>
                      <Pie
                        data={items}
                        nameKey="name"
                        dataKey="clicked"
                        startAngle={90}
                        endAngle={-270}
                        innerRadius="62%"
                        outerRadius="97%"
                        cornerRadius={3}
                        stroke="var(--surface)"
                        strokeWidth={2}
                        label={ShareLabel}
                        labelLine={false}
                        isAnimationActive={false}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div
                  aria-hidden="true"
                  className="absolute inset-[1.5%] rounded-full bg-muted"
                >
                  <div className="absolute inset-[18%] rounded-full bg-surface" />
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
                <span
                  className="font-semibold leading-tight text-foreground tabular-nums"
                  style={{ fontSize: compactTotalSize(totalLabel) }}
                >
                  {totalLabel}
                </span>
                <span className="text-[10.5px] font-medium text-muted-foreground">
                  Total Clicks
                </span>
              </div>
            </div>
            <figcaption className="text-center text-[11px] text-muted-foreground">
              {hasClicks ? CLICK_SHARE_LABEL : ZERO_CLICKS}
            </figcaption>
          </figure>

          <ol
            aria-label={`${title} ranked by clicks`}
            className="min-w-0 flex-1 divide-y divide-border/70"
          >
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-3 py-3 tabular-nums first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-1 size-2.5 shrink-0 rounded-[3px]"
                    style={{ backgroundColor: item.fill }}
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground wrap-anywhere">
                          {item.name}
                        </p>
                      </TooltipTrigger>
                      <TooltipContent>{item.name}</TooltipContent>
                    </Tooltip>
                    <div
                      aria-hidden="true"
                      className="h-1 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${item.comparison * 100}%`,
                          backgroundColor: item.fill,
                        }}
                      />
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-[13px] font-semibold leading-snug text-foreground">
                    {formatCount.format(item.clicked)}
                  </p>
                  <p className="text-[11px] leading-tight text-muted-foreground">
                    {hasClicks ? item.shareLabel : "0%"}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
  );
}
