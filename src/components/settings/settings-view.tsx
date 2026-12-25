"use client";

import { DataTable, TableViewport } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import React, { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { canEditMasterData } from "@/lib/auth/permissions";
import { deriveProjectSourceClassification } from "@/lib/calculations/klaarin-project-matching";
import type { KlaarinProjectDirectorySummary } from "@/features/klaarin/project-directory-model";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import {
  DEFAULT_ACTIVITY_STATUSES,
  PRESET_STATUS_COLORS,
  deriveStatusPalette,
  normalizeHexColor,
} from "@/lib/utils/status-colors";
import { cn } from "@/lib/utils/cn";
import type {
  ActivityStatusMaster,
  Project,
  TimelineViewMode,
} from "@/types/domain";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, SearchInput } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import {
  SettingsRow,
  SettingsSectionHeader,
  ThemePreviewSelector,
} from "./settings-row";
import { EditProjectDialog } from "./project-alias-editor";
import { MasterPricingPanel } from "./master-pricing-panel";
import { QuotationTemplatesPanel } from "@/features/quotation/components/quotation-templates-panel";

type SettingsTab =
  | "general"
  | "projects"
  | "statuses"
  | "capacity"
  | "timeline"
  | "pricing"
  | "quotation-templates"
  | "appearance"
  | "data";

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: "general", label: "General" },
  { id: "projects", label: "Projects" },
  { id: "statuses", label: "Statuses" },
  { id: "capacity", label: "Capacity" },
  { id: "timeline", label: "Timeline" },
  { id: "pricing", label: "Master Pricing" },
  { id: "quotation-templates", label: "Quotation Templates" },
  { id: "appearance", label: "Appearance" },
  { id: "data", label: "Data & Backup" },
];

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

function isValidTab(value: string | null): value is SettingsTab {
  return SETTINGS_TABS.some((t) => t.id === value);
}

