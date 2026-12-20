import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as preflightPost } from "./preflight/route";
import { GET as listGet, POST as createPost } from "./route";
import { GET as detailGet } from "./[batchId]/route";
import { POST as actionPost } from "./[batchId]/[action]/route";
import { POST as simulatePost } from "./simulate/route";
import { WebpushrError } from "@/services/webpushr/errors";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  preflight: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  confirm: vi.fn(),
  process: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  retry: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: vi.fn(),
  getSupabaseSecretKey: vi.fn(() => null),
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: mocks.local,
}));
vi.mock("@/services/webpushr/bulk-scheduling", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/webpushr/bulk-scheduling")>();
  return {
    ...actual,
    runBulkPreflight: mocks.preflight,
    createScheduleBatch: mocks.create,
    listScheduleBatches: mocks.list,
    getScheduleBatchDetail: mocks.detail,
    confirmScheduleBatch: mocks.confirm,
    processScheduleBatchStep: mocks.process,
    pauseScheduleBatch: mocks.pause,
    resumeScheduleBatch: mocks.resume,
    stopScheduleBatch: mocks.stop,
    retryFailedBatchItems: mocks.retry,
  };
});

const origin = "https://fynflow.example.test";
const batchId = "33333333-3333-4333-8333-333333333333";
const opId = "44444444-4444-4444-8444-444444444444";
const itemSel = [
  {
    campaignId: "11111111-1111-4111-8111-111111111111",
    expectedRevision: "22222222-2222-4222-8222-222222222222",
  },
];

