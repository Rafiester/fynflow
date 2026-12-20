import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { WebpushrError } from "@/services/webpushr/errors";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  duplicate: vi.fn(),
  remove: vi.fn(),
  bulkDelete: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ requireActiveUser: mocks.auth }));
vi.mock("@/services/webpushr/local-access", () => ({ allowsLocalWebpushr: mocks.local }));
vi.mock("@/services/webpushr/campaigns", () => ({
  listHostedCampaigns: mocks.list,
  getHostedCampaign: mocks.get,
  createHostedDraft: mocks.create,
  updateHostedDraft: mocks.update,
  duplicateHostedDraft: mocks.duplicate,
  deleteHostedDraft: mocks.remove,
  bulkDeleteHostedDrafts: mocks.bulkDelete,
}));

const origin = "https://fynflow.example.test";
const endpoint = `${origin}/api/workspace/webpushr/campaigns`;
const post = (body: unknown, contentType = "application/json") =>
  new NextRequest(endpoint, {
    method: "POST",
    headers: { origin, "content-type": contentType },
    body: JSON.stringify(body),
  });

const validDraft = {
  campaignName: "Promo Alert",
  notificationTitle: "Flash Sale",
  notificationMessage: "Ends tonight",
  targetUrl: "https://example.co.id/sale",
  plannedDate: "2026-12-25",
  plannedTime: "11:00",
  timezone: "Asia/Jakarta",
  audience: "all_subscribers",
};

afterEach(() => {
  vi.clearAllMocks();
});

describe("/api/workspace/webpushr/campaigns", () => {
  it("allows Viewer to read campaigns with private no-store header and blocks Viewer mutations", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "viewer-1", role: "management_viewer", status: "active" },
    });
    mocks.list.mockResolvedValue([]);

    const getRes = await GET(new NextRequest(`${endpoint}?period=2026-12&scope=scheduler`));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await getRes.json()).toMatchObject({
      period: "2026-12",
      summary: { total: 0, draft: 0, scheduled: 0, sent: 0, failed: 0 },
    });

    const postRes = await POST(post({ action: "create_draft", draft: validDraft }));
    expect(postRes.status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("allows Project Manager to create drafts and passes authenticated user ID for attribution", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    mocks.create.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      ...validDraft,
      status: "draft",
      providerCampaignId: null,
    });

    const res = await POST(post({ action: "create_draft", draft: validDraft }));
    expect(res.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(validDraft, "pm-1");
  });

  it("rejects client-supplied status manipulation and non-JSON payloads", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });

    expect((await POST(post({ action: "create_draft", draft: validDraft }, "text/plain"))).status).toBe(415);
    expect(
      (await POST(post({ action: "create_draft", draft: { ...validDraft, status: "sent" } }))).status,
    ).toBe(400);
  });

  it("surfaces 409 on revision conflicts and non-draft deletion attempts", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    mocks.remove.mockRejectedValue(
      new WebpushrError("Only draft campaigns can be deleted.", 409, "validation_error"),
    );

    const res = await POST(
      post({
        action: "delete_draft",
        id: "11111111-1111-4111-8111-111111111111",
      }),
    );
    expect(res.status).toBe(409);
  });

  it("redirects legacy /tools/push-notification-report preserving period query param", async () => {
    vi.resetModules();
    const redirectMock = vi.fn(() => {
      throw new Error("NEXT_REDIRECT");
    });
    vi.doMock("next/navigation", () => ({ redirect: redirectMock }));
    const { default: LegacyPage } = await import(
      "@/app/(dashboard)/tools/push-notification-report/page"
    );

    await expect(
      LegacyPage({ searchParams: Promise.resolve({ period: "2026-12" }) }),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith(
      "/tools/push-notification?tab=report&period=2026-12",
    );
  });
});
