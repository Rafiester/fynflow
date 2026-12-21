import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  loadHosted: vi.fn(),
  loadLocal: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  requireActiveUser: mocks.auth,
  createSupabaseAdminClient: vi.fn(),
  getSupabaseSecretKey: vi.fn(() => null),
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: mocks.local,
}));
vi.mock("@/services/webpushr/reporting", () => ({
  loadHostedAutomaticReport: mocks.loadHosted,
  loadLocalAutomaticReport: mocks.loadLocal,
}));

describe("GET /api/workspace/webpushr/reports", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Unexpected external HTTP call.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it("enforces authorization, strict query validation, and private no-store headers", async () => {
    mocks.local.mockReturnValue(false);

    mocks.auth.mockResolvedValueOnce({ ok: false, error: "Unauthorized", status: 401 });
    const unauth = await GET(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports?period=2026-12"),
    );
    expect(unauth.status).toBe(401);

    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    const badPeriod = await GET(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports?period=bad"),
    );
    expect(badPeriod.status).toBe(400);

    const badSource = await GET(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports?period=2026-12&source=invalid"),
    );
    expect(badSource.status).toBe(400);

    mocks.loadHosted.mockResolvedValueOnce({
      period: "2026-12",
      timezone: "Asia/Jakarta",
      source: "combined",
      complete: true,
      warnings: [],
      rows: [],
      summary: { totalRows: 0 },
      legacyRows: [],
      pagination: { pagesLoaded: 1, totalRows: 0 },
    });
    const ok = await GET(
      new NextRequest("https://fynflow.example.test/api/workspace/webpushr/reports?period=2026-12&source=combined"),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.loadHosted).toHaveBeenCalledWith({
      period: "2026-12",
      timezone: "Asia/Jakarta",
      source: "combined",
    });
  });

  it("supports local workspace without Supabase or Webpushr", async () => {
    mocks.local.mockReturnValue(true);
    mocks.loadLocal.mockResolvedValueOnce({
      period: "2026-12",
      timezone: "Asia/Jakarta",
      source: "manual",
      complete: true,
      warnings: [],
      rows: [],
      summary: { totalRows: 0 },
      legacyRows: [],
      pagination: { pagesLoaded: 1, totalRows: 0 },
    });

    const res = await GET(
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/reports?period=2026-12"),
    );
    expect(res.status).toBe(200);
    expect(mocks.loadLocal).toHaveBeenCalledWith({
      period: "2026-12",
      timezone: "Asia/Jakarta",
      source: "manual",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
