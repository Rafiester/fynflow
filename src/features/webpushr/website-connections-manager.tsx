"use client";

import { useState } from "react";
import {
  FlaskConical,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import { TableViewport } from "@/components/ui/table";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { useQuery } from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import {
  environmentBadgeMeta,
  formatDomain,
} from "./active-website-selector";
import { buildDemoWebsiteConnections } from "./connections-demo-fixtures";
import type { WebpushrWebsiteConnectionSummary } from "./connections-model";
import { useWebpushrConnections } from "./use-webpushr-connections";
import {
  WebsiteConnectionModal,
  type WebsiteConnectionModalMode,
} from "./website-connection-modal";

interface UnassignedCampaignOption {
  id: string;
  campaignName: string;
  plannedAt: string;
  status: string;
  connectionOwnershipStatus?: string | null;
}

const DEMO_UNASSIGNED_CAMPAIGNS: UnassignedCampaignOption[] = [
  {
    id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
    campaignName: "Legacy Promo Blast (Oct 2026)",
    plannedAt: "2026-10-15T04:00:00.000Z",
    status: "draft",
    connectionOwnershipStatus: "legacy_unassigned",
  },
  {
    id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd2",
    campaignName: "Legacy Year-End Teaser",
    plannedAt: "2026-11-02T04:00:00.000Z",
    status: "sent",
    connectionOwnershipStatus: "ambiguous",
  },
];

export function WebsiteConnectionsManager({
  local = false,
  canConfigure,
  credentialStorageMode,
  onDemoModeChange,
}: {
  local?: boolean;
  canConfigure: boolean;
  credentialStorageMode: "local_encrypted" | "hosted_supabase" | null;
  onDemoModeChange?: (demo: boolean) => void;
}) {
  const isDevEnvironment = process.env.NODE_ENV !== "production";
  const { effectiveRole } = useAuthSession();
  const isAdmin = effectiveRole === "administrator";
  const hook = useWebpushrConnections(local);
  const [demoMode, setDemoMode] = useState(false);
  const [demoConnections, setDemoConnections] = useState<WebpushrWebsiteConnectionSummary[]>(() =>
    isDevEnvironment ? buildDemoWebsiteConnections() : [],
  );
  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [modal, setModal] = useState<{
    mode: WebsiteConnectionModalMode;
    connection: WebpushrWebsiteConnectionSummary | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<WebpushrWebsiteConnectionSummary | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignConnectionId, setAssignConnectionId] = useState("");
  const [assignSelectedIds, setAssignSelectedIds] = useState<string[]>([]);
  const [assignReason, setAssignReason] = useState("");
  const [assignConfirmed, setAssignConfirmed] = useState(false);
  const [assignError, setAssignError] = useState("");

  const unassignedQuery = useQuery<UnassignedCampaignOption[]>({
    queryKey: ["webpushr-unassigned-campaigns", local ? "local" : "hosted"],
    enabled: assignOpen && isAdmin && !demoMode,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const res = await fetch(
        "/api/workspace/webpushr/campaigns?scope=all&period=all&ownership=unassigned",
        { signal, cache: "no-store" },
      );
      const body = (await res.json().catch(() => null)) as
        | { campaigns?: UnassignedCampaignOption[]; error?: string }
        | null;
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Could not load unassigned campaigns.");
      }
      return body.campaigns ?? [];
    },
  });
  const unassignedList = demoMode ? DEMO_UNASSIGNED_CAMPAIGNS : (unassignedQuery.data ?? []);

  const connections = demoMode ? demoConnections : (hook.query.data?.connections ?? []);
  const credentialStorageLabel =
    credentialStorageMode === "local_encrypted"
      ? "Local File (Encrypted)"
      : credentialStorageMode === "hosted_supabase"
        ? "Supabase (Encrypted)"
        : local
          ? "Local File (Encrypted)"
          : "Supabase (Encrypted)";

  const notify = (tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  async function handleTestConnection(conn: WebpushrWebsiteConnectionSummary) {
    if (demoMode) {
      const now = new Date().toISOString();
      setDemoConnections((prev) =>
        prev.map((c) =>
          c.id === conn.id ? { ...c, verifiedAt: now, connectionStatus: "connected" } : c,
        ),
      );
      notify("success", `[DEMO] ${conn.websiteName}: Credentials verified. Confirm the domain manually.`);
      return;
    }
    const res = await hook.test(conn.id);
    if (!res.ok) notify("danger", res.error);
    else notify("success", `${conn.websiteName}: Credentials verified. Confirm the domain manually.`);
  }

  async function handleToggleEnabled(conn: WebpushrWebsiteConnectionSummary) {
    if (demoMode) {
      setDemoConnections((prev) =>
        prev.map((c) =>
          c.id === conn.id
            ? {
                ...c,
                enabled: !c.enabled,
                deliveryEnabled: !c.enabled ? c.deliveryEnabled : false,
                connectionStatus: !c.enabled ? "connected" : "disabled",
              }
            : c,
        ),
      );
      notify("success", `[DEMO] ${conn.websiteName} ${conn.enabled ? "disabled" : "enabled"}.`);
      return;
    }
    const res = conn.enabled
      ? await hook.disable(conn.id, conn.revision)
      : await hook.enable(conn.id, conn.revision);
    if (!res.ok) notify("danger", res.error);
    else notify("success", `${conn.websiteName} ${conn.enabled ? "disabled" : "enabled"}.`);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    if (demoMode) {
      setDemoConnections((prev) => prev.filter((c) => c.id !== target.id));
      notify("success", `[DEMO] Removed ${target.websiteName}.`);
      return;
    }
    const res = await hook.remove(target.id, target.revision);
    if (!res.ok) notify("danger", res.error);
    else notify("success", `Removed ${target.websiteName}.`);
  }

  async function handleAssignLegacy(e: React.FormEvent) {
    e.preventDefault();
    setAssignError("");
    if (!assignConnectionId) {
      setAssignError("Select a target website connection.");
      return;
    }
    if (assignSelectedIds.length === 0) {
      setAssignError("Select at least one unassigned campaign.");
      return;
    }
    if (!assignConfirmed) {
      setAssignError("Confirm website ownership and mandatory reapproval before continuing.");
      return;
    }
    if (demoMode) {
      const target = connections.find((c) => c.id === assignConnectionId);
      setAssignOpen(false);
      setAssignSelectedIds([]);
      setAssignReason("");
      setAssignConfirmed(false);
      notify(
        "success",
        `[DEMO] Would assign ${assignSelectedIds.length} legacy campaign(s) to ${target?.websiteName ?? "selected website"} (reapproval required).`,
      );
      return;
    }
    const res = await hook.assignLegacyCampaigns({
      connectionId: assignConnectionId,
      campaignIds: assignSelectedIds,
      reason: assignReason.trim() || undefined,
      confirmOwnership: true,
    });
    if (!res.ok) {
      setAssignError(res.error);
      return;
    }
    setAssignOpen(false);
    setAssignSelectedIds([]);
    setAssignReason("");
    setAssignConfirmed(false);
    void unassignedQuery.refetch();
    const skippedNote =
      res.data.skippedIds.length > 0 ? ` (${res.data.skippedIds.length} skipped)` : "";
    notify(
      "success",
      `Assigned ${res.data.assignedCount} legacy campaign(s)${skippedNote}. Reapproval required before delivery.`,
    );
  }

  return (
    <div className="space-y-3">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">Website Connections</h3>
          {demoMode ? <Badge variant="warning">DEMO DATA</Badge> : null}
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <ShieldCheck className="size-3.5 text-status-success-icon" aria-hidden="true" />
            <span>Credential Storage: {credentialStorageLabel}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDevEnvironment ? (
            demoMode ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setDemoMode(false);
                  onDemoModeChange?.(false);
                }}
              >
                Exit Demo
              </Button>
            ) : (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setDemoConnections(buildDemoWebsiteConnections());
                  setDemoMode(true);
                  onDemoModeChange?.(true);
                }}
              >
                <FlaskConical className="size-3.5" aria-hidden="true" />
                <span>Preview Demo</span>
              </Button>
            )
          ) : null}

          <IconButton
            label="Refresh website connections"
            onClick={() => void hook.query.refetch()}
          >
            <RefreshCw
              className={cn("size-3.5", hook.query.isFetching && "animate-spin")}
              aria-hidden="true"
            />
          </IconButton>

          {canConfigure && isAdmin && connections.length > 0 ? (
            <Button
              variant="outline"
              size="xs"
              disabled={Boolean(hook.busy)}
              onClick={() => {
                setAssignError("");
                setAssignConnectionId(connections[0]?.id ?? "");
                setAssignSelectedIds([]);
                setAssignConfirmed(false);
                setAssignOpen(true);
              }}
            >
              Assign Legacy Campaigns
            </Button>
          ) : null}

          {canConfigure ? (
            <Button
              size="xs"
              disabled={Boolean(hook.busy)}
              onClick={() => setModal({ mode: "create", connection: null })}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add Website</span>
            </Button>
          ) : null}
        </div>
      </div>

      {hook.query.isError && !demoMode ? (
        <SectionMessage tone="warning">
          Multi-website table may be awaiting migration #40 ({hook.query.error.message}). Existing
          single-site credentials remain preserved safely.
        </SectionMessage>
      ) : null}

      <div className="min-w-0 overflow-hidden rounded-panel border border-border bg-card shadow-panel">
        <TableViewport label="Webpushr website connections">
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Website</th>
                <th className="px-2 py-2">Environment</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Delivery</th>
                <th className="px-2 py-2">Last Verified</th>
                <th className="w-10 px-2 py-2 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {connections.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    {hook.query.isPending
                      ? "Loading website connections…"
                      : "No Webpushr websites configured yet. Click Add Website to connect a site."}
                  </td>
                </tr>
              ) : (
                connections.map((conn) => {
                  const envMeta = environmentBadgeMeta(conn.environment);
                  return (
                    <tr key={conn.id} className="hover:bg-muted/25">
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-foreground">{conn.websiteName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {formatDomain(conn.websiteUrl)}
                          {conn.apiKeyMask ? ` · ${conn.apiKeyMask}` : ""}
                        </div>
                      </td>
                      <td className="px-2 py-2.5">
                        <Badge variant="neutral" className={cn("text-[11px]", envMeta.className)}>
                          {envMeta.label}
                        </Badge>
                      </td>
                      <td className="px-2 py-2.5">
                        <Badge
                          variant={
                            conn.connectionStatus === "connected"
                              ? "success"
                              : conn.connectionStatus === "verification_failed"
                                ? "error"
                                : "neutral"
                          }
                          className="capitalize"
                        >
                          {conn.connectionStatus.replace(/_/g, " ")}
                        </Badge>
                      </td>
                      <td className="px-2 py-2.5">
                        <Badge variant={conn.deliveryEnabled ? "warning" : "neutral"}>
                          {conn.deliveryEnabled ? "Enabled" : "Disabled"}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-muted-foreground tabular-nums" suppressHydrationWarning>
                        {conn.verifiedAt ? formatTimestampJakarta(conn.verifiedAt) : "Never"}
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        {canConfigure ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton label={`Actions for ${conn.websiteName}`}>
                                <MoreHorizontal className="size-4" aria-hidden="true" />
                              </IconButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                              <DropdownMenuItem
                                onSelect={() => setModal({ mode: "edit", connection: conn })}
                              >
                                <Pencil className="size-3.5" aria-hidden="true" />
                                <span>Edit Website</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => void handleTestConnection(conn)}>
                                <RefreshCw className="size-3.5" aria-hidden="true" />
                                <span>Test Connection</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => setModal({ mode: "preferences", connection: conn })}
                              >
                                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                                <span>Delivery Preferences</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() =>
                                  setModal({ mode: "replace_credentials", connection: conn })
                                }
                              >
                                <KeyRound className="size-3.5" aria-hidden="true" />
                                <span>Replace Credentials</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => void handleToggleEnabled(conn)}>
                                <Power className="size-3.5" aria-hidden="true" />
                                <span>{conn.enabled ? "Disable" : "Enable"}</span>
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                disabled={!conn.canDelete}
                                title={conn.deleteBlockReason ?? undefined}
                                className="text-status-danger-foreground"
                                onSelect={() => setDeleteTarget(conn)}
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                                <span>Remove Connection</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableViewport>
      </div>

      {modal ? (
        <WebsiteConnectionModal
          key={`${modal.mode}:${modal.connection?.id ?? "new"}`}
          open
          mode={modal.mode}
          connection={modal.connection}
          busy={demoMode ? null : hook.busy}
          onOpenChange={(o) => !o && setModal(null)}
          onTestDraft={async (creds) => {
            if (demoMode) {
              return { ok: true, message: "[DEMO] Credentials verified. Confirm the domain manually." };
            }
            const res = await hook.testDraft(creds);
            if (!res.ok) return { ok: false, message: res.error };
            return { ok: true, message: res.data.note };
          }}
          onCreate={async (input) => {
            if (demoMode) {
              const now = new Date().toISOString();
              const created: WebpushrWebsiteConnectionSummary = {
                id: crypto.randomUUID(),
                websiteName: input.websiteName,
                websiteUrl: input.websiteUrl,
                environment: input.environment,
                credentialsConfigured: true,
                apiKeyMask: `${input.credentials.apiKey.slice(0, 3)}••••${input.credentials.apiKey.slice(-3)}`,
                encryptionKeyVersion: 1,
                aadVersion: 2,
                connectionStatus: "connected",
                enabled: true,
                deliveryEnabled: false,
                timezone: input.preferences.timezone,
                defaultDeliveryTime: input.preferences.defaultDeliveryTime,
                defaultAudience: input.preferences.defaultAudience,
                verifiedAt: now,
                credentialsRotatedAt: null,
                identityAcknowledgedAt: now,
                lastErrorCode: null,
                isLegacyMigrated: false,
                createdAt: now,
                updatedAt: now,
                revision: crypto.randomUUID(),
                usage: { campaignCount: 0, attemptCount: 0, batchCount: 0, batchItemCount: 0, statsCount: 0 },
                canDelete: true,
                deleteBlockReason: null,
              };
              setDemoConnections((prev) => [created, ...prev]);
              notify("success", `[DEMO] Added ${created.websiteName}.`);
              return { ok: true };
            }
            const res = await hook.create(input);
            if (!res.ok) return { ok: false, error: res.error };
            notify("success", `Added ${res.data.connection.websiteName}.`);
            return { ok: true };
          }}
          onUpdate={async (id, revision, patch) => {
            if (demoMode) {
              setDemoConnections((prev) =>
                prev.map((c) =>
                  c.id === id
                    ? {
                        ...c,
                        websiteName: patch.websiteName ?? c.websiteName,
                        websiteUrl: patch.websiteUrl ?? c.websiteUrl,
                        environment: patch.environment ?? c.environment,
                        deliveryEnabled: patch.deliveryEnabled ?? c.deliveryEnabled,
                        timezone: patch.preferences?.timezone ?? c.timezone,
                        defaultDeliveryTime: patch.preferences?.defaultDeliveryTime ?? c.defaultDeliveryTime,
                      }
                    : c,
                ),
              );
              notify("success", "[DEMO] Website settings updated.");
              return { ok: true };
            }
            const res = await hook.update(id, revision, patch);
            if (!res.ok) return { ok: false, error: res.error };
            notify("success", `Updated ${res.data.connection.websiteName}.`);
            return { ok: true };
          }}
          onReplaceCredentials={async (id, revision, creds, ack) => {
            if (demoMode) {
              setDemoConnections((prev) =>
                prev.map((c) =>
                  c.id === id
                    ? {
                        ...c,
                        deliveryEnabled: false,
                        credentialsRotatedAt: new Date().toISOString(),
                        apiKeyMask: `${creds.apiKey.slice(0, 3)}••••${creds.apiKey.slice(-3)}`,
                      }
                    : c,
                ),
              );
              notify("success", "[DEMO] Credentials rotated; delivery disabled pending reapproval.");
              return { ok: true };
            }
            const res = await hook.replaceCredentials(id, revision, creds, ack);
            if (!res.ok) return { ok: false, error: res.error };
            notify("success", "Credentials rotated. Delivery disabled and campaign reapproval required.");
            return { ok: true };
          }}
        />
      ) : null}

      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove website connection?</DialogTitle>
            <DialogDescription>
              Remove <strong>{deleteTarget?.websiteName}</strong> from FynFlow. Only unreferenced
              connections can be deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={() => void handleConfirmDelete()}>
              Remove Connection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={assignOpen} onOpenChange={(o) => !o && setAssignOpen(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Legacy Campaigns</DialogTitle>
            <DialogDescription>
              Explicitly bind unassigned or ambiguous legacy campaigns to a verified website.
              Assigned campaigns are always reset to <strong>Needs Review</strong> before delivery.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAssignLegacy(e)} className="space-y-3 text-xs">
            <div className="space-y-1">
              <label htmlFor="legacy-assign-conn" className="block font-medium text-foreground">
                Target Website
              </label>
              <select
                id="legacy-assign-conn"
                value={assignConnectionId}
                onChange={(e) => setAssignConnectionId(e.target.value)}
                className="h-9 w-full rounded-control border border-input bg-background px-2.5 text-xs text-foreground"
              >
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.websiteName} ({c.environment}) — {formatDomain(c.websiteUrl)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  Unassigned Campaigns ({assignSelectedIds.length} selected)
                </span>
                {unassignedList.length > 0 ? (
                  <button
                    type="button"
                    className="text-[11px] font-medium text-primary hover:underline"
                    onClick={() =>
                      setAssignSelectedIds((prev) =>
                        prev.length === unassignedList.length
                          ? []
                          : unassignedList.map((c) => c.id),
                      )
                    }
                  >
                    {assignSelectedIds.length === unassignedList.length
                      ? "Clear all"
                      : "Select all"}
                  </button>
                ) : null}
              </div>
              <div className="max-h-48 overflow-y-auto rounded-control border border-border bg-background">
                {unassignedQuery.isPending && !demoMode ? (
                  <p className="px-3 py-4 text-center text-[11px] text-muted-foreground">
                    Loading unassigned campaigns…
                  </p>
                ) : unassignedQuery.isError && !demoMode ? (
                  <p className="px-3 py-4 text-center text-[11px] text-status-danger-foreground">
                    {unassignedQuery.error.message}
                  </p>
                ) : unassignedList.length === 0 ? (
                  <p className="px-3 py-4 text-center text-[11px] text-muted-foreground">
                    All campaigns are already assigned to a website.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70">
                    {unassignedList.map((c) => {
                      const checked = assignSelectedIds.includes(c.id);
                      return (
                        <li key={c.id}>
                          <label className="flex cursor-pointer items-center gap-2.5 px-2.5 py-2 hover:bg-muted/35">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setAssignSelectedIds((prev) =>
                                  checked
                                    ? prev.filter((id) => id !== c.id)
                                    : [...prev, c.id],
                                )
                              }
                              className="size-3.5 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-foreground">
                                {c.campaignName}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground tabular-nums">
                                <span suppressHydrationWarning>
                                  {formatTimestampJakarta(c.plannedAt)}
                                </span>
                                <span>·</span>
                                <span className="capitalize">{c.status}</span>
                                <span>·</span>
                                <span>
                                  {c.connectionOwnershipStatus === "ambiguous"
                                    ? "Ambiguous"
                                    : "Unassigned"}
                                </span>
                              </div>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="legacy-assign-reason" className="block font-medium text-foreground">
                Audit Reason <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <input
                id="legacy-assign-reason"
                type="text"
                maxLength={200}
                placeholder="Verified ownership against historical schedule"
                value={assignReason}
                onChange={(e) => setAssignReason(e.target.value)}
                className="h-9 w-full rounded-control border border-input bg-background px-2.5 text-xs text-foreground"
              />
            </div>
            <label className="flex cursor-pointer items-start gap-2 rounded-control border border-border bg-muted/25 p-2.5 text-[11px] text-foreground">
              <input
                type="checkbox"
                checked={assignConfirmed}
                onChange={(e) => setAssignConfirmed(e.target.checked)}
                className="mt-0.5 size-3.5"
              />
              <span>
                I confirm these legacy campaigns belong to the selected website and understand they
                must be reapproved before delivery.
              </span>
            </label>
            {assignError ? (
              <p role="alert" className="text-[11px] text-status-danger-foreground">
                {assignError}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAssignOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={Boolean(hook.busy)}>
                {hook.busy === "assign_legacy_campaigns" ? "Assigning…" : "Assign Campaigns"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
