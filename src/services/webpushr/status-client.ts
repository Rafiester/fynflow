import {
  isValidProviderCampaignId,
  mapProviderCampaignStatus,
  parseProviderMetricValue,
  type NormalizedProviderStatus,
  type StatusSyncErrorCode,
} from "@/features/webpushr/campaigns/status-sync-model";
import type { WebpushrCredentials } from "@/features/webpushr/model";

// Official Webpushr REST API v1 campaign status endpoint.
const WEBPUSHR_STATUS_BASE_URL = "https://api.webpushr.com/v1/notification/status/id";
const STATUS_REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRY_AFTER_MS = 5_000;
const DEFAULT_TRANSIENT_BACKOFF_MS = 1_100;

export interface ParsedWebpushrStatusMetrics {
  providerCampaignId: string;
  providerStatus: string;
  normalizedProviderStatus: NormalizedProviderStatus;
  totalAttempts: number | null;
  successfullySent: number | null;
  failedToSend: number | null;
  delivered: number | null;
  clicked: number | null;
  closed: number | null;
}

export type WebpushrStatusFetchOutcome =
  | { ok: true; data: ParsedWebpushrStatusMetrics }
  | {
      ok: false;
      errorCode: StatusSyncErrorCode;
      message: string;
      retryable: boolean;
      retryAfterMs?: number;
    };

export interface WebpushrStatusClientOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  maxRetries?: number;
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, seconds * 1000);
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta >= 0) return Math.min(MAX_RETRY_AFTER_MS, delta);
  }
  return undefined;
}

function isTransientError(errorCode: StatusSyncErrorCode): boolean {
  return (
    errorCode === "rate_limited" ||
    errorCode === "timeout" ||
    errorCode === "provider_unavailable"
  );
}

/**
 * Strictly parses the official Webpushr status API payload:
 *   GET https://api.webpushr.com/v1/notification/status/id/{campaignId}
 *
 * Defensively rejects:
 * - Documented typo error shapes (`camapign_id`, `camapign_status`)
 * - Failure envelopes (`status: "failure"`)
 * - Missing or mismatched `campaign_id`
 * - Invalid non-empty metric values
 * - Missing metrics stay `null` (never coerced to `0`)
 */
export function parseWebpushrStatusPayload(
  raw: unknown,
  requestedCampaignId: string,
): WebpushrStatusFetchOutcome {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      errorCode: "invalid_response",
      message: "Webpushr returned an unexpected status response format.",
      retryable: false,
    };
  }

  const obj = raw as Record<string, unknown>;

  // Guard against documented Webpushr typo error payload (`camapign_id`, `camapign_status`).
  if ("camapign_id" in obj || "camapign_status" in obj) {
    return {
      ok: false,
      errorCode: "invalid_campaign_id",
      message: "Webpushr rejected or could not find this campaign ID.",
      retryable: false,
    };
  }

  if (obj.status === "failure") {
    const isAuth = obj.type === "authentication_failure";
    return {
      ok: false,
      errorCode: isAuth ? "auth_failed" : "invalid_response",
      message: isAuth
        ? "Webpushr rejected the saved API credentials."
        : "Webpushr could not return status for this campaign.",
      retryable: false,
    };
  }

  const rawId = obj.campaign_id;
  if (rawId === undefined || rawId === null || String(rawId).trim() === "") {
    return {
      ok: false,
      errorCode: "invalid_response",
      message: "Webpushr response is missing campaign_id.",
      retryable: false,
    };
  }

  const responseCampaignId = String(rawId).trim();
  if (responseCampaignId !== requestedCampaignId.trim()) {
    return {
      ok: false,
      errorCode: "campaign_id_mismatch",
      message: "Webpushr returned status for a different campaign ID.",
      retryable: false,
    };
  }

  const rawStatus = obj.campaign_status;
  if (typeof rawStatus !== "string" || rawStatus.trim() === "") {
    return {
      ok: false,
      errorCode: "invalid_response",
      message: "Webpushr response is missing campaign_status.",
      retryable: false,
    };
  }

  const providerStatus = rawStatus.trim().slice(0, 64);
  const countObj =
    obj.count && typeof obj.count === "object" && !Array.isArray(obj.count)
      ? (obj.count as Record<string, unknown>)
      : {};

  const totalAttempts = parseProviderMetricValue(countObj.total_attempts);
  const successfullySent = parseProviderMetricValue(countObj.successfully_sent);
  const failedToSend = parseProviderMetricValue(countObj.failed_to_send);
  const delivered = parseProviderMetricValue(countObj.delivered);
  const clicked = parseProviderMetricValue(countObj.clicked);
  const closed = parseProviderMetricValue(countObj.closed);

  if (
    totalAttempts === "invalid" ||
    successfullySent === "invalid" ||
    failedToSend === "invalid" ||
    delivered === "invalid" ||
    clicked === "invalid" ||
    closed === "invalid"
  ) {
    return {
      ok: false,
      errorCode: "invalid_response",
      message: "Webpushr returned invalid delivery metric values.",
      retryable: false,
    };
  }

  return {
    ok: true,
    data: {
      providerCampaignId: responseCampaignId,
      providerStatus,
      normalizedProviderStatus: mapProviderCampaignStatus(providerStatus),
      totalAttempts,
      successfullySent,
      failedToSend,
      delivered,
      clicked,
      closed,
    },
  };
}

