import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as campaignsPost } from "./route";
import { POST as importPost } from "./import/route";
import { WebpushrError } from "@/services/webpushr/errors";
import { computeCampaignContentFingerprint } from "@/services/webpushr/content-fingerprint";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  local: vi.fn(),
  dataDir: vi.fn(),
  confirmReview: vi.fn(),
  confirmImage: vi.fn(),
  loadConnection: vi.fn(),
  attachImages: vi.fn(),
}));

vi.mock("@/services/local/data-directory", () => ({
  dataDirectory: mocks.dataDir,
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
  resolveOperationalWebpushrConnection: mocks.loadConnection,
}));
vi.mock("@/services/webpushr/campaigns", () => ({
  listHostedCampaigns: vi.fn(),
  getHostedCampaign: vi.fn(async (id: string) => ({
    id,
    connectionId: "33333333-3333-4333-8333-333333333333",
  })),
  createHostedDraft: vi.fn(),
  updateHostedDraft: vi.fn(),
  duplicateHostedDraft: vi.fn(),
  deleteHostedDraft: vi.fn(),
  bulkDeleteHostedDrafts: vi.fn(),
  bulkUpdateHostedDrafts: vi.fn(),
  attachHostedDraftImages: mocks.attachImages,
  confirmHostedCampaignReview: mocks.confirmReview,
  confirmHostedCampaignImage: mocks.confirmImage,
}));

