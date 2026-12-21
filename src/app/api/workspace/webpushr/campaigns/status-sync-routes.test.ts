import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as statsGet } from "./[campaignId]/stats/route";
import { POST as singleSyncPost } from "./[campaignId]/sync/route";
import { POST as bulkSyncPost } from "./sync/route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  getStats: vi.fn(),
  syncSingle: vi.fn(),
  syncBulk: vi.fn(),
  localGet: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: vi.fn(),
  getSupabaseSecretKey: vi.fn(() => null),
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: mocks.local,
}));
vi.mock("@/services/webpushr/local-campaigns", () => ({
  localWebpushrCampaigns: { get: mocks.localGet },
}));
vi.mock("@/services/webpushr/status-sync", () => ({
  getCampaignDeliveryStatsView: mocks.getStats,
  syncSingleCampaignStatus: mocks.syncSingle,
  syncMultipleCampaignStatuses: mocks.syncBulk,
}));

const origin = "https://fynflow.example.test";
const campaignId = "11111111-1111-4111-8111-111111111111";

const postReq = (url: string, body?: unknown, customOrigin = origin) =>
  new NextRequest(url, {
    method: "POST",
    headers: { origin: customOrigin, "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

afterEach(() => {
  vi.clearAllMocks();
  delete process.env.WEBPUSHR_STATUS_SYNC_ENABLED;
});

describe("Webpushr Phase 7.1 status sync API routes", () => {
  it("allows GET /stats for Management Viewer from cached DB only with private, no-store", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    mocks.getStats.mockResolvedValue({
      campaignId,
      schedulingStatus: "sent",
      providerStatus: "Sent",
      syncStatus: "synced",
      stats: { delivered: 7672 },
    });

    const res = await statsGet(
      new NextRequest(`${origin}/api/workspace/webpushr/campaigns/${campaignId}/stats`),
      { params: Promise.resolve({ campaignId }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.syncSingle).not.toHaveBeenCalled();
  });

  it("blocks local mode sync cleanly and returns clean empty view for GET /stats", async () => {
    mocks.local.mockReturnValue(true);
    mocks.localGet.mockResolvedValue({
      id: campaignId,
      status: "draft",
      providerCampaignId: null,
    });

    const statsRes = await statsGet(
      new NextRequest(`http://127.0.0.1:3000/api/workspace/webpushr/campaigns/${campaignId}/stats`),
      { params: Promise.resolve({ campaignId }) },
    );
    expect(statsRes.status).toBe(200);
    const body = (await statsRes.json()) as { syncEnabled: boolean; stats: null };
    expect(body.syncEnabled).toBe(false);
    expect(body.stats).toBeNull();

    const singleBlocked = await singleSyncPost(
      postReq(`http://127.0.0.1:3000/api/workspace/webpushr/campaigns/${campaignId}/sync`, {}),
      { params: Promise.resolve({ campaignId }) },
    );
    expect(singleBlocked.status).toBe(403);

    const bulkBlocked = await bulkSyncPost(
      postReq("http://127.0.0.1:3000/api/workspace/webpushr/campaigns/sync", {}),
    );
    expect(bulkBlocked.status).toBe(403);
  });

  it("enforces RBAC, CSRF origin, strict input schema, and disabled feature flag", async () => {
    mocks.local.mockReturnValue(false);

    // Viewer denied on POST
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    const viewerRes = await singleSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/${campaignId}/sync`, {}),
      { params: Promise.resolve({ campaignId }) },
    );
    expect(viewerRes.status).toBe(403);
    expect(mocks.syncSingle).not.toHaveBeenCalled();

    // Unauthenticated denied
    mocks.auth.mockResolvedValueOnce({ ok: false, error: "Unauthorized", status: 401 });
    const unauthRes = await bulkSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/sync`, {}),
    );
    expect(unauthRes.status).toBe(401);

    // CSRF mismatch rejected
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    const csrfRes = await bulkSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/sync`, {}, "https://evil.example"),
    );
    expect(csrfRes.status).toBe(403);

    // Arbitrary URL/credentials rejected by strict schema
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    process.env.WEBPUSHR_STATUS_SYNC_ENABLED = "true";
    const badBodyRes = await singleSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/${campaignId}/sync`, {
        providerUrl: "https://evil.example",
        apiKey: "should-not-accept",
      }),
      { params: Promise.resolve({ campaignId }) },
    );
    expect(badBodyRes.status).toBe(400);

    // Disabled feature flag fails closed (403)
    delete process.env.WEBPUSHR_STATUS_SYNC_ENABLED;
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    const flagOffRes = await bulkSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/sync`, { maxItems: 5 }),
    );
    expect(flagOffRes.status).toBe(403);
    expect(mocks.syncBulk).not.toHaveBeenCalled();
  });

  it("allows Administrator and Project Manager to run manual sync when flag is enabled", async () => {
    mocks.local.mockReturnValue(false);
    process.env.WEBPUSHR_STATUS_SYNC_ENABLED = "true";
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    mocks.syncSingle.mockResolvedValue({ outcome: "synced", statusTransitionedToSent: true });
    mocks.syncBulk.mockResolvedValue({ syncedCount: 2, failedCount: 0, hasMore: false });

    const singleRes = await singleSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/${campaignId}/sync`, {}),
      { params: Promise.resolve({ campaignId }) },
    );
    expect(singleRes.status).toBe(200);
    expect(singleRes.headers.get("cache-control")).toBe("private, no-store");

    const bulkRes = await bulkSyncPost(
      postReq(`${origin}/api/workspace/webpushr/campaigns/sync`, { maxItems: 5 }),
    );
    expect(bulkRes.status).toBe(200);
    expect(mocks.syncBulk).toHaveBeenCalledWith({ maxItems: 5 }, { syncEnabled: true });
  });
});
