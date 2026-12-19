import { timingSafeEqual } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { DAILY_SYNC_CRON_UTC, DAILY_SYNC_JOB_NAME, DAILY_SYNC_TIME_WIB, JAKARTA_TIMEZONE, getNextDailySyncJakarta } from "@/lib/utils/date";
import { getCurrentJakartaMonthBounds, getJakartaDateString } from "@/lib/calculations/klaarin-workload";
import type { KlaarinErrorCode } from "@/features/klaarin/connection-model";
import {
  evaluateAutomationReadiness,
  scheduledStepKeys,
  type FreshnessDomainStatus, type KlaarinAutomationOverview, type ScheduledStepKey,
  type ScheduledStepResult, type ScheduledSyncRun, type ScheduledTrigger,
} from "@/features/klaarin/schedule-model";
import { getKlaarinConfiguration, resolveKlaarinAccess, savedKlaarinConnection } from "./connection";
import { KlaarinFailure } from "./oauth";
import { syncKlaarinProjectDirectory } from "./project-directory";
import { syncTaskProject } from "./task-directory";
import {
  syncKlaarinCalendar, syncKlaarinTeamDirectory, syncKlaarinTimeLogs, syncKlaarinWorkload,
} from "./team-workload";

export const SYSTEM_CRON_ACTOR_ID = "00000000-0000-0000-0000-000000000000";
const runsTable = "klaarin_scheduled_sync_runs";
const transientCodes = new Set<KlaarinErrorCode>(["timeout", "provider", "quota"]);
const fatalConnectionCodes = new Set<KlaarinErrorCode>(["authentication", "expired", "configuration", "workspace"]);
const staleThresholdHours = 26;

export function isCronSecretConfigured(): boolean {
  const secret = process.env.KLAARIN_CRON_SECRET?.trim() ?? "";
  return secret.length >= 16;
}

export function verifyCronAuthorization(authHeader: string | null): { ok: true } | { ok: false; status: number; error: string } {
  const secret = process.env.KLAARIN_CRON_SECRET?.trim() ?? "";
  if (secret.length < 16) {
    return { ok: false, status: 503, error: "Automated Klaarin cron secret is not configured." };
  }
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Missing cron authorization." };
  }
  const provided = authHeader.slice(7).trim();
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "Invalid cron authorization." };
  }
  return { ok: true };
}

async function runWithTransientRetry<T>(
  action: () => Promise<T>,
  maxRetries = 1,
): Promise<{ result?: T; retries: number; error: KlaarinErrorCode | null }> {
  let retries = 0;
  for (;;) {
    try {
      const result = await action();
      return { result, retries, error: null };
    } catch (err) {
      const code: KlaarinErrorCode = err instanceof KlaarinFailure ? err.code : "provider";
      if (retries < maxRetries && transientCodes.has(code)) {
        retries += 1;
        await delay(800);
        continue;
      }
      return { retries, error: code };
    }
  }
}

export async function updateDailyAutoSyncSetting(enabled: boolean): Promise<boolean> {
  const db = createSupabaseAdminClient();
  const { data: row, error: readErr } = await db
    .from("workspace_settings")
    .select("version,settings")
    .eq("id", "default")
    .single();
  if (readErr || !row) throw new KlaarinFailure("storage");

  const currentSettings = (row.settings ?? {}) as Record<string, unknown>;
  const currentSync = (currentSettings.sync ?? {}) as Record<string, unknown>;
  const nextSettings = {
    ...currentSettings,
    sync: {
      ...currentSync,
      dailyAutoSyncEnabled: enabled,
    },
  };

  const { error: writeErr } = await db
    .from("workspace_settings")
    .update({ settings: nextSettings, version: (row.version ?? 0) + 1 })
    .eq("id", "default");
  if (writeErr) throw new KlaarinFailure("storage");
  return enabled;
}

