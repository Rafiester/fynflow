import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  origin: vi.fn(() => "https://fynflow.example.test"),
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: vi.fn(),
  getSupabaseSecretKey: vi.fn(() => null),
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: mocks.local,
}));
vi.mock("@/lib/auth/app-origin", () => ({
  getAppOrigin: mocks.origin,
}));
vi.mock("@/services/webpushr/reconciliation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/webpushr/reconciliation")>();
  return {
    ...actual,
    listReconciliationLinks: mocks.list,
    saveReconciliationLink: mocks.save,
    deleteReconciliationLink: mocks.remove,
  };
});

describe("/api/workspace/webpushr/reports/reconciliation", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Unexpected external HTTP request.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it("allows viewer GET with private no-store header and blocks viewer POST/DELETE with 403", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    mocks.list.mockResolvedValueOnce([]);

    const getRes = await GET(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports/reconciliation?period=2026-12"),
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("private, no-store");

    const postRes = await POST(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports/reconciliation", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://fynflow.example.test" },
        body: JSON.stringify({
          period: "2026-12",
          manualRowId: "10000000-0000-4000-8000-000000000001",
          campaignId: "20000000-0000-4000-8000-000000000001",
          providerCampaignId: "117",
          action: "link_records",
        }),
      }),
    );
    expect(postRes.status).toBe(403);

    const delRes = await DELETE(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports/reconciliation", {
        method: "DELETE",
        headers: { "content-type": "application/json", origin: "https://fynflow.example.test" },
        body: JSON.stringify({
          id: "30000000-0000-4000-8000-000000000001",
          period: "2026-12",
        }),
      }),
    );
    expect(delRes.status).toBe(403);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects cross-origin POST and validates strict Zod schema for project manager", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });

    const csrfRes = await POST(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports/reconciliation", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example.test" },
        body: JSON.stringify({}),
      }),
    );
    expect(csrfRes.status).toBe(403);

    const badPayload = await POST(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports/reconciliation", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://fynflow.example.test" },
        body: JSON.stringify({
          period: "2026-12",
          manualRowId: "not-a-uuid",
          campaignId: "20000000-0000-4000-8000-000000000001",
          providerCampaignId: "117",
          action: "link_records",
        }),
      }),
    );
    expect(badPayload.status).toBe(400);

    mocks.save.mockResolvedValueOnce({
      id: "30000000-0000-4000-8000-000000000001",
      period: "2026-12",
      manualRowId: "10000000-0000-4000-8000-000000000001",
      campaignId: "20000000-0000-4000-8000-000000000001",
      providerCampaignId: "117",
      action: "use_webpushr",
      revision: "40000000-0000-4000-8000-000000000001",
    });
    const okRes = await POST(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports/reconciliation", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://fynflow.example.test" },
        body: JSON.stringify({
          period: "2026-12",
          manualRowId: "10000000-0000-4000-8000-000000000001",
          campaignId: "20000000-0000-4000-8000-000000000001",
          providerCampaignId: "117",
          action: "use_webpushr",
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
