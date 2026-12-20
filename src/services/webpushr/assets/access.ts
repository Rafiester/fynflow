import type { NextRequest } from "next/server";
import { requireActiveUser } from "@/lib/supabase/server";
import { allowsLocalWebpushr } from "../local-access";
import { WebpushrAssetError } from "./errors";

export type AssetAccess =
  | {
      denied: null;
      isLocal: boolean;
      role: "administrator" | "project_manager" | "management_viewer";
      userId: string;
    }
  | {
      denied: { error: string; status: number };
    };

export async function resolveAssetAccess(
  request: NextRequest,
): Promise<AssetAccess> {
  if (allowsLocalWebpushr(request.headers)) {
    return {
      denied: null,
      isLocal: true,
      role: "administrator",
      userId: "local",
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) {
    return { denied: { error: auth.error, status: auth.status } };
  }
  if (auth.user.status !== "active") {
    return { denied: { error: "An active account is required.", status: 403 } };
  }
  return {
    denied: null,
    isLocal: false,
    role: auth.user.role,
    userId: auth.user.id,
  };
}

export function isLocalAssetMode(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  );
}

export function assertLocalAssetOrHosted(): boolean {
  if (process.env.NODE_ENV === "production") {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) {
      throw new WebpushrAssetError(
        "Supabase configuration is required in production.",
        503,
        "configuration_required",
      );
    }
    return false;
  }
  return !process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
}
