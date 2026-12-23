export type WebpushrAssetErrorCode =
  | "configuration_required"
  | "validation_error"
  | "quota_exceeded"
  | "not_found"
  | "conflict"
  | "forbidden"
  | "checksum_mismatch"
  | "key_collision"
  | "storage_error";

export class WebpushrAssetError extends Error {
  readonly status: number;
  readonly code: WebpushrAssetErrorCode;

  constructor(
    message: string,
    status = 500,
    code: WebpushrAssetErrorCode = "storage_error",
  ) {
    super(message);
    this.name = "WebpushrAssetError";
    this.status = status;
    this.code = code;
  }
}

export function publicWebpushrAssetError(error: unknown): {
  message: string;
  status: number;
  code: WebpushrAssetErrorCode;
} {
  if (error instanceof WebpushrAssetError) {
    return {
      message: error.message,
      status: error.status,
      code: error.code,
    };
  }
  return {
    message: "Could not complete the campaign image request.",
    status: 500,
    code: "storage_error",
  };
}
