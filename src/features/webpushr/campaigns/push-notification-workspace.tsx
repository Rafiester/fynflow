"use client";

import Link from "next/link";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PushNotificationReportView } from "@/features/push-notifications/report-view";
import { ActiveWebsiteSelector, formatDomain } from "@/features/webpushr/active-website-selector";
import {
  buildDemoWebsiteConnections,
  DEMO_METRICS_BY_CONNECTION,
} from "@/features/webpushr/connections-demo-fixtures";
import {
  readSavedActiveConnectionId,
  useWebpushrConnections,
  writeSavedActiveConnectionId,
} from "@/features/webpushr/use-webpushr-connections";
import { useAuthSession } from "@/hooks/use-auth-context";
import { canConfigureIntegrations, canEditTimeline } from "@/lib/auth/permissions";
import { CAMPAIGN_DEFAULTS, campaignPeriodSchema } from "./model";
import { CampaignHistory } from "./campaign-history";
import { CampaignScheduler } from "./campaign-scheduler";
import {
  EMPTY_WEBSITE_GUARDS,
  resolveWebsiteSwitchDecision,
  type WebsiteGuardMap,
  type WebsiteTabGuardState,
} from "./switch-guard";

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

export function PushNotificationWorkspace({
  initialTab,
  initialPeriod,
  localWebpushr,
}: {
  initialTab: PushNotificationTab;
  initialPeriod: string;
  localWebpushr: boolean;
}) {
  const isDevEnvironment = process.env.NODE_ENV !== "production";
  const { effectiveRole, user } = useAuthSession();
  const queryClient = useQueryClient();
  const canEdit = canEditTimeline(effectiveRole);
  const canConfigure = canConfigureIntegrations(effectiveRole);

  const searchStr = useSyncExternalStore(
    subscribePopState,
    getSearchSnapshot,
    () => "",
  );
  const [selectedTab, setSelectedTab] = useState<PushNotificationTab | null>(null);
  const [period, setPeriod] = useState<string>(initialPeriod);
  const [demoMode, setDemoMode] = useState(false);
  const [demoConnections] = useState(() =>
    isDevEnvironment ? buildDemoWebsiteConnections() : [],
  );
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(() =>
    readSavedActiveConnectionId(localWebpushr ? "local" : user?.id),
  );
  const [guards, setGuards] = useState<WebsiteGuardMap>(EMPTY_WEBSITE_GUARDS);
  const [pendingConnectionId, setPendingConnectionId] = useState<string | null>(null);
  const [switchBlockedNotice, setSwitchBlockedNotice] = useState<string | null>(null);

  const handleSchedulerGuard = useCallback((state: WebsiteTabGuardState) => {
    setGuards((prev) =>
      prev.scheduler.dirty === state.dirty && prev.scheduler.busy === state.busy
        ? prev
        : { ...prev, scheduler: state },
    );
  }, []);
  const handleHistoryGuard = useCallback((state: WebsiteTabGuardState) => {
    setGuards((prev) =>
      prev.history.dirty === state.dirty && prev.history.busy === state.busy
        ? prev
        : { ...prev, history: state },
    );
  }, []);
  const handleReportGuard = useCallback((state: WebsiteTabGuardState) => {
    setGuards((prev) =>
      prev.report.dirty === state.dirty && prev.report.busy === state.busy
        ? prev
        : { ...prev, report: state },
    );
  }, []);

  const activeTab: PushNotificationTab =
    selectedTab ?? (searchStr ? parseTab(searchStr) : initialTab);

  const connectionsHook = useWebpushrConnections(localWebpushr);
  const connections = useMemo(
    () => (demoMode ? demoConnections : (connectionsHook.query.data?.connections ?? [])),
    [demoMode, demoConnections, connectionsHook.query.data?.connections],
  );

  // Never auto-select Production. Only honor an explicitly persisted user choice.
  const activeConnection = useMemo(
    () => connections.find((c) => c.id === selectedConnectionId) ?? null,
    [connections, selectedConnectionId],
  );

  const defaultTimezone = activeConnection?.timezone || CAMPAIGN_DEFAULTS.timezone;
  const defaultDeliveryTime =
    activeConnection?.defaultDeliveryTime || CAMPAIGN_DEFAULTS.deliveryTime;
  const websiteDomain = activeConnection ? formatDomain(activeConnection.websiteUrl) : null;

  function commitWebsiteSwitch(nextId: string) {
    setPendingConnectionId(null);
    setSwitchBlockedNotice(null);
    setGuards(EMPTY_WEBSITE_GUARDS);
    setSelectedConnectionId(nextId);
    // Never persist dev-only demo connection UUIDs into real user preferences.
    if (!demoMode) {
      writeSavedActiveConnectionId(localWebpushr ? "local" : user?.id, nextId);
    }
    // Cancel and invalidate stale website-scoped queries immediately.
    // Server-side scheduling batches are never interrupted.
    void queryClient.cancelQueries({ queryKey: ["webpushr-campaigns"] });
    void queryClient.cancelQueries({ queryKey: ["webpushr-campaign-stats"] });
    void queryClient.invalidateQueries({ queryKey: ["webpushr-campaigns"] });
    void queryClient.invalidateQueries({ queryKey: ["webpushr-campaign-stats"] });
    void queryClient.invalidateQueries({ queryKey: ["webpushr-automatic-report"] });
    void queryClient.invalidateQueries({ queryKey: ["webpushr-schedule-batches"] });
  }

  function handleSelectWebsite(nextId: string) {
    const decision = resolveWebsiteSwitchDecision(
      activeConnection?.id ?? null,
      nextId,
      guards,
    );
    if (decision === "noop") return;
    if (decision === "blocked") {
      setSwitchBlockedNotice(
        "Wait for the active operation to finish before switching websites.",
      );
      window.setTimeout(() => {
        setSwitchBlockedNotice((curr) =>
          curr === "Wait for the active operation to finish before switching websites."
            ? null
            : curr,
        );
      }, 4500);
      return;
    }
    if (decision === "confirm") {
      setPendingConnectionId(nextId);
      return;
    }
    commitWebsiteSwitch(nextId);
  }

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

          <div className="flex flex-wrap items-center gap-2">
            {isDevEnvironment ? (
              demoMode ? (
                <div className="flex items-center gap-1.5 pb-1.5">
                  <Badge variant="warning">DEMO</Badge>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setDemoMode(false);
                      setSelectedConnectionId(
                        readSavedActiveConnectionId(localWebpushr ? "local" : user?.id),
                      );
                    }}
                  >
                    Exit Demo
                  </Button>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  size="xs"
                  className="mb-1.5"
                  onClick={() => {
                    setDemoMode(true);
                    if (demoConnections[1]) setSelectedConnectionId(demoConnections[1].id);
                  }}
                >
                  <FlaskConical className="size-3.5" aria-hidden="true" />
                  <span>Demo Sites</span>
                </Button>
              )
            ) : null}
            <ActiveWebsiteSelector
              connections={connections}
              activeConnection={activeConnection}
              canConfigure={canConfigure}
              loading={!demoMode && connectionsHook.query.isPending}
              onSelect={handleSelectWebsite}
            />
          </div>
        </div>

        {switchBlockedNotice ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-panel border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{switchBlockedNotice}</span>
          </div>
        ) : null}

        {demoMode ? (
          <div
            role="status"
            className="space-y-2 rounded-panel border border-border bg-muted/35 px-3 py-2 text-xs text-muted-foreground"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Demo mode — No notifications will be sent.</span>
              </div>
              {activeConnection ? (
                <span className="font-mono text-[11px] text-foreground">
                  {activeConnection.websiteName} · Default {defaultDeliveryTime} ({defaultTimezone})
                </span>
              ) : null}
            </div>
            {activeConnection && DEMO_METRICS_BY_CONNECTION[activeConnection.id] ? (
              (() => {
                const m = DEMO_METRICS_BY_CONNECTION[activeConnection.id]!;
                return (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-border/70 pt-1.5 text-[11px] tabular-nums">
                    <span>
                      Campaigns: <strong className="text-foreground">{m.campaigns}</strong>
                    </span>
                    <span>
                      Scheduled: <strong className="text-foreground">{m.scheduled}</strong>
                    </span>
                    <span>
                      Sent: <strong className="text-foreground">{m.sent}</strong>
                    </span>
                    <span>
                      Delivered:{" "}
                      <strong className="text-foreground">{m.delivered.toLocaleString("en-US")}</strong>
                    </span>
                    <span>
                      Clicked:{" "}
                      <strong className="text-foreground">{m.clicked.toLocaleString("en-US")}</strong>
                    </span>
                  </div>
                );
              })()
            ) : null}
          </div>
        ) : null}

        {activeConnection?.environment === "staging" ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-panel border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>Staging environment</strong> — Notifications target the selected staging
              website.
            </span>
          </div>
        ) : null}

        {connections.length > 0 && !activeConnection && activeTab !== "report" ? (
          <div className="rounded-panel border border-border bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Select a Webpushr website</p>
            <p className="mt-1">
              Choose a website from the selector above to view campaigns, drafts, and history.
              Manual Performance Report remains available.
            </p>
          </div>
        ) : null}

        {connections.length === 0 && !connectionsHook.query.isPending && activeTab !== "report" ? (
          <div className="rounded-panel border border-border bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
            <p className="font-medium text-foreground">No Webpushr website connected</p>
            <p className="mt-1">
              Manual Performance Report remains available without a website connection.
            </p>
            {canConfigure ? (
              <Link
                href="/integration#webpushr"
                className="mt-3 inline-flex items-center rounded-control border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                Configure Webpushr
              </Link>
            ) : null}
          </div>
        ) : null}

        <TabsContent value="scheduler" className="mt-0">
          <CampaignScheduler
            key={activeConnection?.id ?? "none"}
            period={period}
            onSelectPeriod={selectPeriod}
            defaultTimezone={defaultTimezone}
            defaultDeliveryTime={defaultDeliveryTime}
            environment={activeConnection?.environment}
            connectionId={activeConnection?.id ?? null}
            websiteName={activeConnection?.websiteName ?? null}
            websiteDomain={websiteDomain}
            canEdit={canEdit}
            local={localWebpushr}
            onGuardChange={handleSchedulerGuard}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-0">
          <CampaignHistory
            key={activeConnection?.id ?? "none"}
            period={period}
            onSelectPeriod={selectPeriod}
            defaultTimezone={defaultTimezone}
            defaultDeliveryTime={defaultDeliveryTime}
            connectionId={activeConnection?.id ?? null}
            websiteName={activeConnection?.websiteName ?? null}
            websiteDomain={websiteDomain}
            canEdit={canEdit}
            local={localWebpushr}
            onGuardChange={handleHistoryGuard}
          />
        </TabsContent>

        <TabsContent value="report" className="mt-0">
          <PushNotificationReportView
            key={activeConnection?.id ?? "none"}
            initialPeriod={period}
            embedded
            connectionId={activeConnection?.id ?? null}
            websiteName={activeConnection?.websiteName ?? null}
            websiteDomain={websiteDomain}
            localWebpushr={localWebpushr}
            onGuardChange={handleReportGuard}
          />
        </TabsContent>
      </Tabs>

      <Dialog
        open={pendingConnectionId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingConnectionId(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              Switching websites will discard your unsaved changes.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPendingConnectionId(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (pendingConnectionId) commitWebsiteSwitch(pendingConnectionId);
              }}
            >
              Discard &amp; Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
