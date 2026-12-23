import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as preflightPost } from "./preflight/route";
import { GET as listGet, POST as createPost } from "./route";
import { GET as detailGet } from "./[batchId]/route";
import { POST as actionPost } from "./[batchId]/[action]/route";
import { POST as simulatePost } from "./simulate/route";
import { computeCampaignContentFingerprint } from "@/services/webpushr/content-fingerprint";
import { WebpushrError } from "@/services/webpushr/errors";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  connFp: vi.fn(async () => null as string | null),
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
vi.mock("@/services/webpushr/website-isolation", () => ({
  resolveOperationalWebpushrConnection: async () => {
    const fp = await mocks.connFp();
    return { connected: Boolean(fp), connectionFingerprint: fp, credentials: null };
  },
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
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Unexpected outbound network request in offline simulation test.");
    }) as unknown as typeof fetch;

    try {
      const liveBlocked = await createPost(
        jsonReq("http://127.0.0.1:3000/api/workspace/webpushr/batches", "POST", {
          operationId: opId,
          items: itemSel,
        }),
      );
      expect(liveBlocked.status).toBe(403);

      const fpA = computeCampaignContentFingerprint({
        notificationTitle: "Title A",
        notificationMessage: "Body A",
        targetUrl: "https://example.com/a?utm_source=webpushr&ref=1",
        imageAssetId: null,
        audience: "all_subscribers",
        connectionFingerprint: null,
      });
      const fpB = computeCampaignContentFingerprint({
        notificationTitle: "Title B",
        notificationMessage: "Body B",
        targetUrl: "https://example.com/b?utm_source=webpushr&ref=2",
        imageAssetId: null,
        audience: "all_subscribers",
        connectionFingerprint: null,
      });

      const simRes = await simulatePost(
        new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/batches/simulate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "actual_schedule",
            scenario: "timeout",
            speed: "instant",
            campaigns: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                campaignName: "Sim A",
                notificationTitle: "Title A",
                notificationMessage: "Body A",
                targetUrl: "https://example.com/a?utm_source=webpushr&ref=1",
                plannedAt: "2027-02-01T04:00:00.000Z",
                timezone: "Asia/Jakarta",
                sourceProvenance: "import",
                sourceApprovalStatus: "approved",
                sourceApprovedFingerprint: fpA,
                reviewStatus: "approved",
                imageReviewStatus: "no_image",
                revision: "22222222-2222-4222-8222-222222222221",
              },
              {
                id: "11111111-1111-4111-8111-111111111112",
                campaignName: "Sim B",
                notificationTitle: "Title B",
                notificationMessage: "Body B",
                targetUrl: "https://example.com/b?utm_source=webpushr&ref=2",
                plannedAt: "2027-02-02T04:00:00.000Z",
                timezone: "Asia/Jakarta",
                sourceProvenance: "import",
                sourceApprovalStatus: "approved",
                sourceApprovedFingerprint: fpB,
                reviewStatus: "approved",
                imageReviewStatus: "no_image",
                revision: "22222222-2222-4222-8222-222222222222",
              },
            ],
          }),
        }),
      );
      expect(simRes.status).toBe(200);
      const body = (await simRes.json()) as {
        simulation: boolean;
        simulationMode: string;
        banner: string;
        batch: { scheduledCount: number; unknownCount: number; status: string };
        items: { plannedAt: string; providerCampaignId: string | null }[];
        payloadPreviews: {
          payload: { target_url: string; send_at: string } | null;
        }[];
      };
      expect(body.simulation).toBe(true);
      expect(body.simulationMode).toBe("actual_schedule");
      expect(body.banner).toContain("SIMULATION");
      expect(body.batch.scheduledCount).toBe(1);
      expect(body.batch.unknownCount).toBe(1);
      expect(body.items.map((i) => i.plannedAt)).toEqual([
        "2027-02-01T04:00:00.000Z",
        "2027-02-02T04:00:00.000Z",
      ]);
      expect(body.payloadPreviews[0]?.payload?.target_url).toBe(
        "https://example.com/a?utm_source=webpushr&ref=1",
      );
      expect(body.payloadPreviews[0]?.payload?.send_at).toBe(
        "2027-02-01 11:00 +07:00",
      );
      expect(body.items.find((i) => i.providerCampaignId)?.providerCampaignId).toMatch(/^SIM-/);
      expect(mocks.create).not.toHaveBeenCalled();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("blocks past dates in actual_schedule mode and preserves original timestamps in historical_simulation", async () => {
    mocks.local.mockReturnValue(true);
    const novPlanned = "2026-11-13T04:00:00.000Z"; // 13 Nov 2026, 11:00 WIB
    const fpNov = computeCampaignContentFingerprint({
      notificationTitle: "November Promo",
      notificationMessage: "Original copy preserved.",
      targetUrl: "https://example.com/nov?utm_source=wp&utm_campaign=nov2026",
      imageAssetId: null,
      audience: "all_subscribers",
      connectionFingerprint: null,
    });
    const baseCampaign = {
      id: "11111111-1111-4111-8111-111111111199",
      campaignName: "November Promo",
      notificationTitle: "November Promo",
      notificationMessage: "Original copy preserved.",
      targetUrl: "https://example.com/nov?utm_source=wp&utm_campaign=nov2026",
      plannedAt: novPlanned,
      timezone: "Asia/Jakarta",
      sourceProvenance: "import" as const,
      sourceApprovalStatus: "approved" as const,
      sourceApprovedFingerprint: fpNov,
      reviewStatus: "approved" as const,
      imageReviewStatus: "no_image" as const,
      revision: "22222222-2222-4222-8222-222222222299",
    };

    // Actual schedule mode MUST block past date without rewriting plannedAt.
    const actualRes = await simulatePost(
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/batches/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "actual_schedule",
          scenario: "all_success",
          speed: "instant",
          campaigns: [baseCampaign],
        }),
      }),
    );
    expect(actualRes.status).toBe(200);
    const actualBody = (await actualRes.json()) as {
      batch: { blockedCount: number; scheduledCount: number };
      items: { plannedAt: string; status: string; errorMessage: string | null }[];
    };
    expect(actualBody.batch.blockedCount).toBe(1);
    expect(actualBody.batch.scheduledCount).toBe(0);
    expect(actualBody.items[0]?.plannedAt).toBe(novPlanned);
    expect(actualBody.items[0]?.errorMessage).toContain("at least 10 minutes");

    // Historical simulation uses virtual clock (12 Nov 2026, 11:00 WIB) & preserves original timestamp.
    const histRes = await simulatePost(
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/batches/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "historical_simulation",
          scenario: "all_success",
          speed: "instant",
          campaigns: [baseCampaign],
        }),
      }),
    );
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as {
      simulationMode: string;
      simulatedClockIso: string;
      batch: { scheduledCount: number; blockedCount: number; status: string };
      items: { plannedAt: string; status: string }[];
      payloadPreviews: {
        payload: { send_at: string; target_url: string } | null;
      }[];
    };
    expect(histBody.simulationMode).toBe("historical_simulation");
    expect(histBody.simulatedClockIso).toBe("2026-11-12T04:00:00.000Z");
    expect(histBody.batch.scheduledCount).toBe(1);
    expect(histBody.batch.blockedCount).toBe(0);
    expect(histBody.items[0]?.plannedAt).toBe(novPlanned);
    expect(histBody.payloadPreviews[0]?.payload?.send_at).toBe(
      "2026-11-13 11:00 +07:00",
    );
    expect(histBody.payloadPreviews[0]?.payload?.target_url).toBe(
      "https://example.com/nov?utm_source=wp&utm_campaign=nov2026",
    );
  });

  it("never bypasses approval protection even in historical_simulation mode", async () => {
    mocks.local.mockReturnValue(true);
    const res = await simulatePost(
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/batches/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "historical_simulation",
          scenario: "all_success",
          speed: "instant",
          campaigns: [
            {
              id: "11111111-1111-4111-8111-111111111177",
              campaignName: "Pending Approval Draft",
              notificationTitle: "Pending Title",
              notificationMessage: "Should remain blocked.",
              targetUrl: "https://example.com/pending",
              plannedAt: "2026-11-15T04:00:00.000Z",
              timezone: "Asia/Jakarta",
              sourceProvenance: "import",
              sourceApprovalStatus: "pending",
              reviewStatus: "blocked",
              imageReviewStatus: "no_image",
              revision: "22222222-2222-4222-8222-222222222277",
            },
          ],
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      batch: { blockedCount: number; scheduledCount: number };
      items: { errorCode: string | null }[];
    };
    expect(body.batch.blockedCount).toBe(1);
    expect(body.batch.scheduledCount).toBe(0);
    expect(body.items[0]?.errorCode).toBe("approval_pending");
  });

  it("uses server-derived non-secret connectionFingerprint in hosted simulation mode and leaks no secrets", async () => {
    const prevAllow = process.env.WEBPUSHR_ALLOW_SIMULATION;
    process.env.WEBPUSHR_ALLOW_SIMULATION = "true";
    try {
      mocks.local.mockReturnValue(false);
      mocks.auth.mockResolvedValue({
        ok: true,
        user: { id: "pm-1", role: "project_manager", status: "active" },
      });
      mocks.connFp.mockResolvedValueOnce("hosted-conn-fp-123456");

      const validFp = computeCampaignContentFingerprint({
        notificationTitle: "Hosted Title",
        notificationMessage: "Hosted Message",
        targetUrl: "https://example.com/hosted?utm_source=wp",
        imageAssetId: null,
        audience: "all_subscribers",
        connectionFingerprint: "hosted-conn-fp-123456",
      });
      const mismatchedFp = computeCampaignContentFingerprint({
        notificationTitle: "Hosted Title",
        notificationMessage: "Hosted Message",
        targetUrl: "https://example.com/hosted?utm_source=wp",
        imageAssetId: null,
        audience: "all_subscribers",
        connectionFingerprint: "different-conn-fp",
      });

      const res = await simulatePost(
        new NextRequest(`${origin}/api/workspace/webpushr/batches/simulate?connectionId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "historical_simulation",
            scenario: "all_success",
            speed: "instant",
            campaigns: [
              {
                id: "11111111-1111-4111-8111-111111111151",
                campaignName: "Hosted Valid",
                notificationTitle: "Hosted Title",
                notificationMessage: "Hosted Message",
                targetUrl: "https://example.com/hosted?utm_source=wp",
                plannedAt: "2026-11-13T04:00:00.000Z",
                timezone: "Asia/Jakarta",
                sourceProvenance: "import",
                sourceApprovalStatus: "approved",
                sourceApprovedFingerprint: validFp,
                reviewStatus: "approved",
                imageReviewStatus: "no_image",
                revision: "22222222-2222-4222-8222-222222222251",
              },
              {
                id: "11111111-1111-4111-8111-111111111152",
                campaignName: "Hosted Mismatch",
                notificationTitle: "Hosted Title",
                notificationMessage: "Hosted Message",
                targetUrl: "https://example.com/hosted?utm_source=wp",
                plannedAt: "2026-11-14T04:00:00.000Z",
                timezone: "Asia/Jakarta",
                sourceProvenance: "import",
                sourceApprovalStatus: "approved",
                sourceApprovedFingerprint: mismatchedFp,
                reviewStatus: "approved",
                imageReviewStatus: "no_image",
                revision: "22222222-2222-4222-8222-222222222252",
              },
            ],
          }),
        }),
      );
      expect(res.status).toBe(200);
      const rawText = await res.text();
      // Never expose credentials or secrets in simulation response/payload preview.
      expect(rawText).not.toContain("sim_key");
      expect(rawText).not.toContain("sim_token");
      expect(rawText).not.toContain("webpushrKey");
      expect(rawText).not.toContain("webpushrAuthToken");

      const body = JSON.parse(rawText) as {
        batch: { scheduledCount: number; blockedCount: number; status: string };
        items: { campaignId: string; status: string; errorCode: string | null }[];
      };
      expect(body.batch.scheduledCount).toBe(1);
      expect(body.batch.blockedCount).toBe(1);
      expect(body.batch.status).toBe("partial");
      expect(
        body.items.find((i) => i.campaignId.endsWith("52"))?.errorCode,
      ).toBe("modified_after_approval");
    } finally {
      if (prevAllow === undefined) delete process.env.WEBPUSHR_ALLOW_SIMULATION;
      else process.env.WEBPUSHR_ALLOW_SIMULATION = prevAllow;
    }
  });
});
