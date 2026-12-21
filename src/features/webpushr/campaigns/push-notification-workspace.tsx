"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Bell, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PushNotificationReportView } from "@/features/push-notifications/report-view";
import { useWebpushr } from "@/features/webpushr/use-webpushr";
import { resolveWebpushrBadge } from "@/features/webpushr/webpushr-integration";
import { useAuthSession } from "@/hooks/use-auth-context";
import { canConfigureIntegrations, canEditTimeline } from "@/lib/auth/permissions";
import { CAMPAIGN_DEFAULTS, campaignPeriodSchema } from "./model";
import { CampaignHistory } from "./campaign-history";
import { CampaignScheduler } from "./campaign-scheduler";

export type PushNotificationTab = "scheduler" | "history" | "report";

function parseTab(search: string): PushNotificationTab {
  if (!search) return "scheduler";
  const value = new URLSearchParams(search).get("tab");
  if (value === "history" || value === "report" || value === "scheduler") {
    return value;
  }
  return "scheduler";
}

function getSearchSnapshot() {
  return typeof window === "undefined" ? "" : window.location.search;
}

function subscribePopState(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function formatDomain(origin: string | null): string | null {
  if (!origin) return null;
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
}

export function PushNotificationWorkspace({
  initialTab,
  initialPeriod,
  localWebpushr,
}: {
  initialTab: PushNotificationTab;
  initialPeriod: string;
  localWebpushr: boolean;
}) {
  const { effectiveRole } = useAuthSession();
  const canEdit = canEditTimeline(effectiveRole);
  const canConfigure = canConfigureIntegrations(effectiveRole);

  const searchStr = useSyncExternalStore(
    subscribePopState,
    getSearchSnapshot,
    () => "",
  );
  const [selectedTab, setSelectedTab] = useState<PushNotificationTab | null>(null);
  const [period, setPeriod] = useState<string>(initialPeriod);

  const activeTab: PushNotificationTab =
    selectedTab ?? (searchStr ? parseTab(searchStr) : initialTab);

  const webpushr = useWebpushr(localWebpushr);
  const status = webpushr.query.data;
  const badge = resolveWebpushrBadge(status, {
    available: webpushr.available,
    isPending: webpushr.query.isPending,
    isError: webpushr.query.isError,
    lastTestErrorCode: webpushr.lastErrorCode,
  });

  const defaultTimezone = status?.timezone || CAMPAIGN_DEFAULTS.timezone;
  const defaultDeliveryTime = status?.defaultDeliveryTime || CAMPAIGN_DEFAULTS.deliveryTime;
  const websiteDomain = formatDomain(status?.websiteUrl ?? null);

  function selectTab(next: PushNotificationTab) {
    setSelectedTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }

  function selectPeriod(next: string) {
    const parsed = campaignPeriodSchema.safeParse(next);
    if (!parsed.success) return;
    setPeriod(parsed.data);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("period", parsed.data);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }

  return (
    <section aria-label="Push Notification workspace" className="w-full min-w-0">
      <Tabs
        value={activeTab}
        activationMode="manual"
        onValueChange={(value) => {
          if (value === "scheduler" || value === "history" || value === "report") {
            selectTab(value);
          }
        }}
        className="w-full min-w-0 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-0">
          <TabsList
            aria-label="Push Notification sections"
            className="gap-1 border-b-0"
          >
            <TabsTrigger value="scheduler" className="min-h-9 px-3 text-table">
              Campaign Scheduler
            </TabsTrigger>
            <TabsTrigger value="history" className="min-h-9 px-3 text-table">
              Campaign History
            </TabsTrigger>
            <TabsTrigger value="report" className="min-h-9 px-3 text-table">
              Performance Report
            </TabsTrigger>
          </TabsList>

          <div className="flex flex-wrap items-center gap-2 pb-1.5 text-xs">
            <Bell className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium text-foreground">Webpushr</span>
            <Badge variant={badge.variant}>{badge.label}</Badge>
            {status?.websiteName ? (
              <span className="hidden text-muted-foreground sm:inline">
                {status.websiteName}
                {websiteDomain ? ` (${websiteDomain})` : ""}
              </span>
            ) : null}
            {!status?.connected && canConfigure ? (
              <Link
                href="/integration#webpushr"
                className="inline-flex items-center gap-1 font-medium text-link hover:underline"
              >
                <span>Configure</span>
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </div>

        <TabsContent value="scheduler" className="mt-0">
          <CampaignScheduler
            period={period}
            onSelectPeriod={selectPeriod}
            defaultTimezone={defaultTimezone}
            defaultDeliveryTime={defaultDeliveryTime}
            websiteName={status?.websiteName ?? null}
            websiteDomain={websiteDomain}
            canEdit={canEdit}
            local={localWebpushr}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-0">
          <CampaignHistory
            period={period}
            onSelectPeriod={selectPeriod}
            defaultTimezone={defaultTimezone}
            defaultDeliveryTime={defaultDeliveryTime}
            websiteName={status?.websiteName ?? null}
            websiteDomain={websiteDomain}
            canEdit={canEdit}
            local={localWebpushr}
          />
        </TabsContent>

        <TabsContent value="report" className="mt-0">
          <PushNotificationReportView
            initialPeriod={period}
            embedded
            websiteName={status?.websiteName ?? null}
            websiteDomain={websiteDomain}
            localWebpushr={localWebpushr}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}
