import { LEGACY_BROWSER_KEY } from "@/lib/persistence/workspace";
import { makeCellKey } from "@/lib/calculations/timeline";
import { getWeekBucketBounds } from "@/lib/utils/date";
import { sanitizeRichTextHtml } from "@/lib/utils/sanitize-html";
import {
  DEFAULT_ACTIVITY_STATUSES,
  normalizeHexColor,
} from "@/lib/utils/status-colors";
import { normalizeCellColorValue } from "@/lib/utils/timeline-colors";
import type {
  ActivityStatusMaster,
  AppSettings,
  AuditLog,
  ManualOverride,
  Project,
  ProjectIntegration,
  ReportingDataset,
  SyncLog,
  TaskMapping,
  TimelineEntry,
  TimelineRow,
} from "@/types/domain";
import type {
  CreateManualEntryInput,
  CreateProjectInput,
  IReportingRepository,
  MockConnectionTestResult,
  SaveCellColorsInput,
  SaveCommentOverrideInput,
  SaveTimelineCellEditInput,
  SaveTimelineRowNotesInput,
  UpdateIntegrationInput,
  UpsertCellOverrideInput,
} from "@/services/repositories/reporting-repository";

const DEFAULT_ACTOR = "Local Workspace";

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function appendAudit(
  logs: AuditLog[],
  entry: Omit<AuditLog, "id" | "timestamp" | "actor"> & { actor?: string }
): AuditLog[] {
  const created: AuditLog = {
    id: makeId("aud"),
    timestamp: nowIso(),
    actor: entry.actor ?? DEFAULT_ACTOR,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    cellKey: entry.cellKey,
    projectId: entry.projectId,
    summary: entry.summary,
  };
  return [created, ...logs].slice(0, 100);
}

/**
 * Ensures dynamic status master data exists and migrates legacy hardcoded
 * activity row statuses ("Completed" -> Live, "Approval" -> unselected + historicalStatus).
 * Never modifies Klaarin task statuses.
 */
export function migrateDatasetStatuses(
  dataset: ReportingDataset
): ReportingDataset {
  const statuses: ActivityStatusMaster[] =
    Array.isArray(dataset.statuses) && dataset.statuses.length > 0
      ? dataset.statuses
      : structuredClone(DEFAULT_ACTIVITY_STATUSES);

  const byName = new Map(
    statuses.map((s) => [s.name.trim().toLowerCase(), s.id])
  );
  const validIds = new Set(statuses.map((s) => s.id));

  let rowsChanged = false;
  const migratedRows = dataset.timelineRows.map((row) => {
    if (row.statusId && validIds.has(row.statusId) && !row.status) {
      return row;
    }

    const legacy = row.status?.trim();
    if (!legacy) {
      if (row.statusId && !validIds.has(row.statusId)) {
        rowsChanged = true;
        return { ...row, statusId: null };
      }
      return row;
    }

    rowsChanged = true;
    const normalizedLegacy = legacy.toLowerCase();
    const { status: _removedLegacy, ...rest } = row;
    void _removedLegacy;

    if (row.statusId && validIds.has(row.statusId)) {
      return rest;
    }
    if (normalizedLegacy === "completed") {
      return {
        ...rest,
        statusId: byName.get("live") ?? "status-live",
      };
    }
    if (normalizedLegacy === "approval") {
      return {
        ...rest,
        statusId: null,
        historicalStatus: row.historicalStatus ?? "Approval",
      };
    }

    const matchedId = byName.get(normalizedLegacy) ?? null;
    return {
      ...rest,
      statusId: matchedId,
    };
  });

  const hasLegacyAppName =
    dataset.settings?.general?.appName?.trim().toLowerCase() === "pm cortex";

  if (dataset.statuses === statuses && !rowsChanged && !hasLegacyAppName) {
    return dataset;
  }

  return {
    ...dataset,
    statuses,
    timelineRows: migratedRows,
    ...(hasLegacyAppName
      ? {
          settings: {
            ...dataset.settings,
            general: {
              ...dataset.settings.general,
              appName: "FynFlow",
            },
          },
        }
      : {}),
  };
}

export class LocalStorageMockReportingRepository implements IReportingRepository {
  getStorageRevision(): string | null {
    return window.localStorage.getItem(LEGACY_BROWSER_KEY);
  }

