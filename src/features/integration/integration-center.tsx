"use client";

import dynamic from "next/dynamic";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, HardDrive, Mail, Plug } from "lucide-react";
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
import { SectionMessage } from "@/components/ui/feedback";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { useAuthSession } from "@/hooks/use-auth-context";
import { cn } from "@/lib/utils/cn";
import { DAILY_SYNC_TIME_WIB, formatTimestampJakarta } from "@/lib/utils/date";
import type { KlaarinTab } from "@/features/klaarin/integration-view";
import { klaarinBadge, useKlaarinConnection } from "@/features/klaarin/connection-card";
import {
  KlaarinOverviewTab,
  resolveAutomationReadiness,
  type KlaarinCenterTab,
} from "@/features/klaarin/klaarin-overview-tab";
import type { KlaarinAutomationOverview } from "@/features/klaarin/schedule-model";
import { formatStatsRetrievedAt } from "@/features/mailjet/campaign-report-model";
import { useMailjet } from "@/features/mailjet/use-mailjet";
import { useWebpushr } from "@/features/webpushr/use-webpushr";
import { resolveWebpushrBadge } from "@/features/webpushr/webpushr-integration";
import { useObjectStorage } from "@/features/object-storage/use-object-storage";

const KlaarinProjectDirectoryCard = dynamic(
  () => import("@/features/klaarin/project-directory-card").then((m) => m.KlaarinProjectDirectoryCard),
  { ssr: false },
);

const KlaarinTaskCard = dynamic(
  () => import("@/features/klaarin/task-card").then((m) => m.KlaarinTaskCard),
  { ssr: false },
);

const KlaarinTeamWorkloadCard = dynamic(
  () => import("@/features/klaarin/team-workload-card").then((m) => m.KlaarinTeamWorkloadCard),
  { ssr: false },
);

const KlaarinScheduledSyncCard = dynamic(
  () => import("@/features/klaarin/scheduled-sync-card").then((m) => m.KlaarinScheduledSyncCard),
  { ssr: false },
);

const KlaarinWorkspace = dynamic(
  () => import("@/features/klaarin/integration-view").then((m) => m.KlaarinWorkspace),
  { ssr: false },
);

const MailjetWorkspace = dynamic(
  () => import("@/features/mailjet/integration-card").then((m) => m.MailjetWorkspace),
  { ssr: false },
);

const WebpushrWorkspace = dynamic(
  () => import("@/features/webpushr/webpushr-integration").then((m) => m.WebpushrWorkspace),
  { ssr: false },
);

const ObjectStorageWorkspace = dynamic(
  () => import("@/features/object-storage/object-storage-workspace").then((m) => m.ObjectStorageWorkspace),
  { ssr: false },
);

const klaarinCenterTabs: { id: KlaarinCenterTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "projects", label: "Projects" },
  { id: "tasks", label: "Tasks" },
  { id: "workload", label: "Teams & Workload" },
  { id: "automation", label: "Automation" },
];

function parseKlaarinSectionTab(search: string): KlaarinCenterTab {
  if (!search) return "overview";
  const tab = new URLSearchParams(search).get("tab");
  if (tab === "projects" || tab === "tasks" || tab === "workload" || tab === "automation") {
    return tab;
  }
  return "overview";
}

function getSearchSnapshot() {
  return typeof window === "undefined" ? "" : window.location.search;
}

