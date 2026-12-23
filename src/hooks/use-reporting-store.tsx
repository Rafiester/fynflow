"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePathname } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invalidateWorkspaceDependentQueries } from "@/lib/query/cache-invalidation";
import type { WorkspaceLoadingStage } from "@/components/layout/workspace-loading";
import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  activityDeletionImpact,
  hierarchicalDeletionImpact,
  type TimelineDeletionSelection,
} from "@/features/timeline/activity-deletion";
import { assertWorkspace, emptyWorkspace } from "@/lib/persistence/workspace";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { mockReportingRepository } from "@/services/mock/mock-reporting-repository";
import type {
  CreateManualEntryInput,
  CreateProjectInput,
  MockConnectionTestResult,
  SaveCellColorsInput,
  SaveCommentOverrideInput,
  SaveTimelineCellEditInput,
  SaveTimelineRowNotesInput,
  UpdateIntegrationInput,
  UpsertCellOverrideInput,
} from "@/services/repositories/reporting-repository";
import type {
  AppSettings,
  ReportingDataset,
  SyncLog,
  TaskMapping,
} from "@/types/domain";

const SERVER_SNAPSHOT: ReportingDataset = emptyWorkspace();
function createWorkspaceStore() {
  let dataset = SERVER_SNAPSHOT;
  const listeners = new Set<() => void>();
  const state = {
    active: false,
    started: false,
    savedDataset: SERVER_SNAPSHOT,
    writable: false,
    pendingWrites: 0,
    writes: Promise.resolve(),
    revision: null as string | null,
    storedAppearance: undefined as AppSettings["appearance"] | undefined,
    loading: null as Promise<void> | null,
    controller: null as AbortController | null,
    getSnapshot: () => dataset,
    setDataset(next: ReportingDataset) {
      dataset = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return { runtime: () => state, subscribe: state.subscribe, getSnapshot: state.getSnapshot };
}

// Reviewed local imports are outside React. Authenticated workspaces never use
// this reference and each provider owns its own data and write queue.
let localWorkspaceStore: ReturnType<ReturnType<typeof createWorkspaceStore>["runtime"]> | null = null;

const UI_PREFS_STORAGE_KEY = "pm-cortex-ui-prefs-v1";

function loadPersonalUiPrefs(): Partial<AppSettings["appearance"]> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<AppSettings["appearance"]>;
  } catch {
    return null;
  }
}

function savePersonalUiPrefs(appearance: AppSettings["appearance"]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      UI_PREFS_STORAGE_KEY,
      JSON.stringify(appearance)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function getServerDatasetSnapshot() {
  return SERVER_SNAPSHOT;
}

export function reviewLocalWorkspace() {
  const store = localWorkspaceStore;
  if (getSupabaseBoundaryStatus().configured || !store?.writable || store.pendingWrites)
    throw Error("Wait for the local workspace to finish loading or saving.");
  return { base: store.getSnapshot(), revision: store.revision };
}

class WorkspaceAccessError extends Error {}

async function saveWorkspace(
  next: ReportingDataset,
  store: ReturnType<ReturnType<typeof createWorkspaceStore>["runtime"]>,
  accountId?: string,
) {
  const response = await fetch("/api/workspace/dataset", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dataset: {
        ...next,
        settings: { ...next.settings, appearance: store.storedAppearance ?? next.settings.appearance },
      },
      expectedWorkspaceUpdatedAt: store.revision,
      expectedAccountId: accountId,
    }),
  });
  const result = await response.json();
  if (response.status === 401 || response.status === 403)
    throw new WorkspaceAccessError(result.error ?? "Your account cannot edit this workspace.");
  if (!response.ok || !(result.revision ?? result.workspaceUpdatedAt))
    throw Error(result.error ?? "Workspace save failed.");
  return (result.revision ?? result.workspaceUpdatedAt) as string;
}

export async function saveReviewedLocalEdit(
  base: ReportingDataset,
  next: ReportingDataset,
  expected: string | null
) {
  const current = reviewLocalWorkspace();
  const store = localWorkspaceStore!;
  if (current.base !== base || current.revision !== expected)
    throw Error("Workspace changed. Review again.");
  store.writable = false;
  store.pendingWrites++;
  try {
    store.revision = await saveWorkspace(next, store);
    if (store.active) {
      store.savedDataset = { ...next, workspaceUpdatedAt: store.revision };
      store.setDataset(store.savedDataset);
    }
  } finally {
    store.pendingWrites--;
    store.writable = store.active;
  }
}