const jsonReq = (url: string, method: string, body?: unknown) =>
  new NextRequest(url, {
    method,
    headers: { origin, "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

afterEach(() => {
  vi.clearAllMocks();
});

describe("/api/workspace/webpushr/batches/** routes", () => {
  it("supports preflight, create (idempotent opId), list active, and detail read", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });

    mocks.preflight.mockResolvedValue({ summary: { eligible: 1 }, items: [] });
    const preRes = await preflightPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches/preflight`, "POST", {
        items: itemSel,
      }),
    );
    expect(preRes.status).toBe(200);
    expect(preRes.headers.get("cache-control")).toBe("private, no-store");

    mocks.create.mockResolvedValue({ batch: { id: batchId, operationId: opId }, items: [] });
    const createRes1 = await createPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches`, "POST", {
        operationId: opId,
        items: itemSel,
      }),
    );
    const createRes2 = await createPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches`, "POST", {
        operationId: opId,
        items: itemSel,
      }),
    );
    expect(createRes1.status).toBe(201);
    expect(createRes2.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: opId }),
    );

    mocks.list.mockResolvedValue({ batches: [{ id: batchId }], total: 1 });
    const listRes = await listGet(
      new NextRequest(`${origin}/api/workspace/webpushr/batches?activeOnly=true&limit=1`),
    );
    expect(listRes.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith({ limit: 1, offset: 0, activeOnly: true });

    mocks.detail.mockResolvedValue({ batch: { id: batchId }, items: [], hasMore: true });
    const detailRes = await detailGet(
      new NextRequest(`${origin}/api/workspace/webpushr/batches/${batchId}`),
      { params: Promise.resolve({ batchId }) },
    );
    expect(detailRes.status).toBe(200);
  });

  it("blocks unauthorized Viewer mutations and unauthenticated requests", async () => {
    mocks.local.mockReturnValue(false);

    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    const viewerPre = await preflightPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches/preflight`, "POST", {
        items: itemSel,
      }),
    );
    expect(viewerPre.status).toBe(403);

    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    const viewerConfirm = await actionPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches/${batchId}/confirm`, "POST", {
        confirmed: true,
      }),
      { params: Promise.resolve({ batchId, action: "confirm" }) },
    );
    expect(viewerConfirm.status).toBe(403);
    expect(mocks.confirm).not.toHaveBeenCalled();

    mocks.auth.mockResolvedValueOnce({
      ok: false,
      error: "Unauthorized",
      status: 401,
    });
    const unauth = await detailGet(
      new NextRequest(`${origin}/api/workspace/webpushr/batches/${batchId}`),
      { params: Promise.resolve({ batchId }) },
    );
    expect(unauth.status).toBe(401);
  });

  it("routes confirm, process, pause, resume, stop, retry and surfaces disabled flags", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });

    mocks.confirm.mockRejectedValueOnce(
      new WebpushrError("Bulk campaign scheduling is disabled.", 403, "configuration_required"),
    );
    const disabledRes = await actionPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches/${batchId}/confirm`, "POST", {
        confirmed: true,
      }),
      { params: Promise.resolve({ batchId, action: "confirm" }) },
    );
    expect(disabledRes.status).toBe(403);

    mocks.confirm.mockResolvedValueOnce({ batch: { id: batchId, status: "queued" }, items: [] });
    mocks.process.mockResolvedValueOnce({ batch: { id: batchId, status: "running" }, items: [], hasMore: false });
    mocks.pause.mockResolvedValueOnce({ batch: { id: batchId, status: "paused" }, items: [] });
    mocks.resume.mockResolvedValueOnce({ batch: { id: batchId, status: "queued" }, items: [] });
    mocks.stop.mockResolvedValueOnce({ batch: { id: batchId, status: "cancelled" }, items: [] });
    mocks.retry.mockResolvedValueOnce({ batch: { id: batchId, status: "queued" }, items: [], retriedCount: 1 });

    for (const [action, body] of [
      ["confirm", { confirmed: true }],
      ["process", { maxItems: 5 }],
      ["pause", { reason: "check" }],
      ["resume", {}],
      ["stop", {}],
      ["retry", {}],
    ] as const) {
      const res = await actionPost(
        jsonReq(`${origin}/api/workspace/webpushr/batches/${batchId}/${action}`, "POST", body),
        { params: Promise.resolve({ batchId, action }) },
      );
      expect(res.status).toBe(200);
    }

    const unknownAction = await actionPost(
      jsonReq(`${origin}/api/workspace/webpushr/batches/${batchId}/bogus`, "POST", {}),
      { params: Promise.resolve({ batchId, action: "bogus" }) },
    );
    expect(unknownAction.status).toBe(404);
  });

  it("blocks live endpoints in local mode while allowing isolated offline simulation", async () => {
    mocks.local.mockReturnValue(true);

    const liveBlocked = await createPost(
      jsonReq("http://127.0.0.1:3000/api/workspace/webpushr/batches", "POST", {
        operationId: opId,
        items: itemSel,
      }),
    );
    expect(liveBlocked.status).toBe(403);

    const simRes = await simulatePost(
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/batches/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scenario: "timeout",
          speed: "instant",
          campaigns: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              campaignName: "Sim A",
              notificationTitle: "Title A",
              notificationMessage: "Body A",
              targetUrl: "https://example.com/a",
              plannedAt: "2027-02-01T04:00:00.000Z",
              timezone: "Asia/Jakarta",
              revision: "22222222-2222-4222-8222-222222222221",
            },
            {
              id: "11111111-1111-4111-8111-111111111112",
              campaignName: "Sim B",
              notificationTitle: "Title B",
              notificationMessage: "Body B",
              targetUrl: "https://example.com/b",
              plannedAt: "2027-02-02T04:00:00.000Z",
              timezone: "Asia/Jakarta",
              revision: "22222222-2222-4222-8222-222222222222",
            },
          ],
        }),
      }),
    );
    expect(simRes.status).toBe(200);
    const body = (await simRes.json()) as {
      simulation: boolean;
      banner: string;
      batch: { scheduledCount: number; unknownCount: number; status: string };
      items: { providerCampaignId: string | null }[];
    };
    expect(body.simulation).toBe(true);
    expect(body.banner).toContain("SIMULATION");
    expect(body.batch.scheduledCount).toBe(1);
    expect(body.batch.unknownCount).toBe(1);
    expect(body.items.find((i) => i.providerCampaignId)?.providerCampaignId).toMatch(/^SIM-/);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
