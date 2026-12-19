import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import * as scheduledSync from "@/services/klaarin/scheduled-sync";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: mocks.admin,
}));

const url = "https://fynflow.example.test/api/workspace/klaarin/schedule";
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("restricts schedule overview and actions to administrators and enforces origin checks", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 403, error: "Insufficient permissions." });
  expect((await GET()).status).toBe(403);
  expect((await POST(new NextRequest(url, { method: "POST", body: '{"action":"run_now"}' }))).status).toBe(403);

  mocks.auth.mockResolvedValue({ ok: true, user: { id: "admin-1" } });
  const crossOrigin = await POST(new NextRequest(url, {
    method: "POST",
    headers: { origin: "https://evil.example.test" },
    body: JSON.stringify({ action: "run_now" }),
  }));
  expect(crossOrigin.status).toBe(403);
});

it("returns pg_cron telemetry & freshness and dispatches retry cleanly", async () => {
  vi.stubEnv("KLAARIN_MCP_ENCRYPTION_KEY", Buffer.alloc(32, 5).toString("base64"));
  vi.stubEnv("KLAARIN_MCP_WORKSPACE_ID", "cmp0x0j9s0002x8r21uuynchk");
  vi.stubEnv("KLAARIN_CRON_SECRET", "super-secret-cron-token-1234");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "admin-1" } });

  const tableResponses: Record<string, unknown> = {
    workspace_settings: { data: { settings: { sync: { dailyAutoSyncEnabled: true } } }, error: null },
    klaarin_mcp_connection: { data: { expires_at: new Date(Date.now() + 3_600_000).toISOString(), checks: [{ error: null }], last_success: { workspaceId: "cmp0x0j9s0002x8r21uuynchk", refreshCapable: true } }, error: null },
    klaarin_scheduled_sync_runs: { data: [], error: null },
    klaarin_project_sync_runs: { data: { finished_at: new Date().toISOString() }, error: null },
    klaarin_workload_sync_runs: { data: [{ sync_kind: "teams", finished_at: new Date().toISOString() }], error: null },
    klaarin_task_sync_runs: { data: { finished_at: new Date().toISOString() }, error: null },
    klaarin_task_project_links: { count: 3, error: null },
    klaarin_project_directory: { count: 7, error: null },
  };
  const queriedTables: string[] = [];
  const directoryFilters: Array<[string, unknown]> = [];
  const mappedFilters: Array<[string, unknown]> = [];

  mocks.admin.mockReturnValue({
    from: vi.fn((table: string) => {
      queriedTables.push(table);
      const resolved = tableResponses[table];
      const chain: Record<string, unknown> = {
        then: (resolve: (val: unknown) => void) => Promise.resolve(resolved).then(resolve),
        select: () => chain,
        eq: (column: string, value: unknown) => {
          if (table === "klaarin_project_directory") directoryFilters.push([column, value]);
          if (table === "klaarin_task_project_links") mappedFilters.push([column, value]);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve(resolved),
      };
      return chain;
    }),
    rpc: vi.fn().mockResolvedValue({
      data: {
        dbTimezone: "UTC",
        job: { jobid: 1, jobname: "klaarin-daily-sync", schedule: "0 2 * * *", active: true },
        cronRuns: [{ runid: 11, status: "succeeded", return_message: "1 row", start_time: "2026-12-10T02:00:00Z", end_time: "2026-12-10T02:00:01Z" }],
        httpResponses: [{ id: 22, status_code: 200, timed_out: false, error_msg: null, created: "2026-12-10T02:00:02Z" }],
        vaultConfigured: true, vaultUrlConfigured: true, vaultSecretConfigured: true,
      },
      error: null,
    }),
  });

  const getRes = await GET();
  expect(getRes.status).toBe(200);
  const overview = await getRes.json();
  expect(overview.schedule).toMatchObject({
    jobName: "klaarin-daily-sync",
    cronUtc: "0 2 * * *",
    dbTimezone: "UTC",
    jobActive: true,
    vaultConfigured: true,
    cronSecretConfigured: true,
  });
  expect(JSON.stringify(overview)).not.toContain("super-secret-cron-token-1234");
  expect(queriedTables).toContain("klaarin_project_directory");
  expect(queriedTables).not.toContain("klaarin_projects_directory");
  expect(directoryFilters).toContainEqual(["workspace_id", "cmp0x0j9s0002x8r21uuynchk"]);
  expect(mappedFilters).toContainEqual(["workspace_id", "cmp0x0j9s0002x8r21uuynchk"]);
  expect(overview.mappedProjectCount).toBe(3);
  expect(overview.totalDiscoveredProjects).toBe(7);

  const retryRunId = crypto.randomUUID();
  const retrySpy = vi.spyOn(scheduledSync, "retryFailedScheduledSync").mockResolvedValue({
    id: crypto.randomUUID(),
    workspace_id: "cmp0x0j9s0002x8r21uuynchk",
    trigger: "retry",
    status: "succeeded",
    attempt: 2,
    max_attempts: 3,
    parent_run_id: retryRunId,
    requested_by: "admin-1",
    started_at: new Date().toISOString(),
    lease_until: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    next_retry_at: null,
    steps: {},
    summary: { succeeded: 5, failed: 0 },
    error: null,
  });

  const retryRes = await POST(new NextRequest(url, {
    method: "POST",
    headers: { origin: "https://fynflow.example.test", "content-type": "application/json" },
    body: JSON.stringify({ action: "retry", runId: retryRunId }),
  }));
  expect(retryRes.status).toBe(200);
  expect(retrySpy).toHaveBeenCalledWith(retryRunId, "admin-1");
});