function subscribePopState(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

type ProviderId = "klaarin" | "mailjet" | "webpushr" | "object_storage";

const countFormat = new Intl.NumberFormat("en-US");

function subscribeHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function getHashSnapshot() {
  return typeof window === "undefined" ? "" : window.location.hash;
}

function getServerHashSnapshot() {
  return "";
}

export function IntegrationCenter({
  localMailjet,
  localWebpushr = false,
  localObjectStorage = false,
}: {
  localMailjet: boolean;
  localWebpushr?: boolean;
  localObjectStorage?: boolean;
}) {
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getServerHashSnapshot,
  );
  const searchStr = useSyncExternalStore(
    subscribePopState,
    getSearchSnapshot,
    getServerHashSnapshot,
  );
  const [selectedProvider, setSelectedProvider] = useState<ProviderId | null>(
    null,
  );
  const [selectedKlaarinSection, setSelectedKlaarinSection] = useState<KlaarinCenterTab | null>(
    null,
  );
  const [klaarinTab, setKlaarinTab] = useState<KlaarinTab>("projects");
  const [mailjetDirty, setMailjetDirty] = useState(false);
  const [webpushrDirty, setWebpushrDirty] = useState(false);
  const [objectStorageDirty, setObjectStorageDirty] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<ProviderId | null>(null);

  const activeProvider: ProviderId =
    selectedProvider ??
    (hash === "#mailjet"
      ? "mailjet"
      : hash === "#webpushr"
        ? "webpushr"
        : hash === "#object-storage"
          ? "object_storage"
          : "klaarin");
  const activeKlaarinTab: KlaarinCenterTab =
    selectedKlaarinSection ?? parseKlaarinSectionTab(searchStr);

  const { dataset, isHydrated, isSyncing } = useReportingStore();
  const { effectiveRole, supabaseConfigured, user } = useAuthSession();
  const canConfigureKlaarin = supabaseConfigured && effectiveRole === "administrator";
  const klaarin = useKlaarinConnection(user?.id, canConfigureKlaarin);
  const automationOverview = useQuery({
    queryKey: ["klaarin-automation-overview", user?.id],
    enabled: canConfigureKlaarin,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<KlaarinAutomationOverview> => {
      const res = await fetch("/api/workspace/klaarin/schedule", { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw Error(body.error ?? "Could not load scheduled synchronization status.");
      return body;
    },
  });
  const automationReadiness = resolveAutomationReadiness(automationOverview.data);
  const mailjet = useMailjet(undefined, localMailjet);
  const webpushr = useWebpushr(localWebpushr);
  const objectStorage = useObjectStorage(localObjectStorage);

  function selectKlaarinSection(next: KlaarinCenterTab) {
    setSelectedKlaarinSection(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "overview") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }

  const activeProjects = useMemo(
    () => (supabaseConfigured ? [] : dataset.projects.filter((p) => !p.isArchived)),
    [supabaseConfigured, dataset.projects],
  );
  const connectedProjects = useMemo(() => {
    if (supabaseConfigured) return 0;
    const activeIds = new Set(activeProjects.map((p) => p.id));
    return dataset.integrations.filter(
      (i) => activeIds.has(i.projectId) && i.klaarinProjectId !== null,
    ).length;
  }, [supabaseConfigured, activeProjects, dataset.integrations]);

  const klaarinLastStatus = dataset.syncLogs[0]?.status;
  const klaarinStatus = supabaseConfigured
    ? klaarinBadge(klaarin, canConfigureKlaarin)
    : isSyncing
      ? { label: "Syncing…", variant: "info" as const }
      : klaarinLastStatus === "failed"
        ? { label: "Mock · Sync Failed", variant: "error" as const }
        : { label: "Mock Mode", variant: "info" as const };
  const klaarinCheck = klaarin.query.data?.details?.checkedAt;

  const mailjetStatus = mailjet.query.data?.status;
  const mailjetHasKeys =
    mailjetStatus?.credentialsConfigured ?? mailjetStatus?.connected;
  const mailjetBadge =
    mailjet.available && mailjet.query.isPending
      ? { label: "Checking…", variant: "neutral" as const }
      : mailjetStatus?.connected
        ? { label: "Connected", variant: "success" as const }
        : mailjet.query.isError
          ? { label: "Unavailable", variant: "error" as const }
          : mailjetHasKeys
            ? { label: "Ready to test", variant: "warning" as const }
            : { label: "Disconnected", variant: "neutral" as const };

  const webpushrStatus = webpushr.query.data;
  const webpushrBadge = resolveWebpushrBadge(webpushrStatus, {
    available: webpushr.available,
    isPending: webpushr.query.isPending,
    isError: webpushr.query.isError,
    lastTestErrorCode: webpushr.lastErrorCode,
  });

  function handleSelectProvider(next: ProviderId) {
    if (next === activeProvider) return;
    if (
      (activeProvider === "mailjet" && mailjetDirty) ||
      (activeProvider === "webpushr" && webpushrDirty) ||
      (activeProvider === "object_storage" && objectStorageDirty)
    ) {
      setPendingSwitch(next);
      return;
    }
    setSelectedProvider(next);
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        next === "mailjet"
          ? "#mailjet"
          : next === "webpushr"
            ? "#webpushr"
            : next === "object_storage"
              ? "#object-storage"
              : window.location.pathname,
      );
    }
  }

  return (
    <Tabs
      value={activeProvider}
      activationMode="manual"
      onValueChange={(value) => {
        if (
          value === "klaarin" ||
          value === "mailjet" ||
          value === "webpushr" ||
          value === "object_storage"
        ) {
          handleSelectProvider(value);
        }
      }}
      className="w-full min-w-0 space-y-6"
    >
      {/* Page Heading */}
      <header>
        <h2 className="text-section font-semibold text-foreground">
          Integrations
        </h2>
        <p className="mt-1 text-body text-muted-foreground">
          Configure connected data providers and manage synchronization
          settings.
        </p>
      </header>

      <TabsList aria-label="Integration providers" className="grid grid-cols-1 gap-3 overflow-visible border-0 p-0 sm:grid-cols-2 xl:grid-cols-4">
        <TabsTrigger
          value="klaarin"
          className="min-h-28 min-w-0 flex-col items-stretch justify-between rounded-panel border border-border bg-card p-3 text-left transition-colors hover:bg-muted data-[state=active]:border-status-info-border data-[state=active]:bg-status-info-surface/50"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border",
                  activeProvider === "klaarin"
                    ? "border-status-info-border bg-status-info-surface text-status-info-icon"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Plug className="size-4" />
              </span>
              <div>
                <div className="text-subsection font-semibold text-foreground">
                  Klaarin
                </div>
                <div className="text-xs text-muted-foreground">
                  Project Management
                </div>
              </div>
            </div>
            <Badge variant={klaarinStatus.variant}>{klaarinStatus.label}</Badge>
          </div>

          <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5 text-xs">
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">{supabaseConfigured ? "Access" : "Connected"}</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {supabaseConfigured ? "Read-only" : `${connectedProjects} of ${activeProjects.length} projects`}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Schedule</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {supabaseConfigured
                  ? (automationReadiness?.label ?? (canConfigureKlaarin ? "Checking…" : "Managed by admin"))
                  : dataset.settings.sync.dailyAutoSyncEnabled
                    ? `Daily ${DAILY_SYNC_TIME_WIB} WIB`
                    : "Paused"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">{supabaseConfigured ? "Last Check" : "Last Sync"}</dt>
              <dd
                className="mt-0.5 truncate font-medium text-foreground tabular-nums"
                suppressHydrationWarning
              >
                {supabaseConfigured
                  ? (klaarinCheck ? formatTimestampJakarta(klaarinCheck) : "Never")
                  : isHydrated
                  ? formatTimestampJakarta(dataset.lastSyncedAt)
                  : "07 Dec 2026, 09:00"}
              </dd>
            </div>
          </dl>
        </TabsTrigger>

        <TabsTrigger
          value="mailjet"
          className="min-h-28 min-w-0 flex-col items-stretch justify-between rounded-panel border border-border bg-card p-3 text-left transition-colors hover:bg-muted data-[state=active]:border-status-discovery-border data-[state=active]:bg-status-discovery-surface/50"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border",
                  activeProvider === "mailjet"
                    ? "border-status-discovery-border bg-status-discovery-surface text-status-discovery-icon"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Mail className="size-4" />
              </span>
              <div>
                <div className="text-subsection font-semibold text-foreground">
                  Mailjet
                </div>
                <div className="text-xs text-muted-foreground">
                  Email Marketing
                </div>
              </div>
            </div>
            <Badge variant={mailjetBadge.variant}>{mailjetBadge.label}</Badge>
          </div>

          <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5 text-xs">
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Campaigns</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {countFormat.format(mailjetStatus?.campaignCount ?? 0)}{" "}
                retrieved
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Sync Mode</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                Manual only
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Last Sync</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {mailjetStatus?.lastSyncAt
                  ? formatStatsRetrievedAt(mailjetStatus.lastSyncAt)
                  : "Never"}
              </dd>
            </div>
          </dl>
        </TabsTrigger>

        <TabsTrigger
          value="webpushr"
          className="min-h-28 min-w-0 flex-col items-stretch justify-between rounded-panel border border-border bg-card p-3 text-left transition-colors hover:bg-muted data-[state=active]:border-status-teal-border data-[state=active]:bg-status-teal-surface/50"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border",
                  activeProvider === "webpushr"
                    ? "border-status-teal-border bg-status-teal-surface text-status-teal-icon"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Bell className="size-4" />
              </span>
              <div>
                <div className="text-subsection font-semibold text-foreground">
                  Webpushr
                </div>
                <div className="text-xs text-muted-foreground">
                  Push Notification
                </div>
              </div>
            </div>
            <Badge variant={webpushrBadge.variant}>{webpushrBadge.label}</Badge>
          </div>

          <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5 text-xs">
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Website</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {webpushrStatus?.websiteName ?? "Not set"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Default Time</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {webpushrStatus
                  ? `${webpushrStatus.defaultDeliveryTime}${webpushrStatus.timezone === "Asia/Jakarta" ? " WIB" : ""}`
                  : "11:00 WIB"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Last Verified</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums" suppressHydrationWarning>
                {webpushrStatus?.verifiedAt
                  ? formatTimestampJakarta(webpushrStatus.verifiedAt)
                  : "Never"}
              </dd>
            </div>
          </dl>
        </TabsTrigger>

        <TabsTrigger
          value="object_storage"
          className="min-h-28 min-w-0 flex-col items-stretch justify-between rounded-panel border border-border bg-card p-3 text-left transition-colors hover:bg-muted data-[state=active]:border-status-neutral-border data-[state=active]:bg-muted/60"
        >
          {(() => {
            const conns = objectStorage.query.data?.connections ?? [];
            const connectedCount = conns.filter((c) => c.connectionStatus === "connected").length;
            const badge =
              objectStorage.available && objectStorage.query.isPending
                ? { label: "Checking…", variant: "neutral" as const }
                : connectedCount > 0
                  ? { label: "Connected", variant: "success" as const }
                  : conns.length > 0
                    ? { label: "Configured", variant: "info" as const }
                    : { label: "Optional", variant: "neutral" as const };
            return (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border",
                        activeProvider === "object_storage"
                          ? "border-border bg-background text-foreground"
                          : "border-border bg-muted/60 text-muted-foreground",
                      )}
                      aria-hidden="true"
                    >
                      <HardDrive className="size-4" />
                    </span>
                    <div>
                      <div className="text-subsection font-semibold text-foreground">
                        Object Storage
                      </div>
                      <div className="text-xs text-muted-foreground">
                        File &amp; Media Storage
                      </div>
                    </div>
                  </div>
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                </div>

                <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5 text-xs">
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">Connections</dt>
                    <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                      {conns.length} saved
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">Active</dt>
                    <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                      {connectedCount} verified
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">Default</dt>
                    <dd className="mt-0.5 truncate font-medium text-foreground">
                      Optional
                    </dd>
                  </div>
                </dl>
              </>
            );
          })()}
        </TabsTrigger>
      </TabsList>

      <TabsContent value={activeProvider}>
        {activeProvider === "klaarin" ? (
          supabaseConfigured ? (
            <Tabs
              value={activeKlaarinTab}
              activationMode="manual"
              onValueChange={(value) => {
                if (
                  value === "overview" ||
                  value === "projects" ||
                  value === "tasks" ||
                  value === "workload" ||
                  value === "automation"
                ) {
                  selectKlaarinSection(value);
                }
              }}
              className="min-w-0 space-y-4"
            >
              <TabsList aria-label="Klaarin integration sections" className="gap-1 border-b border-border">
                {klaarinCenterTabs.map((tab) => (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    className="min-h-9 px-3 text-table data-[state=active]:border-primary data-[state=active]:text-foreground"
                  >
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>

              {activeKlaarinTab === "overview" ? (
                <TabsContent value="overview" className="mt-0">
                  <KlaarinOverviewTab
                    connectionState={klaarin}
                    automationQuery={automationOverview}
                    canConfigure={canConfigureKlaarin}
                    onNavigateTab={selectKlaarinSection}
                  />
                </TabsContent>
              ) : null}

              {activeKlaarinTab === "projects" ? (
                <TabsContent value="projects" className="mt-0">
                  {canConfigureKlaarin ? (
                    <KlaarinProjectDirectoryCard
                      key={`proj-dir-${user?.id}`}
                      accountId={user?.id}
                      connection={klaarin.query.data}
                    />
                  ) : (
                    <SectionMessage>
                      Only FynFlow administrators can synchronize or manage Klaarin project mappings.
                    </SectionMessage>
                  )}
                </TabsContent>
              ) : null}

              {activeKlaarinTab === "tasks" ? (
                <TabsContent value="tasks" className="mt-0">
                  {canConfigureKlaarin ? (
                    <KlaarinTaskCard
                      key={user?.id}
                      accountId={user?.id}
                      connection={klaarin.query.data}
                      onOpenProjects={() => selectKlaarinSection("projects")}
                    />
                  ) : (
                    <SectionMessage>
                      Only FynFlow administrators can run or inspect Klaarin task synchronizations here.
                    </SectionMessage>
                  )}
                </TabsContent>
              ) : null}

              {activeKlaarinTab === "workload" ? (
                <TabsContent value="workload" className="mt-0">
                  {canConfigureKlaarin ? (
                    <KlaarinTeamWorkloadCard
                      key={`workload-${user?.id}`}
                      accountId={user?.id}
                      connection={klaarin.query.data}
                      onUpgradePermissions={() => klaarin.action.mutate("upgrade")}
                      upgrading={klaarin.action.isPending && klaarin.action.variables === "upgrade"}
                    />
                  ) : (
                    <SectionMessage>
                      Only FynFlow administrators can configure Klaarin teams and workload data sources.
                    </SectionMessage>
                  )}
                </TabsContent>
              ) : null}

              {activeKlaarinTab === "automation" ? (
                <TabsContent value="automation" className="mt-0">
                  {canConfigureKlaarin ? (
                    <KlaarinScheduledSyncCard
                      key={`schedule-${user?.id}`}
                      accountId={user?.id}
                      connection={klaarin.query.data}
                    />
                  ) : (
                    <SectionMessage>
                      Only FynFlow administrators can configure or run automatic Klaarin synchronization.
                    </SectionMessage>
                  )}
                </TabsContent>
              ) : null}
            </Tabs>
          ) : (
            <KlaarinWorkspace activeTab={klaarinTab} onTabChange={setKlaarinTab} />
          )
        ) : activeProvider === "mailjet" ? (
          <MailjetWorkspace
            local={localMailjet}
            mailjet={mailjet}
            onDirtyChange={setMailjetDirty}
          />
        ) : activeProvider === "webpushr" ? (
          <WebpushrWorkspace
            webpushr={webpushr}
            local={localWebpushr}
            onDirtyChange={setWebpushrDirty}
          />
        ) : (
          <ObjectStorageWorkspace
            storage={objectStorage}
            onDirtyChange={setObjectStorageDirty}
          />
        )}
      </TabsContent>

      {/* Unsaved Changes Confirmation when Switching Providers */}
      <Dialog
        open={pendingSwitch !== null}
        onOpenChange={(open) => !open && setPendingSwitch(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard unsaved credentials?</DialogTitle>
            <DialogDescription>
              You have unsaved{" "}
              {activeProvider === "webpushr"
                ? "Webpushr"
                : activeProvider === "object_storage"
                  ? "Object Storage"
                  : "Mailjet"}{" "}
              credentials entered. Switching providers will clear those fields.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPendingSwitch(null)}
            >
              Stay Here
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const target = pendingSwitch;
                setPendingSwitch(null);
                setMailjetDirty(false);
                setWebpushrDirty(false);
                setObjectStorageDirty(false);
                if (target) {
                  setSelectedProvider(target);
                  if (typeof window !== "undefined") {
                    window.history.replaceState(
                      null,
                      "",
                      target === "mailjet"
                        ? "#mailjet"
                        : target === "webpushr"
                          ? "#webpushr"
                          : target === "object_storage"
                            ? "#object-storage"
                            : window.location.pathname,
                    );
                  }
                }
              }}
            >
              Discard &amp; Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}
