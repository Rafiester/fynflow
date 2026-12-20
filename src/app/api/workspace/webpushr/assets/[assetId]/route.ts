import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { resolveAssetAccess } from "@/services/webpushr/assets/access";
import { publicWebpushrAssetError } from "@/services/webpushr/assets/errors";
import {
  getAssetMetadata,
  readPrivateAsset,
  removeUnreferencedAsset,
} from "@/services/webpushr/assets/storage";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ assetId: string }> },
) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }

  const { assetId } = await context.params;
  if (!uuidSchema.safeParse(assetId).success) {
    return jsonResponse({ error: "Invalid asset ID." }, 400);
  }

  try {
    if (request.nextUrl.searchParams.get("meta") === "1") {
      const asset = await getAssetMetadata(assetId, { isLocal: access.isLocal });
      if (!asset) {
        return jsonResponse({ error: "Campaign image not found." }, 404);
      }
      return jsonResponse({ asset });
    }

    const { bytes, record } = await readPrivateAsset(assetId, {
      isLocal: access.isLocal,
    });
    const etag = `"${record.checksum}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(bytes.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
        ETag: etag,
      },
    });
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ assetId: string }> },
) {
  const access = await resolveAssetAccess(request);
  if (access.denied) {
    return jsonResponse({ error: access.denied.error }, access.denied.status);
  }
  if (!canConfigureIntegrations(access.role)) {
    return jsonResponse({ error: "Insufficient permissions." }, 403);
  }

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  const { assetId } = await context.params;
  if (!uuidSchema.safeParse(assetId).success) {
    return jsonResponse({ error: "Invalid asset ID." }, 400);
  }

  try {
    const result = await removeUnreferencedAsset(assetId, {
      isLocal: access.isLocal,
    });
    return jsonResponse({ deleted: result.deleted });
  } catch (error) {
    const safe = publicWebpushrAssetError(error);
    return jsonResponse({ error: safe.message, code: safe.code }, safe.status);
  }
}
