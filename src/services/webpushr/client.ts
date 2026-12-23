import { z } from "zod";
import { WEBPUSHR_SEND_AT_REGEX } from "@/features/webpushr/campaigns/scheduling-model";
import type { WebpushrCredentials } from "@/features/webpushr/model";
import { WebpushrError } from "./errors";

// Official fixed Webpushr REST API v1 endpoints.
const WEBPUSHR_AUTH_URL = "https://api.webpushr.com/v1/authentication";
const WEBPUSHR_SEND_ALL_URL = "https://api.webpushr.com/v1/notification/send/all";
const WEBPUSHR_SEND_SID_URL = "https://api.webpushr.com/v1/notification/send/sid";
const REQUEST_TIMEOUT_MS = 10_000;
const SEND_REQUEST_TIMEOUT_MS = 15_000;
const MIN_REQUEST_INTERVAL_MS = 1_000;

export interface WebpushrSendAllPayload {
  name: string;
  title: string;
  message: string;
  target_url: string;
  image?: string;
  send_at: string;
}

export type WebpushrScheduleOutcome =
  | { outcome: "accepted"; providerCampaignId: string }
  | { outcome: "rejected"; errorCode: string; message: string }
  | { outcome: "unknown"; errorCode: string; message: string };

/**
 * Official `POST /v1/notification/send/all` WITHOUT `send_at` delivers immediately.
 * Supported fields used by FynFlow: name, title, message, target_url, image.
 */
export interface WebpushrSendNowPayload {
  name: string;
  title: string;
  message: string;
  target_url: string;
  image?: string;
}

/**
 * Official `POST /v1/notification/send/sid` supports title, message, target_url, sid,
 * icon, expire_push, auto_hide, send_at. It does NOT document an `image` parameter,
 * so FynFlow never sends one to this endpoint.
 */
export interface WebpushrSendSidPayload {
  title: string;
  message: string;
  target_url: string;
  sid: number;
}

export type WebpushrDeliveryOutcome =
  | { outcome: "accepted"; providerCampaignId: string | null }
  | { outcome: "rejected"; errorCode: string; message: string }
  | { outcome: "unknown"; errorCode: string; message: string };

const sendResponseSchema = z.object({
  status: z.enum(["success", "failure"]),
  description: z.string().optional(),
  type: z.string().optional(),
  ID: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
});

const authResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("success"),
    description: z.string().optional(),
  }),
  z.object({
    status: z.literal("failure"),
    type: z.string().optional(),
    description: z.string().optional(),
  }),
]);

let lastRequestAtMs = 0;

export function resetWebpushrRateLimitForTests() {
  lastRequestAtMs = 0;
}