export async function runScheduledKlaarinSync(params: {
  trigger: ScheduledTrigger;
  actorUserId: string;
  onlySteps?: ScheduledStepKey[];
  parentRun?: Pick<ScheduledSyncRun, "id" | "attempt" | "steps">;
}): Promise<ScheduledSyncRun> {
  const configuration = getKlaarinConfiguration();
  const { workspaceId } = configuration;
  const db = createSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // Check auto-sync setting cleanly when triggered by cron.
  const { data: settingsRow } = await db.from("workspace_settings").select("settings").eq("id", "default").maybeSingle();
  const syncPrefs = ((settingsRow?.settings as { sync?: { dailyAutoSyncEnabled?: boolean } } | null)?.sync) ?? {};
  if (params.trigger === "cron" && syncPrefs.dailyAutoSyncEnabled === false) {
    const { data: skipped, error: skipErr } = await db
      .from(runsTable)
      .insert({
        workspace_id: workspaceId,
        trigger: "cron",
        status: "skipped",
        attempt: 1,
        max_attempts: 3,
        requested_by: params.actorUserId,
        finished_at: nowIso,
        steps: {},
        summary: { reason: "Paused by workspace dailyAutoSyncEnabled setting" },
      })
      .select("*")
      .single();
    if (skipErr || !skipped) throw new KlaarinFailure("workload_storage");
    return skipped as ScheduledSyncRun;
  }

  // Release any expired run lease (>5m).
  await db
    .from(runsTable)
    .update({ status: "failed", finished_at: nowIso, error: "timeout" })
    .eq("workspace_id", workspaceId)
    .eq("status", "running")
    .lte("lease_until", nowIso);

  const attempt = params.parentRun ? params.parentRun.attempt + 1 : 1;
  const { data: activeRun, error: lockErr } = await db
    .from(runsTable)
    .insert({
      workspace_id: workspaceId,
      trigger: params.trigger,
      status: "running",
      attempt,
      max_attempts: 3,
      parent_run_id: params.parentRun?.id ?? null,
      requested_by: params.actorUserId,
      steps: params.parentRun?.steps ?? {},
    })
    .select("*")
    .single();

  if (lockErr || !activeRun) {
    if (lockErr?.code === "23505") throw new KlaarinFailure("workload_busy");
    throw new KlaarinFailure("workload_storage");
  }

  const runId = activeRun.id as string;
  const steps: Partial<Record<ScheduledStepKey, ScheduledStepResult>> = { ...(params.parentRun?.steps ?? {}) };
  const targetSteps = new Set<ScheduledStepKey>(params.onlySteps ?? scheduledStepKeys);
  const startedMs = Date.now();

  const persistProgress = async () => {
    await db
      .from(runsTable)
      .update({ steps, lease_until: new Date(Date.now() + 300_000).toISOString() })
      .eq("id", runId)
      .eq("status", "running");
  };

  try {
    // Verify OAuth grant and proactively refresh expiring token before executing steps.
    const saved = await savedKlaarinConnection();
    const { saved: verifiedSaved } = await resolveKlaarinAccess(saved, configuration);
    const details = verifiedSaved.last_success;
    const { periodFrom: monthFrom, periodTo: monthTo } = getCurrentJakartaMonthBounds();
    const todayWib = getJakartaDateString();
    const timeEnd = todayWib < monthFrom ? monthTo : todayWib > monthTo ? monthTo : todayWib;

    if (targetSteps.has("projects")) {
      const res = await runWithTransientRetry(() => syncKlaarinProjectDirectory(params.actorUserId, configuration));
      steps.projects = res.error
        ? { status: "failed", retries: res.retries, processed: 0, error: res.error, message: null }
        : { status: "succeeded", retries: res.retries, processed: res.result?.retrieved ?? 0, error: null, message: null };
      await persistProgress();
    }

    if (targetSteps.has("teams")) {
      if (!details?.teamAccess) {
        steps.teams = { status: "skipped", retries: 0, processed: 0, error: "workload_access", message: "Missing teams:read / dashboard:read scope." };
      } else {
        const res = await runWithTransientRetry(() => syncKlaarinTeamDirectory(params.actorUserId, configuration));
        steps.teams = res.error
          ? { status: "failed", retries: res.retries, processed: 0, error: res.error, message: null }
          : { status: "succeeded", retries: res.retries, processed: res.result?.processed ?? 0, error: null, message: null };
      }
      await persistProgress();
    }

    if (targetSteps.has("calendar")) {
      if (!details?.holidayAccess) {
        steps.calendar = { status: "skipped", retries: 0, processed: 0, error: "workload_access", message: "Missing holidays:read scope." };
      } else {
        const res = await runWithTransientRetry(() => syncKlaarinCalendar({ periodFrom: monthFrom, periodTo: monthTo }, params.actorUserId, configuration));
        steps.calendar = res.error
          ? { status: "failed", retries: res.retries, processed: 0, error: res.error, message: null }
          : { status: "succeeded", retries: res.retries, processed: res.result?.processed ?? 0, error: null, message: null };
      }
      await persistProgress();
    }

    if (targetSteps.has("workload")) {
      if (!details?.workloadAccess) {
        steps.workload = { status: "skipped", retries: 0, processed: 0, error: "workload_access", message: "Missing workload:read scope." };
      } else {
        const res = await runWithTransientRetry(() =>
          syncKlaarinWorkload({ mode: "monthly", periodFrom: monthFrom, periodTo: monthTo }, params.actorUserId, configuration));
        steps.workload = res.error
          ? { status: "failed", retries: res.retries, processed: 0, error: res.error, message: null }
          : { status: "succeeded", retries: res.retries, processed: res.result?.processed ?? 0, error: null, message: null };
      }
      await persistProgress();
    }

    if (targetSteps.has("timeLogs")) {
      if (!details?.timeAccess) {
        steps.timeLogs = { status: "skipped", retries: 0, processed: 0, error: "workload_access", message: "Missing time:read / time:reports:read scope." };
      } else {
        const res = await runWithTransientRetry(() =>
          syncKlaarinTimeLogs({ periodFrom: monthFrom, periodTo: timeEnd }, params.actorUserId, configuration));
        steps.timeLogs = res.error
          ? { status: "failed", retries: res.retries, processed: 0, error: res.error, message: null }
          : { status: "succeeded", retries: res.retries, processed: res.result?.processed ?? 0, error: null, message: null };
      }
      await persistProgress();
    }

    if (targetSteps.has("tasks")) {
      if (!details?.taskAccess) {
        steps.tasks = { status: "skipped", retries: 0, processed: 0, error: "task_access", message: "Missing tasks:read scope or workspace Admin role." };
      } else {
        const { data: links, error: linksErr } = await db
          .from("klaarin_task_project_links")
          .select("project_id,projects!inner(is_archived)")
          .eq("workspace_id", workspaceId)
          .eq("projects.is_archived", false);
        if (linksErr) {
          steps.tasks = { status: "failed", retries: 0, processed: 0, error: "task_storage", message: null };
        } else if (!links?.length) {
          steps.tasks = { status: "skipped", retries: 0, processed: 0, error: null, message: "No approved project mappings configured." };
        } else {
          let syncedProjects = 0;
          let failedProjects = 0;
          let deferred = false;
          let totalRetries = 0;
          let lastErr: KlaarinErrorCode | null = null;

          for (const link of links) {
            if (Date.now() - startedMs > 44_000) {
              deferred = true;
              break;
            }
            const res = await runWithTransientRetry(async () => {
              const run = await syncTaskProject(link.project_id, {}, params.actorUserId, () => {});
              if (run.status !== "succeeded") {
                throw new KlaarinFailure(run.error ?? "task_storage");
              }
              return run;
            });
            totalRetries += res.retries;
            if (res.error) {
              failedProjects += 1;
              lastErr = res.error;
            } else {
              syncedProjects += 1;
            }
          }

          steps.tasks = deferred
            ? { status: "deferred", retries: totalRetries, processed: syncedProjects, error: lastErr, message: `${syncedProjects}/${links.length} mapped projects completed within runtime budget.` }
            : failedProjects > 0 && syncedProjects === 0
              ? { status: "failed", retries: totalRetries, processed: 0, error: lastErr, message: null }
              : failedProjects > 0
                ? { status: "deferred", retries: totalRetries, processed: syncedProjects, error: lastErr, message: `${failedProjects} mapped project(s) failed.` }
                : { status: "succeeded", retries: totalRetries, processed: syncedProjects, error: null, message: null };
        }
      }
    }

    const entries = Object.values(steps).filter((v): v is ScheduledStepResult => Boolean(v));
    const failedCount = entries.filter((s) => s.status === "failed").length;
    const deferredCount = entries.filter((s) => s.status === "deferred").length;
    const succeededCount = entries.filter((s) => s.status === "succeeded").length;
    const firstError = entries.find((s) => s.error !== null)?.error ?? null;

    const finalStatus: ScheduledSyncRun["status"] =
      failedCount === 0 && deferredCount === 0
        ? "succeeded"
        : succeededCount > 0 || deferredCount > 0
          ? "partial"
          : "failed";

    const canRetry =
      finalStatus !== "succeeded" &&
      attempt < 3 &&
      !(firstError && fatalConnectionCodes.has(firstError));

    const { data: finished, error: finishErr } = await db
      .from(runsTable)
      .update({
        status: finalStatus,
        finished_at: new Date().toISOString(),
        next_retry_at: canRetry ? new Date(Date.now() + 900_000).toISOString() : null,
        steps,
        summary: {
          succeeded: succeededCount,
          failed: failedCount,
          deferred: deferredCount,
          skipped: entries.filter((s) => s.status === "skipped").length,
          durationMs: Date.now() - startedMs,
        },
        error: finalStatus === "succeeded" ? null : firstError,
      })
      .eq("id", runId)
      .select("*")
      .single();
    if (finishErr || !finished) throw new KlaarinFailure("workload_storage");
    return finished as ScheduledSyncRun;
  } catch (err) {
    const code: KlaarinErrorCode = err instanceof KlaarinFailure ? err.code : "provider";
    const { data: failedRow } = await db
      .from(runsTable)
      .update({
        status: "failed",
        finished_at: new Date().toISOString(),
        next_retry_at: attempt < 3 && !fatalConnectionCodes.has(code) ? new Date(Date.now() + 900_000).toISOString() : null,
        steps,
        error: code,
      })
      .eq("id", runId)
      .select("*")
      .single();
    if (failedRow) return failedRow as ScheduledSyncRun;
    throw new KlaarinFailure(code);
  }
}

