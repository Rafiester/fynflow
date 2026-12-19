import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  hostedLoad: vi.fn(),
  hostedTest: vi.fn(),
  hostedSave: vi.fn(),
  hostedReplace: vi.fn(),
  hostedPrefs: vi.fn(),
  hostedDisconnect: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ requireActiveUser: mocks.auth }));
vi.mock("@/services/webpushr/local-access", () => ({ allowsLocalWebpushr: mocks.local }));
vi.mock("@/services/webpushr/workspace", () => ({
  loadHostedWebpushrStatus: mocks.hostedLoad,
  testHostedWebpushrConnection: mocks.hostedTest,
  saveHostedWebpushrConnection: mocks.hostedSave,
  replaceHostedWebpushrCredentials: mocks.hostedReplace,
  updateHostedWebpushrPreferences: mocks.hostedPrefs,
  disconnectHostedWebpushr: mocks.hostedDisconnect,
}));

const origin = "https://fynflow.example.test";
const endpoint = `${origin}/api/workspace/webpushr`;
const post = (body: unknown, contentType = "application/json") =>
  new NextRequest(endpoint, {
    method: "POST",
    headers: { origin, "content-type": contentType },
    body: JSON.stringify(body),
  });

afterEach(() => {
  vi.clearAllMocks();
});

describe("/api/workspace/webpushr", () => {
  it("redacts all credentials on GET and sets private no-store header", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "viewer-1", role: "management_viewer", status: "active" },
    });
    mocks.hostedLoad.mockResolvedValue({
      state: "connected",
      connected: true,
      credentialsConfigured: true,
      encryptionReady: true,
      storageMode: "hosted_supabase",
      websiteName: "Example Site",
      websiteUrl: "https://example.co.id",
      timezone: "Asia/Jakarta",
      defaultDeliveryTime: "11:00",
      defaultAudience: "all_subscribers",
      verifiedAt: "2026-12-20T03:00:00.000Z",
      updatedAt: "2026-12-20T03:00:00.000Z",
      permissions: {
        canConfigure: false,
        canTest: false,
        canUpdatePreferences: false,
        canReplaceCredentials: false,
        canDisconnect: false,
      },
    });

    const res = await GET(new NextRequest(endpoint));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const json = await res.json();
    expect(json).not.toHaveProperty("encrypted_credentials");
    expect(json).not.toHaveProperty("apiKey");
    expect(json).not.toHaveProperty("authToken");
    expect(json.permissions.canConfigure).toBe(false);
  });

  it("blocks Project Manager and Management Viewer from mutating Webpushr configuration", async () => {
    mocks.local.mockReturnValue(false);
    for (const role of ["project_manager", "management_viewer"] as const) {
      mocks.auth.mockResolvedValue({
        ok: true,
        user: { id: "user-1", role, status: "active" },
      });
      const res = await POST(post({ action: "disconnect" }));
      expect(res.status).toBe(403);
    }
    expect(mocks.hostedDisconnect).not.toHaveBeenCalled();
  });

  it("enforces JSON content-type (415) and rejects invalid payloads (400)", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });

    expect((await POST(post({ action: "disconnect" }, "text/plain"))).status).toBe(415);
    expect((await POST(post({ action: "save", websiteName: "Site", websiteUrl: "http://insecure.example" }))).status).toBe(400);
  });

  it("preserves existing connection when credential replacement fails", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    const { WebpushrError } = await import("@/services/webpushr/errors");
    mocks.hostedReplace.mockRejectedValue(
      new WebpushrError("Invalid Webpushr REST API Key or Authentication Token.", 422, "invalid_credentials"),
    );

    const res = await POST(
      post({
        action: "replace_credentials",
        credentials: { apiKey: "bad-key", authToken: "bad-token" },
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: "invalid_credentials",
      error: "Invalid Webpushr REST API Key or Authentication Token.",
    });
  });

  it("updates default delivery preferences without requiring credentials", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    mocks.hostedPrefs.mockResolvedValue(undefined);

    const res = await POST(
      post({
        action: "update_preferences",
        timezone: "Asia/Jakarta",
        defaultDeliveryTime: "11:00",
        defaultAudience: "all_subscribers",
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.hostedPrefs).toHaveBeenCalledWith({
      websiteName: undefined,
      websiteUrl: undefined,
      timezone: "Asia/Jakarta",
      defaultDeliveryTime: "11:00",
      defaultAudience: "all_subscribers",
    });
  });
});
