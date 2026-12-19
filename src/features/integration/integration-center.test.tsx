import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IntegrationCenter } from "./integration-center";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/hooks/use-auth-context", () => ({
  useAuthSession: () => ({
    effectiveRole: "administrator",
    supabaseConfigured: true,
    user: { id: "admin-1" },
  }),
}));

vi.mock("@/hooks/use-reporting-store", () => ({
  useReportingStore: () => ({
    dataset: {
      projects: [],
      integrations: [],
      syncLogs: [],
      lastSyncedAt: "2026-12-10T02:00:00Z",
      settings: { sync: { dailyAutoSyncEnabled: true } },
    },
    isHydrated: true,
    isSyncing: false,
  }),
}));

vi.mock("@/features/mailjet/use-mailjet", () => ({
  useMailjet: () => ({
    available: true,
    query: { data: { status: { connected: false, credentialsConfigured: false, campaignCount: 0, lastSyncAt: null } }, isPending: false, isError: false },
  }),
}));

vi.mock("@/features/webpushr/use-webpushr", () => ({
  useWebpushr: () => ({
    available: true,
    lastErrorCode: null,
    query: {
      data: {
        state: "not_connected",
        connected: false,
        credentialsConfigured: false,
        encryptionReady: true,
        storageMode: "hosted_supabase",
        websiteName: null,
        websiteUrl: null,
        timezone: "Asia/Jakarta",
        defaultDeliveryTime: "11:00",
        defaultAudience: "all_subscribers",
        verifiedAt: null,
        updatedAt: null,
        permissions: {
          canConfigure: true,
          canTest: true,
          canUpdatePreferences: true,
          canReplaceCredentials: true,
          canDisconnect: true,
        },
      },
      isPending: false,
      isError: false,
    },
  }),
}));

describe("IntegrationCenter 5-tab layout", () => {
  it("renders Klaarin & Mailjet providers, all 5 Klaarin tabs, and mounts only Overview by default", () => {
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <IntegrationCenter localMailjet={false} />
      </QueryClientProvider>,
    );

    expect(html).toContain("Klaarin");
    expect(html).toContain("Mailjet");
    expect(html).toContain("Webpushr");
    expect(html).toContain("Push Notification");
    expect(html).toContain("Overview");
    expect(html).toContain("Projects");
    expect(html).toContain("Tasks");
    expect(html).toContain("Teams &amp; Workload");
    expect(html).toContain("Automation");
    expect(html).toContain("Klaarin MCP connection");
    expect(html).toContain("Synchronization Readiness Summary");
    expect(html).not.toContain("Projects Directory &amp; Mapping");
    expect(html).not.toContain("Automatic Daily Sync &amp; Job Monitoring");
  });
});
