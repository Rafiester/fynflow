import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireActiveUserMock = vi.fn();
const allowsLocalMock = vi.fn(() => false);
const listSummariesMock = vi.fn(async () => []);

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: () => requireActiveUserMock(),
  createSupabaseAdminClient: vi.fn(),
  getSupabaseSecretKey: () => "test-secret",
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: () => allowsLocalMock(),
}));
vi.mock("@/services/webpushr/connections-store", async () => {
  const actual = await vi.importActual<
    typeof import("@/services/webpushr/connections-store")
  >("@/services/webpushr/connections-store");
  return {
    ...actual,
    listWebsiteConnectionSummaries: (...args: unknown[]) =>
      listSummariesMock(...(args as [])),
  };
});

import { GET, POST } from "./route";

describe("/api/workspace/webpushr/connections RBAC & CSRF", () => {
  beforeEach(() => {
    requireActiveUserMock.mockReset();
    allowsLocalMock.mockReturnValue(false);
    listSummariesMock.mockClear();
  });

  it("rejects unauthenticated GET with 401 and sets private no-store", async () => {
    requireActiveUserMock.mockResolvedValue({ ok: false, status: 401, error: "Unauthorized." });
    const res = await GET(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/connections"),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("allows active non-admin to read redacted metadata with discoverySupported=false", async () => {
    requireActiveUserMock.mockResolvedValue({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    const res = await GET(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/connections"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.canConfigure).toBe(false);
    expect(body.discoverySupported).toBe(false);
    expect(body.connections).toEqual([]);
  });

  it("rejects non-admin POST with 403", async () => {
    requireActiveUserMock.mockResolvedValue({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    const res = await POST(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test_draft", credentials: { apiKey: "12345678", authToken: "12345678" } }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("rejects cross-origin admin POST with 403 (CSRF guard)", async () => {
    requireActiveUserMock.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    const res = await POST(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/connections", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.net",
        },
        body: JSON.stringify({ action: "delete", id: "11111111-1111-4111-8111-111111111111", revision: "22222222-2222-4222-8222-222222222222" }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
