import { NextResponse, type NextRequest } from "next/server";
import { MAX_FILE_BYTES } from "@/features/excel/ooxml-package";
import { diffPricingCatalog } from "@/features/pricing/model";
import { parseWebsitePackageWorkbook } from "@/features/pricing/parse-website-package";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { canEditMasterData } from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  loadMasterPricingCatalog,
  replaceMasterPricingCatalog,
} from "@/services/pricing/store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_MULTIPART_BYTES = MAX_FILE_BYTES + 256 * 1024;

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function POST(request: NextRequest) {
  const isLocal = allowsLocalWebpushr(request.headers);
  let actorUserId: string | null = null;

  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
    if (!canEditMasterData(auth.user.role)) {
      return jsonResponse(
        { error: "Only Administrators can import Master Pricing." },
        403,
      );
    }
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
    actorUserId = auth.user.id;
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_MULTIPART_BYTES) {
    return jsonResponse({ error: "Workbook exceeds the 8 MiB limit." }, 413);
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return jsonResponse({ error: "Expected a multipart form upload." }, 400);
  }

  const file = formData.get("file");
  const mode = String(formData.get("mode") ?? "preview");
  if (mode !== "preview" && mode !== "commit") {
    return jsonResponse({ error: "Invalid import mode." }, 400);
  }
  if (!(file instanceof File)) {
    return jsonResponse({ error: "Choose an .xlsx workbook file." }, 400);
  }
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return jsonResponse({ error: "Only .xlsx files are supported." }, 400);
  }
  if (file.size === 0 || file.size > MAX_FILE_BYTES) {
    return jsonResponse({ error: "Workbook must be between 1 byte and 8 MiB." }, 400);
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = await parseWebsitePackageWorkbook(buffer);
    const current = await loadMasterPricingCatalog({ isLocal });
    const diff = diffPricingCatalog(current.items, parsed.items, parsed.invalid);

    if (mode === "preview") {
      return jsonResponse({
        mode: "preview",
        fileName: file.name,
        sheetName: parsed.sheetName,
        foundSections: parsed.foundSections,
        missingSections: parsed.missingSections,
        totalValid: parsed.items.length,
        diff,
      });
    }

    if (parsed.items.length === 0) {
      return jsonResponse(
        {
          error:
            "Import aborted: no valid pricing items were found in sheet Website Package.",
        },
        400,
      );
    }

    const result = await replaceMasterPricingCatalog(
      {
        fileName: file.name,
        sheetName: parsed.sheetName,
        addedCount: diff.added.length,
        updatedCount: diff.updated.length,
        removedCount: diff.removed.length,
        invalidCount: diff.invalid.length,
        items: parsed.items,
      },
      { isLocal, actorUserId },
    );

    return jsonResponse({
      mode: "commit",
      batch: result.batch,
      totalItems: result.totalItems,
      countsBySection: parsed.countsBySection,
      invalidCount: diff.invalid.length,
    });
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not process the uploaded Excel workbook.",
      },
      400,
    );
  }
}