export class WebpushrClient {
  constructor(
    private readonly credentials: WebpushrCredentials,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async verifyAuthentication(): Promise<{ verifiedAt: string }> {
    const now = Date.now();
    if (now - lastRequestAtMs < MIN_REQUEST_INTERVAL_MS) {
      throw new WebpushrError(
        "Webpushr allows one API request per second. Wait a moment and try again.",
        429,
        "rate_limited",
      );
    }
    lastRequestAtMs = now;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let res: Response;
    try {
      res = await this.fetchImpl(WEBPUSHR_AUTH_URL, {
        method: "POST",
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
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new WebpushrError(
          "Webpushr verification timed out. Try again shortly.",
          504,
          "provider_unavailable",
        );
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new WebpushrError(
          "Webpushr verification timed out. Try again shortly.",
          504,
          "provider_unavailable",
        );
      }
      throw new WebpushrError(
        "Could not reach Webpushr. Check network connectivity and try again.",
        502,
        "provider_unavailable",
      );
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 429) {
      throw new WebpushrError(
        "Webpushr rate limit reached (1 request per second). Wait and try again.",
        429,
        "rate_limited",
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new WebpushrError(
        "Invalid Webpushr REST API Key or Authentication Token.",
        422,
        "invalid_credentials",
      );
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      throw new WebpushrError(
        "Webpushr returned an unexpected response format.",
        502,
        "provider_unavailable",
      );
    }

    const parsed = authResponseSchema.safeParse(raw);
    if (!parsed.success) {
      if (!res.ok) {
        throw new WebpushrError(
          "Webpushr is temporarily unavailable. Try again shortly.",
          502,
          "provider_unavailable",
        );
      }
      throw new WebpushrError(
        "Webpushr returned an unexpected response format.",
        502,
        "provider_unavailable",
      );
    }

    if (parsed.data.status === "failure") {
      if (parsed.data.type === "authentication_failure") {
        throw new WebpushrError(
          "Invalid Webpushr REST API Key or Authentication Token.",
          422,
          "invalid_credentials",
        );
      }
      throw new WebpushrError(
        "Webpushr rejected the verification request. Check your account settings.",
        res.ok ? 422 : 502,
        "provider_unavailable",
      );
    }

    if (!res.ok) {
      throw new WebpushrError(
        "Webpushr is temporarily unavailable. Try again shortly.",
        502,
        "provider_unavailable",
      );
    }

    return { verifiedAt: new Date().toISOString() };
  }

  /**
   * Schedules a push notification to All Subscribers.
   * Strictly requires a valid future `send_at` string — never falls back to instant delivery.
   * Never retries automatically on ambiguous outcomes (timeout, network drop, 5xx, missing ID).
   */
  async sendScheduledPushToAll(
    payload: WebpushrSendAllPayload,
  ): Promise<WebpushrScheduleOutcome> {
    if (!payload.send_at || !WEBPUSHR_SEND_AT_REGEX.test(payload.send_at)) {
      return {
        outcome: "rejected",
        errorCode: "missing_send_at",
        message: "A valid scheduled delivery time (send_at) is required. Instant delivery is disabled.",
      };
    }

    const body: Record<string, string> = {
      name: payload.name,
      title: payload.title,
      message: payload.message,
      target_url: payload.target_url,
      send_at: payload.send_at,
    };
    if (payload.image) {
      body.image = payload.image;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_REQUEST_TIMEOUT_MS);

    let res: Response;
    try {
      res = await this.fetchImpl(WEBPUSHR_SEND_ALL_URL, {
        method: "POST",
        headers: {
          webpushrKey: this.credentials.apiKey,
          webpushrAuthToken: this.credentials.authToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
    } catch (error) {
      const isAbort =
        (error instanceof DOMException && error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError");
      return {
        outcome: "unknown",
        errorCode: isAbort ? "timeout" : "network_error",
        message: "Scheduling status is uncertain. Check Webpushr before submitting again.",
      };
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401 || res.status === 403) {
      return {
        outcome: "rejected",
        errorCode: "invalid_credentials",
        message: "Webpushr rejected the saved API credentials.",
      };
    }
    if (res.status === 429) {
      return {
        outcome: "rejected",
        errorCode: "rate_limited",
        message: "Webpushr rate limit reached (1 request per second). Try again shortly.",
      };
    }
    if (res.status >= 500) {
      return {
        outcome: "unknown",
        errorCode: "provider_5xx",
        message: "Scheduling status is uncertain. Check Webpushr before submitting again.",
      };
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      return {
        outcome: res.ok ? "unknown" : "rejected",
        errorCode: "malformed_response",
        message: res.ok
          ? "Scheduling status is uncertain. Check Webpushr before submitting again."
          : "Webpushr rejected the scheduling request.",
      };
    }

    const parsed = sendResponseSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        outcome: res.ok ? "unknown" : "rejected",
        errorCode: "malformed_response",
        message: res.ok
          ? "Scheduling status is uncertain. Check Webpushr before submitting again."
          : "Webpushr rejected the scheduling request.",
      };
    }

    if (parsed.data.status === "failure") {
      return {
        outcome: "rejected",
        errorCode:
          parsed.data.type === "authentication_failure"
            ? "invalid_credentials"
            : "provider_rejected",
        message:
          parsed.data.type === "authentication_failure"
            ? "Webpushr rejected the saved API credentials."
            : "Webpushr rejected the scheduling request. Review campaign fields and try again.",
      };
    }

    if (!res.ok) {
      return {
        outcome: "rejected",
        errorCode: "http_error",
        message: "Webpushr rejected the scheduling request.",
      };
    }

    if (parsed.data.ID === undefined) {
      return {
        outcome: "unknown",
        errorCode: "missing_provider_id",
        message: "Scheduling status is uncertain. Check Webpushr before submitting again.",
      };
    }

    return {
      outcome: "accepted",
      providerCampaignId: String(parsed.data.ID),
    };
  }

  /**
   * Immediate delivery to All Subscribers. Never includes `send_at`.
   * A missing provider campaign ID on a 2xx response is treated as AMBIGUOUS.
   * Never retries automatically.
   */
  async sendInstantPushToAll(payload: WebpushrSendNowPayload): Promise<WebpushrDeliveryOutcome> {
    const body: Record<string, string> = {
      name: payload.name,
      title: payload.title,
      message: payload.message,
      target_url: payload.target_url,
    };
    if (payload.image) body.image = payload.image;
    return this.submitDelivery(WEBPUSHR_SEND_ALL_URL, body, { requireProviderId: true });
  }

  /**
   * Single-subscriber test delivery. Never falls back to All Subscribers: the target
   * endpoint is fixed to `/send/sid` and the request is refused without a valid sid.
   */
  async sendPushToSubscriber(payload: WebpushrSendSidPayload): Promise<WebpushrDeliveryOutcome> {
    if (!Number.isSafeInteger(payload.sid) || payload.sid <= 0) {
      return {
        outcome: "rejected",
        errorCode: "invalid_subscriber_id",
        message: "A valid numeric Webpushr Subscriber ID is required for test delivery.",
      };
    }
    return this.submitDelivery(
      WEBPUSHR_SEND_SID_URL,
      {
        title: payload.title,
        message: payload.message,
        target_url: payload.target_url,
        sid: payload.sid,
      },
      { requireProviderId: false },
    );
  }

  private async submitDelivery(
    url: string,
    body: Record<string, string | number>,
    opts: { requireProviderId: boolean },
  ): Promise<WebpushrDeliveryOutcome> {
    const uncertain = "Delivery status is uncertain. Check Webpushr before sending again.";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_REQUEST_TIMEOUT_MS);

    let res: Response;
    let raw: unknown;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          webpushrKey: this.credentials.apiKey,
          webpushrAuthToken: this.credentials.authToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
      raw = await res.json().catch(() => null);
    } catch (error) {
      const isAbort =
        (error instanceof DOMException && error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError");
      return {
        outcome: "unknown",
        errorCode: isAbort ? "timeout" : "network_error",
        message: uncertain,
      };
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401 || res.status === 403) {
      return {
        outcome: "rejected",
        errorCode: "invalid_credentials",
        message: "Webpushr rejected the saved API credentials.",
      };
    }
    if (res.status === 429) {
      return {
        outcome: "rejected",
        errorCode: "rate_limited",
        message: "Webpushr rate limit reached (1 request per second). Try again shortly.",
      };
    }
    if (res.status >= 500) {
      return { outcome: "unknown", errorCode: "provider_5xx", message: uncertain };
    }

    const parsed = sendResponseSchema.safeParse(raw);
    if (!parsed.success || res.status === 408) {
      return { outcome: "unknown", errorCode: "malformed_response", message: uncertain };
    }

    if (parsed.data.status === "failure") {
      const authFailure = parsed.data.type === "authentication_failure";
      return {
        outcome: "rejected",
        errorCode: authFailure ? "invalid_credentials" : "provider_rejected",
        message: authFailure
          ? "Webpushr rejected the saved API credentials."
          : "Webpushr rejected the delivery request. Review the notification fields and try again.",
      };
    }

    if (!res.ok || (parsed.data.ID !== undefined &&
        (!/^[1-9]\d*$/.test(String(parsed.data.ID)) || !Number.isSafeInteger(Number(parsed.data.ID))))) {
      return { outcome: "unknown", errorCode: "unexpected_response", message: uncertain };
    }

    if (opts.requireProviderId && parsed.data.ID === undefined) {
      return { outcome: "unknown", errorCode: "missing_provider_id", message: uncertain };
    }

    return {
      outcome: "accepted",
      providerCampaignId: parsed.data.ID === undefined ? null : String(parsed.data.ID),
    };
  }
}