  createProject(
    dataset: ReportingDataset,
    input: CreateProjectInput
  ): ReportingDataset {
    const trimmedName = input.name.trim();
    if (!trimmedName) return dataset;

    const duplicate = dataset.projects.some(
      (p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) return dataset;

    const timestamp = nowIso();
    const projectId = makeId("proj");
    const klaarinId = input.klaarinProjectId ?? null;
    const isConnected = klaarinId !== null;
    const derivedCode = (
      input.code?.trim() ||
      trimmedName
        .replace(/[^A-Za-z0-9 ]/g, "")
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w[0])
        .join("")
        .slice(0, 4) ||
      trimmedName.slice(0, 3)
    ).toUpperCase();

    const defaultRows = input.defaultRows ?? [];

    const project: Project = {
      id: projectId,
      code: derivedCode,
      name: trimmedName,
      department: input.department ?? "IT Department",
      status: input.status ?? "active",
      integrationMode: isConnected ? "klaarin_connected" : "standalone",
      klaarinProjectId: klaarinId,
      primarySource: isConnected ? "klaarin" : "manual",
      syncStartDate: isConnected ? (input.syncStartDate ?? null) : null,
      lastUpdatedAt: timestamp,
      isArchived: false,
      inMasterTimeline: false,
    };

    const integration: ProjectIntegration = {
      id: makeId("int"),
      projectId,
      provider: "klaarin",
      klaarinProjectId: klaarinId,
      klaarinProjectName: isConnected
        ? input.klaarinProjectName || trimmedName
        : null,
      mode: isConnected ? "klaarin_connected" : "standalone",
      syncStartDate: isConnected ? (input.syncStartDate ?? null) : null,
      lastSyncedAt: null,
      autoSync: isConnected,
      defaultActivityRowName: defaultRows[0] ?? "Maintenance",
      connectionStatus: isConnected ? "connected_mock" : "standalone",
    };

    const rows: TimelineRow[] = defaultRows.map((rowName, idx) => ({
      id: makeId("row"),
      projectId,
      name: rowName,
      order: idx + 1,
      isAdditionalRequest: rowName.toLowerCase().includes("additional"),
      source: isConnected ? "klaarin" : "manual",
    }));

    return {
      ...dataset,
      projects: [...dataset.projects, project],
      integrations: [...dataset.integrations, integration],
      timelineRows: [...dataset.timelineRows, ...rows],
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "project_created",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Created ${isConnected ? "Klaarin-connected" : "standalone"} project “${project.name}”${rows.length > 0 ? ` with ${rows.length} activity rows` : ""}.`,
      }),
    };
  }

  renameProject(
    dataset: ReportingDataset,
    projectId: string,
    newName: string
  ): ReportingDataset {
    const target = dataset.projects.find((p) => p.id === projectId);
    const trimmed = newName.trim();
    if (!target || !trimmed || trimmed === target.name) return dataset;

    const duplicate = dataset.projects.some(
      (p) =>
        p.id !== projectId &&
        p.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) return dataset;

    const timestamp = nowIso();
    return {
      ...dataset,
      projects: dataset.projects.map((p) =>
        p.id === projectId
          ? { ...p, name: trimmed, lastUpdatedAt: timestamp }
          : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "project_renamed",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Renamed project from “${target.name}” to “${trimmed}”.`,
      }),
    };
  }

  archiveProject(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset {
    const target = dataset.projects.find((p) => p.id === projectId);
    if (!target || target.isArchived) return dataset;

    const timestamp = nowIso();
    return {
      ...dataset,
      projects: dataset.projects.map((p) =>
        p.id === projectId
          ? { ...p, isArchived: true, lastUpdatedAt: timestamp }
          : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "project_archived",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Archived project “${target.name}” (historical records and overrides preserved; excluded from automatic sync).`,
      }),
    };
  }

  restoreProject(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset {
    const target = dataset.projects.find((p) => p.id === projectId);
    if (!target || !target.isArchived) return dataset;

    const timestamp = nowIso();
    return {
      ...dataset,
      projects: dataset.projects.map((p) =>
        p.id === projectId
          ? { ...p, isArchived: false, lastUpdatedAt: timestamp }
          : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "project_restored",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Restored archived project “${target.name}”.`,
      }),
    };
  }

  addProjectToTimeline(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset {
    const target = dataset.projects.find((p) => p.id === projectId);
    if (!target || target.isArchived || target.inMasterTimeline !== false) {
      return dataset;
    }

    const timestamp = nowIso();
    return {
      ...dataset,
      projects: dataset.projects.map((p) =>
        p.id === projectId
          ? { ...p, inMasterTimeline: true, lastUpdatedAt: timestamp }
          : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "timeline_project_added",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Added project “${target.name}” to Master Timeline.`,
      }),
    };
  }

  removeProjectFromTimeline(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset {
    const target = dataset.projects.find((p) => p.id === projectId);
    if (!target || target.inMasterTimeline === false) {
      return dataset;
    }

    const timestamp = nowIso();
    return {
      ...dataset,
      projects: dataset.projects.map((p) =>
        p.id === projectId
          ? { ...p, inMasterTimeline: false, lastUpdatedAt: timestamp }
          : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "timeline_project_removed",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Removed project “${target.name}” from Master Timeline (master data, historical records, comments, and workload preserved).`,
      }),
    };
  }

  deleteProject(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset {
    const target = dataset.projects.find((p) => p.id === projectId);
    if (!target) return dataset;

    const hasDependencies =
      dataset.timelineRows.some((r) => r.projectId === projectId) ||
      (dataset.activityGroups ?? []).some((g) => g.projectId === projectId) ||
      dataset.timelineEntries.some((e) => e.projectId === projectId) ||
      dataset.klaarinTasks.some((t) => t.projectId === projectId) ||
      dataset.taskMappings.some((m) => m.projectId === projectId) ||
      dataset.manualOverrides.some((o) => o.projectId === projectId) ||
      dataset.timeEntries.some((te) => te.projectId === projectId) ||
      dataset.integrations.some(
        (i) => i.projectId === projectId && i.klaarinProjectId !== null
      ) ||
      target.klaarinProjectId !== null ||
      dataset.importBatches.some((b) =>
        b.details?.projectIds?.includes(projectId)
      );

    if (hasDependencies) {
      return dataset;
    }

    return {
      ...dataset,
      projects: dataset.projects.filter((p) => p.id !== projectId),
      integrations: dataset.integrations.filter((i) => i.projectId !== projectId),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "project_deleted",
        entityType: "project",
        entityId: projectId,
        projectId,
        summary: `Deleted standalone workspace project “${target.name}”.`,
      }),
    };
  }

  addTimelineRow(
    dataset: ReportingDataset,
    input: { projectId: string; name: string; isAdditionalRequest: boolean }
  ): ReportingDataset {
    const existing = dataset.timelineRows.filter(
      (r) => r.projectId === input.projectId
    );
    const maxOrder = existing.reduce((m, r) => Math.max(m, r.order), 0);
    const row: TimelineRow = {
      id: makeId("row"),
      projectId: input.projectId,
      name: input.name,
      order: maxOrder + 1,
      isAdditionalRequest: input.isAdditionalRequest,
      source: "manual",
    };
    const project = dataset.projects.find((p) => p.id === input.projectId);

    return {
      ...dataset,
      timelineRows: [...dataset.timelineRows, row],
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "row_added",
        entityType: "row",
        entityId: row.id,
        projectId: input.projectId,
        summary: `Added activity row “${row.name}” to ${project?.code ?? input.projectId}.`,
      }),
    };
  }

  renameTimelineRow(
    dataset: ReportingDataset,
    rowId: string,
    newName: string
  ): ReportingDataset {
    const target = dataset.timelineRows.find((r) => r.id === rowId);
    if (!target) return dataset;
    const trimmed = newName.trim();
    if (!trimmed || trimmed === target.name) return dataset;

    return {
      ...dataset,
      timelineRows: dataset.timelineRows.map((r) =>
        r.id === rowId
          ? {
              ...r,
              name: trimmed,
              isAdditionalRequest: trimmed.toLowerCase().includes("additional"),
            }
          : r
      ),
      taskMappings: dataset.taskMappings.map((m) =>
        m.targetRowId === rowId ? { ...m, targetRowName: trimmed } : m
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "row_renamed",
        entityType: "row",
        entityId: rowId,
        projectId: target.projectId,
        summary: `Renamed activity row from “${target.name}” to “${trimmed}”.`,
      }),
    };
  }

  updateTimelineRowStatus(
    dataset: ReportingDataset,
    rowId: string,
    statusId: string | null
  ): ReportingDataset {
    const target = dataset.timelineRows.find((r) => r.id === rowId);
    if (!target) return dataset;
    if ((target.statusId ?? null) === statusId) return dataset;

    const statusObj = statusId
      ? (dataset.statuses ?? []).find((s) => s.id === statusId)
      : null;

    return {
      ...dataset,
      timelineRows: dataset.timelineRows.map((r) =>
        r.id === rowId ? { ...r, statusId } : r
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "row_status_updated",
        entityType: "row",
        entityId: rowId,
        projectId: target.projectId,
        summary: `Updated status of “${target.name}” to ${statusObj?.name ?? "Unselected"}.`,
      }),
    };
  }

  saveTimelineRowNotes(
    dataset: ReportingDataset,
    input: SaveTimelineRowNotesInput
  ): ReportingDataset {
    const target = dataset.timelineRows.find((r) => r.id === input.rowId);
    if (!target) return dataset;

    const cleanPlainText = input.plainText.replace(/\r\n/g, "\n").trim();
    const hasNotes = cleanPlainText.length > 0;
    const sanitizedHtml = hasNotes
      ? sanitizeRichTextHtml(input.notesHtml ?? "")
      : null;
    const updatedAt = nowIso();
    const updatedBy = input.updatedBy?.trim() || DEFAULT_ACTOR;

    return {
      ...dataset,
      timelineRows: dataset.timelineRows.map((r) =>
        r.id === input.rowId
          ? {
              ...r,
              notes: hasNotes ? cleanPlainText : null,
              notesJson: hasNotes ? input.notesJson : null,
              notesHtml: hasNotes ? sanitizedHtml : null,
              notesUpdatedAt: updatedAt,
              notesUpdatedBy: updatedBy,
            }
          : r
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        actor: updatedBy,
        action: "row_notes_updated",
        entityType: "row",
        entityId: input.rowId,
        projectId: target.projectId,
        summary: hasNotes
          ? `Updated activity notes on “${target.name}”.`
          : `Cleared activity notes on “${target.name}”.`,
      }),
    };
  }

  reorderTimelineRows(
    dataset: ReportingDataset,
    projectRowOrders: Record<string, string[]>
  ): ReportingDataset {
    const orderByRowId = new Map<string, number>();

    for (const [projectId, orderedIds] of Object.entries(projectRowOrders)) {
      const projectRows = dataset.timelineRows.filter(
        (r) => r.projectId === projectId
      );
      if (projectRows.length === 0) continue;

      const projectRowIdSet = new Set(projectRows.map((r) => r.id));
      // Strict project boundary: reject any cross-project or unknown row IDs
      const hasForeignRow = orderedIds.some((id) => !projectRowIdSet.has(id));
      if (hasForeignRow) return dataset;

      const seen = new Set<string>();
      let pos = 1;
      for (const id of orderedIds) {
        if (!seen.has(id) && projectRowIdSet.has(id)) {
          seen.add(id);
          orderByRowId.set(id, pos);
          pos += 1;
        }
      }
      // Preserve any rows of this project omitted from orderedIds at the end
      const remaining = projectRows
        .filter((r) => !seen.has(r.id))
        .sort((a, b) => a.order - b.order);
      for (const r of remaining) {
        orderByRowId.set(r.id, pos);
        pos += 1;
      }
    }

    if (orderByRowId.size === 0) return dataset;

    return {
      ...dataset,
      timelineRows: dataset.timelineRows.map((r) => {
        const nextOrder = orderByRowId.get(r.id);
        return nextOrder !== undefined && nextOrder !== r.order
          ? { ...r, order: nextOrder }
          : r;
      }),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "rows_reordered",
        entityType: "row",
        entityId: "timeline-rows",
        summary: "Updated Master Timeline activity row order.",
      }),
    };
  }

  createStatus(
    dataset: ReportingDataset,
    input: { name: string; colorHex: string }
  ): ReportingDataset {
    const trimmed = input.name.trim();
    if (!trimmed) return dataset;

    const currentStatuses = dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES;
    const duplicate = currentStatuses.some(
      (s) => s.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) return dataset;

    const hex = normalizeHexColor(input.colorHex) ?? "#71717A";
    const maxOrder = currentStatuses.reduce(
      (max, s) => Math.max(max, s.order),
      0
    );
    const created: ActivityStatusMaster = {
      id: makeId("status"),
      name: trimmed,
      colorHex: hex,
      order: maxOrder + 1,
      isArchived: false,
    };

    return {
      ...dataset,
      statuses: [...currentStatuses, created],
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "status_created",
        entityType: "settings",
        entityId: created.id,
        summary: `Created reporting status “${created.name}” (${created.colorHex}).`,
      }),
    };
  }

  updateStatus(
    dataset: ReportingDataset,
    statusId: string,
    input: { name: string; colorHex: string }
  ): ReportingDataset {
    const trimmed = input.name.trim();
    if (!trimmed) return dataset;

    const currentStatuses = dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES;
    const target = currentStatuses.find((s) => s.id === statusId);
    if (!target) return dataset;

    const duplicate = currentStatuses.some(
      (s) =>
        s.id !== statusId &&
        s.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) return dataset;

    const hex = normalizeHexColor(input.colorHex) ?? target.colorHex;
    return {
      ...dataset,
      statuses: currentStatuses.map((s) =>
        s.id === statusId ? { ...s, name: trimmed, colorHex: hex } : s
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "status_updated",
        entityType: "settings",
        entityId: statusId,
        summary: `Updated reporting status “${target.name}” → “${trimmed}” (${hex}).`,
      }),
    };
  }

  reorderStatuses(
    dataset: ReportingDataset,
    orderedIds: string[]
  ): ReportingDataset {
    const currentStatuses = dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES;
    const byId = new Map(currentStatuses.map((s) => [s.id, s]));
    const reordered: ActivityStatusMaster[] = [];

    orderedIds.forEach((id) => {
      const item = byId.get(id);
      if (item) {
        reordered.push({ ...item, order: reordered.length + 1 });
        byId.delete(id);
      }
    });
    for (const remaining of byId.values()) {
      reordered.push({ ...remaining, order: reordered.length + 1 });
    }

    return {
      ...dataset,
      statuses: reordered,
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "status_reordered",
        entityType: "settings",
        entityId: "statuses",
        summary: "Reordered reporting statuses.",
      }),
    };
  }

  archiveStatus(
    dataset: ReportingDataset,
    statusId: string
  ): ReportingDataset {
    const currentStatuses = dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES;
    const target = currentStatuses.find((s) => s.id === statusId);
    if (!target || target.isArchived) return dataset;

    return {
      ...dataset,
      statuses: currentStatuses.map((s) =>
        s.id === statusId ? { ...s, isArchived: true } : s
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "status_archived",
        entityType: "settings",
        entityId: statusId,
        summary: `Archived reporting status “${target.name}” (existing activity references preserved).`,
      }),
    };
  }

  restoreStatus(
    dataset: ReportingDataset,
    statusId: string
  ): ReportingDataset {
    const currentStatuses = dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES;
    const target = currentStatuses.find((s) => s.id === statusId);
    if (!target || !target.isArchived) return dataset;

    return {
      ...dataset,
      statuses: currentStatuses.map((s) =>
        s.id === statusId ? { ...s, isArchived: false } : s
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "status_restored",
        entityType: "settings",
        entityId: statusId,
        summary: `Restored reporting status “${target.name}”.`,
      }),
    };
  }

  upsertManualOverride(
    dataset: ReportingDataset,
    input: UpsertCellOverrideInput
  ): ReportingDataset {
    const cellKey = makeCellKey(
      input.projectId,
      input.rowId,
      input.year,
      input.month,
      input.week
    );
    const timestamp = nowIso();
    const existing = dataset.manualOverrides.find((o) => o.cellKey === cellKey);

    const nextOverride: ManualOverride = {
      id: existing?.id ?? makeId("ov"),
      cellKey,
      projectId: input.projectId,
      rowId: input.rowId,
      year: input.year,
      month: input.month,
      week: input.week,
      overriddenCount: input.overriddenCount,
      reason: input.reason,
      manualComment: input.manualComment,
      commentJson: existing?.commentJson ?? null,
      commentHtml: existing?.commentHtml ?? null,
      hasCommentOverride: existing?.hasCommentOverride ?? false,
      commentSourceSnapshot: existing?.commentSourceSnapshot,
      cellColor:
        input.cellColor !== undefined
          ? normalizeCellColorValue(input.cellColor)
          : (existing?.cellColor ?? null),
      isLocked: input.isLocked,
      updatedBy: DEFAULT_ACTOR,
      updatedAt: timestamp,
    };

    const nextOverrides = existing
      ? dataset.manualOverrides.map((o) =>
          o.cellKey === cellKey ? nextOverride : o
        )
      : [...dataset.manualOverrides, nextOverride];

    const project = dataset.projects.find((p) => p.id === input.projectId);
    const row = dataset.timelineRows.find((r) => r.id === input.rowId);

    const action =
      input.overriddenCount !== null
        ? "cell_override"
        : existing && existing.isLocked !== input.isLocked
        ? input.isLocked
          ? "cell_locked"
          : "cell_unlocked"
        : "comment_updated";

    const summary =
      input.overriddenCount !== null
        ? `Set manual override count to ${input.overriddenCount} on ${project?.code ?? ""} / ${row?.name ?? ""} (${input.year}-${String(input.month).padStart(2, "0")} W${input.week}).`
        : action === "cell_locked"
        ? `Locked cell ${project?.code ?? ""} / ${row?.name ?? ""} (${input.year}-${String(input.month).padStart(2, "0")} W${input.week}).`
        : action === "cell_unlocked"
        ? `Unlocked cell ${project?.code ?? ""} / ${row?.name ?? ""} (${input.year}-${String(input.month).padStart(2, "0")} W${input.week}).`
        : `Updated manual comment on ${project?.code ?? ""} / ${row?.name ?? ""} (${input.year}-${String(input.month).padStart(2, "0")} W${input.week}).`;

    return {
      ...dataset,
      manualOverrides: nextOverrides,
      projects: dataset.projects.map((p) =>
        p.id === input.projectId ? { ...p, lastUpdatedAt: timestamp } : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action,
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: input.projectId,
        summary,
      }),
    };
  }

  saveCommentOverride(
    dataset: ReportingDataset,
    input: SaveCommentOverrideInput
  ): ReportingDataset {
    const cellKey = makeCellKey(
      input.projectId,
      input.rowId,
      input.year,
      input.month,
      input.week
    );
    const timestamp = nowIso();
    const existing = dataset.manualOverrides.find((o) => o.cellKey === cellKey);
    const sanitizedHtml = sanitizeRichTextHtml(input.commentHtml);

    const nextOverride: ManualOverride = {
      id: existing?.id ?? makeId("ov"),
      cellKey,
      projectId: input.projectId,
      rowId: input.rowId,
      year: input.year,
      month: input.month,
      week: input.week,
      overriddenCount: existing?.overriddenCount ?? null,
      reason: existing?.reason ?? "",
      manualComment: input.plainText,
      commentJson: input.commentJson,
      commentHtml: sanitizedHtml,
      hasCommentOverride: true,
      commentSourceSnapshot: input.sourceSnapshot,
      cellColor: existing?.cellColor ?? null,
      isLocked: existing?.isLocked ?? false,
      updatedBy: DEFAULT_ACTOR,
      updatedAt: timestamp,
    };

    const nextOverrides = existing
      ? dataset.manualOverrides.map((o) =>
          o.cellKey === cellKey ? nextOverride : o
        )
      : [...dataset.manualOverrides, nextOverride];

    const project = dataset.projects.find((p) => p.id === input.projectId);
    const row = dataset.timelineRows.find((r) => r.id === input.rowId);

    return {
      ...dataset,
      manualOverrides: nextOverrides,
      projects: dataset.projects.map((p) =>
        p.id === input.projectId ? { ...p, lastUpdatedAt: timestamp } : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "comment_updated",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: input.projectId,
        summary: `Saved rich text reporting comment on ${project?.code ?? ""} / ${row?.name ?? ""} (${input.year}-${String(input.month).padStart(2, "0")} W${input.week}).`,
      }),
    };
  }

  saveTimelineCellEdit(
    dataset: ReportingDataset,
    input: SaveTimelineCellEditInput
  ): ReportingDataset {
    const cellKey = makeCellKey(
      input.projectId,
      input.rowId,
      input.year,
      input.month,
      input.week
    );
    const timestamp = nowIso();
    const existing = dataset.manualOverrides.find((o) => o.cellKey === cellKey);

    const nextHasCommentOverride = input.clearComment
      ? Boolean(input.clearComment.hasSourceComments)
      : input.comment
        ? true
        : (existing?.hasCommentOverride ?? false);
    const nextCommentHtml = input.clearComment
      ? null
      : input.comment
        ? sanitizeRichTextHtml(input.comment.commentHtml)
        : (existing?.commentHtml ?? null);
    const nextCommentJson = input.clearComment
      ? null
      : input.comment
        ? input.comment.commentJson
        : (existing?.commentJson ?? null);
    const nextManualComment = input.clearComment
      ? ""
      : input.comment
        ? input.comment.plainText
        : (existing?.manualComment ?? "");
    const nextSnapshot = input.clearComment
      ? undefined
      : input.comment
        ? input.comment.sourceSnapshot
        : existing?.commentSourceSnapshot;
    const nextCellColor =
      input.cellColor !== undefined
        ? normalizeCellColorValue(input.cellColor)
        : (existing?.cellColor ?? null);

    const hasAnyOverride =
      input.overriddenCount !== null ||
      input.isLocked ||
      nextHasCommentOverride ||
      Boolean(nextManualComment) ||
      nextCellColor !== null;

    const nextOverrides = !hasAnyOverride
      ? dataset.manualOverrides.filter((o) => o.cellKey !== cellKey)
      : existing
      ? dataset.manualOverrides.map((o) =>
          o.cellKey === cellKey
            ? {
                ...o,
                overriddenCount: input.overriddenCount,
                reason:
                  input.overriddenCount !== null
                    ? o.reason || "Manual timeline edit"
                    : "",
                manualComment: nextManualComment,
                commentJson: nextCommentJson,
                commentHtml: nextCommentHtml,
                hasCommentOverride: nextHasCommentOverride,
                commentSourceSnapshot: nextSnapshot,
                cellColor: nextCellColor,
                isLocked: input.isLocked,
                updatedBy: DEFAULT_ACTOR,
                updatedAt: timestamp,
              }
            : o
        )
      : [
          ...dataset.manualOverrides,
          {
            id: makeId("ov"),
            cellKey,
            projectId: input.projectId,
            rowId: input.rowId,
            year: input.year,
            month: input.month,
            week: input.week,
            overriddenCount: input.overriddenCount,
            reason:
              input.overriddenCount !== null ? "Manual timeline edit" : "",
            manualComment: nextManualComment,
            commentJson: nextCommentJson,
            commentHtml: nextCommentHtml,
            hasCommentOverride: nextHasCommentOverride,
            commentSourceSnapshot: nextSnapshot,
            cellColor: nextCellColor,
            isLocked: input.isLocked,
            updatedBy: DEFAULT_ACTOR,
            updatedAt: timestamp,
          },
        ];

    const project = dataset.projects.find((p) => p.id === input.projectId);
    const row = dataset.timelineRows.find((r) => r.id === input.rowId);

    return {
      ...dataset,
      manualOverrides: nextOverrides,
      projects: dataset.projects.map((p) =>
        p.id === input.projectId ? { ...p, lastUpdatedAt: timestamp } : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action:
          input.overriddenCount !== null ? "cell_override" : "comment_updated",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: input.projectId,
        summary: `Updated timeline cell ${project?.code ?? ""} / ${row?.name ?? ""} (${input.year}-${String(input.month).padStart(2, "0")} W${input.week}).`,
      }),
    };
  }

  saveTimelineCellColors(
    dataset: ReportingDataset,
    input: SaveCellColorsInput
  ): ReportingDataset {
    if (!input.cells.length) return dataset;
    const timestamp = nowIso();
    const byKey = new Map(dataset.manualOverrides.map((o) => [o.cellKey, o]));
    const updatedProjectIds = new Set<string>();

    for (const item of input.cells) {
      const cellKey = makeCellKey(
        item.projectId,
        item.rowId,
        item.year,
        item.month,
        item.week
      );
      const existing = byKey.get(cellKey);
      const nextColor = normalizeCellColorValue(item.cellColor);
      updatedProjectIds.add(item.projectId);

      const keepOverride =
        existing !== undefined
          ? existing.overriddenCount !== null ||
            existing.isLocked ||
            Boolean(existing.hasCommentOverride) ||
            Boolean(existing.manualComment) ||
            nextColor !== null
          : nextColor !== null;

      if (!keepOverride) {
        byKey.delete(cellKey);
      } else if (existing) {
        byKey.set(cellKey, {
          ...existing,
          cellColor: nextColor,
          updatedBy: DEFAULT_ACTOR,
          updatedAt: timestamp,
        });
      } else {
        byKey.set(cellKey, {
          id: makeId("ov"),
          cellKey,
          projectId: item.projectId,
          rowId: item.rowId,
          year: item.year,
          month: item.month,
          week: item.week,
          overriddenCount: null,
          reason: "",
          manualComment: "",
          commentJson: null,
          commentHtml: null,
          hasCommentOverride: false,
          cellColor: nextColor,
          isLocked: false,
          updatedBy: DEFAULT_ACTOR,
          updatedAt: timestamp,
        });
      }
    }

    const first = input.cells[0]!;
    const firstKey = makeCellKey(
      first.projectId,
      first.rowId,
      first.year,
      first.month,
      first.week
    );
    return {
      ...dataset,
      manualOverrides: [...byKey.values()],
      projects: dataset.projects.map((p) =>
        updatedProjectIds.has(p.id) ? { ...p, lastUpdatedAt: timestamp } : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "cell_override",
        entityType: "cell",
        entityId: firstKey,
        cellKey: firstKey,
        projectId: first.projectId,
        summary: `Updated cell color on ${input.cells.length} timeline cell${input.cells.length === 1 ? "" : "s"}.`,
      }),
    };
  }

  restoreCountOverride(
    dataset: ReportingDataset,
    cellKey: string
  ): ReportingDataset {
    const existing = dataset.manualOverrides.find((o) => o.cellKey === cellKey);
    if (!existing) return dataset;

    const timestamp = nowIso();
    const project = dataset.projects.find((p) => p.id === existing.projectId);
    const row = dataset.timelineRows.find((r) => r.id === existing.rowId);

    const hasRemainingCommentOrLock =
      Boolean(existing.hasCommentOverride) ||
      Boolean(existing.manualComment) ||
      Boolean(existing.cellColor) ||
      existing.isLocked;

    const nextOverrides = hasRemainingCommentOrLock
      ? dataset.manualOverrides.map((o) =>
          o.cellKey === cellKey
            ? {
                ...o,
                overriddenCount: null,
                reason: "",
                updatedAt: timestamp,
              }
            : o
        )
      : dataset.manualOverrides.filter((o) => o.cellKey !== cellKey);

    return {
      ...dataset,
      manualOverrides: nextOverrides,
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "override_reset",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: existing.projectId,
        summary: `Restored original activity count on ${project?.code ?? ""} / ${row?.name ?? ""} (${existing.year}-${String(existing.month).padStart(2, "0")} W${existing.week}).`,
      }),
    };
  }

  restoreOriginalComment(
    dataset: ReportingDataset,
    cellKey: string
  ): ReportingDataset {
    const existing = dataset.manualOverrides.find((o) => o.cellKey === cellKey);
    if (!existing) return dataset;

    const timestamp = nowIso();
    const project = dataset.projects.find((p) => p.id === existing.projectId);
    const row = dataset.timelineRows.find((r) => r.id === existing.rowId);

    const hasRemainingCountOrLock =
      existing.overriddenCount !== null ||
      Boolean(existing.cellColor) ||
      existing.isLocked;

    const nextOverrides = hasRemainingCountOrLock
      ? dataset.manualOverrides.map((o) =>
          o.cellKey === cellKey
            ? {
                ...o,
                manualComment: "",
                commentJson: null,
                commentHtml: null,
                hasCommentOverride: false,
                commentSourceSnapshot: undefined,
                updatedAt: timestamp,
              }
            : o
        )
      : dataset.manualOverrides.filter((o) => o.cellKey !== cellKey);

    return {
      ...dataset,
      manualOverrides: nextOverrides,
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "comment_updated",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: existing.projectId,
        summary: `Restored original source comment on ${project?.code ?? ""} / ${row?.name ?? ""} (${existing.year}-${String(existing.month).padStart(2, "0")} W${existing.week}).`,
      }),
    };
  }

  resetManualOverride(
    dataset: ReportingDataset,
    cellKey: string
  ): ReportingDataset {
    const existing = dataset.manualOverrides.find((o) => o.cellKey === cellKey);
    if (!existing) return dataset;

    const project = dataset.projects.find((p) => p.id === existing.projectId);
    const row = dataset.timelineRows.find((r) => r.id === existing.rowId);

    return {
      ...dataset,
      manualOverrides: dataset.manualOverrides.filter(
        (o) => o.cellKey !== cellKey
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "override_reset",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: existing.projectId,
        summary: `Reset manual override back to source data on ${project?.code ?? ""} / ${row?.name ?? ""} (${existing.year}-${String(existing.month).padStart(2, "0")} W${existing.week}).`,
      }),
    };
  }

  addManualEntry(
    dataset: ReportingDataset,
    input: CreateManualEntryInput
  ): ReportingDataset {
    const timestamp = nowIso();
    const bounds = getWeekBucketBounds(
      input.year,
      input.month,
      input.week,
      dataset.settings.timeline.buckets
    );
    const cellKey = makeCellKey(
      input.projectId,
      input.rowId,
      input.year,
      input.month,
      input.week
    );

    const entry: TimelineEntry = {
      id: makeId("ent-man"),
      projectId: input.projectId,
      rowId: input.rowId,
      source: "manual",
      klaarinTaskId: null,
      linkedKlaarinTaskId: null,
      title: input.title,
      year: input.year,
      month: input.month,
      week: input.week,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      status: input.isPlanned ? "planned" : "active",
      isPlanned: input.isPlanned,
      assigneeId: input.assigneeId,
      estimatedHours: input.estimatedHours,
      actualHours: null,
      isAdditionalRequest: input.isAdditionalRequest,
      notes: input.notes,
      updatedAt: timestamp,
    };

    const project = dataset.projects.find((p) => p.id === input.projectId);
    const row = dataset.timelineRows.find((r) => r.id === input.rowId);

    return {
      ...dataset,
      timelineEntries: [...dataset.timelineEntries, entry],
      projects: dataset.projects.map((p) =>
        p.id === input.projectId ? { ...p, lastUpdatedAt: timestamp } : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "entry_added",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: input.projectId,
        summary: `Added manual ${input.isPlanned ? "planned " : ""}activity “${input.title}” under ${project?.code ?? ""} / ${row?.name ?? ""}.`,
      }),
    };
  }

  linkEntryToTask(
    dataset: ReportingDataset,
    entryId: string,
    klaarinTaskId: string | null
  ): ReportingDataset {
    const target = dataset.timelineEntries.find((e) => e.id === entryId);
    if (!target) return dataset;

    const timestamp = nowIso();
    const cellKey = makeCellKey(
      target.projectId,
      target.rowId,
      target.year,
      target.month,
      target.week
    );

    return {
      ...dataset,
      timelineEntries: dataset.timelineEntries.map((e) =>
        e.id === entryId
          ? { ...e, linkedKlaarinTaskId: klaarinTaskId, updatedAt: timestamp }
          : e
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "entry_linked",
        entityType: "cell",
        entityId: cellKey,
        cellKey,
        projectId: target.projectId,
        summary: klaarinTaskId
          ? `Explicitly linked ${target.source} entry “${target.title}” to Klaarin ticket ${klaarinTaskId} (deduplicated from count).`
          : `Unlinked ${target.source} entry “${target.title}” from Klaarin ticket.`,
      }),
    };
  }

  updateIntegration(
    dataset: ReportingDataset,
    input: UpdateIntegrationInput
  ): ReportingDataset {
    const timestamp = nowIso();
    const isConnected = input.klaarinProjectId !== null;
    const project = dataset.projects.find((p) => p.id === input.projectId);
    const hasExcel = dataset.timelineEntries.some(
      (e) => e.projectId === input.projectId && e.source === "excel"
    );
    const nextMode = !isConnected
      ? "standalone"
      : hasExcel
      ? "hybrid"
      : "klaarin_connected";

    const existing = dataset.integrations.find(
      (i) => i.projectId === input.projectId
    );
    const updatedIntegration: ProjectIntegration = {
      id: existing?.id ?? makeId("int"),
      projectId: input.projectId,
      provider: "klaarin",
      klaarinProjectId: input.klaarinProjectId,
      klaarinProjectName: isConnected
        ? input.klaarinProjectName || project?.name || `Klaarin #${input.klaarinProjectId}`
        : null,
      mode: nextMode,
      syncStartDate: isConnected ? input.syncStartDate : null,
      lastSyncedAt: existing?.lastSyncedAt ?? null,
      autoSync: isConnected ? input.autoSync : false,
      defaultActivityRowName: input.defaultActivityRowName,
      connectionStatus: !isConnected
        ? "standalone"
        : input.autoSync
        ? "connected_mock"
        : "paused",
    };

    const integrations = existing
      ? dataset.integrations.map((i) =>
          i.projectId === input.projectId ? updatedIntegration : i
        )
      : [...dataset.integrations, updatedIntegration];

    return {
      ...dataset,
      integrations,
      projects: dataset.projects.map((p) =>
        p.id === input.projectId
          ? {
              ...p,
              klaarinProjectId: input.klaarinProjectId,
              integrationMode: nextMode,
              syncStartDate: isConnected ? input.syncStartDate : null,
              lastUpdatedAt: timestamp,
            }
          : p
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "integration_updated",
        entityType: "integration",
        entityId: updatedIntegration.id,
        projectId: input.projectId,
        summary: isConnected
          ? `Updated Klaarin integration for ${project?.name ?? input.projectId} (Project ID #${input.klaarinProjectId}, auto-sync ${input.autoSync ? "on" : "off"}).`
          : `Set ${project?.name ?? input.projectId} to standalone mode (no Klaarin Project ID).`,
      }),
    };
  }

  disconnectIntegration(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset {
    const existing = dataset.integrations.find(
      (i) => i.projectId === projectId
    );
    return this.updateIntegration(dataset, {
      projectId,
      klaarinProjectId: null,
      klaarinProjectName: null,
      syncStartDate: null,
      autoSync: false,
      defaultActivityRowName: existing?.defaultActivityRowName ?? "Maintenance",
    });
  }

  mapTaskToRow(
    dataset: ReportingDataset,
    taskId: string,
    rowId: string
  ): ReportingDataset {
    const task = dataset.klaarinTasks.find((t) => t.id === taskId);
    const row = dataset.timelineRows.find((r) => r.id === rowId);
    if (!task || !row) return dataset;
    const timestamp = nowIso();

    return {
      ...dataset,
      klaarinTasks: dataset.klaarinTasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              rowId,
              isAdditionalRequest:
                t.isAdditionalRequest || row.isAdditionalRequest,
              updatedAt: timestamp,
            }
          : t
      ),
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "task_mapped",
        entityType: "task",
        entityId: task.klaarinTaskId,
        projectId: task.projectId,
        summary: `Mapped Klaarin task ${task.klaarinTaskId} (“${task.title}”) to timeline row “${row.name}”.`,
      }),
    };
  }

  addTaskMapping(
    dataset: ReportingDataset,
    input: Omit<TaskMapping, "id">
  ): ReportingDataset {
    const created: TaskMapping = { ...input, id: makeId("map") };
    return {
      ...dataset,
      taskMappings: [...dataset.taskMappings, created],
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "integration_updated",
        entityType: "integration",
        entityId: created.id,
        projectId: input.projectId,
        summary: `Added ${input.ruleType} mapping rule “${input.matchValue}” → “${input.targetRowName}”.`,
      }),
    };
  }

  toggleTaskMapping(
    dataset: ReportingDataset,
    mappingId: string
  ): ReportingDataset {
    return {
      ...dataset,
      taskMappings: dataset.taskMappings.map((m) =>
        m.id === mappingId ? { ...m, enabled: !m.enabled } : m
      ),
    };
  }

  simulateSync(
    dataset: ReportingDataset,
    projectId?: string
  ): { dataset: ReportingDataset; log: SyncLog } {
    const timestamp = nowIso();
    const archivedProjectIds = new Set(
      dataset.projects.filter((p) => p.isArchived).map((p) => p.id)
    );
    // Global manual sync targets all active (non-archived) connected projects with autoSync enabled;
    // single-project manual sync targets only the selected active connected project.
    const targetIntegrations = dataset.integrations.filter((i) => {
      if (i.klaarinProjectId === null) return false;
      if (archivedProjectIds.has(i.projectId)) return false;
      if (projectId) return i.projectId === projectId;
      return i.autoSync;
    });
    const targetProjectIds = new Set(targetIntegrations.map((i) => i.projectId));

    const tasksProcessed = dataset.klaarinTasks.filter((t) =>
      targetProjectIds.has(t.projectId)
    ).length;

    const newTasks = tasksProcessed > 0 ? Math.min(2, tasksProcessed) : 0;
    const updatedTasks =
      tasksProcessed > newTasks ? Math.min(4, tasksProcessed - newTasks) : 0;
    const unchangedTasks = Math.max(
      0,
      tasksProcessed - newTasks - updatedTasks
    );

    // Manual overrides and locked cells are explicitly preserved untouched during sync
    const overridesPreserved = dataset.manualOverrides.filter(
      (o) => targetProjectIds.has(o.projectId) && o.overriddenCount !== null
    ).length;

    const projectName = projectId
      ? dataset.projects.find((p) => p.id === projectId)?.name ?? projectId
      : `All Enabled Connected Projects (${targetIntegrations.length})`;

    const log: SyncLog = {
      id: makeId("sync"),
      projectId: projectId ?? null,
      projectName,
      timestamp,
      trigger: "manual",
      jobName: "manual-sync",
      status: "simulated_success",
      tasksProcessed,
      newTasks,
      updatedTasks,
      unchangedTasks,
      overridesPreserved,
      errorDetails: null,
      message: `Manual mock sync completed (${newTasks} new, ${updatedTasks} updated, ${unchangedTasks} unchanged; ${overridesPreserved} manual overrides preserved; next daily 09:00 WIB schedule unchanged).`,
    };

    const nextDataset: ReportingDataset = {
      ...dataset,
      lastSyncedAt: timestamp,
      integrations: dataset.integrations.map((i) =>
        targetProjectIds.has(i.projectId)
          ? { ...i, lastSyncedAt: timestamp }
          : i
      ),
      projects: dataset.projects.map((p) =>
        targetProjectIds.has(p.id) ? { ...p, lastUpdatedAt: timestamp } : p
      ),
      syncLogs: [log, ...dataset.syncLogs].slice(0, 30),
      auditLogs: appendAudit(dataset.auditLogs, {
        actor: "Mock Sync Runner",
        action: "sync_simulated",
        entityType: "integration",
        entityId: projectId ?? "all",
        projectId,
        summary: log.message,
      }),
    };

    return { dataset: nextDataset, log };
  }

  updateSettings(
    dataset: ReportingDataset,
    updater: (prev: AppSettings) => AppSettings
  ): ReportingDataset {
    const nextSettings = updater(dataset.settings);
    return {
      ...dataset,
      settings: nextSettings,
      auditLogs: appendAudit(dataset.auditLogs, {
        action: "settings_updated",
        entityType: "settings",
        entityId: "app-settings",
        summary: `Updated local FynFlow preferences (working capacity: ${nextSettings.workingCapacity.hoursPerDay}h/day, timezone: ${nextSettings.general.timezone}).`,
      }),
    };
  }

  testMockConnection(klaarinProjectId: number): MockConnectionTestResult {
    return {
      ok: Number.isInteger(klaarinProjectId) && klaarinProjectId > 0,
      isMock: true,
      klaarinProjectId,
      simulatedProjectName: `Mock Klaarin Project #${klaarinProjectId}`,
      simulatedTaskCount: 6 + (klaarinProjectId % 9),
      message: `Simulated check via mock provider only (no live Klaarin API call was made). Project ID #${klaarinProjectId} validated structurally.`,
    };
  }
}

export const mockReportingRepository =
  new LocalStorageMockReportingRepository();
