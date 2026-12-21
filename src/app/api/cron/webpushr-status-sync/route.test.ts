import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  runAuto: vi.fn(),
}));

vi.mock("@/services/webpushr/status-sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/webpushr/status-sync")>();
  return {
    ...actual,
    runAutomaticStatusSync: mocks.runAuto,
  };
});

const SECRET = "super-secret-status-sync-cron-2026";

afterEach(() => {
  vi.clearAllMocks();
  delete process.env.WEBPUSHR_STATUS_SYNC_CRON_SECRET;
  delete process.env.WEBPUSHR_STATUS_SYNC_ENABLED;
  delete process.env.WEBPUSHR_AUTO_SYNC_ENABLED;
});

describe("GET /api/cron/webpushr-status-sync", () => {
  it("fails closed when secret is missing or invalid", async () => {
    const noSecret = await GET(
      new NextRequest("https://fynflow.example.test/api/cron/webpushr-status-sync"),
    );
    expect(noSecret.status).toBe(503);

    process.env.WEBPUSHR_STATUS_SYNC_CRON_SECRET = SECRET;
    const missingAuth = await GET(
      new NextRequest("https://fynflow.example.test/api/cron/webpushr-status-sync"),
    );
    expect(missingAuth.status).toBe(401);

    const wrongAuth = await GET(
      new NextRequest("https://fynflow.example.test/api/cron/webpushr-status-sync", {
        headers: { authorization: "Bearer wrong-token" },
      }),
    );
    expect(wrongAuth.status).toBe(401);
    expect(mocks.runAuto).not.toHaveBeenCalled();
  });

  it("rejects execution unless BOTH status sync and auto sync flags are true", async () => {
    process.env.WEBPUSHR_STATUS_SYNC_CRON_SECRET = SECRET;

    const bothOff = await GET(
      new NextRequest("https://fynflow.example.test/api/cron/webpushr-status-sync", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );
    expect(bothOff.status).toBe(403);

    process.env.WEBPUSHR_STATUS_SYNC_ENABLED = "true";
    const autoOff = await GET(
      new NextRequest("https://fynflow.example.test/api/cron/webpushr-status-sync", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );
    expect(autoOff.status).toBe(403);
    expect(mocks.runAuto).not.toHaveBeenCalled();
  });

  it("runs bounded automatic sync with safe summary when authorized and enabled", async () => {
    process.env.WEBPUSHR_STATUS_SYNC_CRON_SECRET = SECRET;
    process.env.WEBPUSHR_STATUS_SYNC_ENABLED = "true";
    process.env.WEBPUSHR_AUTO_SYNC_ENABLED = "true";
    mocks.runAuto.mockResolvedValue({
      status: "succeeded",
      eligibleCount: 5,
      processedCount: 5,
      syncedCount: 5,
      failedCount: 0,
      skippedCount: 0,
      remainingCount: 0,
      manualReviewCount: 0,
      transitionedToSentCount: 2,
      stoppedReason: "completed",
    });

    const res = await GET(
      new NextRequest("https://fynflow.example.test/api/cron/webpushr-status-sync", {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = (await res.json()) as { status: string; syncedCount: number };
    expect(body.status).toBe("succeeded");
    expect(body.syncedCount).toBe(5);
  });
});