interface ReportingStoreValue {
  dataset: ReportingDataset;
  isHydrated: boolean;
  isSyncing: boolean;
  isGlobalSyncing: boolean;
  syncingProjectIds: string[];
  lastSyncBanner: string | null;
  dismissSyncBanner: () => void;
  createProject: (input: CreateProjectInput) => void;
  renameProject: (projectId: string, newName: string) => void;
  archiveProject: (projectId: string) => void;
  restoreProject: (projectId: string) => void;
  deleteProject: (projectId: string) => void;
  addProjectToTimeline: (projectId: string) => void;
  removeProjectFromTimeline: (projectId: string) => void;
  addTimelineRow: (input: {
    projectId: string;
    name: string;
    isAdditionalRequest: boolean;
  }) => void;
  renameTimelineRow: (rowId: string, newName: string) => void;
  updateTimelineRowStatus: (rowId: string, statusId: string | null) => void;
  saveTimelineRowNotes: (input: SaveTimelineRowNotesInput) => void;
  reorderTimelineRows: (projectRowOrders: Record<string, string[]>) => void;
  createStatus: (input: { name: string; colorHex: string }) => void;
  updateStatus: (
    statusId: string,
    input: { name: string; colorHex: string }
  ) => void;
  reorderStatuses: (orderedIds: string[]) => void;
  archiveStatus: (statusId: string) => void;
  restoreStatus: (statusId: string) => void;
  deleteActivities: (ids: string[], reviewedImpact: string) => Promise<void>;
  deleteTimelineHierarchy: (
    selection: TimelineDeletionSelection,
    reviewedImpact: string
  ) => Promise<void>;
  upsertManualOverride: (input: UpsertCellOverrideInput) => void;
  saveCommentOverride: (input: SaveCommentOverrideInput) => void;
  saveTimelineCellEdit: (input: SaveTimelineCellEditInput) => void;
  saveTimelineCellColors: (input: SaveCellColorsInput) => void;
  restoreCountOverride: (cellKey: string) => void;
  restoreOriginalComment: (cellKey: string) => void;
  resetManualOverride: (cellKey: string) => void;
  addManualEntry: (input: CreateManualEntryInput) => void;
  linkEntryToTask: (entryId: string, klaarinTaskId: string | null) => void;
  updateIntegration: (input: UpdateIntegrationInput) => void;
  disconnectIntegration: (projectId: string) => void;
  mapTaskToRow: (taskId: string, rowId: string) => void;
  addTaskMapping: (input: Omit<TaskMapping, "id">) => void;
  toggleTaskMapping: (mappingId: string) => void;
  simulateSync: (projectId?: string) => Promise<SyncLog>;
  updateSettings: (updater: (prev: AppSettings) => AppSettings) => void;
  testMockConnection: (klaarinProjectId: number) => MockConnectionTestResult;
  reloadWorkspace: (strict?: boolean) => Promise<void>;
  ensureWorkspace?: () => Promise<void>;
}

const ReportingStoreContext = createContext<ReportingStoreValue | null>(null);

type WorkspaceState = "idle" | "loading" | "ready" | "empty-shared" | "new-local" | "error";

function needsReportingWorkspace(pathname: string, hasAuthenticatedAccount: boolean) {
  if (
    pathname === "/users" ||
    pathname.startsWith("/tools/") ||
    pathname === "/integration" ||
    pathname.startsWith("/integration/")
  ) {
    return false;
  }
  if (hasAuthenticatedAccount) {
    // Connected workspaces load dedicated Klaarin / Management Overview APIs independently;
    // only routes whose primary view renders Master Timeline or Workspace Settings auto-load the full dataset.
    return pathname.startsWith("/timeline") || pathname.startsWith("/settings");
  }
  return true;
}

const WorkspaceLoadContext = createContext<{
  state: WorkspaceState;
  hasDataset: boolean;
  hasAuthenticatedAccount: boolean;
  storageError: string;
  reloadWorkspace: () => Promise<void>;
  ensureWorkspace: () => Promise<void>;
  initializeWorkspace: () => Promise<void>;
  openEmptyWorkspace: () => void;
} | null>(null);

