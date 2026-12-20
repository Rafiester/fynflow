import { NextResponse, type NextRequest } from "next/server";
import { assertLocalAssetOrHosted } from "@/services/webpushr/assets/access";
import { readPublishedAssetByToken } from "@/services/webpushr/assets/storage";
import { isValidPublicToken } from "@/services/webpushr/assets/validation";

export const runtime = "nodejs";

function notFoundResponse() {
  return new NextResponse(null, {
    status: 404,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Dedicated public HTTPS delivery endpoint for future Webpushr scheduling.
 * Only serves assets with visibility = 'published', not deleted, and not expired.
 * Never exposes internal IDs, filenames, storage keys, or filesystem paths.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ publicToken: string }> },
) {
  const { publicToken } = await context.params;
  if (!isValidPublicToken(publicToken)) {
    return notFoundResponse();
  }

  try {
    const isLocal = assertLocalAssetOrHosted();
    const result = await readPublishedAssetByToken(publicToken, { isLocal });
    if (!result) {
      return notFoundResponse();
    }

    const { bytes, record } = result;
    const etag = `"${record.checksum}"`;

    // Cap cache lifetime when asset expiration is approaching.
    let maxAge = 3600;
    if (record.expiresAt) {
      const remainingSeconds = Math.floor(
        (Date.parse(record.expiresAt) - Date.now()) / 1000,
      );
      if (remainingSeconds <= 0) {
        return notFoundResponse();
      }
      maxAge = Math.min(maxAge, remainingSeconds);
    }

    const cacheControl = `public, max-age=${maxAge}, must-revalidate`;
    if (request.headers.get("if-none-match") === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": cacheControl,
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
        "Cache-Control": cacheControl,
        ETag: etag,
      },
    });
  } catch {
    return notFoundResponse();
  }
}
