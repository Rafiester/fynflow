import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type { z } from "zod";
import {
  directoryFilters, taskPageSize, type KlaarinTask, type TaskDirectory, type TaskRun, type TaskSyncScope,
} from "@/features/klaarin/task-model";
import type { KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { getKlaarinConfiguration, resolveKlaarinAccess, savedKlaarinConnection, withKlaarinAccess } from "./connection";
import { readKlaarin, readKlaarinTasks } from "./mcp";
import { KlaarinFailure } from "./oauth";

const links = "klaarin_task_project_links";
const runs = "klaarin_task_sync_runs";
const runFields = "id,project_id,status,stage,deadline_from,deadline_to,started_at,finished_at,lease_until,pages,retrieved,inserted,updated,unchanged,unavailable,error";

export async function readTaskDirectory(filters: z.infer<typeof directoryFilters>): Promise<TaskDirectory> {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();
  const [projects, mappings, history, success, result] = await Promise.all([
    db.from("projects").select("id,name").eq("is_archived", false).order("name"),
    db.from(links).select("project_id,external_project_id,external_project_name").eq("workspace_id", workspaceId),
    db.from(runs).select(runFields).eq("workspace_id", workspaceId).order("started_at", { ascending: false }).limit(20),
    db.from(runs).select("finished_at").eq("workspace_id", workspaceId).eq("status", "succeeded")
      .order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    db.rpc("read_klaarin_task_directory", {
      p_workspace: workspaceId, p_project: filters.projectId ?? null, p_search: filters.search,
      p_status: filters.status ?? null, p_assignee: filters.assigneeId ?? null,
      p_offset: (filters.page - 1) * taskPageSize,
    }),
  ]);
  if (projects.error || mappings.error || history.error || success.error || result.error)
    throw new KlaarinFailure("task_storage");

  const names = new Map(projects.data.map(({ id, name }) => [id, name]));
  return {
    ...result.data,
    projects: projects.data,
    links: mappings.data.filter(({ project_id }) => names.has(project_id)).map((link) => ({
      ...link, localName: names.get(link.project_id),
    })),
    history: (history.data as TaskRun[]).map((run) => (
      run.status === "running" && Date.parse(run.lease_until) <= Date.now()
        ? { ...run, status: "failed", stage: "finished", error: "timeout", finished_at: run.lease_until }
        : run
    )),
    lastSuccessfulAt: success.data?.finished_at ?? null,
  };
}

export async function approveTaskProject(projectId: string, externalProjectId: number, userId: string) {
  const configuration = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();
  const { data: local, error: localError } = await db.from("projects").select("id")
    .eq("id", projectId).eq("is_archived", false).maybeSingle();
  if (localError) throw new KlaarinFailure("task_storage");
  if (!local) throw new KlaarinFailure("task_mapping");
  const saved = await savedKlaarinConnection();
  const { result: { projects, details } } = await withKlaarinAccess(
    saved,
    configuration,
    (token) => readKlaarin(token, configuration.workspaceId, "projects"),
  );
  if (!details.taskAccess) throw new KlaarinFailure("task_access");
  const matched = projects.find((project) => project.id === externalProjectId);
  if (!matched) throw new KlaarinFailure("task_mapping");
  const { error } = await db.from(links).insert({
    workspace_id: configuration.workspaceId,
    project_id: projectId,
    external_project_id: matched.id,
    external_project_name: matched.name,
    approved_by: userId,
  });
  if (error?.code === "23505") throw new KlaarinFailure("task_mapping_conflict");
  if (error) throw new KlaarinFailure(error.code === "23503" ? "task_mapping" : "task_storage");
}

function storedTask(task: KlaarinTask) {
  if (task.isPrivate) return { id: task.id, updated_at: task.updatedAt, payload: null };
  const { name, status, priority, assignee, startDate, deadline, customEstimatedDays, customEstimatedHours,
    customEstimatedMinutes, categoryId, timelineId, typeId, url, createdAt, archived } = task;
  return {
    id: task.id, updated_at: task.updatedAt,
    payload: { name, status, priority, assignee, startDate, deadline, customEstimatedDays, customEstimatedHours,
      customEstimatedMinutes, categoryId, timelineId, typeId, url, createdAt, archived },
  };
}

export async function syncTaskProject(
  projectId: string, scope: TaskSyncScope, userId: string, onProgress: (run: TaskRun) => void,
): Promise<TaskRun> {
  const configuration = getKlaarinConfiguration();
  const { workspaceId } = configuration;
  const db = createSupabaseAdminClient();
  const { data: mapping, error: mappingError } = await db.from(links)
    .select("external_project_id,projects!inner(is_archived)").eq("workspace_id", workspaceId)
    .eq("project_id", projectId).eq("projects.is_archived", false).maybeSingle();
  if (mappingError) throw new KlaarinFailure("task_storage");
  if (!mapping) throw new KlaarinFailure("task_mapping");
  const saved = await savedKlaarinConnection();
  const { token, saved: activeSaved } = await resolveKlaarinAccess(saved, configuration);

  const { error: leaseError } = await db.from(runs)
    .update({ status: "failed", stage: "finished", error: "timeout", finished_at: new Date().toISOString() })
    .eq("workspace_id", workspaceId).eq("status", "running").lte("lease_until", new Date().toISOString());
  if (leaseError) throw new KlaarinFailure("task_storage");
  const { data: initial, error: startError } = await db.from(runs).insert({
    workspace_id: workspaceId, project_id: projectId, external_project_id: mapping.external_project_id,
    grant_id: activeSaved.grant_id, requested_by: userId,
    deadline_from: scope.deadlineFrom ?? null, deadline_to: scope.deadlineTo ?? null,
  }).select(runFields).single();
  if (startError) throw new KlaarinFailure(startError.code === "23505" ? "task_busy" : "task_storage");
  const id = initial.id;
  const runQuery = () => db.from(runs).select(runFields).eq("id", id).eq("workspace_id", workspaceId).single();
  async function changeRun(patch: Partial<TaskRun>): Promise<TaskRun> {
    const { data, error } = await db.from(runs).update(patch)
      .eq("workspace_id", workspaceId).eq("id", id).eq("status", "running")
      .select(runFields).maybeSingle();
    if (error || !data) throw new KlaarinFailure("task_storage");
    const run = data as TaskRun;
    onProgress(run);
    return run;
  }
  try {
    onProgress(initial as TaskRun);
    const tasks = await readKlaarinTasks(token, workspaceId, mapping.external_project_id, scope, async (pages, retrieved) => {
      await changeRun({ stage: "retrieving", pages, retrieved });
    });
    await changeRun({ stage: "processing" });
    const records = tasks.map(storedTask);
    if (Buffer.byteLength(JSON.stringify(records)) > 4 * 1024 * 1024)
      throw new KlaarinFailure("task_limit");
    await changeRun({ stage: "saving" });
    const { error } = await db.rpc("finish_klaarin_task_sync", { p_workspace: workspaceId, p_run: id, p_tasks: records });
    if (error) {
      if (error.code === "P0001" && (error.message === "task_mapping" || error.message === "task_access"))
        throw new KlaarinFailure(error.message);
      throw new KlaarinFailure("task_storage");
    }
    const { data } = await runQuery();
    if (data?.status !== "succeeded") throw new KlaarinFailure("task_storage");
    const finalRun = data as TaskRun;
    onProgress(finalRun);
    return finalRun;
  } catch (error) {
    const code: KlaarinErrorCode = error instanceof KlaarinFailure ? error.code : "task_storage";
    // A lost RPC response can follow a committed transaction. Only a still-running row may become failed.
    try {
      return await changeRun({ status: "failed", stage: "finished", error: code, finished_at: new Date().toISOString() });
    } catch {
      const { data } = await runQuery();
      if (data && data.status !== "running") {
        const finalRun = data as TaskRun;
        onProgress(finalRun);
        return finalRun;
      }
      throw new KlaarinFailure("task_storage");
    }
  }
}
