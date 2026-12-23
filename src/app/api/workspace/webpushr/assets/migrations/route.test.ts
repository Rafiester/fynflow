import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAssetAccessMock = vi.fn();
vi.mock("@/services/webpushr/assets/access", () => ({
  resolveAssetAccess: (...args: unknown[]) => resolveAssetAccessMock(...args),
}));

import { GET, POST } from "./route";

describe("/api/workspace/webpushr/assets/migrations RBAC", () => {
  beforeEach(() => {
    resolveAssetAccessMock.mockReset();
  });

  it("rejects unauthenticated GET with 401", async () => {
    resolveAssetAccessMock.mockResolvedValue({
      denied: { error: "Unauthorized.", status: 401 },
    });
    const res = await GET(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/assets/migrations"),
    );
    expect(res.status).toBe(401);
  });

  it("rejects non-admin project_manager GET and POST with 403", async () => {
    resolveAssetAccessMock.mockResolvedValue({
      isLocal: false,
      userId: "user-1",
      role: "project_manager",
      denied: null,
    });
    const getRes = await GET(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/assets/migrations"),
    );
    expect(getRes.status).toBe(403);

    const postRes = await POST(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/assets/migrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          destination: { provider: "supabase" },
          confirmMigration: true,
        }),
      }),
    );
    expect(postRes.status).toBe(403);
  });

  it("rejects management_viewer POST with 403", async () => {
    resolveAssetAccessMock.mockResolvedValue({
      isLocal: false,
      userId: "user-2",
      role: "management_viewer",
      denied: null,
    });
    const res = await POST(
      new NextRequest("https://fynflow.example.com/api/workspace/webpushr/assets/migrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cleanup_sources", confirmCleanup: true }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