export function ReportingStoreProvider({
  children,
  accountId,
}: {
  children: React.ReactNode;
  accountId?: string;
}) {
  const pathname = usePathname();
  const needsWorkspace = needsReportingWorkspace(pathname, Boolean(accountId));
  const [workspaceStore] = useState(createWorkspaceStore);
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 120_000,
            gcTime: 10 * 60_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const dataset = useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getSnapshot, getServerDatasetSnapshot);
  const [state, setState] = useState<WorkspaceState>(needsWorkspace ? "loading" : "idle");
  const [, setStage] = useState<WorkspaceLoadingStage>("connecting");
  const [storageError, setStorageError] = useState("");
  const [hasDataset, setHasDataset] = useState(false);
  const [sessionChanged, setSessionChanged] = useState(false);
  const isHydrated = state === "ready";
  const [isGlobalSyncing, setIsGlobalSyncing] = useState(false);
  const [syncingProjectIds, setSyncingProjectIds] = useState<string[]>([]);
  const isSyncing = isGlobalSyncing || syncingProjectIds.length > 0;
  const [lastSyncBanner, setLastSyncBanner] = useState<string | null>(null);
  const acceptedEmpty = useRef(false);
  const lastRevisionCheckRef = useRef(0);

  const reloadWorkspace = useCallback(async (strict = false) => {
    const store = workspaceStore.runtime();
    if (strict && store.loading) await store.loading.catch(() => undefined);
    if (!store.active) return;
    if (store.pendingWrites) throw Error("Wait for pending saves before reloading.");
    if (!store.loading) {
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      store.controller = controller;
      store.started = true;
      store.writable = false;
      setState("loading");
      setStage("connecting");

      store.loading = (async () => {
        try {
          const response = await fetch("/api/workspace/dataset", { cache: "no-store", signal });
          if (!store.active || controller.signal.aborted) return;
          if (response.status === 401 || response.status === 403) {
            setHasDataset(false);
            store.savedDataset = SERVER_SNAPSHOT;
            store.setDataset(SERVER_SNAPSHOT);
            throw Error(response.status === 401
              ? "Your session ended. Sign in again to open the workspace."
              : "Your account no longer has permission to open this workspace.");
          }
          if (response.status === 409) throw Error("The workspace changed during loading. Retry.");
          if (!response.ok) throw Error("The workspace database is unavailable. Retry in a moment.");

          setStage("preparing");
          const payload = await response.json();
          if (!store.active || controller.signal.aborted) return;
          if (accountId && accountId !== payload.accountId) {
            setHasDataset(false);
            store.savedDataset = SERVER_SNAPSHOT;
            store.setDataset(SERVER_SNAPSHOT);
            throw Error("Your account changed. Sign in again to open the workspace.");
          }
          const base = payload.dataset;
          if (base === null && payload.source === "local_file") {
            setHasDataset(false);
            if (mockReportingRepository.getStorageRevision())
              throw Error("Recover the browser workspace before editing. The saved server file is missing.");
            setState("new-local");
            return;
          }
          assertWorkspace(base);
          if (accountId && (typeof payload.revision !== "string" || !payload.revision))
            throw Error("The server could not verify the saved workspace revision. Retry.");
          const previousRevision = store.revision;
          store.revision = payload.revision ?? base.workspaceUpdatedAt ?? null;
          store.storedAppearance = base.settings.appearance;
          const prefs = loadPersonalUiPrefs();
          store.savedDataset = prefs ? {
            ...base,
            settings: {
              ...base.settings,
              appearance: { ...base.settings.appearance, ...prefs },
            },
          } : base;
          store.setDataset(store.savedDataset);
          if (previousRevision !== null && previousRevision !== store.revision) {
            void invalidateWorkspaceDependentQueries(queryClient);
          }
          if (accountId && !base.projects.length && !base.timelineEntries.length && !acceptedEmpty.current) {
            setState("empty-shared");
          } else {
            store.writable = true;
            setHasDataset(true);
            setState("ready");
          }
        } catch (error) {
          if (!store.active || controller.signal.aborted) return;
          setStorageError(signal.aborted
            ? "The workspace request timed out. Check your connection and retry."
            : error instanceof TypeError
              ? "Could not reach the workspace. Check your network connection and retry."
              : error instanceof Error ? error.message : "Workspace load failed.");
          setState("error");
          throw error;
        } finally {
          if (store.controller === controller) {
            store.controller = null;
            store.loading = null;
          }
        }
      })();
    }
    await store.loading.catch((error) => {
      if (strict) throw error;
    });
  }, [workspaceStore, accountId, queryClient]);

  const ensureWorkspace = useCallback(async () => {
    const store = workspaceStore.runtime();
    if (store.loading) {
      await store.loading.catch(() => undefined);
      return;
    }
    if (store.started && hasDataset) return;
    await reloadWorkspace();
  }, [workspaceStore, hasDataset, reloadWorkspace]);

  useEffect(() => {
    const store = workspaceStore.runtime();
    store.active = true;
    if (!accountId) localWorkspaceStore = store;
    const warn = (event: BeforeUnloadEvent) => {
      if (store.pendingWrites) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      store.active = false;
      store.writable = false;
      store.controller?.abort();
      store.controller = null;
      store.loading = null;
      store.started = false;
      if (localWorkspaceStore === store) localWorkspaceStore = null;
      window.removeEventListener("beforeunload", warn);
    };
  }, [workspaceStore, accountId]);

  useEffect(() => {
    const store = workspaceStore.runtime();
    if (!accountId) return;
    const { data: { subscription } } = createSupabaseBrowserClient().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || (event === "INITIAL_SESSION" && !session) ||
          (session && session.user.id !== accountId)) {
        store.active = false;
        store.writable = false;
        store.controller?.abort();
        store.savedDataset = SERVER_SNAPSHOT;
        store.setDataset(SERVER_SNAPSHOT);
        queryClient.clear();
        setSessionChanged(true);
        if (session) window.location.reload();
        else window.location.replace("/login");
      }
    });
    return () => subscription.unsubscribe();
  }, [workspaceStore, accountId, queryClient]);

  useEffect(() => {
    const store = workspaceStore.runtime();
    if (!accountId || !hasDataset) return;
    let controller: AbortController | undefined;
    const checkRevision = async () => {
      if (document.visibilityState !== "visible" || !store.writable || store.pendingWrites) return;
      const now = Date.now();
      if (now - lastRevisionCheckRef.current < 30_000) return;
      lastRevisionCheckRef.current = now;
      controller?.abort();
      const check = new AbortController();
      controller = check;
      const revision = store.revision;
      try {
        const response = await fetch("/api/workspace/dataset", {
          method: "HEAD",
          cache: "no-store",
          signal: AbortSignal.any([check.signal, AbortSignal.timeout(10_000)]),
        });
        if (!store.active || check.signal.aborted) return;
        if (response.status === 401 || response.status === 403 ||
            (response.ok && response.headers.get("X-Workspace-Account") !== accountId)) {
          store.writable = false;
          store.savedDataset = SERVER_SNAPSHOT;
          store.setDataset(SERVER_SNAPSHOT);
          queryClient.clear();
          setHasDataset(false);
          setStorageError("Your session or workspace access changed. Sign in again.");
          setState("error");
          return;
        }
        if (response.ok && store.revision === revision && store.writable &&
            !store.pendingWrites && response.headers.get("X-Workspace-Revision") !== revision) {
          await reloadWorkspace();
        }
      } catch {
        // Preserve the verified snapshot if a background network check fails.
      }
    };
    document.addEventListener("visibilitychange", checkRevision);
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", checkRevision);
    };
  }, [accountId, hasDataset, queryClient, reloadWorkspace, workspaceStore]);

  useEffect(() => {
    const store = workspaceStore.runtime();
    if (!needsWorkspace || store.started) return;
    let cancelled = false;
    // Allow React's development setup/cleanup replay to settle before fetching.
    queueMicrotask(() => {
      if (!cancelled && !store.started) void reloadWorkspace();
    });
    return () => { cancelled = true; };
  }, [needsWorkspace, reloadWorkspace, workspaceStore]);

  // Sync theme class on <html>
  const prefsTheme = typeof window !== "undefined" ? loadPersonalUiPrefs()?.theme : undefined;
  const theme = hasDataset ? dataset.settings.appearance.theme : (prefsTheme ?? dataset.settings.appearance.theme);
  useEffect(() => {
    if (!hasDataset && !prefsTheme) return;
    const root = document.documentElement;
    const applyTheme = (mode: "light" | "dark") => {
      root.classList.toggle("dark", mode === "dark");
      root.style.colorScheme = mode;
    };

    if (theme === "system") {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      applyTheme(media.matches ? "dark" : "light");
      const onChange = (e: MediaQueryListEvent) =>
        applyTheme(e.matches ? "dark" : "light");
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }

    applyTheme(theme);
    return undefined;
  }, [theme, hasDataset, prefsTheme]);

  const mutate = useCallback(
    (updater: (current: ReportingDataset) => ReportingDataset) => {
      const store = workspaceStore.runtime();
      if (!store.writable) throw Error("Workspace is unavailable for edits.");
      const current = store.getSnapshot();
      const next = updater(current);
      if (next === current) return;
      store.setDataset(next);
      store.pendingWrites++;
      store.writes = store.writes
        .then(async () => {
          if (!store.active || !store.writable) return;
          store.revision = await saveWorkspace(next, store, accountId);
          if (!store.active) return;
          store.savedDataset = accountId ? next : { ...next, workspaceUpdatedAt: store.revision };
          if (!accountId && store.getSnapshot() === next)
            store.setDataset(store.savedDataset);
          if (accountId) {
            void invalidateWorkspaceDependentQueries(queryClient);
          }
        })
        .catch((error) => {
          if (!store.active) return;
          store.writable = false;
          if (error instanceof WorkspaceAccessError) {
            setHasDataset(false);
            store.savedDataset = SERVER_SNAPSHOT;
          }
          store.setDataset(store.savedDataset);
          setStorageError(
            error instanceof Error ? error.message : "Workspace save failed."
          );
          setState("error");
        })
        .finally(() => {
          store.pendingWrites--;
        });
    },
    [workspaceStore, accountId, queryClient]
  );

  const createProject = useCallback(
    (input: CreateProjectInput) =>
      mutate((curr) => mockReportingRepository.createProject(curr, input)),
    [mutate]
  );

  const renameProject = useCallback(
    (projectId: string, newName: string) =>
      mutate((curr) =>
        mockReportingRepository.renameProject(curr, projectId, newName)
      ),
    [mutate]
  );

  const archiveProject = useCallback(
    (projectId: string) =>
      mutate((curr) => mockReportingRepository.archiveProject(curr, projectId)),
    [mutate]
  );

  const restoreProject = useCallback(
    (projectId: string) =>
      mutate((curr) => mockReportingRepository.restoreProject(curr, projectId)),
    [mutate]
  );

  const deleteProject = useCallback(
    (projectId: string) =>
      mutate((curr) => mockReportingRepository.deleteProject(curr, projectId)),
    [mutate]
  );

  const addProjectToTimeline = useCallback(
    (projectId: string) =>
      mutate((curr) =>
        mockReportingRepository.addProjectToTimeline(curr, projectId)
      ),
    [mutate]
  );

  const removeProjectFromTimeline = useCallback(
    (projectId: string) =>
      mutate((curr) =>
        mockReportingRepository.removeProjectFromTimeline(curr, projectId)
      ),
    [mutate]
  );

  const addTimelineRow = useCallback(
    (input: { projectId: string; name: string; isAdditionalRequest: boolean }) =>
      mutate((curr) => mockReportingRepository.addTimelineRow(curr, input)),
    [mutate]
  );

  const renameTimelineRow = useCallback(
    (rowId: string, newName: string) =>
      mutate((curr) =>
        mockReportingRepository.renameTimelineRow(curr, rowId, newName)
      ),
    [mutate]
  );

  const updateTimelineRowStatus = useCallback(
    (rowId: string, statusId: string | null) =>
      mutate((curr) =>
        mockReportingRepository.updateTimelineRowStatus(curr, rowId, statusId)
      ),
    [mutate]
  );

  const saveTimelineRowNotes = useCallback(
    (input: SaveTimelineRowNotesInput) =>
      mutate((curr) => mockReportingRepository.saveTimelineRowNotes(curr, input)),
    [mutate]
  );

  const reorderTimelineRows = useCallback(
    (projectRowOrders: Record<string, string[]>) =>
      mutate((curr) =>
        mockReportingRepository.reorderTimelineRows(curr, projectRowOrders)
      ),
    [mutate]
  );

  const createStatus = useCallback(
    (input: { name: string; colorHex: string }) =>
      mutate((curr) => mockReportingRepository.createStatus(curr, input)),
    [mutate]
  );

  const updateStatus = useCallback(
    (statusId: string, input: { name: string; colorHex: string }) =>
      mutate((curr) =>
        mockReportingRepository.updateStatus(curr, statusId, input)
      ),
    [mutate]
  );

  const reorderStatuses = useCallback(
    (orderedIds: string[]) =>
      mutate((curr) =>
        mockReportingRepository.reorderStatuses(curr, orderedIds)
      ),
    [mutate]
  );

  const archiveStatus = useCallback(
    (statusId: string) =>
      mutate((curr) => mockReportingRepository.archiveStatus(curr, statusId)),
    [mutate]
  );

  const restoreStatus = useCallback(
    (statusId: string) =>
      mutate((curr) => mockReportingRepository.restoreStatus(curr, statusId)),
    [mutate]
  );

  const deleteTimelineHierarchy = useCallback(
    async (selection: TimelineDeletionSelection, reviewedImpact: string) => {
      const store = workspaceStore.runtime();
      if (!store.writable || store.pendingWrites) throw Error("Wait for workspace saves.");
        const response = await fetch("/api/workspace/activities", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...selection, reviewedImpact }),
        });
        const result = await response.json();
        if (!response.ok) {
          if (response.status === 409) await reloadWorkspace();
          throw Error(result.error ?? "Could not complete deletion.");
        }
        await reloadWorkspace();
    },
    [reloadWorkspace, workspaceStore]
  );

  const deleteActivities = useCallback(
    async (ids: string[], reviewedImpact: string) => {
      const store = workspaceStore.runtime();
      if (
        JSON.stringify(
          activityDeletionImpact(store.getSnapshot(), ids)
        ) !== reviewedImpact
      )
        throw Error("Deletion impact changed. Review again.");
      await deleteTimelineHierarchy(
        { projectIds: [], groupIds: [], activityIds: ids },
        JSON.stringify(
          hierarchicalDeletionImpact(store.getSnapshot(), {
            projectIds: [],
            groupIds: [],
            activityIds: ids,
          })
        )
      );
    },
    [deleteTimelineHierarchy, workspaceStore]
  );

  const upsertManualOverride = useCallback(
    (input: UpsertCellOverrideInput) =>
      mutate((curr) =>
        mockReportingRepository.upsertManualOverride(curr, input)
      ),
    [mutate]
  );

  const saveCommentOverride = useCallback(
    (input: SaveCommentOverrideInput) =>
      mutate((curr) =>
        mockReportingRepository.saveCommentOverride(curr, input)
      ),
    [mutate]
  );

  const saveTimelineCellEdit = useCallback(
    (input: SaveTimelineCellEditInput) =>
      mutate((curr) =>
        mockReportingRepository.saveTimelineCellEdit(curr, input)
      ),
    [mutate]
  );

  const saveTimelineCellColors = useCallback(
    (input: SaveCellColorsInput) =>
      mutate((curr) =>
        mockReportingRepository.saveTimelineCellColors(curr, input)
      ),
    [mutate]
  );

  const restoreCountOverride = useCallback(
    (cellKey: string) =>
      mutate((curr) =>
        mockReportingRepository.restoreCountOverride(curr, cellKey)
      ),
    [mutate]
  );

  const restoreOriginalComment = useCallback(
    (cellKey: string) =>
      mutate((curr) =>
        mockReportingRepository.restoreOriginalComment(curr, cellKey)
      ),
    [mutate]
  );

  const resetManualOverride = useCallback(
    (cellKey: string) =>
      mutate((curr) =>
        mockReportingRepository.resetManualOverride(curr, cellKey)
      ),
    [mutate]
  );

  const addManualEntry = useCallback(
    (input: CreateManualEntryInput) =>
      mutate((curr) => mockReportingRepository.addManualEntry(curr, input)),
    [mutate]
  );

  const linkEntryToTask = useCallback(
    (entryId: string, klaarinTaskId: string | null) =>
      mutate((curr) =>
        mockReportingRepository.linkEntryToTask(curr, entryId, klaarinTaskId)
      ),
    [mutate]
  );

  const updateIntegration = useCallback(
    (input: UpdateIntegrationInput) =>
      mutate((curr) => mockReportingRepository.updateIntegration(curr, input)),
    [mutate]
  );

  const disconnectIntegration = useCallback(
    (projectId: string) =>
      mutate((curr) =>
        mockReportingRepository.disconnectIntegration(curr, projectId)
      ),
    [mutate]
  );

  const mapTaskToRow = useCallback(
    (taskId: string, rowId: string) =>
      mutate((curr) =>
        mockReportingRepository.mapTaskToRow(curr, taskId, rowId)
      ),
    [mutate]
  );

  const addTaskMapping = useCallback(
    (input: Omit<TaskMapping, "id">) =>
      mutate((curr) => mockReportingRepository.addTaskMapping(curr, input)),
    [mutate]
  );

  const toggleTaskMapping = useCallback(
    (mappingId: string) =>
      mutate((curr) =>
        mockReportingRepository.toggleTaskMapping(curr, mappingId)
      ),
    [mutate]
  );

  const simulateSync = useCallback(
    async (projectId?: string) => {
      const store = workspaceStore.runtime();
      // Prevent concurrent global sync or concurrent sync for the same project
      if (!projectId && (isGlobalSyncing || syncingProjectIds.length > 0)) {
        return store.getSnapshot().syncLogs[0]!;
      }
      if (projectId && (isGlobalSyncing || syncingProjectIds.includes(projectId))) {
        return store.getSnapshot().syncLogs[0]!;
      }

      if (projectId) {
        setSyncingProjectIds((prev) => [...prev, projectId]);
      } else {
        setIsGlobalSyncing(true);
      }

      try {
        await new Promise((resolve) => setTimeout(resolve, 420));
        const current = store.getSnapshot();
        const result = mockReportingRepository.simulateSync(current, projectId);
        if (accountId) {
          // Existing shared simulation is a preview. Its result never replaces database records.
          setLastSyncBanner(result.log.message);
          return result.log;
        }
        mutate(() => result.dataset);
        setLastSyncBanner(result.log.message);
        return result.log;
      } finally {
        if (projectId) {
          setSyncingProjectIds((prev) => prev.filter((id) => id !== projectId));
        } else {
          setIsGlobalSyncing(false);
        }
      }
    },
    [isGlobalSyncing, syncingProjectIds, mutate, workspaceStore, accountId]
  );

  const updateSettings = useCallback(
    (updater: (prev: AppSettings) => AppSettings) => {
      const store = workspaceStore.runtime();
      const current = store.getSnapshot();
      const nextSettings = updater(current.settings);
      savePersonalUiPrefs(nextSettings.appearance);
      if (!accountId && current.settings.appearance !== nextSettings.appearance) store.storedAppearance = nextSettings.appearance;

      // Personal appearance preferences remain local per user/device without requiring Admin DB write
      const appearanceOnlyChanged =
        nextSettings.general === current.settings.general &&
        nextSettings.workingCapacity === current.settings.workingCapacity &&
        nextSettings.timeline === current.settings.timeline &&
        nextSettings.sync === current.settings.sync &&
        nextSettings.appearance !== current.settings.appearance;

      if (appearanceOnlyChanged && accountId) {
        store.setDataset({ ...current, settings: nextSettings });
        return;
      }

      mutate((curr) => mockReportingRepository.updateSettings(curr, updater));
    },
    [mutate, workspaceStore, accountId]
  );

  const testMockConnection = useCallback(
    (klaarinProjectId: number) =>
      mockReportingRepository.testMockConnection(klaarinProjectId),
    []
  );

  const dismissSyncBanner = useCallback(() => setLastSyncBanner(null), []);

  const value = useMemo<ReportingStoreValue>(
    () => ({
      dataset,
      isHydrated,
      isSyncing,
      isGlobalSyncing,
      syncingProjectIds,
      lastSyncBanner,
      dismissSyncBanner,
      createProject,
      renameProject,
      archiveProject,
      restoreProject,
      deleteProject,
      addProjectToTimeline,
      removeProjectFromTimeline,
      addTimelineRow,
      renameTimelineRow,
      updateTimelineRowStatus,
      saveTimelineRowNotes,
      reorderTimelineRows,
      createStatus,
      updateStatus,
      reorderStatuses,
      archiveStatus,
      restoreStatus,
      deleteActivities,
      deleteTimelineHierarchy,
      upsertManualOverride,
      saveCommentOverride,
      saveTimelineCellEdit,
      saveTimelineCellColors,
      restoreCountOverride,
      restoreOriginalComment,
      resetManualOverride,
      addManualEntry,
      linkEntryToTask,
      updateIntegration,
      disconnectIntegration,
      mapTaskToRow,
      addTaskMapping,
      toggleTaskMapping,
      simulateSync,
      updateSettings,
      testMockConnection,
      reloadWorkspace,
      ensureWorkspace,
    }),
    [
      dataset,
      isHydrated,
      isSyncing,
      isGlobalSyncing,
      syncingProjectIds,
      lastSyncBanner,
      dismissSyncBanner,
      createProject,
      renameProject,
      archiveProject,
      restoreProject,
      deleteProject,
      addProjectToTimeline,
      removeProjectFromTimeline,
      addTimelineRow,
      renameTimelineRow,
      updateTimelineRowStatus,
      saveTimelineRowNotes,
      reorderTimelineRows,
      createStatus,
      updateStatus,
      reorderStatuses,
      archiveStatus,
      restoreStatus,
      deleteActivities,
      deleteTimelineHierarchy,
      upsertManualOverride,
      saveCommentOverride,
      saveTimelineCellEdit,
      saveTimelineCellColors,
      restoreCountOverride,
      restoreOriginalComment,
      resetManualOverride,
      addManualEntry,
      linkEntryToTask,
      updateIntegration,
      disconnectIntegration,
      mapTaskToRow,
      addTaskMapping,
      toggleTaskMapping,
      simulateSync,
      updateSettings,
      testMockConnection,
      reloadWorkspace,
      ensureWorkspace,
    ]
  );

  const initializeWorkspace = async () => {
    try {
      const response = await fetch("/api/workspace/dataset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialize: true }),
      });
      if (!response.ok) throw Error();
      await reloadWorkspace();
    } catch {
      setStorageError("Could not initialize workspace. Check storage and retry.");
      setState("error");
    }
  };

  return (
    <QueryClientProvider client={queryClient}>
      <ReportingStoreContext.Provider value={value}>
        <WorkspaceLoadContext.Provider value={{
          state, hasDataset, hasAuthenticatedAccount: Boolean(accountId), storageError, reloadWorkspace, ensureWorkspace, initializeWorkspace,
          openEmptyWorkspace: () => {
            const store = workspaceStore.runtime();
            acceptedEmpty.current = true;
            store.writable = true;
            setHasDataset(true);
            setState("ready");
          },
        }}>
          {!sessionChanged && children}
        </WorkspaceLoadContext.Provider>
      </ReportingStoreContext.Provider>
    </QueryClientProvider>
  );
}