export function SettingsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { effectiveRole, supabaseConfigured, user } = useAuthSession();
  const isAdmin = canEditMasterData(effectiveRole);
  const {
    dataset,
    createProject,
    archiveProject,
    restoreProject,
    deleteProject,
    addProjectToTimeline,
    removeProjectFromTimeline,
    createStatus,
    updateStatus,
    reorderStatuses,
    archiveStatus,
    restoreStatus,
    updateSettings,
    reloadWorkspace,
  } = useReportingStore();
  const { settings } = dataset;
  const supabaseStatus = getSupabaseBoundaryStatus();

  const tabParam = searchParams.get("tab");
  const activeTab: SettingsTab = isValidTab(tabParam) ? tabParam : "general";

  const projectMappingsQuery = useQuery({
    queryKey: ["klaarin-project-directory", user?.id],
    enabled: supabaseConfigured && activeTab === "projects",
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<KlaarinProjectDirectorySummary> => {
      const res = await fetch("/api/workspace/klaarin/projects", { signal, cache: "no-store" });
      if (!res.ok) throw Error("Could not load Klaarin project mappings.");
      return res.json();
    },
  });

  const projectMappingById = useMemo(() => {
    const map = new Map<string, KlaarinProjectDirectorySummary["workspaceProjects"][number]>();
    for (const item of projectMappingsQuery.data?.workspaceProjects ?? []) {
      map.set(item.projectId, item);
    }
    return map;
  }, [projectMappingsQuery.data?.workspaceProjects]);

  const selectTab = (tab: SettingsTab) => {
    router.replace(tab === "general" ? "/settings" : `/settings?tab=${tab}`, {
      scroll: false,
    });
  };

  // Subtle temporary toast feedback
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<{
    kind: "success" | "error";
    text: string;
    id: number;
  } | null>(null);

  const showToast = (kind: "success" | "error", text: string) => {
    const id = ++toastIdRef.current;
    setToast({ kind, text, id });
    window.setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, 3800);
  };

  // Data & Backup state
  const [migrating, setMigrating] = useState(false);

  // Holiday dialog state
  const [holidayDialogOpen, setHolidayDialogOpen] = useState(false);
  const [newHolidayDate, setNewHolidayDate] = useState("");
  const [newHolidayName, setNewHolidayName] = useState("");
  const [holidayError, setHolidayError] = useState<string | null>(null);

  // Projects tab filters & dialogs
  const [projectSearch, setProjectSearch] = useState("");
  const [projectStatusFilter, setProjectStatusFilter] = useState<
    "all" | "visible" | "hidden" | "archived"
  >("all");
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [addProjectError, setAddProjectError] = useState<string | null>(null);

  const [editProjectTarget, setEditProjectTarget] = useState<Project | null>(
    null,
  );
  const [deleteProjectTarget, setDeleteProjectTarget] =
    useState<Project | null>(null);

  // Statuses tab state
  const orderedStatuses = useMemo(
    () =>
      [...(dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES)].sort(
        (a, b) => a.order - b.order,
      ),
    [dataset.statuses],
  );
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [editingStatus, setEditingStatus] =
    useState<ActivityStatusMaster | null>(null);
  const [statusNameInput, setStatusNameInput] = useState("");
  const [statusColorInput, setStatusColorInput] = useState("#2563EB");
  const [statusFormError, setStatusFormError] = useState<string | null>(null);
  const [draggedStatusId, setDraggedStatusId] = useState<string | null>(null);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return dataset.projects.filter((p) => {
      const archived = Boolean(p.isArchived);
      const visible = !archived && p.inMasterTimeline !== false;
      const hidden = !archived && p.inMasterTimeline === false;
      if (projectStatusFilter === "visible" && !visible) return false;
      if (projectStatusFilter === "hidden" && !hidden) return false;
      if (projectStatusFilter === "archived" && !archived) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.aliases ?? []).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [dataset.projects, projectSearch, projectStatusFilter]);

  const projectSummaryCounts = useMemo(() => {
    let visible = 0;
    let hidden = 0;
    let archived = 0;
    for (const p of dataset.projects) {
      if (p.isArchived) archived += 1;
      else if (p.inMasterTimeline === false) hidden += 1;
      else visible += 1;
    }
    return {
      total: dataset.projects.length,
      visible,
      hidden,
      archived,
    };
  }, [dataset.projects]);

  const deleteProjectSafeguard = useMemo(() => {
    if (!deleteProjectTarget) return null;
    const pid = deleteProjectTarget.id;
    const rowsCount = dataset.timelineRows.filter(
      (r) => r.projectId === pid,
    ).length;
    const groupsCount = (dataset.activityGroups ?? []).filter(
      (g) => g.projectId === pid,
    ).length;
    const entriesCount = dataset.timelineEntries.filter(
      (e) => e.projectId === pid,
    ).length;
    const klaarinTasksCount = dataset.klaarinTasks.filter(
      (t) => t.projectId === pid,
    ).length;
    const mappingsCount = dataset.taskMappings.filter(
      (m) => m.projectId === pid,
    ).length;
    const overridesCount = dataset.manualOverrides.filter(
      (o) => o.projectId === pid,
    ).length;
    const timeEntriesCount = dataset.timeEntries.filter(
      (te) => te.projectId === pid,
    ).length;
    const hasKlaarinLink =
      deleteProjectTarget.klaarinProjectId !== null ||
      projectMappingById.get(pid)?.mappingStatus === "mapped" ||
      dataset.integrations.some(
        (i) => i.projectId === pid && i.klaarinProjectId !== null,
      );
    const hasImportBatches = dataset.importBatches.some((b) =>
      b.details?.projectIds?.includes(pid),
    );

    const reasons: string[] = [];
    if (rowsCount > 0 || groupsCount > 0) {
      reasons.push(
        `${rowsCount} timeline ${rowsCount === 1 ? "activity" : "activities"}${groupsCount > 0 ? ` across ${groupsCount} groups` : ""}`,
      );
    }
    if (entriesCount > 0 || hasImportBatches) {
      reasons.push(
        entriesCount > 0
          ? `${entriesCount} historical or synced timeline ${entriesCount === 1 ? "record" : "records"}`
          : "Excel import batch references",
      );
    }
    if (klaarinTasksCount > 0 || mappingsCount > 0 || hasKlaarinLink) {
      reasons.push("Klaarin project links or activity mapping rules");
    }
    if (overridesCount > 0) {
      reasons.push(
        `${overridesCount} protected manual ${overridesCount === 1 ? "override" : "overrides"}`,
      );
    }
    if (timeEntriesCount > 0) {
      reasons.push(
        `${timeEntriesCount} recorded time ${timeEntriesCount === 1 ? "entry" : "entries"}`,
      );
    }

    const hasDependencies = reasons.length > 0;
    const canDeletePermanently =
      !hasDependencies && !supabaseStatus.configured;

    return {
      hasDependencies,
      canDeletePermanently,
      reasons,
      requiresSupabaseArchive: !hasDependencies && supabaseStatus.configured,
    };
  }, [dataset, deleteProjectTarget, projectMappingById, supabaseStatus.configured]);

  const previewPalette = useMemo(
    () => deriveStatusPalette(statusColorInput),
    [statusColorInput],
  );

  const migrationInput = useRef<HTMLInputElement>(null);
  const handleExportJsonBackup = async () => {
    try {
      const response = await fetch("/api/workspace/backup", {
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `FynFlow_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("success", "Exported saved workspace backup.");
    } catch {
      showToast("error", "Could not export a complete backup.");
    }
  };

  const handleMigrateLocalToSupabase = async (file: File) => {
    setMigrating(true);
    try {
      const backup = JSON.parse(await file.text());
      const localData = backup.dataset ?? backup;
      if (
        !Array.isArray(localData.projects) ||
        !Array.isArray(localData.timelineEntries)
      )
        throw Error("Invalid workspace backup.");
      if (
        !window.confirm(
          `Migrate ${localData.projects.length} projects and ${localData.timelineEntries.length} timeline entries into this Supabase workspace? Conflicting records will cancel the transaction. Push reports and Mailjet archives stay in the backup.`
        )
      )
        return;
      const res = await fetch("/api/workspace/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataset: localData, confirmed: true }),
      });
      const data = (await res.json()) as {
        insertedCounts?: Record<string, number>;
        error?: string;
      };
      if (!res.ok) {
        showToast("error", data.error ?? "Migration failed.");
        return;
      }
      await reloadWorkspace();
      showToast(
        "success",
        `Migrated ${data.insertedCounts?.projects ?? 0} projects, ${data.insertedCounts?.timeline_rows ?? 0} rows, ${data.insertedCounts?.manual_overrides ?? 0} overrides (existing records preserved).`
      );
    } catch {
      showToast("error", "Migration request failed. Check your connection.");
    } finally {
      setMigrating(false);
    }
  };

  const openAddStatusDialog = () => {
    setEditingStatus(null);
    setStatusNameInput("");
    setStatusColorInput("#2563EB");
    setStatusFormError(null);
    setStatusDialogOpen(true);
  };

  const openEditStatusDialog = (status: ActivityStatusMaster) => {
    setEditingStatus(status);
    setStatusNameInput(status.name);
    setStatusColorInput(status.colorHex);
    setStatusFormError(null);
    setStatusDialogOpen(true);
  };

  const handleSaveStatus = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = statusNameInput.trim();
    if (!trimmed) {
      setStatusFormError("Status name is required.");
      return;
    }
    const duplicate = orderedStatuses.some(
      (s) =>
        s.id !== editingStatus?.id &&
        s.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      setStatusFormError("A status with this name already exists.");
      return;
    }
    const normalizedHex = normalizeHexColor(statusColorInput);
    if (!normalizedHex) {
      setStatusFormError("Enter a valid 6-digit HEX color (e.g. #2563EB).");
      return;
    }

    if (editingStatus) {
      updateStatus(editingStatus.id, {
        name: trimmed,
        colorHex: normalizedHex,
      });
      showToast("success", `Updated status "${trimmed}".`);
    } else {
      createStatus({ name: trimmed, colorHex: normalizedHex });
      showToast("success", `Added status "${trimmed}".`);
    }
    setStatusDialogOpen(false);
    setEditingStatus(null);
    setStatusFormError(null);
  };

  const handleDropStatus = (targetId: string) => {
    if (!draggedStatusId || draggedStatusId === targetId) {
      setDraggedStatusId(null);
      return;
    }
    const ids = orderedStatuses.map((s) => s.id);
    const fromIdx = ids.indexOf(draggedStatusId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedStatusId(null);
      return;
    }
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    if (moved) {
      next.splice(toIdx, 0, moved);
      reorderStatuses(next);
      showToast("success", "Updated status order.");
    }
    setDraggedStatusId(null);
  };

  const moveStatusByOffset = (statusId: string, offset: -1 | 1) => {
    const ids = orderedStatuses.map((s) => s.id);
    const idx = ids.indexOf(statusId);
    const nextIdx = idx + offset;
    if (idx === -1 || nextIdx < 0 || nextIdx >= ids.length) return;
    const next = [...ids];
    const [moved] = next.splice(idx, 1);
    if (moved) {
      next.splice(nextIdx, 0, moved);
      reorderStatuses(next);
    }
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setAddProjectError("Project name is required.");
      return;
    }
    const duplicate = dataset.projects.some(
      (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      setAddProjectError("A project with this name already exists.");
      return;
    }
    createProject({ name: trimmed });
    setNewProjectName("");
    setAddProjectError(null);
    setAddProjectOpen(false);
    showToast("success", `Added project "${trimmed}".`);
  };

  const toggleWorkingDay = (day: number) => {
    updateSettings((prev) => {
      const exists = prev.workingCapacity.workingDays.includes(day);
      const nextDays = exists
        ? prev.workingCapacity.workingDays.filter((d) => d !== day)
        : [...prev.workingCapacity.workingDays, day].sort((a, b) => a - b);
      if (nextDays.length === 0) return prev;
      return {
        ...prev,
        workingCapacity: {
          ...prev.workingCapacity,
          workingDays: nextDays,
        },
      };
    });
    showToast("success", "Updated working schedule.");
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    setHolidayError(null);
    if (!newHolidayDate) {
      setHolidayError("Select a holiday date.");
      return;
    }
    const trimmedName = newHolidayName.trim();
    if (!trimmedName) {
      setHolidayError("Enter a holiday name.");
      return;
    }
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        holidays: [
          ...prev.workingCapacity.holidays.filter(
            (h) => h.date !== newHolidayDate,
          ),
          { date: newHolidayDate, name: trimmedName },
        ].sort((a, b) => a.date.localeCompare(b.date)),
      },
    }));
    setNewHolidayDate("");
    setNewHolidayName("");
    setHolidayDialogOpen(false);
    showToast("success", `Added holiday "${trimmedName}".`);
  };

  const removeHoliday = (date: string) => {
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        holidays: prev.workingCapacity.holidays.filter((h) => h.date !== date),
      },
    }));
    showToast("success", "Removed holiday.");
  };

  const weekendLabels = WEEKDAYS.filter(
    (w) => !settings.workingCapacity.workingDays.includes(w.day),
  )
    .map((w) => w.label)
    .join(", ");

  const persistenceLabel =
    supabaseStatus.mode === "demo_mock"
      ? "Local mode"
      : "Connected workspace";

  const readOnlyNotice = !isAdmin ? (
    <SectionMessage>
      Workspace settings are managed by Administrators. You can customize your
      personal interface preferences in the Appearance tab.
    </SectionMessage>
  ) : null;

  return (
    <Tabs
      value={activeTab}
      activationMode="manual"
      onValueChange={(value) => {
        if (isValidTab(value)) selectTab(value);
      }}
      className="w-full min-w-0 space-y-5"
    >
      {toast ? (
        <Toast tone={toast.kind === "error" ? "danger" : "success"} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {/* Workspace Heading */}
      <header className="space-y-2">
        <h2 className="text-subsection font-semibold text-foreground">
          Workspace settings
        </h2>
        <div className="flex flex-wrap items-center gap-2 text-body text-muted-foreground">
          <span>Configure FynFlow to match your workflow.</span>
          <span className="text-border" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground/80">
            <span
              className={cn(
                "size-1.5 rounded-full",
                supabaseStatus.configured
                  ? "bg-success"
                  : "bg-muted-foreground/60"
              )}
              aria-hidden="true"
            />
            {persistenceLabel}
          </span>
        </div>
      </header>

      <TabsList aria-label="Settings sections" className="flex-wrap gap-y-0">
        {SETTINGS_TABS.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id}>{tab.label}</TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={activeTab} className="space-y-5">
        {/* TAB 1: GENERAL */}
        {activeTab === "general" ? (
          <div className="space-y-4">
            {readOnlyNotice}
            <Card className="overflow-hidden">
              <div className="divide-y divide-border/70">
                <SettingsRow
                  label="Application Name"
                  description="Displayed as your workspace name across exports and reports."
                  htmlFor="set-app-name"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <Input
                    id="set-app-name"
                    disabled={!isAdmin}
                    className="h-control-compact w-full rounded-control text-table"
                    value={settings.general.appName}
                    onChange={(e) =>
                      updateSettings((prev) => ({
                        ...prev,
                        general: { ...prev.general, appName: e.target.value },
                      }))
                    }
                    onBlur={() => showToast("success", "Saved application name.")}
                  />
                </SettingsRow>

                <SettingsRow
                  label="Reporting Timezone"
                  description="Applies to timeline weekly buckets, timestamps, and daily sync boundaries."
                  htmlFor="set-tz"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <Select
                    disabled={!isAdmin}
                    value={settings.general.timezone}
                    onValueChange={(nextTz) => {
                      updateSettings((prev) => ({
                        ...prev,
                        general: { ...prev.general, timezone: nextTz },
                        workingCapacity: {
                          ...prev.workingCapacity,
                          timezone: nextTz,
                        },
                      }));
                      showToast("success", "Updated reporting timezone.");
                    }}
                  >
                    <SelectTrigger id="set-tz" fieldSize="compact" className="w-full text-table">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Asia/Jakarta">Asia/Jakarta (WIB · UTC+7)</SelectItem>
                      <SelectItem value="Asia/Singapore">Asia/Singapore (SGT · UTC+8)</SelectItem>
                      <SelectItem value="UTC">UTC</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingsRow>

                <SettingsRow
                  label="Date Format"
                  description="Preferred date format for tables and timeline tooltips."
                  htmlFor="set-date-fmt"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <Select
                    disabled={!isAdmin}
                    value={settings.general.dateFormat}
                    onValueChange={(nextFmt) => {
                      updateSettings((prev) => ({
                        ...prev,
                        general: {
                          ...prev.general,
                          dateFormat: nextFmt as typeof prev.general.dateFormat,
                        },
                      }));
                      showToast("success", "Updated date format.");
                    }}
                  >
                    <SelectTrigger id="set-date-fmt" fieldSize="compact" className="w-full text-table">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="dd MMM yyyy">07 Dec 2026 (dd MMM yyyy)</SelectItem>
                      <SelectItem value="yyyy-MM-dd">2026-12-07 (ISO yyyy-MM-dd)</SelectItem>
                      <SelectItem value="MMM dd, yyyy">Dec 07, 2026 (MMM dd, yyyy)</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingsRow>

                <SettingsRow
                  label="Default Timeline View"
                  description="Initial granularity selected when opening Master Timeline."
                  htmlFor="set-default-view"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <Select
                    disabled={!isAdmin}
                    value={settings.general.defaultTimelineView}
                    onValueChange={(nextView) => {
                      updateSettings((prev) => ({
                        ...prev,
                        general: {
                          ...prev.general,
                          defaultTimelineView: nextView as TimelineViewMode,
                        },
                      }));
                      showToast("success", "Updated default timeline view.");
                    }}
                  >
                    <SelectTrigger id="set-default-view" fieldSize="compact" className="w-full text-table">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="weekly">Weekly (W1–W4)</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="yearly">Yearly</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingsRow>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 2: PROJECTS */}
        {activeTab === "projects" ? (
          <div className="space-y-4">
            {readOnlyNotice}
            <SettingsSectionHeader
              title="Projects"
              description="Manage workspace projects and timeline visibility."
              action={
                isAdmin ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setNewProjectName("");
                      setAddProjectError(null);
                      setAddProjectOpen(true);
                    }}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    <span>Add Project</span>
                  </Button>
                ) : null
              }
            />

            <Card className="min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border px-5 py-3">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                  <SearchInput
                    aria-label="Search projects or aliases"
                    placeholder="Search projects or aliases…"
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    onClear={() => setProjectSearch("")}
                    wrapperClassName="w-full sm:w-[260px]"
                  />
                  <Select
                    value={projectStatusFilter}
                    onValueChange={(nextFilter) =>
                      setProjectStatusFilter(
                        nextFilter as "all" | "visible" | "hidden" | "archived",
                      )
                    }
                  >
                    <SelectTrigger aria-label="Filter projects" className="w-full sm:w-[180px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All projects</SelectItem>
                      <SelectItem value="visible">Visible projects</SelectItem>
                      <SelectItem value="hidden">Hidden projects</SelectItem>
                      <SelectItem value="archived">Archived projects</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                  {filteredProjects.length}{" "}
                  {filteredProjects.length === 1 ? "project" : "projects"}
                </span>
              </div>

              <TableViewport label="Workspace projects and Klaarin mappings">
                <DataTable caption="Workspace projects and Klaarin mappings" className="w-full min-w-[52rem] border-collapse text-[13.5px]">
                  <thead>
                    <tr className="h-[38px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                      <th className="min-w-[210px] px-5 text-left font-medium">
                        Project Name
                      </th>
                      <th className="px-4 text-left font-medium">Source</th>
                      <th className="min-w-[200px] px-4 text-left font-medium">Klaarin Mapping</th>
                      <th className="px-4 text-left font-medium">
                        Timeline Visibility
                      </th>
                      <th className="w-[168px] px-5 text-right font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {filteredProjects.length > 0 ? (
                      filteredProjects.map((project) => {
                        const archived = Boolean(project.isArchived);
                        const inTimeline =
                          !archived && project.inMasterTimeline !== false;
                        const aliasCount = project.aliases?.length ?? 0;
                        const dirMapping = projectMappingById.get(project.id);
                        const integration = dataset.integrations.find((i) => i.projectId === project.id);
                        const hasLinkedKlaarin = dirMapping
                          ? dirMapping.mappingStatus !== "unmapped"
                          : Boolean(project.klaarinProjectId || integration?.klaarinProjectId);
                        const sourceLabel = dirMapping?.sourceClassification ??
                          deriveProjectSourceClassification(project.primarySource, hasLinkedKlaarin);
                        const mappingStatus = dirMapping?.mappingStatus ?? (hasLinkedKlaarin ? "mapped" : "unmapped");
                        const extName = dirMapping?.externalProjectName ?? integration?.klaarinProjectName ?? null;
                        const extStatus = dirMapping?.externalProjectStatus ?? null;

                        return (
                          <tr
                            key={project.id}
                            className={cn(
                              "h-[48px] transition-colors duration-150 hover:bg-muted/35",
                              archived && "opacity-70"
                            )}
                          >
                            <td className="px-5 py-2.5 font-medium text-foreground">
                              <div className={cn(archived && "line-through text-muted-foreground")}>
                                {project.name}
                              </div>
                              {aliasCount > 0 ? (
                                <div className="mt-0.5 text-[11px] font-normal text-muted-foreground tabular-nums" title={project.aliases?.join(", ")}>
                                  {aliasCount} {aliasCount === 1 ? "alias" : "aliases"}
                                </div>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5">
                              <Badge variant="neutral">{sourceLabel}</Badge>
                            </td>
                            <td className="px-4 py-2.5">
                              {mappingStatus === "mapped" || mappingStatus === "unavailable" ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant={mappingStatus === "unavailable" ? "warning" : "success"}>
                                    {mappingStatus === "unavailable" ? "Unavailable" : "Mapped"}
                                  </Badge>
                                  {extName ? (
                                    <span className="text-[12.5px] text-foreground">{extName}</span>
                                  ) : null}
                                  {extStatus ? (
                                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                      {extStatus}
                                    </span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-[12.5px] text-muted-foreground">Unmapped</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5">
                              {archived ? (
                                <span className="inline-flex items-center gap-1.5 text-table text-muted-foreground">
                                  <Archive
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Archived</span>
                                </span>
                              ) : inTimeline ? (
                                <span className="inline-flex items-center gap-1.5 text-table font-medium text-foreground">
                                  <Eye
                                    className="size-4 text-success"
                                    aria-hidden="true"
                                  />
                                  <span>Visible</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-table text-muted-foreground">
                                  <EyeOff
                                    className="size-4"
                                    aria-hidden="true"
                                  />
                                  <span>Hidden</span>
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-2 text-right">
                              {isAdmin ? (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {archived ? (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          variant="ghost"
                                          size="icon-sm"
                                          aria-label={`Restore ${project.name}`}
                                          className="text-muted-foreground hover:text-foreground"
                                          onClick={() => {
                                            restoreProject(project.id);
                                            showToast(
                                              "success",
                                              `Restored "${project.name}".`
                                            );
                                          }}
                                        >
                                          <ArchiveRestore
                                            className="size-4"
                                            aria-hidden="true"
                                          />
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        Restore project
                                      </TooltipContent>
                                    </Tooltip>
                                  ) : (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          variant="ghost"
                                          size="icon-sm"
                                          aria-label={
                                            inTimeline
                                              ? `Hide ${project.name} from Master Timeline`
                                              : `Show ${project.name} in Master Timeline`
                                          }
                                          className="text-muted-foreground hover:text-foreground"
                                          onClick={() => {
                                            if (inTimeline) {
                                              removeProjectFromTimeline(
                                                project.id
                                              );
                                              showToast(
                                                "success",
                                                `Hidden "${project.name}" from Master Timeline.`
                                              );
                                            } else {
                                              addProjectToTimeline(project.id);
                                              showToast(
                                                "success",
                                                `Visible "${project.name}" in Master Timeline.`
                                              );
                                            }
                                          }}
                                        >
                                          {inTimeline ? (
                                            <Eye
                                              className="size-4 transition-transform duration-150"
                                              aria-hidden="true"
                                            />
                                          ) : (
                                            <EyeOff
                                              className="size-4 transition-transform duration-150"
                                              aria-hidden="true"
                                            />
                                          )}
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        {inTimeline
                                          ? "Hide from Master Timeline"
                                          : "Show in Master Timeline"}
                                      </TooltipContent>
                                    </Tooltip>
                                  )}

                                  <Button
                                    variant="outline"
                                    size="xs"
                                    aria-label={`Edit ${project.name}`}
                                    onClick={() => setEditProjectTarget(project)}
                                  >
                                    <Pencil
                                      className="size-3.5 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                    <span>Edit</span>
                                  </Button>

                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={`Delete ${project.name}`}
                                        className="text-muted-foreground hover:bg-primary-subtle hover:text-destructive dark:hover:bg-primary-pastel dark:hover:text-primary-deep"
                                        onClick={() =>
                                          setDeleteProjectTarget(project)
                                        }
                                      >
                                        <Trash2
                                          className="size-4"
                                          aria-hidden="true"
                                        />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      Delete or archive project
                                    </TooltipContent>
                                  </Tooltip>
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground/60">
                                  —
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-8 text-center text-table text-muted-foreground"
                        >
                          No projects match the current filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </DataTable>
              </TableViewport>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-5 py-2.5 text-xs text-muted-foreground tabular-nums">
                <span>
                  {projectSummaryCounts.total}{" "}
                  {projectSummaryCounts.total === 1 ? "project" : "projects"}{" "}
                  total
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span>{projectSummaryCounts.visible} visible</span>
                  <span>{projectSummaryCounts.hidden} hidden</span>
                  {projectSummaryCounts.archived > 0 ? (
                    <span>{projectSummaryCounts.archived} archived</span>
                  ) : null}
                </div>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 3: STATUSES */}
        {activeTab === "statuses" ? (
          <div className="space-y-4">
            {readOnlyNotice}
            <Card className="min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div>
                  <span className="text-table font-medium text-foreground">
                    Activity Statuses
                  </span>
                  <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                    {orderedStatuses.length} configured · Drag rows to reorder
                  </span>
                </div>
                {isAdmin ? (
                  <Button
                    size="sm"
                    className="h-[32px] gap-1.5 rounded-control px-3 text-table font-medium"
                    onClick={openAddStatusDialog}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>Add Status</span>
                  </Button>
                ) : null}
              </div>

              <TableViewport label="Activity statuses">
                <DataTable caption="Activity statuses" className="w-full min-w-[34rem] border-collapse text-table">
                  <thead>
                    <tr className="h-control-compact border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                      <th
                        className="w-10 px-3 text-center"
                        aria-label="Reorder"
                      />
                      <th className="px-3 text-left font-medium">
                        Status Name
                      </th>
                      <th className="px-3 text-left font-medium">
                        Color Preview
                      </th>
                      <th className="px-3 text-left font-medium">
                        Color Value
                      </th>
                      <th className="w-12 px-4 text-right font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {orderedStatuses.map((status) => {
                      const archived = Boolean(status.isArchived);
                      const palette = deriveStatusPalette(status.colorHex);
                      return (
                        <tr
                          key={status.id}
                          draggable={isAdmin}
                          onDragStart={() => isAdmin && setDraggedStatusId(status.id)}
                          onDragOver={(e) => isAdmin && e.preventDefault()}
                          onDrop={() => isAdmin && handleDropStatus(status.id)}
                          onDragEnd={() => setDraggedStatusId(null)}
                          className={cn(
                            "h-[40px] transition-colors duration-150 hover:bg-muted/35",
                            archived && "opacity-60",
                            draggedStatusId === status.id && "bg-muted/50"
                          )}
                        >
                          <td className="px-3 text-center">
                            <button
                              type="button"
                              disabled={!isAdmin}
                              aria-label={`Reorder ${status.name}`}
                              onKeyDown={(e) => {
                                if (!isAdmin) return;
                                if (e.key === "ArrowUp") {
                                  e.preventDefault();
                                  moveStatusByOffset(status.id, -1);
                                } else if (e.key === "ArrowDown") {
                                  e.preventDefault();
                                  moveStatusByOffset(status.id, 1);
                                }
                              }}
                              className="inline-flex h-6 w-6 cursor-grab items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
                            >
                              <GripVertical
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            </button>
                          </td>
                          <td className="px-3 py-2 font-medium text-foreground">
                            <div className="flex items-center gap-2">
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: palette.hex }}
                                aria-hidden="true"
                              />
                              <span className={cn(archived && "line-through")}>
                                {status.name}
                              </span>
                              {archived ? (
                                <span className="text-[11px] font-normal text-muted-foreground">
                                  Archived
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className="inline-flex h-5 w-8 rounded-[4px] border"
                              style={{
                                backgroundColor: palette.lightBg,
                                borderColor: palette.lightBorder,
                              }}
                              aria-hidden="true"
                            />
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                            {palette.hex}
                          </td>
                          <td className="px-4 py-2 text-right">
                            {isAdmin ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    className="h-7 w-7"
                                    aria-label={`Actions for ${status.name}`}
                                  >
                                    <MoreHorizontal
                                      className="size-4 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-40">
                                  <DropdownMenuItem
                                    onSelect={() => openEditStatusDialog(status)}
                                  >
                                    <Pencil
                                      className="size-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Edit status</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  {archived ? (
                                    <DropdownMenuItem
                                      onSelect={() => {
                                        restoreStatus(status.id);
                                        showToast(
                                          "success",
                                          `Restored "${status.name}".`
                                        );
                                      }}
                                    >
                                      <ArchiveRestore
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Restore</span>
                                    </DropdownMenuItem>
                                  ) : (
                                    <DropdownMenuItem
                                      className="text-error focus:text-error"
                                      onSelect={() => {
                                        archiveStatus(status.id);
                                        showToast(
                                          "success",
                                          `Archived "${status.name}".`
                                        );
                                      }}
                                    >
                                      <Archive
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Archive</span>
                                    </DropdownMenuItem>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </DataTable>
              </TableViewport>
            </Card>
          </div>
        ) : null}

        {/* TAB 4: CAPACITY */}
        {activeTab === "capacity" ? (
          <div className="space-y-6">
            {readOnlyNotice}

            {/* Section 1: Working Schedule */}
            <div className="space-y-3">
              <SettingsSectionHeader
                title="Working Schedule"
                description="Updates immediately recalculate available capacity on Team Workload and Dashboard."
              />
              <Card className="overflow-hidden">
                <div className="divide-y divide-border/70">
                  <SettingsRow
                    label="Default working hours per day"
                    description="Standard daily capacity per team member (1–16 hours)."
                    htmlFor="set-hours-day"
                    disabled={!isAdmin}
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        id="set-hours-day"
                        type="number"
                        min={1}
                        max={16}
                        step={0.5}
                        disabled={!isAdmin}
                        className="h-control-compact w-24 rounded-control text-right text-table tabular-nums"
                        value={settings.workingCapacity.hoursPerDay}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isNaN(val) || val <= 0 || val > 16) return;
                          updateSettings((prev) => ({
                            ...prev,
                            workingCapacity: {
                              ...prev.workingCapacity,
                              hoursPerDay: val,
                            },
                          }));
                        }}
                      />
                      <span className="text-xs text-muted-foreground">
                        hrs / day
                      </span>
                    </div>
                  </SettingsRow>

                  <SettingsRow
                    label="Working days of the week"
                    description={`Non-working days: ${weekendLabels || "None"}`}
                    disabled={!isAdmin}
                  >
                    <div
                      role="group"
                      aria-label="Working days of the week"
                      className="inline-flex flex-wrap rounded-control border border-border bg-muted/40 p-0.5"
                    >
                      {WEEKDAYS.map((wd) => {
                        const active =
                          settings.workingCapacity.workingDays.includes(wd.day);
                        return (
                          <button
                            key={wd.day}
                            type="button"
                            disabled={!isAdmin}
                            aria-pressed={active}
                            onClick={() => toggleWorkingDay(wd.day)}
                            className={cn(
                              "h-7 rounded-[5px] px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer disabled:cursor-not-allowed",
                              active
                                ? "bg-primary text-primary-foreground shadow-2xs"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {wd.label}
                          </button>
                        );
                      })}
                    </div>
                  </SettingsRow>

                  <SettingsRow
                    label="Monthly utilization target"
                    description="Minimum FynFlow actual utilization benchmark for monthly workload reporting (does not alter Klaarin settings)."
                    htmlFor="set-monthly-target"
                    disabled={!isAdmin}
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        id="set-monthly-target"
                        type="number"
                        min={10}
                        max={100}
                        step={5}
                        disabled={!isAdmin}
                        className="h-control-compact w-24 rounded-control text-right text-table tabular-nums"
                        value={settings.workingCapacity.monthlyTargetPct ?? 70}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isNaN(val) || val < 10 || val > 100) return;
                          updateSettings((prev) => ({
                            ...prev,
                            workingCapacity: {
                              ...prev.workingCapacity,
                              monthlyTargetPct: val,
                            },
                          }));
                        }}
                      />
                      <span className="text-xs text-muted-foreground">%</span>
                    </div>
                  </SettingsRow>
                </div>
              </Card>
            </div>

            {/* Section 2: Configured Holidays */}
            <div className="space-y-3">
              <SettingsSectionHeader
                title="Configured Holidays"
                description="Excluded from working days when calculating team workload capacity."
                action={
                  isAdmin ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-[32px] gap-1.5 rounded-control px-3 text-table font-medium"
                      onClick={() => {
                        setNewHolidayDate("");
                        setNewHolidayName("");
                        setHolidayError(null);
                        setHolidayDialogOpen(true);
                      }}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Add Holiday</span>
                    </Button>
                  ) : null
                }
              />

              <Card className="min-w-0 overflow-hidden">
                <TableViewport label="Working holidays">
                  <DataTable caption="Working holidays" className="w-full min-w-[28rem] border-collapse text-table">
                    <thead>
                      <tr className="h-control-compact border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                        <th className="w-36 px-4 text-left font-medium">
                          Date
                        </th>
                        <th className="px-4 text-left font-medium">
                          Holiday Name
                        </th>
                        <th className="w-14 px-4 text-right font-medium">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {settings.workingCapacity.holidays.length > 0 ? (
                        settings.workingCapacity.holidays.map((h) => (
                          <tr
                            key={h.date}
                            className="h-[40px] transition-colors duration-150 hover:bg-muted/35"
                          >
                            <td className="px-4 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                              {h.date}
                            </td>
                            <td className="px-4 py-2 font-medium text-foreground">
                              {h.name}
                            </td>
                            <td className="px-4 py-2 text-right">
                              {isAdmin ? (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="h-7 w-7 text-muted-foreground hover:text-error"
                                  aria-label={`Remove holiday ${h.name}`}
                                  onClick={() => removeHoliday(h.date)}
                                >
                                  <Trash2
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                </Button>
                              ) : null}
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={3}
                            className="px-4 py-6 text-center text-xs text-muted-foreground"
                          >
                            No holidays configured yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </DataTable>
                </TableViewport>
              </Card>
            </div>
          </div>
        ) : null}

        {/* TAB 5: TIMELINE */}
        {activeTab === "timeline" ? (
          <div className="space-y-5">
            {readOnlyNotice}

            <div className="space-y-2">
              <SettingsSectionHeader
                title="Weekly Reporting Buckets"
                description="Fixed monthly bucket boundaries in Asia/Jakarta (WIB)."
              />
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {settings.timeline.buckets.map((b) => (
                  <div
                    key={b.week}
                    className="rounded-[8px] border border-border bg-surface px-3.5 py-2.5 text-xs tabular-nums"
                  >
                    <span className="font-semibold text-foreground">
                      {b.label}:
                    </span>{" "}
                    <span className="text-muted-foreground">
                      Day {b.startDay}–{b.week === 4 ? "End" : b.endDay}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <Card className="overflow-hidden">
              <div className="divide-y divide-border/70">
                {[
                  {
                    label: "Show Activity Count",
                    description: "Display numeric counts inside weekly cells.",
                    checked: settings.timeline.showActivityCount,
                    key: "showActivityCount" as const,
                  },
                  {
                    label: "Show Comment Indicators",
                    description:
                      "Display a corner marker on cells containing task titles or notes.",
                    checked: settings.timeline.showCommentIndicators,
                    key: "showCommentIndicators" as const,
                  },
                  {
                    label: "Show Data Source Indicators",
                    description:
                      "Display accessible M / + / P / H source badges alongside cell counts.",
                    checked: settings.timeline.showDataSourceIndicators,
                    key: "showDataSourceIndicators" as const,
                  },
                  {
                    label: "Default Expanded Project Groups",
                    description:
                      "Automatically expand project and group rows when loading the timeline.",
                    checked: settings.timeline.defaultExpanded,
                    key: "defaultExpanded" as const,
                  },
                ].map((item) => (
                  <SettingsRow
                    key={item.key}
                    label={item.label}
                    description={item.description}
                    disabled={!isAdmin}
                  >
                    <Switch
                      checked={item.checked}
                      disabled={!isAdmin}
                      aria-label={item.label}
                      onCheckedChange={(checked) => {
                        updateSettings((prev) => ({
                          ...prev,
                          timeline: { ...prev.timeline, [item.key]: checked },
                        }));
                        showToast("success", "Updated timeline preference.");
                      }}
                    />
                  </SettingsRow>
                ))}

                <SettingsRow
                  label="Cell Color Contrast"
                  description="Choose cell tint intensity across populated weekly buckets."
                  htmlFor="set-color-scheme"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[240px]"
                >
                  <Select
                    disabled={!isAdmin}
                    value={settings.timeline.colorScheme}
                    onValueChange={(nextScheme) => {
                      updateSettings((prev) => ({
                        ...prev,
                        timeline: {
                          ...prev.timeline,
                          colorScheme: nextScheme as "default" | "high_contrast",
                        },
                      }));
                      showToast("success", "Updated cell contrast.");
                    }}
                  >
                    <SelectTrigger id="set-color-scheme" fieldSize="compact" className="w-full text-table">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">Standard Subtle Palette</SelectItem>
                      <SelectItem value="high_contrast">Higher Contrast Tints</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingsRow>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 6: APPEARANCE */}
        {activeTab === "appearance" ? (
          <div className="space-y-5">
            <div className="space-y-3">
              <SettingsSectionHeader
                title="Theme"
                description="Choose how FynFlow looks across this browser."
              />
              <ThemePreviewSelector
                value={settings.appearance.theme}
                onChange={(nextTheme) => {
                  updateSettings((prev) => ({
                    ...prev,
                    appearance: {
                      ...prev.appearance,
                      theme: nextTheme,
                    },
                  }));
                  showToast("success", `Theme set to ${nextTheme}.`);
                }}
              />
            </div>

            <div className="space-y-3">
              <SettingsSectionHeader
                title="Interface Density"
                description="Adjust navigation spacing and spreadsheet row compactness."
              />
              <Card className="overflow-hidden">
                <div className="divide-y divide-border/70">
                  <SettingsRow
                    label="Sidebar Density"
                    description="Controls vertical spacing between navigation items."
                    htmlFor="set-sidebar-density"
                    controlClassName="w-full sm:w-[240px]"
                  >
                    <Select
                      value={settings.appearance.sidebarDensity}
                      onValueChange={(nextDensity) => {
                        updateSettings((prev) => ({
                          ...prev,
                          appearance: {
                            ...prev.appearance,
                            sidebarDensity: nextDensity as "compact" | "comfortable",
                          },
                        }));
                        showToast("success", "Updated sidebar density.");
                      }}
                    >
                      <SelectTrigger id="set-sidebar-density" fieldSize="compact" className="w-full text-table">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="comfortable">Comfortable</SelectItem>
                        <SelectItem value="compact">Compact</SelectItem>
                      </SelectContent>
                    </Select>
                  </SettingsRow>

                  <SettingsRow
                    label="Table Density"
                    description="Adjust cell spacing in timeline and reporting grids."
                    htmlFor="set-table-density"
                    controlClassName="w-full sm:w-[240px]"
                  >
                    <Select
                      value={settings.appearance.tableDensity}
                      onValueChange={(nextDensity) => {
                        updateSettings((prev) => ({
                          ...prev,
                          appearance: {
                            ...prev.appearance,
                            tableDensity: nextDensity as "compact" | "comfortable",
                          },
                        }));
                        showToast("success", "Updated table density.");
                      }}
                    >
                      <SelectTrigger id="set-table-density" fieldSize="compact" className="w-full text-table">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="compact">Compact (Spreadsheet)</SelectItem>
                        <SelectItem value="comfortable">Comfortable</SelectItem>
                      </SelectContent>
                    </Select>
                  </SettingsRow>
                </div>
              </Card>
            </div>
          </div>
        ) : null}

        {/* TAB 7: DATA & BACKUP */}
        {activeTab === "data" ? (
          <div className="space-y-5">
            {readOnlyNotice}

            {/* Storage */}
            <div className="space-y-3">
              <SettingsSectionHeader title="Storage" />
              <Card className="overflow-hidden">
                <SettingsRow
                  label="Workspace Connection State"
                  description={
                    supabaseStatus.configured
                      ? "Connected to Supabase PostgreSQL with Row Level Security."
                      : "Workspace records are saved in the local server’s data directory."
                  }
                >
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        supabaseStatus.configured
                          ? "bg-success"
                          : "bg-muted-foreground/70"
                      )}
                      aria-hidden="true"
                    />
                    {persistenceLabel}
                  </span>
                </SettingsRow>
              </Card>
            </div>

            {/* Backup & Migration */}
            <div className="space-y-3">
              <SettingsSectionHeader title="Backup & Migration" />
              <input
                hidden
                ref={migrationInput}
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void handleMigrateLocalToSupabase(file);
                }}
              />
              <Card className="overflow-hidden">
                <div className="divide-y divide-border/70">
                  <SettingsRow
                    label="Export Workspace Backup (JSON)"
                    description="Download saved projects, timeline records, settings, push reports, and campaign statistics."
                    disabled={!isAdmin}
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!isAdmin}
                      className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                      onClick={handleExportJsonBackup}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>Export Workspace Backup (.json)</span>
                    </Button>
                  </SettingsRow>

                  <SettingsRow
                    label="Migrate Local Data to Supabase"
                    description="Run a duplicate-safe upload of local records into your shared Supabase workspace without overwriting existing database rows."
                    supporting={
                      !supabaseStatus.configured
                        ? "Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to enable migration."
                        : undefined
                    }
                    disabled={!isAdmin}
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!isAdmin || !supabaseStatus.configured || migrating}
                      className="h-control-compact gap-1.5 rounded-control px-3 text-table font-medium"
                      onClick={() => migrationInput.current?.click()}
                    >
                      <Upload className="size-3.5" aria-hidden="true" />
                      <span>
                        {migrating
                          ? "Migrating…"
                          : "Migrate Local Data to Supabase"}
                      </span>
                    </Button>
                  </SettingsRow>
                </div>
              </Card>
            </div>
          </div>
        ) : null}
        {activeTab === "pricing" ? (
          <div className="space-y-5">
            {readOnlyNotice}
            <MasterPricingPanel isAdmin={isAdmin} />
          </div>
        ) : null}
        {activeTab === "quotation-templates" ? (
          <QuotationTemplatesPanel isAdmin={isAdmin} />
        ) : null}

      </TabsContent>

      {/* Add Project Dialog */}
      <Dialog open={addProjectOpen} onOpenChange={setAddProjectOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Project</DialogTitle>
            <DialogDescription>
              Create a new project in your FynFlow workspace.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateProject} className="space-y-3">
            <div className="space-y-2">
              <label
                htmlFor="settings-new-project-name"
                className="block text-xs font-medium text-foreground"
              >
                Project Name
              </label>
              <Input
                id="settings-new-project-name"
                placeholder="Enter project name…"
                value={newProjectName}
                onChange={(e) => {
                  setNewProjectName(e.target.value);
                  setAddProjectError(null);
                }}
              />
            </div>
            {addProjectError ? (
              <p role="alert" className="text-xs text-error">
                {addProjectError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAddProjectOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
              >
                Add Project
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Project Dialog */}
      {editProjectTarget ? (
        <EditProjectDialog
          key={`${editProjectTarget.id}:${editProjectTarget.name}:${(editProjectTarget.aliases ?? []).join("|")}`}
          project={editProjectTarget}
          open
          onOpenChange={(open) => {
            if (!open) setEditProjectTarget(null);
          }}
          onSaved={(msg) => showToast("success", msg)}
        />
      ) : null}

      {/* Delete / Archive Project Safeguard Dialog */}
      <Dialog
        open={deleteProjectTarget !== null}
        onOpenChange={(open) => !open && setDeleteProjectTarget(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {deleteProjectSafeguard?.canDeletePermanently
                ? `Delete “${deleteProjectTarget?.name}”?`
                : `Manage “${deleteProjectTarget?.name}”`}
            </DialogTitle>
            <DialogDescription>
              {deleteProjectSafeguard?.canDeletePermanently
                ? "This standalone FynFlow workspace project has no linked timeline records, imports, or Klaarin mappings. Deleting removes it from your local workspace only."
                : deleteProjectSafeguard?.requiresSupabaseArchive
                  ? "Permanent deletion is blocked in shared workspace mode to protect multi-user integrity. You can hide or archive this workspace project instead. Original Klaarin projects are never deleted."
                  : "Permanent deletion is blocked because this project has existing workspace data. Choose Hide or Archive to preserve reporting history. Original Klaarin projects are never deleted."}
            </DialogDescription>
          </DialogHeader>

          {deleteProjectSafeguard?.hasDependencies ? (
            <div className="rounded-[8px] border border-border bg-muted/40 p-3 text-xs text-foreground space-y-2">
              <div className="font-medium text-foreground">
                Protected dependencies found:
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                {deleteProjectSafeguard.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <DialogFooter className="flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDeleteProjectTarget(null)}
            >
              Cancel
            </Button>

            {deleteProjectTarget &&
            !deleteProjectTarget.isArchived &&
            deleteProjectTarget.inMasterTimeline !== false ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  removeProjectFromTimeline(deleteProjectTarget.id);
                  showToast(
                    "success",
                    `Hidden "${deleteProjectTarget.name}" from Master Timeline.`
                  );
                  setDeleteProjectTarget(null);
                }}
              >
                <EyeOff className="size-3.5" aria-hidden="true" />
                <span>Hide from Timeline</span>
              </Button>
            ) : null}

            {deleteProjectTarget && !deleteProjectTarget.isArchived ? (
              <Button
                variant={
                  deleteProjectSafeguard?.canDeletePermanently
                    ? "outline"
                    : "default"
                }
                size="sm"
                onClick={() => {
                  archiveProject(deleteProjectTarget.id);
                  showToast(
                    "success",
                    `Archived "${deleteProjectTarget.name}".`
                  );
                  setDeleteProjectTarget(null);
                }}
              >
                <Archive className="size-3.5" aria-hidden="true" />
                <span>Archive Project</span>
              </Button>
            ) : null}

            {deleteProjectTarget &&
            deleteProjectSafeguard?.canDeletePermanently ? (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  deleteProject(deleteProjectTarget.id);
                  showToast(
                    "success",
                    `Deleted project "${deleteProjectTarget.name}".`
                  );
                  setDeleteProjectTarget(null);
                }}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>Delete Permanently</span>
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Status Dialog */}
      <Dialog
        open={statusDialogOpen}
        onOpenChange={(open) => {
          setStatusDialogOpen(open);
          if (!open) {
            setEditingStatus(null);
            setStatusFormError(null);
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {editingStatus ? "Edit Status" : "Add Status"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveStatus} className="space-y-3">
            <div className="space-y-2">
              <label
                htmlFor="settings-status-name"
                className="block text-xs font-medium text-foreground"
              >
                Status Name
              </label>
              <Input
                id="settings-status-name"
                placeholder="Enter status name…"
                value={statusNameInput}
                onChange={(e) => {
                  setStatusNameInput(e.target.value);
                  setStatusFormError(null);
                }}
              />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-foreground">Color</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {PRESET_STATUS_COLORS.map((preset) => {
                  const selected =
                    normalizeHexColor(statusColorInput) === preset.hex;
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.label}
                      aria-label={`Select ${preset.label} (${preset.hex})`}
                      aria-pressed={selected}
                      onClick={() => {
                        setStatusColorInput(preset.hex);
                        setStatusFormError(null);
                      }}
                      className={cn(
                        "h-6 w-6 rounded-md border transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "scale-105 border-foreground ring-2 ring-foreground/20"
                          : "border-border hover:scale-105"
                      )}
                      style={{ backgroundColor: preset.hex }}
                    />
                  );
                })}
                <Input
                  aria-label="Custom HEX color"
                  value={statusColorInput}
                  onChange={(e) => {
                    setStatusColorInput(e.target.value);
                    setStatusFormError(null);
                  }}
                  placeholder="#2563EB"
                  className="h-7 w-24 font-mono text-[11px] tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-foreground">
                Live Preview
              </div>
              <div className="rounded-[8px] border border-border bg-muted/30 px-3 py-2">
                <span
                  className="inline-flex h-6 items-center gap-1.5 rounded-[6px] border px-2 text-[11px] font-medium"
                  style={{
                    backgroundColor: previewPalette.lightBg,
                    borderColor: previewPalette.lightBorder,
                    color: previewPalette.lightText,
                  }}
                >
                  <span>{statusNameInput.trim() || "Status Preview"}</span>
                  <ChevronDown
                    className="h-3 w-3 opacity-65"
                    aria-hidden="true"
                  />
                </span>
              </div>
            </div>

            {statusFormError ? (
              <p role="alert" className="text-xs text-error">
                {statusFormError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStatusDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
              >
                {editingStatus ? "Save Changes" : "Add Status"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Holiday Dialog */}
      <Dialog open={holidayDialogOpen} onOpenChange={setHolidayDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Holiday</DialogTitle>
            <DialogDescription>
              Configured holidays are excluded from working capacity on Team
              Workload.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddHoliday} className="space-y-3">
            <div className="space-y-2">
              <label
                htmlFor="holiday-date-input"
                className="block text-xs font-medium text-foreground"
              >
                Date
              </label>
              <Input
                id="holiday-date-input"
                type="date"
                className="h-control-compact rounded-control dark:scheme-dark"
                value={newHolidayDate}
                onChange={(e) => {
                  setNewHolidayDate(e.target.value);
                  setHolidayError(null);
                }}
              />
            </div>
            <div className="space-y-2">
              <label
                htmlFor="holiday-name-input"
                className="block text-xs font-medium text-foreground"
              >
                Holiday Name
              </label>
              <Input
                id="holiday-name-input"
                placeholder="e.g., National Holiday"
                value={newHolidayName}
                onChange={(e) => {
                  setNewHolidayName(e.target.value);
                  setHolidayError(null);
                }}
              />
            </div>
            {holidayError ? (
              <p role="alert" className="text-xs text-error">
                {holidayError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHolidayDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
              >
                Add Holiday
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}
