"use client";

import { DataTable, TableViewport } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toast } from "@/components/ui/feedback";
import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import {
  canConfigureIntegrations,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { integrationConfigSchema } from "@/lib/validation/schemas";
import {
  DAILY_SYNC_TIME_WIB,
  formatTimestampJakarta,
  getNextDailySyncJakarta,
} from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";
import type { MockConnectionTestResult } from "@/services/repositories/reporting-repository";
import type {
  IntegrationMode,
  Project,
  ProjectIntegration,
  TaskMapping,
} from "@/types/domain";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TaskStatusBadge } from "@/components/shared/status-badges";

export type KlaarinTab =
  | "projects"
  | "rules"
  | "unmapped"
  | "history"
  | "settings";

const SYNC_BEHAVIOR_ITEMS = [
  {
    label: "New tasks",
    detail:
      "Added into matching weekly buckets without duplicating existing entries.",
  },
  {
    label: "Title updates",
    detail:
      "Linked timeline comments refresh directly from the verbatim source title.",
  },
  {
    label: "Date changes",
    detail:
      "Weekly bucket placement (W1–W4) recalculates automatically across overlapped weeks.",
  },
  {
    label: "Assignee changes",
    detail: "Cross-project developer workload updates automatically.",
  },
  {
    label: "Completed or removed tasks",
    detail:
      "Task status updates while preserving historical reporting records and audit trails.",
  },
  {
    label: "Sync failures",
    detail:
      "The previously synchronized snapshot remains intact with no data loss.",
  },
  {
    label: "Manual overrides",
    detail:
      "Stored separately and protected — synchronization never overwrites active manual overrides.",
  },
];

const MODE_META: Record<
  IntegrationMode,
  { label: string; dotClass: string; textClass: string }
> = {
  hybrid: {
    label: "Hybrid",
    dotClass: "bg-primary",
    textClass: "text-foreground",
  },
  klaarin_connected: {
    label: "Klaarin Sync",
    dotClass: "bg-success",
    textClass: "text-foreground",
  },
  standalone: {
    label: "Standalone",
    dotClass: "bg-muted-foreground/50",
    textClass: "text-muted-foreground",
  },
};

