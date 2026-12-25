"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionMessage } from "@/components/ui/feedback";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { KlaarinConnectionCard, type useKlaarinConnection } from "./connection-card";
import { missingKlaarinWorkloadScopes } from "./connection-model";
import { evaluateAutomationReadiness, type AutomationEffectiveStatus, type KlaarinAutomationOverview } from "./schedule-model";

export type KlaarinCenterTab = "overview" | "projects" | "tasks" | "workload" | "automation";

export function automationStatusBadgeVariant(
  status: AutomationEffectiveStatus,
): "success" | "warning" | "error" | "info" | "neutral" {
  switch (status) {
    case "enabled":
      return "success";
    case "running":
      return "info";
    case "setup_required":
    case "degraded":
    case "status_unavailable":
      return "warning";
    case "reauth_required":
      return "error";
    case "disabled":
    default:
      return "neutral";
  }
}

export function resolveAutomationReadiness(data: KlaarinAutomationOverview | undefined) {
  if (!data) return null;
  return (
    data.readiness ??
    evaluateAutomationReadiness({
      dailyAutoSyncEnabled: data.dailyAutoSyncEnabled,
      migrationApplied: data.schedule.migrationApplied,
      cronSecretConfigured: data.schedule.cronSecretConfigured,
      vaultConfigured: data.schedule.vaultConfigured,
      vaultUrlConfigured: data.schedule.vaultUrlConfigured,
      vaultSecretConfigured: data.schedule.vaultSecretConfigured,
      jobActive: data.schedule.jobActive,
      klaarinConnected: data.freshness.klaarinConnected,
      latestRunStatus: data.runs[0]?.status ?? null,
    })
  );
}

export function KlaarinOverviewTab({
  connectionState,
  automationQuery,
  canConfigure,
  onNavigateTab,
}: {
  connectionState: ReturnType<typeof useKlaarinConnection>;
  automationQuery: UseQueryResult<KlaarinAutomationOverview>;
  canConfigure: boolean;
  onNavigateTab: (tab: KlaarinCenterTab) => void;
}) {
  const details = connectionState.query.data?.details;
  const missingScopes = missingKlaarinWorkloadScopes(details);
  const auto = automationQuery.data;
  const readiness = resolveAutomationReadiness(auto);

  const capabilityStatus = !details
    ? "Not authorized"
    : missingScopes.length === 0
      ? "All 7 read capabilities granted"
      : `${missingScopes.length} read capability group(s) missing`;

  const latestSyncAt = auto?.freshness.domains
    .map((d) => d.lastSyncedAt)
    .filter((ts): ts is string => Boolean(ts))
    .sort()
    .at(-1) ?? null;

  const freshnessBadge = !auto
    ? { label: canConfigure ? "Checking…" : "Admin view", variant: "neutral" as const }
    : auto.freshness.overallStatus === "fresh"
      ? { label: "Fresh", variant: "success" as const }
      : auto.freshness.overallStatus === "auth_required"
        ? { label: "Auth Required", variant: "error" as const }
        : auto.freshness.overallStatus === "missing"
          ? { label: "Not Yet Synced", variant: "neutral" as const }
          : { label: "Partial / Stale", variant: "warning" as const };

  return (
    <div className="min-w-0 space-y-4">
      <KlaarinConnectionCard state={connectionState} canConfigure={canConfigure} />

      {canConfigure ? (
        <section
          aria-labelledby="klaarin-overview-summary-heading"
          className="space-y-3 rounded-panel border border-border bg-card p-4 shadow-panel sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 id="klaarin-overview-summary-heading" className="text-subsection font-semibold text-foreground">
                Synchronization Readiness Summary
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Operational coverage, approved project mappings, and scheduler readiness.
              </p>
            </div>
            <Badge variant={freshnessBadge.variant}>{freshnessBadge.label}</Badge>
          </div>

          {details && missingScopes.length > 0 ? (
            <SectionMessage tone="warning" role="status" className="[&>div:last-child]:flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs">
                  Additional read scopes needed for full team workload reporting:{" "}
                  <span className="font-mono">{missingScopes.join(", ")}</span>.
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  loading={connectionState.action.isPending && connectionState.action.variables === "upgrade"}
                  onClick={() => connectionState.action.mutate("upgrade")}
                >
                  Upgrade Permissions
                </Button>
              </div>
            </SectionMessage>
          ) : null}

          <dl className="grid gap-3 border-t border-border/60 pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <dt className="text-[11px] text-muted-foreground">Read Capabilities</dt>
              <dd className="font-medium text-foreground">{capabilityStatus}</dd>
              <button
                type="button"
                onClick={() => onNavigateTab("workload")}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-link hover:underline"
              >
                Teams &amp; Workload <ArrowRight className="size-3" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1">
              <dt className="text-[11px] text-muted-foreground">Mapped Projects</dt>
              <dd className="font-medium text-foreground tabular-nums">
                {auto ? `${auto.mappedProjectCount ?? 0} approved` : "—"}
                {auto?.totalDiscoveredProjects !== undefined
                  ? ` (${auto.totalDiscoveredProjects} discovered)`
                  : ""}
              </dd>
              <button
                type="button"
                onClick={() => onNavigateTab("projects")}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-link hover:underline"
              >
                Manage Projects <ArrowRight className="size-3" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1">
              <dt className="text-[11px] text-muted-foreground">Last Successful Sync</dt>
              <dd className="font-medium text-foreground tabular-nums">
                {latestSyncAt ? formatTimestampJakarta(latestSyncAt) : "Not synced yet"}
              </dd>
              <button
                type="button"
                onClick={() => onNavigateTab("tasks")}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-link hover:underline"
              >
                View Synced Tasks <ArrowRight className="size-3" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1">
              <dt className="text-[11px] text-muted-foreground">Automatic Schedule</dt>
              <dd className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                {readiness ? (
                  <Badge variant={automationStatusBadgeVariant(readiness.effectiveStatus)}>
                    {readiness.label}
                  </Badge>
                ) : (
                  <span>Checking…</span>
                )}
              </dd>
              <button
                type="button"
                onClick={() => onNavigateTab("automation")}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-link hover:underline"
              >
                Automation Settings <ArrowRight className="size-3" aria-hidden="true" />
              </button>
            </div>
          </dl>
        </section>
      ) : null}
    </div>
  );
}
