"use client";

import dynamic from "next/dynamic";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/controls";
import { useState, useSyncExternalStore } from "react";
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
import type { KlaarinTab } from "@/features/klaarin/integration-view";
import { klaarinBadge, useKlaarinConnection } from "@/features/klaarin/connection-card";
import {
  KlaarinOverviewTab,
  type KlaarinCenterTab,
} from "@/features/klaarin/klaarin-overview-tab";
import type { KlaarinAutomationOverview } from "@/features/klaarin/schedule-model";
import { useMailjet } from "@/features/mailjet/use-mailjet";
import { useWebpushr } from "@/features/webpushr/use-webpushr";
import { useWebpushrConnections } from "@/features/webpushr/use-webpushr-connections";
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

function shortenStatusLabel(label: string): string {
  const normalized = label.trim().toLowerCase();
  if (normalized.includes("reauthorization")) return "Reauthorize";
  if (normalized.includes("verification failed") || normalized.includes("sync failed")) return "Failed";
  if (normalized === "ready to test") return "Ready";
  if (normalized === "not configured") return "Optional";
  return label;
}

function IntegrationProviderCard({
  value,
  active,
  icon: Icon,
  name,
  description,
  statusLabel,
  statusVariant,
}: {
  value: ProviderId;
  active: boolean;
  icon: React.ComponentType<{ className?: string }>;
  name: string;
  description: string;
  statusLabel: string;
  statusVariant: "success" | "warning" | "error" | "info" | "neutral" | "discovery" | "teal";
}) {
  const shortLabel = shortenStatusLabel(statusLabel);
  const showFullTooltip = shortLabel !== statusLabel;

  const badge = (
    <Badge
      variant={statusVariant}
      className="max-w-full whitespace-normal wrap-anywhere font-normal"
    >
      {shortLabel}
    </Badge>
  );

  return (
    <TabsTrigger
      value={value}
      className={cn(
        "group flex min-h-14 min-w-0 flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-card px-3 py-2 sm:min-h-24 sm:flex-col sm:items-start sm:p-4 text-left transition-[background-color,border-color] duration-(--motion-control) hover:border-input-border-hover hover:bg-surface focus-visible:outline-offset-[-2px]",
        "data-[state=active]:border-primary data-[state=active]:ring-1 data-[state=active]:ring-primary data-[state=active]:bg-card data-[state=active]:hover:bg-primary-subtle/50",
      )}
    >
      <div className="min-w-0 space-y-2 sm:w-full">
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "inline-flex size-8 shrink-0 items-center justify-center rounded-control border transition-colors duration-(--motion-control)",
              active
                ? "border-primary/35 bg-primary-subtle text-primary"
                : "border-border bg-surface text-icon group-hover:text-foreground",
            )}
            aria-hidden="true"
          >
            <Icon className="size-4" />
          </span>
          <span className="min-w-0 text-body sm:text-subsection font-semibold leading-tight text-foreground">
            {name}
          </span>
        </div>
        <p className="sr-only text-table font-normal leading-snug text-helper-text sm:not-sr-only">
          {description}
        </p>
      </div>

      <div className="flex max-w-full items-center sm:w-full sm:pt-0.5">
        {showFullTooltip ? (
          <Tooltip>
            <TooltipTrigger asChild>{badge}</TooltipTrigger>
            <TooltipContent>{statusLabel}</TooltipContent>
          </Tooltip>
        ) : (
          badge
        )}
      </div>
    </TabsTrigger>
  );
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
  const [webpushrDemoActive, setWebpushrDemoActive] = useState(false);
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

  const { dataset, isSyncing } = useReportingStore();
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

  const klaarinLastStatus = dataset.syncLogs[0]?.status;
  const klaarinStatus = supabaseConfigured
    ? klaarinBadge(klaarin, canConfigureKlaarin)
    : isSyncing
      ? { label: "Syncing…", variant: "info" as const }
      : klaarinLastStatus === "failed"
        ? { label: "Mock · Sync Failed", variant: "error" as const }
        : { label: "Mock Mode", variant: "info" as const };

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

  const webpushrConnections = useWebpushrConnections(localWebpushr);
  const webpushrMultiList = webpushrConnections.query.data?.connections ?? [];
  const webpushrConnectedCount = webpushrMultiList.filter(
    (c) => c.enabled && c.connectionStatus === "connected",
  ).length;
  const webpushrStatus = webpushr.query.data;
  const webpushrBadge = webpushrDemoActive
    ? { label: "Demo Mode", variant: "warning" as const }
    : !webpushrConnections.query.isError && webpushrMultiList.length > 0
      ? webpushrConnectedCount > 0
        ? {
            label:
              webpushrConnectedCount > 1
                ? `${webpushrConnectedCount} Connected`
                : "Connected",
            variant: "success" as const,
          }
        : { label: "Configured", variant: "info" as const }
      : resolveWebpushrBadge(webpushrStatus, {
          available: webpushr.available,
          isPending: webpushr.query.isPending,
          isError: webpushr.query.isError,
          lastTestErrorCode: webpushr.lastErrorCode,
        });

  const objConns = objectStorage.query.data?.connections ?? [];
  const objConnectedCount = objConns.filter((c) => c.connectionStatus === "connected").length;
  const objBadge =
    objectStorage.available && objectStorage.query.isPending
      ? { label: "Checking…", variant: "neutral" as const }
      : objectStorage.query.isError
        ? { label: "Unavailable", variant: "error" as const }
        : objConnectedCount > 0
          ? { label: "Connected", variant: "success" as const }
          : objConns.length > 0
            ? { label: "Configured", variant: "info" as const }
            : { label: "Optional", variant: "neutral" as const };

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
      className="w-full min-w-0 space-y-5"
    >
      {/* Page Heading */}
      <header className="space-y-1">
        <h2 className="text-subsection font-semibold text-foreground">
          Integrations
        </h2>
        <p className="text-table font-normal text-muted-foreground">
          Configure connected data providers and manage synchronization settings.
        </p>
      </header>

      <TabsList
        aria-label="Integration providers"
        className="grid grid-cols-1 gap-2 overflow-visible border-0 p-0.5 sm:grid-cols-2 xl:grid-cols-4"
      >
        <IntegrationProviderCard
          value="klaarin"
          active={activeProvider === "klaarin"}
          icon={Plug}
          name="Klaarin"
          description="Project Management"
          statusLabel={klaarinStatus.label}
          statusVariant={klaarinStatus.variant}
        />
        <IntegrationProviderCard
          value="mailjet"
          active={activeProvider === "mailjet"}
          icon={Mail}
          name="Mailjet"
          description="Email Marketing"
          statusLabel={mailjetBadge.label}
          statusVariant={mailjetBadge.variant}
        />
        <IntegrationProviderCard
          value="webpushr"
          active={activeProvider === "webpushr"}
          icon={Bell}
          name="Webpushr"
          description="Push Notification"
          statusLabel={webpushrBadge.label}
          statusVariant={webpushrBadge.variant}
        />
        <IntegrationProviderCard
          value="object_storage"
          active={activeProvider === "object_storage"}
          icon={HardDrive}
          name="Object Storage"
          description="File & Media Storage"
          statusLabel={objBadge.label}
          statusVariant={objBadge.variant}
        />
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
                    className="min-h-9 px-3 text-table data-[state=active]:border-primary data-[state=active]:text-primary-deep"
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
            onDemoModeChange={setWebpushrDemoActive}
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
