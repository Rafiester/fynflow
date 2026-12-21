import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { packageMutationSchema } from "@/features/pricing/packages-model";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import {
  deleteCustomPackage,
  duplicateCustomPackage,
  getCustomPackageById,
  renameCustomPackage,
  updateCustomPackage,
} from "@/services/pricing/packages-store";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid();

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

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ packageId: string }> },
) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  const { packageId } = await context.params;
  if (!uuidSchema.safeParse(packageId).success) {
    return jsonResponse({ error: "Invalid package ID." }, 400);
  }

  try {
    const pkg = await getCustomPackageById(packageId, {
      isLocal: access.isLocal,
      actorUserId: access.actorUserId,
    });
    if (!pkg) return jsonResponse({ error: "Package not found." }, 404);
    return jsonResponse({ package: pkg });
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error ? error.message : "Could not load custom package.",
      },
      503,
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ packageId: string }> },
) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  const { packageId } = await context.params;
  if (!uuidSchema.safeParse(packageId).success) {
    return jsonResponse({ error: "Invalid package ID." }, 400);
  }

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return jsonResponse({ error: "Expected a JSON request." }, 415);
  }

  const parsed = packageMutationSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return jsonResponse(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid package update payload.",
        code: "validation_error",
      },
      400,
    );
  }

  const opts = { isLocal: access.isLocal, actorUserId: access.actorUserId };

  try {
    const command = parsed.data;
    if (command.action === "update") {
      const updated = await updateCustomPackage(
        packageId,
        {
          name: command.name,
          description: command.description ?? null,
          items: command.items.map((item) => ({
            ...item,
            section: item.section as Parameters<typeof updateCustomPackage>[1]["items"][number]["section"],
          })),
        },
        opts,
      );
      if (!updated) return jsonResponse({ error: "Package not found." }, 404);
      return jsonResponse({ package: updated });
    }

    if (command.action === "rename") {
      const updated = await renameCustomPackage(
        packageId,
        { name: command.name, description: command.description },
        opts,
      );
      if (!updated) return jsonResponse({ error: "Package not found." }, 404);
      return jsonResponse({ package: updated });
    }

    const duplicated = await duplicateCustomPackage(packageId, command.name, opts);
    if (!duplicated) return jsonResponse({ error: "Package not found." }, 404);
    return jsonResponse({ package: duplicated }, 201);
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error ? error.message : "Could not update custom package.",
      },
      503,
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ packageId: string }> },
) {
  const access = await resolveAccess(request);
  if (access.denied) return access.denied;

  if (!access.isLocal) {
    const origin = request.headers.get("origin");
    if (origin && origin !== getAppOrigin(request)) {
      return jsonResponse({ error: "Cross-origin request rejected." }, 403);
    }
  }

  const { packageId } = await context.params;
  if (!uuidSchema.safeParse(packageId).success) {
    return jsonResponse({ error: "Invalid package ID." }, 400);
  }

  try {
    const deleted = await deleteCustomPackage(packageId, {
      isLocal: access.isLocal,
      actorUserId: access.actorUserId,
    });
    if (!deleted) return jsonResponse({ error: "Package not found." }, 404);
    return jsonResponse({ deleted: true });
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error ? error.message : "Could not delete custom package.",
      },
      503,
    );
  }
}
