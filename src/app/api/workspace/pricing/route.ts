import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUser } from "@/lib/supabase/server";
import { loadMasterPricingCatalog } from "@/services/pricing/store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function GET(request: NextRequest) {
  const isLocal = allowsLocalWebpushr(request.headers);
  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  }

  try {
    const catalog = await loadMasterPricingCatalog({ isLocal });
    return jsonResponse(catalog);
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not load Master Pricing catalog.",
      },
      503,
    );
  }
}
