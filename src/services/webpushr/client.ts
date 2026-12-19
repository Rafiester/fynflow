import { z } from "zod";
import type { WebpushrCredentials } from "@/features/webpushr/model";
import { WebpushrError } from "./errors";

// Official fixed Webpushr authentication endpoint (no send endpoints in Phase 1).
const WEBPUSHR_AUTH_URL = "https://api.webpushr.com/v1/authentication";
const REQUEST_TIMEOUT_MS = 10_000;
const MIN_REQUEST_INTERVAL_MS = 1_000;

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
}