function projectInitials(project: Project): {
  chip: string;
  showCode: boolean;
} {
  const codeLower = project.code.trim().toLowerCase();
  const nameLower = project.name.trim().toLowerCase();
  if (codeLower && !nameLower.includes(codeLower)) {
    return { chip: project.code.slice(0, 4).toUpperCase(), showCode: true };
  }
  const words = project.name.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`
      : project.name.slice(0, 2);
  return { chip: initials.toUpperCase(), showCode: false };
}

function formatCompactJakarta(iso: string | null | undefined, hydrated: boolean) {
  if (!iso) return { short: "Never", full: "Never synced" };
  if (!hydrated) return { short: "07 Dec, 09:00", full: "07 Dec 2026, 09:00 WIB" };
  const full = `${formatTimestampJakarta(iso)} WIB`;
  const parts = full.split(",");
  if (parts.length === 2) {
    const dayMonth = parts[0]?.split(" ").slice(0, 2).join(" ");
    const time = parts[1]?.replace(" WIB", "").trim();
    if (dayMonth && time) {
      return { short: `${dayMonth}, ${time}`, full };
    }
  }
  return { short: full, full };
}

export function KlaarinWorkspace({
  activeTab: controlledTab,
  onTabChange,
}: {
  activeTab?: KlaarinTab;
  onTabChange?: (tab: KlaarinTab) => void;
}) {
  const { effectiveRole } = useAuthSession();
  const canConfigure = canConfigureIntegrations(effectiveRole);
  const canSync = canTriggerSync(effectiveRole);
  const {
    dataset,
    isHydrated,
    isSyncing,
    isGlobalSyncing,
    syncingProjectIds,
    simulateSync,
    createProject,
    updateIntegration,
    disconnectIntegration,
    updateSettings,
    mapTaskToRow,
    addTaskMapping,
    toggleTaskMapping,
    testMockConnection,
  } = useReportingStore();

  const [internalTab, setInternalTab] = useState<KlaarinTab>("projects");
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = onTabChange ?? setInternalTab;

  // Projects tab filters
  const [projectSearch, setProjectSearch] = useState("");
  const [modeFilter, setModeFilter] = useState<"all" | IntegrationMode>("all");

  // Add / Edit project mapping dialog
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<Project | null>(
    null,
  );
  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    dataset.projects[0]?.id ?? "",
  );
  const [newProjectCode, setNewProjectCode] = useState("");
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDept, setNewProjectDept] = useState("Web Engineering");
  const [klaarinIdInput, setKlaarinIdInput] = useState("");
  const [klaarinNameInput, setKlaarinNameInput] = useState("");
  const [syncStartDate, setSyncStartDate] = useState("2026-12-01");
  const [autoSync, setAutoSync] = useState(true);
  const [defaultRowName, setDefaultRowName] = useState("Maintenance");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<MockConnectionTestResult | null>(
    null,
  );

  // Add Rule modal
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [ruleProjectId, setRuleProjectId] = useState(
    dataset.projects[0]?.id ?? "",
  );
  const [ruleType, setRuleType] = useState<TaskMapping["ruleType"]>("tag");
  const [ruleMatchValue, setRuleMatchValue] = useState("");
  const [ruleTargetRowId, setRuleTargetRowId] = useState("");
  const [ruleEnabled, setRuleEnabled] = useState(true);
  const [ruleError, setRuleError] = useState<string | null>(null);

  // Sync history expanded rows
  const [expandedLogIds, setExpandedLogIds] = useState<Set<string>>(
    () => new Set(),
  );

  // Settings collapsible behavior disclosure
  const [behaviorOpen, setBehaviorOpen] = useState(false);

  // Klaarin sync toast
  const [syncToast, setSyncToast] = useState<{
    kind: "success" | "error";
    text: string;
    id: number;
  } | null>(null);

  const activeProjects = useMemo(
    () => dataset.projects.filter((p) => !p.isArchived),
    [dataset.projects],
  );

  const projectMap = useMemo(
    () => new Map(dataset.projects.map((p) => [p.id, p])),
    [dataset.projects],
  );

  const integrationByProject = useMemo(
    () => new Map(dataset.integrations.map((i) => [i.projectId, i])),
    [dataset.integrations],
  );

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return activeProjects.filter((project) => {
      if (modeFilter !== "all" && project.integrationMode !== modeFilter) {
        return false;
      }
      if (!q) return true;
      const integration = integrationByProject.get(project.id);
      return [
        project.name,
        project.code,
        integration?.klaarinProjectName,
        integration?.klaarinProjectId
          ? String(integration.klaarinProjectId)
          : null,
      ].some((value) => value?.toLowerCase().includes(q));
    });
  }, [activeProjects, integrationByProject, modeFilter, projectSearch]);

  const unmappedTasks = useMemo(
    () =>
      dataset.klaarinTasks.filter(
        (t) => t.rowId === null && t.status !== "removed",
      ),
    [dataset.klaarinTasks],
  );

  const ruleProjectRows = useMemo(
    () => dataset.timelineRows.filter((r) => r.projectId === ruleProjectId),
    [dataset.timelineRows, ruleProjectId],
  );

  function showToast(kind: "success" | "error", text: string) {
    const id = Date.now();
    setSyncToast({ kind, text, id });
    window.setTimeout(() => {
      setSyncToast((current) => (current?.id === id ? null : current));
    }, 4000);
  }

  async function handleKlaarinSync(projectId?: string) {
    try {
      await simulateSync(projectId);
      const targetName = projectId
        ? projectMap.get(projectId)?.name ?? "project"
        : "all connected projects";
      showToast("success", `Klaarin mock sync completed for ${targetName}.`);
    } catch (failure) {
      showToast(
        "error",
        failure instanceof Error
          ? failure.message
          : "Klaarin synchronization failed. Try again.",
      );
    }
  }

  const openAddDialog = () => {
    setEditingProjectId(null);
    setTargetMode("existing");
    setSelectedProjectId(activeProjects[0]?.id ?? "");
    setNewProjectCode("");
    setNewProjectName("");
    setKlaarinIdInput("");
    setKlaarinNameInput("");
    setSyncStartDate("2026-12-01");
    setAutoSync(true);
    setDefaultRowName("Maintenance");
    setDialogError(null);
    setTestResult(null);
    setDialogOpen(true);
  };

  const openEditDialog = (
    project: Project,
    integration?: ProjectIntegration,
  ) => {
    setEditingProjectId(project.id);
    setTargetMode("existing");
    setSelectedProjectId(project.id);
    setKlaarinIdInput(
      integration?.klaarinProjectId !== null &&
        integration?.klaarinProjectId !== undefined
        ? String(integration.klaarinProjectId)
        : "",
    );
    setKlaarinNameInput(integration?.klaarinProjectName ?? project.name);
    setSyncStartDate(integration?.syncStartDate ?? "2026-12-01");
    setAutoSync(integration?.autoSync ?? false);
    setDefaultRowName(integration?.defaultActivityRowName ?? "Maintenance");
    setDialogError(null);
    setTestResult(null);
    setDialogOpen(true);
  };

  const handleTestConnection = () => {
    setDialogError(null);
    const num = Number(klaarinIdInput);
    if (!klaarinIdInput.trim() || !Number.isInteger(num) || num <= 0) {
      setDialogError("Enter a valid positive Klaarin Project ID to test.");
      return;
    }
    setTestResult(testMockConnection(num));
  };

  const handleSaveIntegration = (e: React.FormEvent) => {
    e.preventDefault();
    setDialogError(null);

    const parsedId =
      klaarinIdInput.trim() === "" ? null : Number(klaarinIdInput);
    if (parsedId !== null && (!Number.isInteger(parsedId) || parsedId <= 0)) {
      setDialogError(
        "Klaarin Project ID must be a positive integer, or blank for standalone.",
      );
      return;
    }

    if (targetMode === "new" && !editingProjectId) {
      if (newProjectCode.trim().length < 2 || newProjectName.trim().length < 2) {
        setDialogError("Enter a valid short code and project name.");
        return;
      }
      createProject({
        code: newProjectCode.trim().toUpperCase(),
        name: newProjectName.trim(),
        department: newProjectDept,
        status: "active",
        klaarinProjectId: parsedId,
        klaarinProjectName: klaarinNameInput.trim() || newProjectName.trim(),
        syncStartDate: parsedId ? syncStartDate : null,
        defaultRows: [
          defaultRowName.trim() || "Maintenance",
          "Additional Request",
        ],
      });
      setDialogOpen(false);
      return;
    }

    const validated = integrationConfigSchema.safeParse({
      projectId: editingProjectId ?? selectedProjectId,
      klaarinProjectId: parsedId,
      klaarinProjectName: parsedId ? klaarinNameInput.trim() || null : null,
      syncStartDate: parsedId ? syncStartDate : null,
      autoSync: parsedId ? autoSync : false,
      defaultActivityRowName: defaultRowName.trim() || "Maintenance",
    });

    if (!validated.success) {
      setDialogError(validated.error.issues[0]?.message ?? "Invalid config.");
      return;
    }

    updateIntegration(validated.data);
    setDialogOpen(false);
  };

  const openAddRuleDialog = () => {
    const defaultProjId = activeProjects[0]?.id ?? "";
    setRuleProjectId(defaultProjId);
    setRuleType("tag");
    setRuleMatchValue("");
    setRuleTargetRowId("");
    setRuleEnabled(true);
    setRuleError(null);
    setRuleDialogOpen(true);
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    setRuleError(null);
    const targetId = ruleTargetRowId || ruleProjectRows[0]?.id;
    const row = ruleProjectRows.find((r) => r.id === targetId);
    if (!ruleMatchValue.trim()) {
      setRuleError("Enter a match value for this rule.");
      return;
    }
    if (!row) {
      setRuleError("Select a target timeline row.");
      return;
    }

    addTaskMapping({
      projectId: ruleProjectId,
      ruleType,
      matchValue: ruleMatchValue.trim(),
      targetRowId: row.id,
      targetRowName: row.name,
      enabled: ruleEnabled,
    });
    setRuleDialogOpen(false);
  };

  const toggleLogExpanded = (id: string) => {
    setExpandedLogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const tabs: { id: KlaarinTab; label: string; count?: number }[] = [
    { id: "projects", label: "Projects" },
    { id: "rules", label: "Mapping Rules" },
    {
      id: "unmapped",
      label: "Unmapped Tasks",
      count: unmappedTasks.length > 0 ? unmappedTasks.length : undefined,
    },
    { id: "history", label: "Sync History" },
    { id: "settings", label: "Settings" },
  ];

  return (
    <Tabs
      value={activeTab}
      activationMode="manual"
      onValueChange={(value) => {
        const tab = tabs.find((item) => item.id === value);
        if (tab) setActiveTab(tab.id);
      }}
      className="space-y-4"
    >
      {syncToast ? (
        <Toast tone={syncToast.kind === "error" ? "danger" : "success"} onDismiss={() => setSyncToast(null)}>
          {syncToast.text}
        </Toast>
      ) : null}

      {/* Klaarin Workspace Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-subsection font-semibold text-foreground">
            Klaarin Workspace
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Simulated synchronization active · Daily automatic sync at{" "}
            {DAILY_SYNC_TIME_WIB} WIB
          </p>
        </div>
        {canSync ? (
          <Button
            size="sm"
            className="h-[34px] shrink-0 gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
            disabled={isSyncing}
            onClick={() => void handleKlaarinSync()}
          >
            <RefreshCw
              className={cn("size-[15px]", isSyncing && "animate-spin")}
              aria-hidden="true"
            />
            <span>{isSyncing ? "Syncing…" : "Sync Now (Mock)"}</span>
          </Button>
        ) : null}
      </div>

      {/* Inline Progress while Klaarin Sync is Active */}
      {isSyncing ? (
        <div
          className="space-y-1.5 rounded-[8px] border border-border bg-surface px-3.5 py-2.5 text-xs"
          aria-label="Klaarin synchronization"
        >
          <div className="flex items-center justify-between gap-2">
            <span role="status" className="font-medium text-foreground">
              {syncingProjectIds.length === 1
                ? `Synchronizing ${projectMap.get(syncingProjectIds[0]!)?.name ?? "project"} (mock)…`
                : "Synchronizing Klaarin projects (mock)…"}
            </span>
            <span className="text-muted-foreground">In progress</span>
          </div>
          <div
            role="progressbar"
            aria-label="Klaarin synchronization progress"
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full w-1/3 rounded-full bg-primary/80 motion-safe:animate-pulse" />
          </div>
        </div>
      ) : null}

      <TabsList aria-label="Klaarin workspace sections" className="flex-wrap gap-y-0">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className="gap-2">
            {tab.label}
            {tab.count !== undefined ? (
              <span className="rounded-compact bg-status-warning-surface px-1.5 text-support text-status-warning-foreground tabular-nums">
                {tab.count}
              </span>
            ) : null}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={activeTab}>
      {/* Tab 1: Projects */}
      {activeTab === "projects" ? (
        <Card className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SearchInput
                aria-label="Search projects"
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                onClear={() => setProjectSearch("")}
                placeholder="Search projects…"
                fieldSize="compact"
                wrapperClassName="w-full sm:w-60"
              />
              <NativeSelect
                aria-label="Filter by connection mode"
                value={modeFilter}
                onChange={(e) =>
                  setModeFilter(e.target.value as "all" | IntegrationMode)
                }
                className="h-[34px] rounded-[7px] text-[12.5px]"
              >
                <option value="all">All modes</option>
                <option value="hybrid">Hybrid</option>
                <option value="klaarin_connected">Klaarin Sync</option>
                <option value="standalone">Standalone</option>
              </NativeSelect>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs text-muted-foreground tabular-nums">
                {filteredProjects.length}{" "}
                {filteredProjects.length === 1 ? "project" : "projects"}
              </span>
              {canConfigure ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                  onClick={openAddDialog}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Add Project Mapping</span>
                </Button>
              ) : null}
            </div>
          </div>

          <TableViewport label="Klaarin connections scroll area">
            <DataTable caption="Klaarin project connections" className="min-w-[44rem]">
              <thead>
                <tr className="h-[36px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                  <th className="px-3.5 text-left font-medium">
                    FynFlow Project
                  </th>
                  <th className="px-3.5 text-left font-medium">
                    Klaarin Project
                  </th>
                  <th className="px-3.5 text-left font-medium">
                    Connection Mode
                  </th>
                  <th className="px-3.5 text-center font-medium">Auto Sync</th>
                  <th className="px-3.5 text-left font-medium">Last Synced</th>
                  <th className="w-12 px-3.5 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredProjects.length > 0 ? (
                  filteredProjects.map((project) => {
                    const integration = integrationByProject.get(project.id);
                    const isConnected =
                      integration?.klaarinProjectId !== null &&
                      integration?.klaarinProjectId !== undefined;
                    const mode = MODE_META[project.integrationMode];
                    const { chip } = projectInitials(project);
                    const lastSynced = formatCompactJakarta(
                      integration?.lastSyncedAt,
                      isHydrated,
                    );
                    const isProjectSyncing = syncingProjectIds.includes(
                      project.id,
                    );

                    return (
                      <tr
                        key={project.id}
                        className="h-[44px] transition-colors duration-150 hover:bg-muted/35"
                      >
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className="inline-flex h-6 min-w-6 items-center justify-center rounded-[5px] bg-muted px-1 text-[10.5px] font-medium text-muted-foreground tabular-nums"
                              aria-hidden="true"
                            >
                              {chip}
                            </span>
                            <span className="font-medium text-foreground">
                              {project.name}
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          {isConnected ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-foreground">
                                {integration.klaarinProjectName || project.name}
                              </span>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                #{integration.klaarinProjectId}
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Not connected
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 text-xs font-medium",
                              mode.textClass,
                            )}
                          >
                            <span
                              className={cn(
                                "size-1.5 rounded-full",
                                mode.dotClass,
                              )}
                              aria-hidden="true"
                            />
                            {mode.label}
                          </span>
                        </td>
                        <td className="px-3.5 py-2 text-center">
                          <Switch
                            checked={Boolean(integration?.autoSync)}
                            disabled={!isConnected || !canConfigure}
                            aria-label={`Toggle auto-sync for ${project.name}`}
                            onCheckedChange={(checked) => {
                              if (!integration) return;
                              updateIntegration({
                                projectId: project.id,
                                klaarinProjectId: integration.klaarinProjectId,
                                klaarinProjectName:
                                  integration.klaarinProjectName,
                                syncStartDate: integration.syncStartDate,
                                autoSync: checked,
                                defaultActivityRowName:
                                  integration.defaultActivityRowName,
                              });
                            }}
                          />
                        </td>
                        <td
                          className="px-3.5 py-2 whitespace-nowrap text-xs text-muted-foreground tabular-nums"
                          suppressHydrationWarning
                        >
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span>{lastSynced.short}</span>
                            </TooltipTrigger>
                            <TooltipContent>{lastSynced.full}</TooltipContent>
                          </Tooltip>
                        </td>
                        <td className="px-3.5 py-2 text-right">
                          {canSync || canConfigure ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="h-7 w-7"
                                  aria-label={`Actions for ${project.name}`}
                                >
                                  <MoreHorizontal
                                    className="size-4 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-44">
                                {isConnected && canSync ? (
                                  <DropdownMenuItem
                                    disabled={
                                      isGlobalSyncing || isProjectSyncing
                                    }
                                    onSelect={() =>
                                      void handleKlaarinSync(project.id)
                                    }
                                  >
                                    <RefreshCw
                                      className={cn(
                                        "size-3.5",
                                        isProjectSyncing && "animate-spin",
                                      )}
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {isProjectSyncing
                                        ? "Syncing…"
                                        : "Sync project now"}
                                    </span>
                                  </DropdownMenuItem>
                                ) : null}
                                {canConfigure ? (
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      openEditDialog(project, integration)
                                    }
                                  >
                                    {isConnected ? (
                                      <Pencil
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Link2
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>
                                      {isConnected
                                        ? "Edit mapping"
                                        : "Connect to Klaarin"}
                                    </span>
                                  </DropdownMenuItem>
                                ) : null}
                                {isConnected && canConfigure ? (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      className="text-error focus:text-error"
                                      onSelect={() =>
                                        setDisconnectTarget(project)
                                      }
                                    >
                                      <Unplug
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Disconnect</span>
                                    </DropdownMenuItem>
                                  </>
                                ) : null}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-xs text-muted-foreground"
                    >
                      No projects match your current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </DataTable>
          </TableViewport>
        </Card>
      ) : null}

      {/* Tab 2: Mapping Rules */}
      {activeTab === "rules" ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="min-h-[48px] flex-wrap px-4 py-2.5">
            <div>
              <CardTitle className="text-sm font-semibold">
                Activity Mapping Rules
              </CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Deterministically route synced Klaarin tasks by tag, category,
                timeline ID, or manual rule.
              </p>
            </div>
            {canConfigure ? (
              <Button
                variant="outline"
                size="sm"
                className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                onClick={openAddRuleDialog}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add Rule</span>
              </Button>
            ) : null}
          </CardHeader>
          <TableViewport label="Klaarin rules scroll area">
            <DataTable caption="Klaarin mapping rules" className="min-w-[38rem]">
              <thead>
                <tr className="h-[36px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                  <th className="px-4 text-left font-medium">Project</th>
                  <th className="px-4 text-left font-medium">Rule Type</th>
                  <th className="px-4 text-left font-medium">Match Value</th>
                  <th className="px-4 text-left font-medium">Target Row</th>
                  <th className="px-4 text-right font-medium">Enabled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {dataset.taskMappings.length > 0 ? (
                  dataset.taskMappings.map((rule) => {
                    const proj = projectMap.get(rule.projectId);
                    return (
                      <tr
                        key={rule.id}
                        className="h-[42px] transition-colors duration-150 hover:bg-muted/35"
                      >
                        <td className="px-4 py-2 font-medium text-foreground">
                          {proj?.name ?? rule.projectId}
                        </td>
                        <td className="px-4 py-2 text-xs capitalize text-muted-foreground">
                          {rule.ruleType.replace("_", " ")}
                        </td>
                        <td className="px-4 py-2 font-mono text-xs text-foreground">
                          {rule.matchValue}
                        </td>
                        <td className="px-4 py-2 text-foreground">
                          {rule.targetRowName}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Switch
                            checked={rule.enabled}
                            disabled={!canConfigure}
                            aria-label={`Toggle mapping rule ${rule.matchValue}`}
                            onCheckedChange={() => toggleTaskMapping(rule.id)}
                          />
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-6 text-center text-xs text-muted-foreground"
                    >
                      No mapping rules configured yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </DataTable>
          </TableViewport>
        </Card>
      ) : null}

      {/* Tab 3: Unmapped Tasks */}
      {activeTab === "unmapped" ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="min-h-[48px] flex-wrap px-4 py-2.5">
            <div>
              <CardTitle className="text-sm font-semibold">
                Unmapped Tasks
              </CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Synced tickets without a matching rule are held here for manual
                timeline row assignment.
              </p>
            </div>
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {unmappedTasks.length} pending
            </span>
          </CardHeader>
          <CardContent className="p-0">
            {unmappedTasks.length > 0 ? (
              <div className="divide-y divide-border/70">
                {unmappedTasks.map((task) => {
                  const proj = projectMap.get(task.projectId);
                  const projectRows = dataset.timelineRows.filter(
                    (r) => r.projectId === task.projectId,
                  );
                  const metaParts = [
                    task.category ? `Category: ${task.category}` : null,
                    task.tags.length > 0
                      ? `Tags: ${task.tags.join(", ")}`
                      : null,
                  ].filter(Boolean);

                  return (
                    <div
                      key={task.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-muted/30"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-medium text-muted-foreground tabular-nums">
                            {task.klaarinTaskId}
                          </span>
                          <span className="text-border">·</span>
                          <span className="font-medium text-muted-foreground">
                            {proj?.name ?? task.projectId}
                          </span>
                          <TaskStatusBadge status={task.status} />
                        </div>
                        <p className="text-[13px] font-medium text-foreground wrap-anywhere">
                          {task.title}
                        </p>
                        {metaParts.length > 0 ? (
                          <p className="text-[11.5px] text-muted-foreground">
                            {metaParts.join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      <div className="shrink-0">
                        <NativeSelect
                          aria-label={`Assign timeline row for ${task.klaarinTaskId}`}
                          defaultValue=""
                          disabled={!canConfigure}
                          className="h-[32px] min-w-[190px] rounded-[7px] text-xs"
                          onChange={(e) => {
                            if (e.target.value) {
                              mapTaskToRow(task.id, e.target.value);
                            }
                          }}
                        >
                          <option value="">Assign timeline row…</option>
                          {projectRows.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </NativeSelect>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2.5 px-4 py-6 text-[13px] text-muted-foreground">
                <CheckCircle2
                  className="size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
                <span>
                  No unmapped tasks remaining. All synchronized tasks are
                  assigned to Master Timeline rows.
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Tab 4: Sync History */}
      {activeTab === "history" ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="h-[46px] px-4 py-0">
            <CardTitle className="text-sm font-semibold">
              Synchronization History
            </CardTitle>
            <span className="text-xs font-medium text-muted-foreground">
              Mock history
            </span>
          </CardHeader>
          <TableViewport label="Klaarin sync history scroll area">
            <DataTable caption="Klaarin synchronization runs" className="min-w-[42rem]">
              <thead>
                <tr className="h-[36px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                  <th className="w-8 pl-3 pr-1" />
                  <th className="px-3 text-left font-medium">Scope</th>
                  <th className="px-3 text-left font-medium">Trigger</th>
                  <th className="px-3 text-left font-medium">Result</th>
                  <th className="px-3 text-left font-medium">Changes</th>
                  <th className="px-4 text-right font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {dataset.syncLogs.length > 0 ? (
                  dataset.syncLogs.slice(0, 15).map((log) => {
                    const isExpanded = expandedLogIds.has(log.id);
                    const isFailed = log.status === "failed";
                    const ts = formatCompactJakarta(log.timestamp, isHydrated);
                    const hasDetail = Boolean(log.errorDetails || log.message);

                    return (
                      <React.Fragment key={log.id}>
                        <tr
                          onClick={() => hasDetail && toggleLogExpanded(log.id)}
                          className={cn(
                            "h-[42px] transition-colors duration-150",
                            hasDetail && "cursor-pointer hover:bg-muted/35",
                          )}
                        >
                          <td className="pl-3 pr-1 text-muted-foreground">
                            {hasDetail ? (
                              isExpanded ? (
                                <ChevronDown
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <ChevronRight
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )
                            ) : null}
                          </td>
                          <td className="px-3 py-2 font-medium text-foreground">
                            {log.projectName}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            {log.trigger === "automatic"
                              ? "Scheduled"
                              : "Manual"}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={cn(
                                "inline-flex items-center gap-1.5 text-xs font-medium",
                                isFailed ? "text-error" : "text-success",
                              )}
                            >
                              {isFailed ? (
                                <AlertCircle
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <CheckCircle2
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              {isFailed ? "Failed" : "Succeeded"}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground tabular-nums">
                            <span>{log.newTasks} new</span>
                            <span className="mx-1.5 text-border">·</span>
                            <span>{log.updatedTasks} updated</span>
                            <span className="mx-1.5 text-border">·</span>
                            <span>{log.unchangedTasks} unchanged</span>
                            {log.overridesPreserved > 0 ? (
                              <>
                                <span className="mx-1.5 text-border">·</span>
                                <span>
                                  {log.overridesPreserved} overrides kept
                                </span>
                              </>
                            ) : null}
                          </td>
                          <td
                            className="px-4 py-2 text-right whitespace-nowrap text-xs text-muted-foreground tabular-nums"
                            suppressHydrationWarning
                          >
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span>{ts.short}</span>
                              </TooltipTrigger>
                              <TooltipContent>{ts.full}</TooltipContent>
                            </Tooltip>
                          </td>
                        </tr>
                        {isExpanded && hasDetail ? (
                          <tr className="bg-muted/25">
                            <td colSpan={6} className="px-10 py-2.5 text-xs">
                              {log.errorDetails ? (
                                <p className="text-error">{log.errorDetails}</p>
                              ) : (
                                <p className="text-muted-foreground">
                                  {log.message}
                                </p>
                              )}
                            </td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-xs text-muted-foreground"
                    >
                      No synchronization history recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </DataTable>
          </TableViewport>
        </Card>
      ) : null}

      {/* Tab 5: Settings */}
      {activeTab === "settings" ? (
        <div className="space-y-4">
          <Card className="min-w-0">
            <CardHeader className="h-[46px] px-4 py-0">
              <CardTitle className="text-sm font-semibold">
                Synchronization Schedule
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-muted/25 px-3.5 py-3">
                <div>
                  <div className="text-[13px] font-medium text-foreground">
                    Daily Automatic Synchronization
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Runs once daily at {DAILY_SYNC_TIME_WIB} WIB, including
                    weekends.
                  </p>
                </div>
                <Switch
                  checked={dataset.settings.sync.dailyAutoSyncEnabled}
                  disabled={!canConfigure}
                  aria-label="Enable daily automatic synchronization"
                  onCheckedChange={(checked) =>
                    updateSettings((prev) => ({
                      ...prev,
                      sync: { ...prev.sync, dailyAutoSyncEnabled: checked },
                    }))
                  }
                />
              </div>

              <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <div className="rounded-[8px] border border-border p-3">
                  <dt className="text-[11px] font-medium text-muted-foreground">
                    Schedule
                  </dt>
                  <dd className="mt-1 text-[13px] font-medium text-foreground tabular-nums">
                    Daily at {DAILY_SYNC_TIME_WIB} WIB
                  </dd>
                </div>
                <div className="rounded-[8px] border border-border p-3">
                  <dt className="text-[11px] font-medium text-muted-foreground">
                    Timezone
                  </dt>
                  <dd className="mt-1 text-[13px] font-medium text-foreground">
                    Asia/Jakarta (WIB)
                  </dd>
                </div>
                <div className="rounded-[8px] border border-border p-3">
                  <dt className="text-[11px] font-medium text-muted-foreground">
                    Scope &amp; Next Run
                  </dt>
                  <dd
                    className="mt-1 text-[13px] font-medium text-foreground tabular-nums"
                    suppressHydrationWarning
                  >
                    {dataset.settings.sync.dailyAutoSyncEnabled
                      ? isHydrated
                        ? `${formatTimestampJakarta(getNextDailySyncJakarta())} WIB`
                        : "08 Dec 2026, 09:00 WIB"
                      : "Paused"}
                  </dd>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Every day, including weekends
                  </p>
                </div>
              </dl>

              <div className="max-w-sm space-y-1.5">
                <label
                  htmlFor="klaarin-unmapped-behavior"
                  className="block text-xs font-medium text-foreground"
                >
                  Unmapped Task Handling
                </label>
                <NativeSelect
                  id="klaarin-unmapped-behavior"
                  disabled={!canConfigure}
                  className="h-[34px] w-full rounded-[7px] text-xs"
                  value={dataset.settings.sync.unmappedTaskBehavior}
                  onChange={(e) =>
                    updateSettings((prev) => ({
                      ...prev,
                      sync: {
                        ...prev.sync,
                        unmappedTaskBehavior: e.target.value as
                          | "queue_unmapped"
                          | "use_default_row",
                      },
                    }))
                  }
                >
                  <option value="queue_unmapped">
                    Queue in Unmapped Tasks (recommended)
                  </option>
                  <option value="use_default_row">
                    Assign to project default row
                  </option>
                </NativeSelect>
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-border/70 pt-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-[8px] border border-border px-3.5 py-2.5">
                  <div>
                    <div className="text-[13px] font-medium text-foreground">
                      Manual Override Protection
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Prevent sync jobs from overwriting manual counts
                    </p>
                  </div>
                  <Switch
                    checked={dataset.settings.sync.protectManualOverrides}
                    disabled={!canConfigure}
                    aria-label="Manual override protection"
                    onCheckedChange={(checked) =>
                      updateSettings((prev) => ({
                        ...prev,
                        sync: { ...prev.sync, protectManualOverrides: checked },
                      }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-[8px] border border-border px-3.5 py-2.5">
                  <div>
                    <div className="text-[13px] font-medium text-foreground">
                      Historical Data Preservation
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Retain Excel baseline entries without Klaarin IDs
                    </p>
                  </div>
                  <Switch
                    checked={dataset.settings.sync.preserveHistoricalData}
                    disabled={!canConfigure}
                    aria-label="Historical data preservation"
                    onCheckedChange={(checked) =>
                      updateSettings((prev) => ({
                        ...prev,
                        sync: { ...prev.sync, preserveHistoricalData: checked },
                      }))
                    }
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Collapsible Synchronization Behavior */}
          <Card className="min-w-0 overflow-hidden">
            <button
              type="button"
              aria-expanded={behaviorOpen}
              onClick={() => setBehaviorOpen((prev) => !prev)}
              className="flex h-[46px] w-full items-center justify-between px-4 text-left transition-colors duration-150 hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <div>
                <span className="text-sm font-semibold text-foreground">
                  Synchronization Behavior
                </span>
                <span className="ml-2 text-xs text-muted-foreground">
                  How updates, dates, and manual overrides are handled
                </span>
              </div>
              {behaviorOpen ? (
                <ChevronDown
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
              ) : (
                <ChevronRight
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
              )}
            </button>
            {behaviorOpen ? (
              <CardContent className="border-t border-border p-4">
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  {SYNC_BEHAVIOR_ITEMS.map((item) => (
                    <div key={item.label} className="space-y-0.5">
                      <dt className="font-medium text-foreground">
                        {item.label}
                      </dt>
                      <dd className="leading-relaxed text-muted-foreground">
                        {item.detail}
                      </dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            ) : null}
          </Card>
        </div>
      ) : null}

      </TabsContent>

      {/* Add / Edit Project Mapping Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingProjectId
                ? "Edit Project Mapping"
                : "Add Project Mapping"}
            </DialogTitle>
            <DialogDescription>
              Connect an existing or new FynFlow project to a Klaarin Project
              ID, or leave the ID blank for standalone reporting.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveIntegration} className="space-y-3">
            {!editingProjectId ? (
              <div className="flex gap-2">
                <Button
                  variant={targetMode === "existing" ? "default" : "outline"}
                  size="xs"
                  onClick={() => setTargetMode("existing")}
                >
                  Existing Project
                </Button>
                <Button
                  variant={targetMode === "new" ? "default" : "outline"}
                  size="xs"
                  onClick={() => setTargetMode("new")}
                >
                  Create New Project
                </Button>
              </div>
            ) : null}

            {targetMode === "existing" || editingProjectId ? (
              <div className="space-y-1">
                <label
                  htmlFor="int-project"
                  className="block text-[11px] font-medium"
                >
                  FynFlow Project
                </label>
                <NativeSelect
                  id="int-project"
                  disabled={Boolean(editingProjectId)}
                  className="w-full"
                  value={editingProjectId ?? selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                >
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label
                    htmlFor="int-new-code"
                    className="block text-[11px] font-medium"
                  >
                    Code
                  </label>
                  <Input
                    id="int-new-code"
                    spellCheck={false}
                    placeholder="e.g., CRM…"
                    value={newProjectCode}
                    onChange={(e) => setNewProjectCode(e.target.value)}
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  <label
                    htmlFor="int-new-name"
                    className="block text-[11px] font-medium"
                  >
                    Project Name
                  </label>
                  <Input
                    id="int-new-name"
                    placeholder="e.g., Regional CRM Portal…"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                  />
                </div>
                <div className="col-span-3 space-y-1">
                  <label
                    htmlFor="int-new-dept"
                    className="block text-[11px] font-medium"
                  >
                    Department
                  </label>
                  <NativeSelect
                    id="int-new-dept"
                    className="w-full"
                    value={newProjectDept}
                    onChange={(e) => setNewProjectDept(e.target.value)}
                  >
                    <option value="Web Engineering">Web Engineering</option>
                    <option value="Enterprise Platforms">
                      Enterprise Platforms
                    </option>
                    <option value="Product Engineering">
                      Product Engineering
                    </option>
                    <option value="Infrastructure & Ops">
                      Infrastructure &amp; Ops
                    </option>
                  </NativeSelect>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="int-klr-id"
                  className="block text-[11px] font-medium"
                >
                  Klaarin Project ID
                </label>
                <div className="flex gap-1.5">
                  <Input
                    id="int-klr-id"
                    type="number"
                    inputMode="numeric"
                    placeholder="Blank = standalone…"
                    value={klaarinIdInput}
                    onChange={(e) => {
                      setKlaarinIdInput(e.target.value);
                      setTestResult(null);
                    }}
                  />
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={handleTestConnection}
                    title="Run mock provider structural check"
                  >
                    <FlaskConical
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    Test
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="int-klr-name"
                  className="block text-[11px] font-medium"
                >
                  Display Name in Klaarin (Optional)
                </label>
                <Input
                  id="int-klr-name"
                  placeholder="Optional display label…"
                  value={klaarinNameInput}
                  onChange={(e) => setKlaarinNameInput(e.target.value)}
                />
              </div>
            </div>

            {testResult ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-md border border-blue-200 bg-blue-50/70 p-2.5 text-[11px] text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
              >
                <div className="font-semibold">
                  Mock Connection Test Passed (Simulated Only)
                </div>
                <p className="mt-0.5">{testResult.message}</p>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="int-start-date"
                  className="block text-[11px] font-medium"
                >
                  Sync Start Date
                </label>
                <Input
                  id="int-start-date"
                  type="date"
                  disabled={klaarinIdInput.trim() === ""}
                  value={syncStartDate}
                  onChange={(e) => setSyncStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="int-default-row"
                  className="block text-[11px] font-medium"
                >
                  Default Activity Row
                </label>
                <Input
                  id="int-default-row"
                  value={defaultRowName}
                  onChange={(e) => setDefaultRowName(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <div>
                <div className="text-xs font-medium">
                  Daily Automatic Synchronization
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Runs daily at {DAILY_SYNC_TIME_WIB} WIB
                </div>
              </div>
              <Switch
                checked={autoSync}
                disabled={klaarinIdInput.trim() === ""}
                onCheckedChange={setAutoSync}
                aria-label="Enable daily automatic synchronization"
              />
            </div>

            {dialogError ? (
              <p role="alert" className="text-xs text-error">
                {dialogError}
              </p>
            ) : null}

            <DialogFooter className="sm:justify-between">
              <div>
                {editingProjectId && klaarinIdInput.trim() !== "" && canSync ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={
                      isGlobalSyncing ||
                      syncingProjectIds.includes(editingProjectId)
                    }
                    onClick={() => void handleKlaarinSync(editingProjectId)}
                  >
                    <RefreshCw
                      className={cn(
                        "h-3 w-3",
                        syncingProjectIds.includes(editingProjectId) &&
                          "animate-spin",
                      )}
                      aria-hidden="true"
                    />
                    {syncingProjectIds.includes(editingProjectId)
                      ? "Syncing…"
                      : "Sync Project Now"}
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => setDialogOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Save Mapping</Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Mapping Rule Dialog */}
      <Dialog open={ruleDialogOpen} onOpenChange={setRuleDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Mapping Rule</DialogTitle>
            <DialogDescription>
              Route matching Klaarin tasks automatically to a target Master
              Timeline row.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddRule} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="rule-project"
                className="block text-xs font-medium"
              >
                Project
              </label>
              <NativeSelect
                id="rule-project"
                className="h-[34px] w-full rounded-[7px]"
                value={ruleProjectId}
                onChange={(e) => {
                  setRuleProjectId(e.target.value);
                  setRuleTargetRowId("");
                }}
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="rule-type"
                  className="block text-xs font-medium"
                >
                  Rule Type
                </label>
                <NativeSelect
                  id="rule-type"
                  className="h-[34px] w-full rounded-[7px]"
                  value={ruleType}
                  onChange={(e) =>
                    setRuleType(e.target.value as TaskMapping["ruleType"])
                  }
                >
                  <option value="tag">Tag</option>
                  <option value="category">Category</option>
                  <option value="timeline_id">Timeline ID</option>
                  <option value="manual">Manual</option>
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="rule-match"
                  className="block text-xs font-medium"
                >
                  Match Value
                </label>
                <Input
                  id="rule-match"
                  className="h-[34px] rounded-[7px]"
                  placeholder="e.g., bugfix"
                  value={ruleMatchValue}
                  onChange={(e) => setRuleMatchValue(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label
                htmlFor="rule-target-row"
                className="block text-xs font-medium"
              >
                Target Timeline Row
              </label>
              <NativeSelect
                id="rule-target-row"
                className="h-[34px] w-full rounded-[7px]"
                value={ruleTargetRowId || ruleProjectRows[0]?.id || ""}
                onChange={(e) => setRuleTargetRowId(e.target.value)}
              >
                {ruleProjectRows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex items-center justify-between rounded-[8px] border border-border px-3 py-2">
              <span className="text-xs font-medium">Rule Enabled</span>
              <Switch
                checked={ruleEnabled}
                onCheckedChange={setRuleEnabled}
                aria-label="Enable mapping rule"
              />
            </div>
            {ruleError ? (
              <p role="alert" className="text-xs text-error">
                {ruleError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setRuleDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Add Rule</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Disconnect Confirmation Dialog */}
      <Dialog
        open={disconnectTarget !== null}
        onOpenChange={(open) => !open && setDisconnectTarget(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Disconnect Klaarin Project</DialogTitle>
            <DialogDescription>
              Disconnect “{disconnectTarget?.name}” from Klaarin? Previously
              recorded timeline entries, historical Excel baseline data, and
              manual overrides will remain preserved in standalone mode.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDisconnectTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (disconnectTarget) {
                  disconnectIntegration(disconnectTarget.id);
                }
                setDisconnectTarget(null);
              }}
            >
              Disconnect Project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}

export function IntegrationView() {
  return <KlaarinWorkspace />;
}