export async function retryFailedScheduledSync(runId: string, actorUserId: string): Promise<ScheduledSyncRun> {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();
  const { data: run, error } = await db
    .from(runsTable)
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", runId)
    .maybeSingle();
  if (error || !run) throw new KlaarinFailure("workload_storage");

  const typed = run as ScheduledSyncRun;
  const failedSteps = scheduledStepKeys.filter((key) => {
    const step = typed.steps[key];
    return !step || step.status === "failed" || step.status === "deferred";
  });

  return runScheduledKlaarinSync({
    trigger: "retry",
    actorUserId,
    onlySteps: failedSteps.length > 0 ? failedSteps : [...scheduledStepKeys],
    parentRun: { id: typed.id, attempt: typed.attempt, steps: typed.steps },
  });
}

export async function readKlaarinAutomationOverview(): Promise<KlaarinAutomationOverview> {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();

  const [
    settingsRes,
    connectionRes,
    scheduledRunsRes,
    projectRunsRes,
    workloadRunsRes,
    taskRunsRes,
    cronRpcRes,
    mappedCountRes,
    discoveredCountRes,
  ] = await Promise.all([
    db.from("workspace_settings").select("settings").eq("id", "default").maybeSingle(),
    db.from("klaarin_mcp_connection").select("expires_at,checks,last_success").eq("workspace_id", "default").maybeSingle(),
    db.from(runsTable).select("*").eq("workspace_id", workspaceId).order("started_at", { ascending: false }).limit(25),
    db.from("klaarin_project_sync_runs").select("status,finished_at").eq("workspace_id", workspaceId).eq("status", "succeeded").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("klaarin_workload_sync_runs").select("sync_kind,status,finished_at").eq("workspace_id", workspaceId).eq("status", "succeeded").order("finished_at", { ascending: false }).limit(30),
    db.from("klaarin_task_sync_runs").select("status,finished_at").eq("workspace_id", workspaceId).eq("status", "succeeded").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    db.rpc("read_klaarin_cron_status"),
    db.from("klaarin_task_project_links").select("project_id", { count: "exact", head: true }).eq("workspace_id", workspaceId),
    db.from("klaarin_project_directory").select("external_project_id", { count: "exact", head: true }).eq("workspace_id", workspaceId),
  ]);

  const settings = (settingsRes.data?.settings ?? {}) as { sync?: { dailyAutoSyncEnabled?: boolean } };
  const dailyAutoSyncEnabled = settings.sync?.dailyAutoSyncEnabled !== false;

  const conn = connectionRes.data as {
    expires_at: string | null;
    checks?: { error?: string | null }[];
    last_success?: { workspaceId?: string; refreshCapable?: boolean } | null;
  } | null;
  const latestCheckErr = conn?.checks?.[0]?.error ?? null;
  const accessExpired = Boolean(conn?.expires_at && Date.parse(conn.expires_at) <= Date.now());
  const refreshSupported = Boolean(conn?.last_success?.refreshCapable);
  const klaarinConnected = Boolean(
    conn?.last_success?.workspaceId === workspaceId &&
    !latestCheckErr &&
    (!accessExpired || refreshSupported),
  );

  const nowMs = Date.now();
  const lastProjectAt = projectRunsRes.error ? null : (projectRunsRes.data?.finished_at ?? null);
  const lastWorkloadByKind = (kind: "teams" | "time_logs" | "workload" | "calendar") =>
    (workloadRunsRes.data ?? []).find((r) => r.sync_kind === kind)?.finished_at ?? null;
  const lastTaskAt = taskRunsRes.data?.finished_at ?? null;

  const isStaleAt = (iso: string | null) =>
    !iso || (nowMs - Date.parse(iso)) / 3_600_000 > staleThresholdHours;

  const domains: FreshnessDomainStatus[] = [
    { key: "projects", label: "Project Directory", lastSyncedAt: lastProjectAt, isStale: isStaleAt(lastProjectAt) },
    { key: "teams", label: "Team Directory", lastSyncedAt: lastWorkloadByKind("teams"), isStale: isStaleAt(lastWorkloadByKind("teams")) },
    { key: "timeLogs", label: "Time Logs", lastSyncedAt: lastWorkloadByKind("time_logs"), isStale: isStaleAt(lastWorkloadByKind("time_logs")) },
    { key: "workload", label: "Native Workload", lastSyncedAt: lastWorkloadByKind("workload"), isStale: isStaleAt(lastWorkloadByKind("workload")) },
    { key: "calendar", label: "Public Holidays", lastSyncedAt: lastWorkloadByKind("calendar"), isStale: isStaleAt(lastWorkloadByKind("calendar")) },
    { key: "tasks", label: "Mapped Project Tasks", lastSyncedAt: lastTaskAt, isStale: isStaleAt(lastTaskAt) },
  ];

  const anySynced = domains.some((d) => d.lastSyncedAt !== null);
  const allFresh = domains.every((d) => !d.isStale);
  const overallStatus: KlaarinAutomationOverview["freshness"]["overallStatus"] =
    !klaarinConnected
      ? "auth_required"
      : !anySynced
        ? "missing"
        : allFresh
          ? "fresh"
          : "stale";

  const migrationApplied = !scheduledRunsRes.error && !cronRpcRes.error;
  const rpcData = (!cronRpcRes.error && cronRpcRes.data ? cronRpcRes.data : {}) as {
    dbTimezone?: string;
    job?: { active?: boolean; schedule?: string } | null;
    cronRuns?: KlaarinAutomationOverview["cronRuns"];
    httpResponses?: KlaarinAutomationOverview["httpResponses"];
    vaultConfigured?: boolean;
    vaultUrlConfigured?: boolean;
    vaultSecretConfigured?: boolean;
  };

  const cronSecretConfigured = isCronSecretConfigured();
  const vaultConfigured = Boolean(rpcData.vaultConfigured);
  const vaultUrlConfigured = Boolean(rpcData.vaultUrlConfigured);
  const vaultSecretConfigured = Boolean(rpcData.vaultSecretConfigured);
  const jobActive = Boolean(rpcData.job?.active);
  const runs = (scheduledRunsRes.error ? [] : scheduledRunsRes.data ?? []) as ScheduledSyncRun[];
  const mappedProjectCount = mappedCountRes && !mappedCountRes.error && typeof mappedCountRes.count === "number"
    ? mappedCountRes.count
    : 0;
  const totalDiscoveredProjects = discoveredCountRes && !discoveredCountRes.error && typeof discoveredCountRes.count === "number"
    ? discoveredCountRes.count
    : 0;

  const readiness = evaluateAutomationReadiness({
    dailyAutoSyncEnabled,
    migrationApplied,
    cronSecretConfigured,
    vaultConfigured,
    vaultUrlConfigured,
    vaultSecretConfigured,
    jobActive,
    klaarinConnected,
    latestRunStatus: runs[0]?.status ?? null,
  });

  return {
    dailyAutoSyncEnabled,
    schedule: {
      jobName: DAILY_SYNC_JOB_NAME,
      cronUtc: rpcData.job?.schedule ?? DAILY_SYNC_CRON_UTC,
      localTimeWib: DAILY_SYNC_TIME_WIB,
      timezone: JAKARTA_TIMEZONE,
      nextRunAt: getNextDailySyncJakarta(),
      dbTimezone: rpcData.dbTimezone ?? null,
      jobActive,
      migrationApplied,
      cronSecretConfigured,
      vaultConfigured,
      vaultUrlConfigured,
      vaultSecretConfigured,
    },
    freshness: {
      klaarinConnected,
      refreshSupported,
      overallStatus,
      domains,
    },
    mappedProjectCount,
    totalDiscoveredProjects,
    readiness,
    runs,
    cronRuns: rpcData.cronRuns ?? [],
    httpResponses: rpcData.httpResponses ?? [],
  };
}
