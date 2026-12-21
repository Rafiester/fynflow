import { NextResponse, type NextRequest } from "next/server";
import { createPackageSchema } from "@/features/pricing/packages-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  createCustomPackage,
  listCustomPackages,
} from "@/services/pricing/packages-store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

async function resolveAccess(request: NextRequest) {
  if (allowsLocalWebpushr(request.headers)) {
    return { denied: null, isLocal: true, actorUserId: "local" };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return { denied: jsonResponse({ error: auth.error }, auth.status) };
  }
  if (auth.user.status !== "active") {
    return { denied: jsonResponse({ error: "An active account is required." }, 403) };
  }
  return { denied: null, isLocal: false, actorUserId: auth.user.id };
}

export async function GET(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  try {
    const packages = await listCustomPackages({
      isLocal: access.isLocal,
      actorUserId: access.actorUserId,
    });
    return jsonResponse({ packages });
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not load saved custom packages.",
      },
      503,
    );
  }
}

export async function POST(request: NextRequest) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = createPackageSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid package payload.",
        code: "validation_error",
      },
      400,
    );
  }

  try {
    const created = await createCustomPackage(
      {
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        items: parsed.data.items.map((item) => ({
          ...item,
          section: item.section as Parameters<typeof createCustomPackage>[0]["items"][number]["section"],
        })),
      },
      {
        isLocal: access.isLocal,
        actorUserId: access.actorUserId,
      },
    );
    return jsonResponse({ package: created }, 201);
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not save custom package.",
      },
      503,
    );
  }
}
