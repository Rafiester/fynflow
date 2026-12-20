import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { estimateBatchDurationMs, type BatchDetailResponse } from "./batch-model";
import {
  isActiveBatchStatus,
  isTerminalBatchStatus,
  runBatchContinuationLoop,
} from "./batch-controller";

function makeDetail(
  status: BatchDetailResponse["batch"]["status"],
  hasMore: boolean,
  processedCount = 1,
  stoppedReason?: string,
) {
  return {
    batch: {
      id: "batch-1",
      workspaceId: "default",
      operationId: "op-1",
      createdBy: "pm-1",
      confirmedBy: "pm-1",
      connectionFingerprint: "fp-1",
      status,
      pauseReason: null,
      totalCount: 3,
      eligibleCount: 3,
      scheduledCount: status === "completed" ? 3 : 1,
      failedCount: 0,
      blockedCount: 0,
      unknownCount: 0,
      cancelledCount: 0,
      createdAt: "2027-01-15T03:00:00.000Z",
      confirmedAt: "2027-01-15T03:00:01.000Z",
      startedAt: "2027-01-15T03:00:02.000Z",
      finishedAt: status === "completed" ? "2027-01-15T03:00:06.000Z" : null,
      updatedAt: "2027-01-15T03:00:03.000Z",
      revision: "rev-1",
    },
    items: [],
    hasMore,
    executionModel: "bounded_serverless_resume" as const,
    processedCount,
    stoppedReason,
  };
}

describe("Phase 6.3 batch continuation controller & helpers", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("External network requests are forbidden in offline tests.");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("continues sequentially without overlap until terminal state", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const processStep = vi
      .fn()
      .mockImplementationOnce(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Promise.resolve();
        inFlight -= 1;
        return makeDetail("running", true, 1);
      })
      .mockImplementationOnce(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Promise.resolve();
        inFlight -= 1;
        return makeDetail("completed", false, 2);
      });

    const updates: string[] = [];
    const controller = new AbortController();
    const res = await runBatchContinuationLoop({
      batchId: "batch-1",
      signal: controller.signal,
      processStep,
      fetchStatus: vi.fn(),
      onUpdate: (d) => updates.push(d.batch.status),
    });

    expect(res.stoppedReason).toBe("completed");
    expect(maxInFlight).toBe(1);
    expect(processStep).toHaveBeenCalledTimes(2);
    expect(updates).toEqual(["running", "completed"]);
    expect(isActiveBatchStatus("running")).toBe(true);
    expect(isTerminalBatchStatus("completed")).toBe(true);
  });

  it("stops cleanly on pause and avoids infinite loops when no progress occurs", async () => {
    const controller = new AbortController();
    const pausedRes = await runBatchContinuationLoop({
      batchId: "batch-1",
      signal: controller.signal,
      processStep: vi.fn(async () => makeDetail("paused", true, 0, "paused")),
      fetchStatus: vi.fn(),
      onUpdate: vi.fn(),
    });
    expect(pausedRes.stoppedReason).toBe("paused");

    const spinStep = vi.fn(async () => makeDetail("running", true, 0));
    const noProgressRes = await runBatchContinuationLoop({
      batchId: "batch-1",
      signal: controller.signal,
      processStep: spinStep,
      fetchStatus: vi.fn(),
      onUpdate: vi.fn(),
      maxConsecutiveNoProgress: 2,
    });
    expect(noProgressRes.stoppedReason).toBe("no_progress");
    expect(spinStep).toHaveBeenCalledTimes(2);
  });

  it("fetches persisted status first on timeout/network failure instead of blindly retrying", async () => {
    const fetchStatus = vi.fn(async () => makeDetail("paused", true, 0));
    const onError = vi.fn();
    const processStep = vi.fn(async () => {
      throw new Error("Request timed out");
    });

    const res = await runBatchContinuationLoop({
      batchId: "batch-1",
      signal: new AbortController().signal,
      processStep,
      fetchStatus,
      onUpdate: vi.fn(),
      onError,
    });

    expect(processStep).toHaveBeenCalledTimes(1);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(res.stoppedReason).toBe("paused");
    expect(onError).not.toHaveBeenCalled();
  });

  it("computes conservative duration estimates from rate-limit spacing", () => {
    expect(estimateBatchDurationMs(0)).toBe(0);
    expect(estimateBatchDurationMs(1)).toBe(400);
    expect(estimateBatchDurationMs(16)).toBe(16 * 400 + 15 * 1100);
  });
});