/**
 * Reusable read-only Webpushr campaign status API client.
 * Never logs credentials, never persists raw provider responses,
 * and supports bounded retry only for transient read failures.
 */
export class WebpushrStatusClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(
    private readonly credentials: WebpushrCredentials,
    opts: WebpushrStatusClientOptions = {},
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.timeoutMs = opts.timeoutMs ?? STATUS_REQUEST_TIMEOUT_MS;
    this.maxRetries = Math.min(2, Math.max(0, opts.maxRetries ?? 1));
  }

  async fetchCampaignStatus(
    providerCampaignId: string,
  ): Promise<WebpushrStatusFetchOutcome> {
    if (!isValidProviderCampaignId(providerCampaignId)) {
      return {
        ok: false,
        errorCode: "invalid_campaign_id",
        message: "Provider campaign ID is invalid or refers to a simulation.",
        retryable: false,
      };
    }

    const cleanId = providerCampaignId.trim();
    const url = `${WEBPUSHR_STATUS_BASE_URL}/${encodeURIComponent(cleanId)}`;
    let lastOutcome: WebpushrStatusFetchOutcome = {
      ok: false,
      errorCode: "provider_unavailable",
      message: "Webpushr status endpoint is temporarily unavailable.",
      retryable: true,
    };

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const outcome = await this.performSingleRead(url, cleanId);
      if (outcome.ok) return outcome;
      lastOutcome = outcome;

      const canRetry =
        attempt < this.maxRetries &&
        outcome.retryable &&
        isTransientError(outcome.errorCode);
      if (!canRetry) return outcome;

      const waitMs = Math.min(
        MAX_RETRY_AFTER_MS,
        outcome.retryAfterMs ?? DEFAULT_TRANSIENT_BACKOFF_MS,
      );
      await this.sleep(waitMs);
    }

    return lastOutcome;
  }

  private async performSingleRead(
    url: string,
    requestedCampaignId: string,
  ): Promise<WebpushrStatusFetchOutcome> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          webpushrKey: this.credentials.apiKey,
          webpushrAuthToken: this.credentials.authToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
    } catch (error) {
      const isAbort =
        (error instanceof DOMException && error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError");
      return {
        ok: false,
        errorCode: isAbort ? "timeout" : "provider_unavailable",
        message: isAbort
          ? "Webpushr status request timed out."
          : "Could not reach Webpushr status endpoint.",
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        errorCode: "auth_failed",
        message: "Webpushr rejected the saved API credentials.",
        retryable: false,
      };
    }

    if (res.status === 404) {
      return {
        ok: false,
        errorCode: "invalid_campaign_id",
        message: "Webpushr could not find this campaign ID.",
        retryable: false,
      };
    }

    if (res.status === 429) {
      return {
        ok: false,
        errorCode: "rate_limited",
        message: "Webpushr rate limit reached (1 request per second).",
        retryable: true,
        retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")),
      };
    }

    if (res.status >= 500) {
      return {
        ok: false,
        errorCode: "provider_unavailable",
        message: "Webpushr status endpoint is temporarily unavailable.",
        retryable: true,
        retryAfterMs: parseRetryAfterMs(res.headers.get("retry-after")),
      };
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      return {
        ok: false,
        errorCode: "invalid_response",
        message: "Webpushr returned a malformed status response.",
        retryable: false,
      };
    }

    if (!res.ok) {
      // Inspect typo error payload defensively for cleaner error code.
      const parsedErr = parseWebpushrStatusPayload(raw, requestedCampaignId);
      if (!parsedErr.ok && parsedErr.errorCode !== "invalid_response") {
        return parsedErr;
      }
      return {
        ok: false,
        errorCode: "invalid_response",
        message: "Webpushr rejected the campaign status request.",
        retryable: false,
      };
    }

    return parseWebpushrStatusPayload(raw, requestedCampaignId);
  }
}
