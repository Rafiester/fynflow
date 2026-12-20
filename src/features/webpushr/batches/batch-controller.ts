import type { BatchDetailResponse, BatchStatus } from "./batch-model";

export interface ProcessStepPayload extends BatchDetailResponse {
  processedCount?: number;
  stoppedReason?: string;
}

export interface BatchContinuationOptions {
  batchId: string;
  signal: AbortSignal;
  processStep: (batchId: string, signal: AbortSignal) => Promise<ProcessStepPayload>;
  fetchStatus: (batchId: string, signal: AbortSignal) => Promise<BatchDetailResponse>;
  onUpdate: (detail: BatchDetailResponse) => void;
  onError?: (message: string) => void;
  maxConsecutiveNoProgress?: number;
  maxSteps?: number;
}

export function isActiveBatchStatus(status: BatchStatus): boolean {
  return status === "queued" || status === "running";
}

export function isTerminalBatchStatus(status: BatchStatus): boolean {
  return (
    status === "completed" ||
    status === "partial" ||
    status === "failed" ||
    status === "cancelled"
  );
}

/**
 * Sequential client continuation controller for `bounded_serverless_resume`.
 * Guarantees:
 * - Zero overlapping process calls (strict sequential `await`)
 * - No infinite loops if `processedCount === 0` repeats
 * - Timeout/network error ALWAYS fetches latest server status first (never blindly retries submit)
 */
export async function runBatchContinuationLoop(
  opts: BatchContinuationOptions,
): Promise<{ stoppedReason: "completed" | "paused" | "aborted" | "no_progress" | "error" | "max_steps" }> {
  const maxNoProgress = opts.maxConsecutiveNoProgress ?? 2;
  const maxSteps = opts.maxSteps ?? 50;
  let noProgressCount = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    if (opts.signal.aborted) {
      return { stoppedReason: "aborted" };
    }

    let res: ProcessStepPayload;
    try {
      res = await opts.processStep(opts.batchId, opts.signal);
    } catch (err) {
      if (opts.signal.aborted) return { stoppedReason: "aborted" };
      // CRITICAL: fetch persisted status first after a timeout/network drop.
      try {
        const latest = await opts.fetchStatus(opts.batchId, opts.signal);
        opts.onUpdate(latest);
        if (isTerminalBatchStatus(latest.batch.status)) {
          return { stoppedReason: "completed" };
        }
        if (latest.batch.status === "paused") {
          return { stoppedReason: "paused" };
        }
      } catch {
        // Surface safe error and stop loop; never blindly re-submit.
      }
      opts.onError?.(
        err instanceof Error
          ? err.message
          : "Processing interrupted. Refresh batch status before resuming.",
      );
      return { stoppedReason: "error" };
    }

    opts.onUpdate(res);

    if (isTerminalBatchStatus(res.batch.status)) {
      return { stoppedReason: "completed" };
    }
    if (res.batch.status === "paused" || res.stoppedReason === "paused" || res.stoppedReason === "systemic_error") {
      return { stoppedReason: "paused" };
    }
    if (!res.hasMore) {
      return { stoppedReason: "completed" };
    }

    if ((res.processedCount ?? 0) === 0) {
      noProgressCount += 1;
      if (noProgressCount >= maxNoProgress) {
        return { stoppedReason: "no_progress" };
      }
    } else {
      noProgressCount = 0;
    }
  }

  return { stoppedReason: "max_steps" };
}