const origin = "https://fynflow.example.test";
const postCampaigns = (body: unknown) =>
  new NextRequest(`${origin}/api/workspace/webpushr/campaigns`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const postImport = (body: unknown) =>
  new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/campaigns/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

let tempDataDir: string | null = null;
const origDataDir = process.env.WORKSPACE_DATA_DIR;

afterEach(async () => {
  vi.clearAllMocks();
  if (origDataDir === undefined) delete process.env.WORKSPACE_DATA_DIR;
  else process.env.WORKSPACE_DATA_DIR = origDataDir;
  if (tempDataDir) {
    await rm(tempDataDir, { recursive: true, force: true });
    tempDataDir = null;
  }
});

describe("Phase 6.1 remaining HTTP integration coverage", () => {
  it("handles confirm_review and confirm_image HTTP actions and blocks unauthorized viewer", async () => {
    mocks.local.mockReturnValue(false);
    mocks.loadConnection.mockResolvedValue({
      connected: true,
      connectionFingerprint: "conn-fp-1",
    });

    // Viewer denied (403)
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "v-1", role: "management_viewer", status: "active" },
    });
    const viewerRes = await campaignsPost(
      postCampaigns({
        action: "confirm_review",
        id: "11111111-1111-4111-8111-111111111111",
        revision: "22222222-2222-4222-8222-222222222222",
        confirmed: true,
      }),
    );
    expect(viewerRes.status).toBe(403);
    expect(mocks.confirmReview).not.toHaveBeenCalled();

    // Unauthenticated denied (401)
    mocks.auth.mockResolvedValueOnce({
      ok: false,
      error: "Authentication required.",
      status: 401,
    });
    const unauthRes = await campaignsPost(
      postCampaigns({
        action: "confirm_image",
        id: "11111111-1111-4111-8111-111111111111",
        revision: "22222222-2222-4222-8222-222222222222",
        resolution: "confirm_current",
      }),
    );
    expect(unauthRes.status).toBe(401);

    // PM allowed confirm_review with server connectionFingerprint
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    mocks.confirmReview.mockResolvedValueOnce({
      id: "11111111-1111-4111-8111-111111111111",
      reviewStatus: "confirmed",
    });
    const pmRes = await campaignsPost(
      postCampaigns({
        action: "confirm_review",
        id: "11111111-1111-4111-8111-111111111111",
        revision: "22222222-2222-4222-8222-222222222222",
        confirmed: true,
        reason: "Reviewed copy",
      }),
    );
    expect(pmRes.status).toBe(200);
    expect(mocks.confirmReview).toHaveBeenCalledWith({
      id: "11111111-1111-4111-8111-111111111111",
      expectedRevision: "22222222-2222-4222-8222-222222222222",
      actorUserId: "pm-1",
      connectionFingerprint: "conn-fp-1",
      reason: "Reviewed copy",
      confirmImage: undefined,
    });

    // Pending / rejected surfaces 400
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "pm-1", role: "project_manager", status: "active" },
    });
    mocks.confirmReview.mockRejectedValueOnce(
      new WebpushrError(
        "Campaigns with rejected source approval cannot be cleared by generic review.",
        400,
        "validation_error",
      ),
    );
    const rejRes = await campaignsPost(
      postCampaigns({
        action: "confirm_review",
        id: "11111111-1111-4111-8111-111111111111",
        revision: "22222222-2222-4222-8222-222222222222",
        confirmed: true,
      }),
    );
    expect(rejRes.status).toBe(400);

    // confirm_image allowed
    mocks.auth.mockResolvedValueOnce({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    mocks.confirmImage.mockResolvedValueOnce({
      id: "11111111-1111-4111-8111-111111111111",
      imageReviewStatus: "confirmed",
    });
    const imgRes = await campaignsPost(
      postCampaigns({
        action: "confirm_image",
        id: "11111111-1111-4111-8111-111111111111",
        revision: "22222222-2222-4222-8222-222222222222",
        resolution: "confirm_current",
      }),
    );
    expect(imgRes.status).toBe(200);
  });

  it("rejects forged approval metadata on draft update payloads", async () => {
    mocks.local.mockReturnValue(false);
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: "admin-1", role: "administrator", status: "active" },
    });
    const res = await campaignsPost(
      postCampaigns({
        action: "update_draft",
        id: "11111111-1111-4111-8111-111111111111",
        revision: "22222222-2222-4222-8222-222222222222",
        draft: {
          campaignName: "Attempt",
          notificationTitle: "T",
          notificationMessage: "M",
          targetUrl: "https://example.com",
          plannedDate: "2027-01-20",
          plannedTime: "11:00",
          timezone: "Asia/Jakarta",
          audience: "all_subscribers",
          reviewedContentFingerprint: "forged-fp",
        },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("detects pre-save modifications via originalContent on import and preserves intact baseline", async () => {
    tempDataDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-p61-import-"));
    mocks.dataDir.mockReturnValue(tempDataDir);
    mocks.local.mockReturnValue(true);

    const res = await importPost(
      postImport({
        batchId: "99999999-9999-4999-8999-999999999999",
        sourceType: "excel",
        sourceFilename: "plan.xlsx",
        sourceWorksheet: "Push Notification",
        rows: [
          {
            rowKey: "r1",
            sourceRowNumber: 9,
            campaignName: "Intact Campaign",
            notificationTitle: "Original Title",
            notificationMessage: "Original Body",
            targetUrl: "https://example.com/1",
            plannedDate: "2027-01-20",
            plannedTime: "11:00",
            timezone: "Asia/Jakarta",
            approvalStatus: "approved",
            approvalRaw: "Approved",
            remarks: null,
            imageReference: { raw: null, type: "missing", label: null, url: null, filename: null },
            imageMatchStatus: "no_image",
            originalContent: {
              notificationTitle: "Original Title",
              notificationMessage: "Original Body",
              targetUrl: "https://example.com/1",
              hadImageReference: false,
            },
          },
          {
            rowKey: "r2",
            sourceRowNumber: 10,
            campaignName: "Edited Before Save",
            notificationTitle: "Modified Title Before Save",
            notificationMessage: "Original Body 2",
            targetUrl: "https://example.com/2",
            plannedDate: "2027-01-21",
            plannedTime: "11:00",
            timezone: "Asia/Jakarta",
            approvalStatus: "approved",
            approvalRaw: "Approved",
            remarks: null,
            imageReference: { raw: null, type: "missing", label: null, url: null, filename: null },
            imageMatchStatus: "no_image",
            originalContent: {
              notificationTitle: "Original Title 2",
              notificationMessage: "Original Body 2",
              targetUrl: "https://example.com/2",
              hadImageReference: false,
            },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { importedCount: number; items: { campaignId: string }[] };
    expect(body.importedCount).toBe(2);

    const { readFile } = await import("node:fs/promises");
    const saved = JSON.parse(
      await readFile(path.join(tempDataDir, "webpushr-campaigns", "v1", "campaigns.json"), "utf8"),
    ) as {
      campaignName: string;
      reviewStatus: string;
      sourceApprovedFingerprint: string;
      originalTitle: string;
    }[];

    const intact = saved.find((s) => s.campaignName === "Intact Campaign")!;
    const edited = saved.find((s) => s.campaignName === "Edited Before Save")!;
    expect(intact.reviewStatus).toBe("approved");
    expect(intact.sourceApprovedFingerprint).toBe(
      computeCampaignContentFingerprint({
        notificationTitle: "Original Title",
        notificationMessage: "Original Body",
        targetUrl: "https://example.com/1",
        imageAssetId: null,
        audience: "all_subscribers",
        connectionFingerprint: null,
      }),
    );
    expect(edited.reviewStatus).toBe("needs_review");
    expect(edited.originalTitle).toBe("Original Title 2");
  });
});
