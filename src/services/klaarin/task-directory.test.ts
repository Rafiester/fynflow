import { afterEach, expect, it, vi } from "vitest";
import type { TaskRun } from "@/features/klaarin/task-model";
import { KlaarinFailure } from "./oauth";
import { syncTaskProject } from "./task-directory";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  savedConnection: vi.fn(),
  resolveAccess: vi.fn(),
  readTasks: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mocks.admin,
}));
vi.mock("./connection", () => ({
  getKlaarinConfiguration: () => ({ workspaceId: "ws-fixture", encryptionKey: Buffer.alloc(32, 1) }),
  savedKlaarinConnection: mocks.savedConnection,
  resolveKlaarinAccess: mocks.resolveAccess,
  withKlaarinAccess: vi.fn(),
}));
vi.mock("./mcp", () => ({
  readKlaarin: vi.fn(),
  readKlaarinTasks: mocks.readTasks,
}));

const makeRun = (overrides: Partial<TaskRun> = {}): TaskRun => ({
  id: "run-1",
  project_id: "proj-1",
  status: "running",
  stage: "connecting",
  deadline_from: null,
  deadline_to: null,
  started_at: "2026-12-20T02:00:00.000Z",
  finished_at: null,
  lease_until: "2026-12-20T02:01:30.000Z",
  pages: 0,
  retrieved: 0,
  inserted: 0,
  updated: 0,
  unchanged: 0,
  unavailable: 0,
  error: null,
  ...overrides,
});

afterEach(() => {
  vi.clearAllMocks();
});

function setupBaseDb(opts: {
  rpcError?: { code?: string; message?: string } | null;
  runRowAfterRpc: TaskRun;
  updateReturnsNullOnFail?: boolean;
}) {
  let current = makeRun();
  const db = {
    from: vi.fn((table: string) => {
      if (table === "klaarin_task_project_links") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { external_project_id: 42 }, error: null }),
        };
      }
      if (table === "klaarin_task_sync_runs") {
        return {
          update: vi.fn((patch: Partial<TaskRun>) => {
            const chain = {
              eq: vi.fn().mockReturnThis(),
              lte: vi.fn().mockResolvedValue({ error: null }),
              select: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn(async () => {
                if (patch.status === "failed" && opts.updateReturnsNullOnFail) {
                  return { data: null, error: null };
                }
                current = { ...current, ...patch };
                return { data: current, error: null };
              }),
            };
            return chain;
          }),
          insert: vi.fn(() => ({
            select: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({ data: current, error: null }),
          })),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn(async () => ({ data: opts.runRowAfterRpc, error: null })),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
    rpc: vi.fn().mockResolvedValue({ error: opts.rpcError ?? null }),
  };
  mocks.admin.mockReturnValue(db);
  mocks.savedConnection.mockResolvedValue({ grant_id: "grant-1" });
  mocks.resolveAccess.mockResolvedValue({ token: "tok", saved: { grant_id: "grant-1" }, refreshed: false });
  return db;
}

it("returns succeeded run when RPC response is lost after the DB transaction committed", async () => {
  const committed = makeRun({ status: "succeeded", stage: "finished", finished_at: "2026-12-20T02:00:05.000Z" });
  setupBaseDb({
    rpcError: { code: "08006", message: "connection lost" },
    runRowAfterRpc: committed,
    updateReturnsNullOnFail: true,
  });
  mocks.readTasks.mockResolvedValue([]);

  const events: TaskRun[] = [];
  const finalRun = await syncTaskProject("proj-1", {}, "admin-1", (run) => events.push(run));

  expect(finalRun).toMatchObject({ status: "succeeded", stage: "finished" });
  expect(events.at(-1)).toMatchObject({ status: "succeeded", stage: "finished" });
});

it("persists and returns failed run with its error code when task sync fails", async () => {
  const initial = makeRun();
  setupBaseDb({ runRowAfterRpc: initial });
  mocks.readTasks.mockRejectedValue(new KlaarinFailure("timeout"));

  const events: TaskRun[] = [];
  const finalRun = await syncTaskProject("proj-1", {}, "admin-1", (run) => events.push(run));

  expect(finalRun).toMatchObject({ status: "failed", stage: "finished", error: "timeout" });
  expect(events.at(-1)).toMatchObject({ status: "failed", stage: "finished", error: "timeout" });
});
