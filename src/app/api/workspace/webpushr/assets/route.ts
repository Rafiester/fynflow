import { NextResponse, type NextRequest } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations, canEditTimeline } from "@/lib/auth/permissions";
import { resolveAssetAccess } from "@/services/webpushr/assets/access";
import { publicWebpushrAssetError } from "@/services/webpushr/assets/errors";
import {
  getStorageUsageSummary,
  saveOptimizedAsset,
} from "@/services/webpushr/assets/storage";
import { MAX_OPTIMIZED_WEBP_BYTES } from "@/services/webpushr/assets/validation";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function GET(request: NextRequest) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  try {
    const summary = await getStorageUsageSummary({ isLocal: access.isLocal });
    return jsonResponse({ summary });
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }
  if (!canEditTimeline(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("multipart/form-data")) {
    return jsonResponse(
      { error: "Expected multipart/form-data upload.", code: "validation_error" },
      415,
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse(
      { error: "Could not parse uploaded form data.", code: "validation_error" },
      400,
    );
  }

  const entry = formData.get("file");
  if (!(entry instanceof File)) {
    return jsonResponse(
      { error: "An optimized WebP file is required.", code: "validation_error" },
      400,
    );
  }

  if (entry.size <= 0) {
    return jsonResponse(
      { error: "The uploaded image file is empty.", code: "validation_error" },
      400,
    );
  }

  if (entry.size > MAX_OPTIMIZED_WEBP_BYTES) {
    return jsonResponse(
      {
        error: "Optimized WebP image exceeds the 2 MB upload limit.",
        code: "validation_error",
      },
      413,
    );
  }

  try {
    const bytes = new Uint8Array(await entry.arrayBuffer());
    const asset = await saveOptimizedAsset(
      {
        bytes,
        originalFilename: entry.name,
        actorUserId: access.userId,
      },
      { isLocal: access.isLocal },
    );
    return jsonResponse({ asset }, 201);
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
