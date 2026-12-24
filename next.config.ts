import type { NextConfig } from "next";
import { PHASE_PRODUCTION_SERVER } from "next/constants";
import { accessSync, constants } from "node:fs";
import { configuredAppOrigin } from "./src/lib/auth/app-origin";
import { usesSupabaseImportSnapshots } from "./src/lib/persistence/snapshot-backend";
import { getSupabaseBoundaryStatus } from "./src/lib/supabase/client";
import { dataDirectory } from "./src/services/local/data-directory";
import { getSupabaseSecretKey } from "./src/lib/supabase/secret";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  outputFileTracingIncludes: {
    "/api/workspace/quotation/export": ["./src/features/quotation/assets/**/*"],
    "/api/workspace/quotation/export-pdf": ["./src/features/quotation/assets/**/*"],
  },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "@tanstack/react-query",
      "@tanstack/react-table",
      "@tanstack/react-virtual",
      "@tiptap/react",
      "@tiptap/starter-kit",
      "radix-ui",
    ],
  },
};

export default function configure(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_SERVER) {
    if (process.env.NODE_ENV !== "production")
      throw Error("next start requires NODE_ENV=production.");
    if (!configuredAppOrigin()?.startsWith("https://"))
      throw Error("Set NEXT_PUBLIC_APP_URL to the public HTTPS origin.");
    if (!getSupabaseBoundaryStatus().configured || !getSupabaseSecretKey())
      throw Error(
        "Set the required Supabase URL, publishable key and server key.",
      );

    if (!usesSupabaseImportSnapshots()) {
      try {
        accessSync(
          dataDirectory(),
          constants.R_OK | constants.W_OK | constants.X_OK,
        );
      } catch {
        throw Error(
          "Set WORKSPACE_DATA_DIR to a writable, persistent directory outside the release.",
        );
      }
    }
  }
  return nextConfig;
}
