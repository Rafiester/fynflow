import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as bulkStatsGet } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  listHosted: vi.fn(),
  listLocal: vi.fn(),
  connFp: vi.fn(),
  listStatsByIds: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: vi.fn(),
  getSupabaseSecretKey: vi.fn(() => null),
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: mocks.local,
}));
vi.mock("@/services/webpushr/campaigns", () => ({
  listHostedCampaigns: mocks.listHosted,
}));
vi.mock("@/services/webpushr/local-campaigns", () => ({
  localWebpushrCampaigns: { list: mocks.listLocal },
}));
vi.mock("@/services/webpushr/website-isolation", () => ({
  resolveOperationalWebpushrConnection: async () => {
    const fp = await mocks.connFp();
    return { connected: Boolean(fp), connectionFingerprint: fp, credentials: null };
  },
}));
vi.mock("@/services/webpushr/status-sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/webpushr/status-sync")>();
  return {
    ...actual,
    createSupabaseStatusSyncStore: () => ({
      listByCampaignIds: mocks.listStatsByIds,
    }),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  delete process.env.WEBPUSHR_STATUS_SYNC_ENABLED;
});

describe("GET /api/workspace/webpushr/campaigns/stats (cached bulk read)", () => {
  it("loads cached stats in a single bulk query, allows Viewer, and strips internal fingerprint", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    const cid = "11111111-1111-4111-8111-111111111111";
    mocks.listHosted.mockResolvedValue([
      {
        id: cid,
        status: "sent",
        providerCampaignId: "117",
      },
    ]);
    mocks.connFp.mockResolvedValue("secret-internal-conn-fp");
    mocks.listStatsByIds.mockResolvedValue(
      new Map([
        [
          cid,
          {
            id: "st-1",
            workspaceId: "default",
            campaignId: cid,
            providerCampaignId: "117",
            connectionFingerprint: "secret-internal-conn-fp",
            providerStatus: "Sent",
            normalizedProviderStatus: "sent",
            totalAttempts: 1000,
            successfullySent: 990,
            failedToSend: 10,
            delivered: 800,
            clicked: 25,
            closed: 120,
            lastSuccessfulSyncAt: "2026-12-20T05:00:00.000Z",
            lastAttemptedSyncAt: "2026-12-20T05:00:00.000Z",
            lastSyncErrorCode: null,
            lastSyncErrorMessage: null,
            consecutiveFailures: 0,
            createdAt: "2026-12-20T05:00:00.000Z",
            updatedAt: "2026-12-20T05:00:00.000Z",
          },
        ],
      ]),
    );

    const res = await bulkStatsGet(
      new NextRequest(
        "https://fynflow.example.test/api/workspace/webpushr/campaigns/stats?period=2026-12&timezone=Asia/Jakarta&connectionId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.listStatsByIds).toHaveBeenCalledTimes(1);
    expect(mocks.listStatsByIds).toHaveBeenCalledWith([cid]);

    const raw = await res.text();
    expect(raw).not.toContain("secret-internal-conn-fp");
    const body = JSON.parse(raw) as {
      syncEnabled: boolean;
      items: { campaignId: string; syncStatus: string; stats: { delivered: number } }[];
    };
    expect(body.syncEnabled).toBe(false);
    expect(body.items[0]?.syncStatus).toBe("synced");
    expect(body.items[0]?.stats.delivered).toBe(800);
  });

  it("rejects unauthenticated requests and invalid period parameters", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValueOnce({ ok: false, error: "Unauthorized", status: 401 });
    const unauth = await bulkStatsGet(
      new NextRequest(
        "https://fynflow.example.test/api/workspace/webpushr/campaigns/stats?period=2026-12",
      ),
    );
    expect(unauth.status).toBe(401);

    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    const badPeriod = await bulkStatsGet(
      new NextRequest(
        "https://fynflow.example.test/api/workspace/webpushr/campaigns/stats?period=not-a-month",
      ),
    );
    expect(badPeriod.status).toBe(400);
  });

  it("returns clean empty stats without fake data in local development mode", async () => {
    mocks.local.mockReturnValue(true);
    mocks.listLocal.mockResolvedValue([
      {
        id: "11111111-1111-4111-8111-111111111112",
        status: "scheduled",
        providerCampaignId: null,
      },
    ]);

    const res = await bulkStatsGet(
      new NextRequest(
        "http://127.0.0.1:3000/api/workspace/webpushr/campaigns/stats?period=2026-12",
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      syncEnabled: boolean;
      connected: boolean;
      items: { syncStatus: string; stats: null }[];
    };
    expect(body.syncEnabled).toBe(false);
    expect(body.connected).toBe(false);
    expect(body.items[0]?.syncStatus).toBe("not_eligible");
    expect(body.items[0]?.stats).toBeNull();
  });
});
