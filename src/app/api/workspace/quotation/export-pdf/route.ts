import { NextResponse, type NextRequest } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { allowsLocalObjectStorage } from "@/services/object-storage/local-access";
import { exportQuotationToPdf } from "@/features/quotation/export-quotation-pdf";
import { inspectQuotationPdfCharacters } from "@/features/quotation/pagination";
import {
  buildQuotationPdfFilename,
  quotationDocumentSchema,
} from "@/features/quotation/model";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const isLocal = allowsLocalObjectStorage(request.headers);

  if (!isLocal) {
    const auth = await requireActiveUser();
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error },
        { status: auth.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (auth.user.status !== "active") {
      return NextResponse.json(
        { error: "An active account is required." },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected." },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = quotationDocumentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid quotation payload." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  try {
    const buffer = await exportQuotationToPdf(parsed.data);
    const filename = buildQuotationPdfFilename(parsed.data);
    const charReport = inspectQuotationPdfCharacters(parsed.data);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        ...(charReport.count > 0
          ? {
              "X-Quotation-Pdf-Substituted-Chars": String(charReport.count),
              "X-Quotation-Pdf-Substituted-Fields": charReport.fields
                .map((f) => f.replace(/[^A-Za-z0-9 _-]/g, ""))
                .join(", ")
                .slice(0, 200),
            }
          : {}),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Could not generate the quotation PDF file." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
