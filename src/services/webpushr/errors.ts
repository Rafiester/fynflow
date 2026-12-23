export type WebpushrErrorCode =
  | "invalid_credentials"
  | "rate_limited"
  | "provider_unavailable"
  | "configuration_required"
  | "validation_error"
  | "not_found"
  | "conflict"
  | "storage_error";

export class WebpushrError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: WebpushrErrorCode = "provider_unavailable",
  ) {
    super(message);
    this.name = "WebpushrError";
  }
}

export function publicWebpushrError(error: unknown): { message: string; status: number; code: WebpushrErrorCode } {
  if (error instanceof WebpushrError) {
    return { message: error.message, status: error.status, code: error.code };
  }
  return {
    message: "Could not complete the Webpushr request. Try again.",
    status: 500,
    code: "provider_unavailable",
  };
}
