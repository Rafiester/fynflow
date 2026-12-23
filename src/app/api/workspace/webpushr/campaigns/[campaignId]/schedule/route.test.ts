import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), local: vi.fn(), deliver: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ requireActiveUser: mocks.auth }));
vi.mock("@/services/webpushr/local-access", () => ({ allowsLocalWebpushr: mocks.local }));
vi.mock("@/services/webpushr/instant", () => ({ deliverInstant: mocks.deliver }));
vi.mock("@/services/webpushr/scheduling", () => ({}));

const campaignId = "11111111-1111-4111-8111-111111111111";
const origin = "https://fynflow.example.test";
const request = {
  action: "send_test", connectionId: "22222222-2222-4222-8222-222222222222",
  operationId: "33333333-3333-4333-8333-333333333333",
  expectedRevision: "44444444-4444-4444-8444-444444444444",
  connectionFingerprint: "test-fingerprint", environment: "staging", confirmed: true,
  subscriberId: "123456",
};
function post(body: object, from = origin) {
  return POST(new NextRequest(`${origin}/api/workspace/webpushr/campaigns/${campaignId}/schedule`, {
    method: "POST", headers: { "content-type": "application/json", origin: from },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ campaignId }) });
}

describe("instant campaign API", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({ ok: true, user: { id: "actor", status: "active", role: "project_manager" } });
  });

  it("refuses local, viewer and cross-origin execution", async () => {
    mocks.local.mockReturnValueOnce(true);
    expect((await post(request)).status).toBe(403);
    mocks.auth.mockResolvedValueOnce({ ok: true, user: { status: "active", role: "management_viewer" } });
    expect((await post(request)).status).toBe(403);
    expect((await post(request, "https://other.example.test")).status).toBe(403);
    expect((await post(request, "")).status).toBe(403);
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it("rejects production, invalid SID and extra audience before dispatch", async () => {
    for (const patch of [{ environment: "production" }, { subscriberId: "" }, { audience: "all_subscribers" }]) {
      expect((await post({ ...request, ...patch })).status).toBe(400);
    }
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it("reports ambiguous submissions separately and never retries", async () => {
    mocks.deliver.mockResolvedValue({ outcome: "unknown" });
    const res = await post(request);
    expect(res.status).toBe(202);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.deliver).toHaveBeenCalledExactlyOnceWith(campaignId, "actor", request);
  });
});