export function useWorkspaceLoadStatus() {
  return useContext(WorkspaceLoadContext);
}

export function WorkspaceRouteContent({ children }: { children: React.ReactNode }) {
  const workspace = useContext(WorkspaceLoadContext)!;
  const pathname = usePathname();
  const needEager = needsReportingWorkspace(pathname, workspace.hasAuthenticatedAccount);
  const { state, hasDataset } = workspace;

  if (!needEager) return children;

  return (
    <>
      {state === "loading" && (
        <div className="space-y-4 py-6" role="status">
          <p className="text-sm text-muted-foreground">
            {hasDataset ? "Refreshing saved workspace…" : "Loading reporting data…"}
          </p>
          {!hasDataset && <>
            <div className="h-10 w-1/3 rounded-md bg-muted motion-safe:animate-pulse" />
            <div className="h-48 rounded-md border border-border bg-muted/50 motion-safe:animate-pulse" />
          </>}
        </div>
      )}
      {state === "error" && (
        <div className="my-4 flex flex-wrap items-center justify-between gap-4 rounded-md border border-border bg-surface p-4">
          <div className="space-y-1">
            <p role="alert" className="text-sm text-error">{workspace.storageError}</p>
            {workspace.storageError.includes("Recover the browser workspace") && (
              <p className="text-xs text-muted-foreground">
                Browser data was preserved untouched. Restore the saved local workspace file and retry. Integration Center and Additional Tools remain accessible independently.
              </p>
            )}
          </div>
          <Button variant="outline" onClick={() => void workspace.reloadWorkspace()}>Retry</Button>
        </div>
      )}
      {hasDataset && <div className="contents" inert={state !== "ready"}>{children}</div>}
      {state === "new-local" && <div className="space-y-4 py-6 text-sm">
        <p>This storage directory contains no workspace. Restore a backup or create an empty workspace.</p>
        <Button onClick={() => void workspace.initializeWorkspace()}>Create an empty workspace</Button>
      </div>}
      {state === "empty-shared" && <div className="space-y-4 py-6 text-sm">
        <p>This Supabase workspace has no saved reporting records. Your local data is still stored separately.</p>
        <Button onClick={workspace.openEmptyWorkspace}>Open empty workspace</Button>
      </div>}
    </>
  );
}

export function useReportingStore(): ReportingStoreValue {
  const ctx = useContext(ReportingStoreContext);
  if (!ctx) {
    throw new Error(
      "useReportingStore must be used inside ReportingStoreProvider"
    );
  }
  return ctx;
}
