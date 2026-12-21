"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  HardDrive,
  Info,
  KeyRound,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Checkbox,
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
import { SectionMessage, Skeleton, Toast } from "@/components/ui/feedback";
import {
  FormField,
  FormSection,
  Input,
  PasswordInput,
} from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableViewport } from "@/components/ui/table";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { formatBytes } from "@/features/webpushr/images/image-validation";
import {
  errorCategoryLabel,
  errorCodeCategory,
  getObjectStoragePreset,
  OBJECT_STORAGE_PRESETS,
  statusBadgeLabel,
  type ObjectStorageConnectionStatus,
  type ObjectStorageConnectionSummary,
  type ObjectStorageErrorCategory,
  type ObjectStorageProvider,
  type ObjectStorageStageResult,
  type ObjectStorageTestResult,
} from "./model";
import { useObjectStorage } from "./use-object-storage";

function connectionBadgeVariant(status: ObjectStorageConnectionStatus) {
  switch (status) {
    case "connected":
      return "success" as const;
    case "verification_failed":
      return "error" as const;
    case "unavailable":
      return "warning" as const;
    default:
      return "neutral" as const;
  }
}

function errorCategoryBadgeVariant(category: ObjectStorageErrorCategory) {
  switch (category) {
    case "network":
    case "timeout":
    case "rate_limited":
      return "warning" as const;
    default:
      return "error" as const;
  }
}

type StageStatus = "not_tested" | "testing" | "verified" | "failed" | "not_verified";

function resolveStageStatus(
  stageKey: keyof ObjectStorageStageResult,
  result: ObjectStorageTestResult | null,
  testing: boolean,
): StageStatus {
  if (testing) return "testing";
  if (!result) return "not_tested";
  if (result.stages[stageKey]) return "verified";
  if (!result.ok && result.failedStage === stageKey) return "failed";
  return "not_verified";
}

function StageRow({ label, status }: { label: string; status: StageStatus }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-control border border-border/60 bg-input-bg px-2.5 py-1.5 text-table">
      <span className="text-text-secondary">{label}</span>
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium">
        {status === "verified" ? (
          <>
            <CheckCircle2 className="size-3.5 text-status-success-icon" aria-hidden="true" />
            <span className="text-status-success-foreground">Verified</span>
          </>
        ) : status === "failed" ? (
          <>
            <XCircle className="size-3.5 text-status-danger-icon" aria-hidden="true" />
            <span className="text-status-danger-foreground">Failed</span>
          </>
        ) : status === "testing" ? (
          <>
            <LoaderCircle className="size-3.5 motion-safe:animate-spin text-link" aria-hidden="true" />
            <span className="text-link">Testing…</span>
          </>
        ) : status === "not_verified" ? (
          <>
            <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">Not verified</span>
          </>
        ) : (
          <>
            <CircleDashed className="size-3.5 text-text-supporting" aria-hidden="true" />
            <span className="text-helper-text">Not tested</span>
          </>
        )}
      </span>
    </div>
  );
}

const VERIFICATION_STAGES: { key: keyof ObjectStorageStageResult; label: string }[] = [
  { key: "connection", label: "Connection" },
  { key: "authentication", label: "Authentication" },
  { key: "bucketAccess", label: "Bucket Access" },
  { key: "read", label: "Read" },
  { key: "write", label: "Write" },
  { key: "delete", label: "Delete" },
];

function VerificationPanel({
  result,
  testing = false,
}: {
  result: ObjectStorageTestResult | null;
  testing?: boolean;
}) {
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const category = result
    ? (result.diagnostics?.category ?? errorCodeCategory(result.errorCode))
    : null;
  const diagEntries: { label: string; value: string }[] = [];
  if (result?.diagnostics?.stage) {
    diagEntries.push({ label: "Failed stage", value: result.diagnostics.stage });
  }
  if (typeof result?.diagnostics?.httpStatus === "number") {
    diagEntries.push({ label: "HTTP status", value: String(result.diagnostics.httpStatus) });
  }
  if (result?.diagnostics?.providerErrorCode) {
    diagEntries.push({ label: "Provider code", value: result.diagnostics.providerErrorCode });
  }
  if (result?.diagnostics?.networkErrorCode) {
    diagEntries.push({ label: "Network code", value: result.diagnostics.networkErrorCode });
  }
  if (result?.errorCode) {
    diagEntries.push({ label: "Error code", value: result.errorCode });
  }

  return (
    <div className="space-y-2.5 rounded-panel border border-border bg-surface/60 p-3">
      {result ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-start gap-2">
            {result.ok ? (
              <Badge variant="success">Verified</Badge>
            ) : category ? (
              <Badge variant={errorCategoryBadgeVariant(category)}>
                {errorCategoryLabel(category)}
              </Badge>
            ) : null}
            <p className="min-w-0 flex-1 text-table font-medium leading-snug text-foreground">
              {result.message}
            </p>
          </div>
          {!result.ok && diagEntries.length > 0 ? (
            <div>
              <button
                type="button"
                onClick={() => setShowDiagnostics((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-compact text-[12px] font-medium text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showDiagnostics ? (
                  <ChevronUp className="size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                )}
                <span>{showDiagnostics ? "Hide diagnostic details" : "Show diagnostic details"}</span>
              </button>
              {showDiagnostics ? (
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-control border border-border bg-input-bg px-3 py-2 text-[12px]">
                  {diagEntries.map((item) => (
                    <div key={item.label} className="min-w-0">
                      <dt className="text-[11px] text-helper-text">{item.label}</dt>
                      <dd className="truncate font-mono text-[11px] font-medium text-foreground">
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : testing ? (
        <p className="text-table text-text-secondary">
          Running endpoint, authentication, bucket access, and probe verification…
        </p>
      ) : (
        <p className="text-[12px] text-helper-text">
          Run Test Connection to verify endpoint reachability, credentials, and bucket permissions.
        </p>
      )}

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {VERIFICATION_STAGES.map((stage) => (
          <StageRow
            key={stage.key}
            label={stage.label}
            status={resolveStageStatus(stage.key, result, testing)}
          />
        ))}
      </div>
    </div>
  );
}

export function ObjectStorageWorkspace({
  storage,
  onDirtyChange,
}: {
  storage: ReturnType<typeof useObjectStorage>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const data = storage.query.data;
  const isLoading = storage.query.isLoading;
  const isError = storage.query.isError;
  const queryError = storage.query.error;
  const connections = data?.connections ?? [];
  const canConfigure = data?.canConfigure ?? false;
  const databaseReady = data?.databaseReady ?? true;
  const encryptionConfigured = data?.encryptionConfigured ?? true;
  const canSaveNewConnection = canConfigure && databaseReady && encryptionConfigured;

  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ObjectStorageConnectionSummary | null>(null);
  const [credsTarget, setCredsTarget] = useState<ObjectStorageConnectionSummary | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<ObjectStorageConnectionSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ObjectStorageConnectionSummary | null>(null);
  const [savedTestTarget, setSavedTestTarget] = useState<{
    name: string;
    result: ObjectStorageTestResult;
  } | null>(null);

  // Add / Edit form state
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<ObjectStorageProvider>("altare_u3");
  const [locationId, setLocationId] = useState("asia");
  const [endpoint, setEndpoint] = useState("https://u3-asia.altare.global");
  const [region, setRegion] = useState("asia");
  const [bucket, setBucket] = useState("");
  const [objectPrefix, setObjectPrefix] = useState("");
  const [forcePathStyle, setForcePathStyle] = useState(true);
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [formTestResult, setFormTestResult] = useState<ObjectStorageTestResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Rotate credentials dialog state
  const [rotateKeyId, setRotateKeyId] = useState("");
  const [rotateSecret, setRotateSecret] = useState("");
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [rotateResult, setRotateResult] = useState<ObjectStorageTestResult | null>(null);

  useEffect(() => {
    const dirty =
      (formOpen && Boolean(accessKeyId.trim() || secretAccessKey.trim())) ||
      (credsTarget !== null && Boolean(rotateKeyId.trim() || rotateSecret.trim()));
    onDirtyChange?.(dirty);
  }, [formOpen, accessKeyId, secretAccessKey, credsTarget, rotateKeyId, rotateSecret, onDirtyChange]);

  const notify = (tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  function openAddDialog() {
    const preset = getObjectStoragePreset("altare_u3");
    setEditing(null);
    setName("");
    setProvider(preset.id);
    setLocationId("asia");
    setEndpoint(preset.defaultEndpoint);
    setRegion(preset.defaultRegion);
    setBucket("");
    setObjectPrefix("");
    setForcePathStyle(preset.defaultForcePathStyle);
    setAccessKeyId("");
    setSecretAccessKey("");
    setFormTestResult(null);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDialog(conn: ObjectStorageConnectionSummary) {
    setEditing(conn);
    setName(conn.name);
    setProvider(conn.provider);
    const preset = getObjectStoragePreset(conn.provider);
    const matchedReg = preset.regions.find((r) => r.endpoint === conn.endpoint);
    setLocationId(matchedReg?.id ?? "");
    setEndpoint(conn.endpoint);
    setRegion(conn.region);
    setBucket(conn.bucket);
    setObjectPrefix(conn.objectPrefix);
    setForcePathStyle(conn.forcePathStyle);
    setAccessKeyId("");
    setSecretAccessKey("");
    setFormTestResult(null);
    setFormError(null);
    setFormOpen(true);
  }

  function handleProviderChange(next: ObjectStorageProvider) {
    const preset = getObjectStoragePreset(next);
    setProvider(next);
    setEndpoint(preset.defaultEndpoint);
    setRegion(preset.defaultRegion);
    setForcePathStyle(preset.defaultForcePathStyle);
    setLocationId(preset.regions[0]?.id ?? "");
    setFormTestResult(null);
  }

  function handleLocationChange(nextLocId: string) {
    setLocationId(nextLocId);
    const preset = getObjectStoragePreset(provider);
    const found = preset.regions.find((r) => r.id === nextLocId);
    if (found) {
      setEndpoint(found.endpoint);
      setRegion(found.region);
      setFormTestResult(null);
    }
  }

  async function handleTestDraft() {
    setFormError(null);
    const res = await storage.testDraft(
      { name: name || "Draft Connection", provider, endpoint, region, bucket, objectPrefix, forcePathStyle },
      { accessKeyId, secretAccessKey },
    );
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setFormTestResult(res.data.result);
  }

  async function handleSaveForm() {
    setFormError(null);
    if (editing) {
      const res = await storage.updateConnection(editing.id, editing.revision, {
        name,
        provider,
        endpoint,
        region,
        bucket,
        objectPrefix,
        forcePathStyle,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setFormOpen(false);
      notify("success", "Storage connection updated.");
      return;
    }

    const res = await storage.createConnection(
      { name, provider, endpoint, region, bucket, objectPrefix, forcePathStyle },
      { accessKeyId, secretAccessKey },
    );
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setAccessKeyId("");
    setSecretAccessKey("");
    setFormOpen(false);
    notify(
      res.data.testResult.ok ? "success" : "danger",
      res.data.testResult.ok
        ? "Object Storage connection saved and verified."
        : `Connection saved (${statusBadgeLabel(res.data.connection.connectionStatus)}): ${res.data.testResult.message}`,
    );
  }

  async function handleRotateSave() {
    if (!credsTarget) return;
    setRotateError(null);
    const res = await storage.replaceCredentials(credsTarget.id, credsTarget.revision, {
      accessKeyId: rotateKeyId,
      secretAccessKey: rotateSecret,
    });
    if (!res.ok) {
      setRotateError(res.error);
      return;
    }
    setRotateResult(res.data.testResult);
    setRotateKeyId("");
    setRotateSecret("");
    setCredsTarget(null);
    notify("success", "Credentials rotated and encrypted.");
  }

  const activePreset = getObjectStoragePreset(provider);
  const locationLocked = Boolean(editing?.hasAssets);
  const isTestingDraft = storage.busy === "test_draft";
  const saveBlockedReason = !editing && !databaseReady
    ? "Database table public.object_storage_connections is missing. You can still run Test Connection to verify credentials and endpoint reachability."
    : !editing && !encryptionConfigured
      ? (
          <>
            Set{" "}
            <code className="font-mono text-[11px]">
              OBJECT_STORAGE_<wbr />CREDENTIAL_<wbr />ENCRYPTION_KEY
            </code>{" "}
            on the server before saving encrypted credentials. Test Connection remains available.
          </>
        )
      : null;

  return (
    <div className="space-y-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-subsection font-semibold text-foreground">Object Storage</h3>
          <p className="text-support text-helper-text">
            Manage S3-compatible storage connections for your workspace.
          </p>
        </div>
        {canConfigure ? (
          <Button size="sm" onClick={openAddDialog}>
            <Plus className="size-4" aria-hidden="true" />
            <span>Add Connection</span>
          </Button>
        ) : null}
      </div>

      {data && !canConfigure ? (
        <SectionMessage tone="info">
          Only administrators can add, test, or modify Object Storage connections.
        </SectionMessage>
      ) : null}

      {isError ? (
        <SectionMessage tone="danger" role="alert" className="flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">Could not load Object Storage configuration.</p>
            <p className="text-[12px] opacity-90">
              {queryError instanceof Error ? queryError.message : "An unexpected error occurred."}
            </p>
          </div>
          <Button
            variant="outline"
            size="xs"
            onClick={() => void storage.query.refetch()}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </SectionMessage>
      ) : null}

      {data && !databaseReady && canConfigure ? (
        <SectionMessage tone="warning">
          <p className="font-medium">Database setup required for saving connections.</p>
          <p className="mt-0.5 text-[12px]">
            {data.setupError ??
              "Apply standalone migration 20261221000600_object_storage_standalone.sql before saving connections (no Webpushr tables required). You can still open Add Connection to run Test Connection."}
          </p>
        </SectionMessage>
      ) : null}

      {data && !encryptionConfigured && canConfigure ? (
        <SectionMessage tone="warning">
          Set{" "}
          <code className="font-mono text-[11px]">
            OBJECT_STORAGE_<wbr />CREDENTIAL_<wbr />ENCRYPTION_KEY
          </code>{" "}
          (32-byte base64) on the server before saving encrypted credentials. Other integrations are unaffected.
        </SectionMessage>
      ) : null}

      {data && !data.signingConfigured && canConfigure ? (
        <SectionMessage tone="warning">
          S3 SigV4 request signing is currently unavailable on this server.
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <div className="space-y-2 rounded-panel border border-border bg-card p-6">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
          <Skeleton className="mt-3 h-9 w-36" />
        </div>
      ) : !isError && connections.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-border bg-card px-6 py-12 text-center">
          <HardDrive className="mb-2 size-7 text-muted-foreground" aria-hidden="true" />
          <p className="text-body font-medium text-foreground">No storage connections yet.</p>
          <p className="mt-1 max-w-md text-support text-helper-text">
            Supabase Storage and Local Filesystem continue to work without an Object Storage connection. Add Altare U3, AWS S3, Cloudflare R2, MinIO, or another S3-compatible bucket when ready.
          </p>
          {canConfigure ? (
            <Button size="sm" variant="outline" className="mt-4" onClick={openAddDialog}>
              <Plus className="size-4" aria-hidden="true" />
              <span>Add Connection</span>
            </Button>
          ) : null}
        </div>
      ) : !isError ? (
        <div className="overflow-hidden rounded-panel border border-border bg-card">
          <TableViewport label="Object Storage connections">
            <table className="w-full min-w-[820px] border-collapse text-left text-table">
              <thead className="border-b border-border bg-surface text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Connection Name</th>
                  <th className="px-3 py-2.5">Provider</th>
                  <th className="px-3 py-2.5">Bucket</th>
                  <th className="px-3 py-2.5">Region</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Used By</th>
                  <th className="px-3 py-2.5">Last Verified</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {connections.map((conn) => {
                  const preset = getObjectStoragePreset(conn.provider);
                  return (
                    <tr key={conn.id} className="hover:bg-muted/30">
                      <td className="px-3 py-2.5 font-medium text-foreground">
                        {conn.name}
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">{preset.shortLabel}</td>
                      <td className="px-3 py-2.5 font-mono text-[12px] text-foreground">{conn.bucket}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{conn.region}</td>
                      <td className="px-3 py-2.5">
                        <Badge variant={connectionBadgeVariant(conn.connectionStatus)}>
                          {statusBadgeLabel(conn.connectionStatus)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {conn.usage.usedBy.length > 0 ? conn.usage.usedBy.join(", ") : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-muted-foreground" suppressHydrationWarning>
                        {conn.lastVerifiedAt ? formatTimestampJakarta(conn.lastVerifiedAt) : "Never"}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <IconButton label={`Actions for ${conn.name}`}>
                              <MoreHorizontal className="size-4" aria-hidden="true" />
                            </IconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem onSelect={() => setDetailsTarget(conn)}>
                              <Info className="size-3.5" aria-hidden="true" />
                              <span>View Details</span>
                            </DropdownMenuItem>
                            {canConfigure ? (
                              <>
                                <DropdownMenuItem
                                  onSelect={async () => {
                                    const res = await storage.testConnection(conn.id);
                                    if (!res.ok) notify("danger", res.error);
                                    else {
                                      setSavedTestTarget({ name: conn.name, result: res.data.result });
                                      notify(res.data.result.ok ? "success" : "danger", res.data.result.message);
                                    }
                                  }}
                                >
                                  <PlugZap className="size-3.5" aria-hidden="true" />
                                  <span>Test Connection</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => openEditDialog(conn)}>
                                  <Pencil className="size-3.5" aria-hidden="true" />
                                  <span>Edit Connection</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onSelect={() => {
                                    setRotateKeyId("");
                                    setRotateSecret("");
                                    setRotateError(null);
                                    setRotateResult(null);
                                    setCredsTarget(conn);
                                  }}
                                >
                                  <KeyRound className="size-3.5" aria-hidden="true" />
                                  <span>Replace Credentials</span>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onSelect={async () => {
                                    const res = conn.enabled
                                      ? await storage.disconnectConnection(conn.id, conn.revision)
                                      : await storage.enableConnection(conn.id, conn.revision);
                                    if (!res.ok) notify("danger", res.error);
                                    else notify("success", conn.enabled ? "Connection disconnected." : "Connection enabled.");
                                  }}
                                >
                                  <Power className="size-3.5" aria-hidden="true" />
                                  <span>{conn.enabled ? "Disconnect" : "Enable"}</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={!conn.canDelete}
                                  onSelect={() => setDeleteTarget(conn)}
                                  className="text-destructive focus:text-destructive"
                                >
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                  <span>Delete Connection</span>
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableViewport>
        </div>
      ) : null}

      {/* Add / Edit Connection Dialog — Reference Implementation */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="flex max-h-[88dvh] max-w-[600px] flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="mb-0 shrink-0 border-b border-border px-5 py-4 pr-12">
            <DialogTitle>{editing ? "Edit Storage Connection" : "Add Storage Connection"}</DialogTitle>
            <DialogDescription className="text-[13px]">
              Credentials are encrypted server-side with AES-256-GCM and never returned to the browser.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5" data-lenis-prevent>
            {formError ? (
              <SectionMessage tone="danger" role="alert">
                {formError}
              </SectionMessage>
            ) : null}
            {saveBlockedReason ? (
              <SectionMessage tone="warning">{saveBlockedReason}</SectionMessage>
            ) : null}
            {locationLocked ? (
              <SectionMessage tone="info">
                Managed assets depend on this connection, so provider, endpoint, region, bucket, and prefix are locked. Rotate credentials or create a new connection to change location.
              </SectionMessage>
            ) : null}

            <FormSection title="Connection Details">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Connection Name" htmlFor="obj-conn-name" required className="sm:col-span-2">
                  <Input
                    id="obj-conn-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Altare U3 - FynFlow"
                  />
                </FormField>

                <FormField label="Provider" htmlFor="obj-provider" required>
                  <Select
                    value={provider}
                    disabled={locationLocked}
                    onValueChange={(v) => handleProviderChange(v as ObjectStorageProvider)}
                  >
                    <SelectTrigger id="obj-provider">
                      <SelectValue placeholder="Select provider" />
                    </SelectTrigger>
                    <SelectContent>
                      {OBJECT_STORAGE_PRESETS.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>

                {activePreset.regions.length > 0 ? (
                  <FormField label="Location" htmlFor="obj-location">
                    <Select
                      value={locationId}
                      disabled={locationLocked}
                      onValueChange={handleLocationChange}
                    >
                      <SelectTrigger id="obj-location">
                        <SelectValue placeholder="Select location" />
                      </SelectTrigger>
                      <SelectContent>
                        {activePreset.regions.map((reg) => (
                          <SelectItem key={reg.id} value={reg.id} description={reg.endpoint}>
                            {reg.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                ) : (
                  <FormField label="Region" htmlFor="obj-region" required>
                    <Input
                      id="obj-region"
                      value={region}
                      disabled={locationLocked}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder={activePreset.defaultRegion}
                    />
                  </FormField>
                )}

                <FormField label="Endpoint URL" htmlFor="obj-endpoint" required className="sm:col-span-2">
                  <Input
                    id="obj-endpoint"
                    value={endpoint}
                    disabled={locationLocked}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder="https://u3-asia.altare.global"
                    className="font-mono text-table"
                  />
                </FormField>

                {activePreset.regions.length > 0 ? (
                  <FormField label="Signing Region" htmlFor="obj-signing-region" required>
                    <Input
                      id="obj-signing-region"
                      value={region}
                      disabled={locationLocked}
                      onChange={(e) => setRegion(e.target.value)}
                      className="font-mono text-table"
                    />
                  </FormField>
                ) : null}

                <FormField label="Bucket Name" htmlFor="obj-bucket" required>
                  <Input
                    id="obj-bucket"
                    value={bucket}
                    disabled={locationLocked}
                    onChange={(e) => setBucket(e.target.value)}
                    placeholder="fynflow-assets"
                    className="font-mono text-table"
                  />
                </FormField>

                <FormField
                  label="Object Prefix"
                  htmlFor="obj-prefix"
                  optional
                  helperText="Optional folder prefix inside the bucket."
                  className={activePreset.regions.length > 0 ? "sm:col-span-2" : undefined}
                >
                  <Input
                    id="obj-prefix"
                    value={objectPrefix}
                    disabled={locationLocked}
                    onChange={(e) => setObjectPrefix(e.target.value)}
                    placeholder="fynflow"
                    className="font-mono text-table"
                  />
                </FormField>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="obj-path-style"
                    className="inline-flex min-h-target cursor-pointer items-center gap-2.5 text-body text-foreground select-none"
                  >
                    <Checkbox
                      id="obj-path-style"
                      checked={forcePathStyle}
                      onCheckedChange={(checked) => setForcePathStyle(checked === true)}
                    />
                    <span>Use path-style addressing (recommended for Altare U3, R2, MinIO)</span>
                  </label>
                </div>
              </div>
            </FormSection>

            {!editing ? (
              <FormSection
                title="Access Credentials"
                description="Masked by default and never exposed after saving."
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField label="Access Key ID" htmlFor="obj-access-key" required>
                    <PasswordInput
                      id="obj-access-key"
                      value={accessKeyId}
                      onChange={(e) => setAccessKeyId(e.target.value)}
                      toggleLabelShow="Show access key"
                      toggleLabelHide="Hide access key"
                      placeholder="Paste access key ID"
                    />
                  </FormField>
                  <FormField label="Secret Access Key" htmlFor="obj-secret-key" required>
                    <PasswordInput
                      id="obj-secret-key"
                      value={secretAccessKey}
                      onChange={(e) => setSecretAccessKey(e.target.value)}
                      toggleLabelShow="Show secret key"
                      toggleLabelHide="Hide secret key"
                      placeholder="Paste secret access key"
                    />
                  </FormField>
                </div>
              </FormSection>
            ) : null}

            {!editing ? (
              <FormSection title="Connection Verification">
                <VerificationPanel result={formTestResult} testing={isTestingDraft} />
              </FormSection>
            ) : null}
          </div>

          <DialogFooter className="mt-0 shrink-0 justify-between bg-dialog-surface px-5 py-3.5">
            <div>
              {!editing ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={isTestingDraft}
                  disabled={Boolean(storage.busy) || !endpoint || !bucket || !accessKeyId || !secretAccessKey}
                  onClick={() => void handleTestDraft()}
                >
                  {!isTestingDraft ? <PlugZap className="size-4" aria-hidden="true" /> : null}
                  <span>Test Connection</span>
                </Button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={storage.busy === "create" || storage.busy === "update"}
                disabled={
                  Boolean(storage.busy) ||
                  !name.trim() ||
                  !endpoint.trim() ||
                  !bucket.trim() ||
                  (!editing && (!accessKeyId.trim() || !secretAccessKey.trim() || !canSaveNewConnection))
                }
                onClick={() => void handleSaveForm()}
              >
                {editing ? "Save Changes" : "Save Connection"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Replace Credentials Dialog */}
      <Dialog open={credsTarget !== null} onOpenChange={(o) => !o && setCredsTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Replace Credentials</DialogTitle>
            <DialogDescription>
              {credsTarget?.name} · Existing key {credsTarget?.accessKeyMask ?? "not configured"}. Active credentials are preserved if verification fails.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {rotateError ? <SectionMessage tone="danger" role="alert">{rotateError}</SectionMessage> : null}
            <FormField label="New Access Key ID" htmlFor="rotate-access-key" required>
              <PasswordInput
                id="rotate-access-key"
                value={rotateKeyId}
                onChange={(e) => setRotateKeyId(e.target.value)}
                toggleLabelShow="Show new access key"
                toggleLabelHide="Hide new access key"
              />
            </FormField>
            <FormField label="New Secret Access Key" htmlFor="rotate-secret-key" required>
              <PasswordInput
                id="rotate-secret-key"
                value={rotateSecret}
                onChange={(e) => setRotateSecret(e.target.value)}
                toggleLabelShow="Show new secret key"
                toggleLabelHide="Hide new secret key"
              />
            </FormField>
            {rotateResult ? (
              <SectionMessage tone={rotateResult.ok ? "success" : "info"}>
                {rotateResult.message}
              </SectionMessage>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCredsTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={storage.busy === "replace_credentials"}
              disabled={Boolean(storage.busy) || !rotateKeyId.trim() || !rotateSecret.trim()}
              onClick={() => void handleRotateSave()}
            >
              Verify &amp; Replace
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Details Dialog */}
      <Dialog open={detailsTarget !== null} onOpenChange={(o) => !o && setDetailsTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{detailsTarget?.name}</DialogTitle>
            <DialogDescription>
              Safe metadata only. Secrets are never exposed to the browser.
            </DialogDescription>
          </DialogHeader>
          {detailsTarget ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-table">
              <div>
                <dt className="text-[12px] text-helper-text">Provider</dt>
                <dd className="font-medium text-foreground">{getObjectStoragePreset(detailsTarget.provider).label}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Status</dt>
                <dd className="font-medium text-foreground">{statusBadgeLabel(detailsTarget.connectionStatus)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[12px] text-helper-text">Endpoint</dt>
                <dd className="break-all font-mono text-[12px] text-foreground">{detailsTarget.endpoint}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Bucket</dt>
                <dd className="font-mono text-[12px] text-foreground">{detailsTarget.bucket}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Region</dt>
                <dd className="font-medium text-foreground">{detailsTarget.region}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Access Key</dt>
                <dd className="font-mono text-[12px] text-foreground">{detailsTarget.accessKeyMask ?? "Not set"}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Path-style</dt>
                <dd className="font-medium text-foreground">{detailsTarget.forcePathStyle ? "Enabled" : "Virtual-hosted"}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Referenced Assets</dt>
                <dd className="tabular-nums font-medium text-foreground">{detailsTarget.usage.referencedAssets}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Protected Assets</dt>
                <dd className="tabular-nums font-medium text-foreground">{detailsTarget.usage.protectedAssets}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">FynFlow Usage</dt>
                <dd className="tabular-nums font-medium text-foreground">{formatBytes(detailsTarget.usage.managedBytes)}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-helper-text">Active Bindings</dt>
                <dd className="font-medium text-foreground">
                  {detailsTarget.usage.usedBy.length > 0 ? detailsTarget.usage.usedBy.join(", ") : "None"}
                </dd>
              </div>
              {detailsTarget.lastErrorCode ? (
                <div className="col-span-2 flex flex-wrap items-center gap-2">
                  <dt className="text-[12px] text-helper-text">Last Error</dt>
                  <dd className="flex flex-wrap items-center gap-1.5">
                    {errorCodeCategory(detailsTarget.lastErrorCode) ? (
                      <Badge variant={errorCategoryBadgeVariant(errorCodeCategory(detailsTarget.lastErrorCode)!)}>
                        {errorCategoryLabel(errorCodeCategory(detailsTarget.lastErrorCode)!)}
                      </Badge>
                    ) : null}
                    <span className="font-mono text-[12px] text-muted-foreground">
                      {detailsTarget.lastErrorCode}
                    </span>
                  </dd>
                </div>
              ) : null}
              {detailsTarget.deleteBlockReason ? (
                <div className="col-span-2 rounded-control border border-border bg-muted/30 px-2.5 py-2 text-[12px] text-muted-foreground">
                  Deletion protected: {detailsTarget.deleteBlockReason}
                </div>
              ) : null}
            </dl>
          ) : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDetailsTarget(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Saved Connection Test Result Dialog */}
      <Dialog open={savedTestTarget !== null} onOpenChange={(o) => !o && setSavedTestTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Connection Test — {savedTestTarget?.name}</DialogTitle>
            <DialogDescription>
              Sanitized diagnostic result. Credentials and authorization headers are never logged or displayed.
            </DialogDescription>
          </DialogHeader>
          {savedTestTarget ? <VerificationPanel result={savedTestTarget.result} /> : null}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSavedTestTarget(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete storage connection?</DialogTitle>
            <DialogDescription>
              This removes the saved configuration for <strong>{deleteTarget?.name}</strong> from FynFlow. Physical objects inside the bucket are never deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={async () => {
                if (!deleteTarget) return;
                const res = await storage.deleteConnection(deleteTarget.id, deleteTarget.revision);
                setDeleteTarget(null);
                if (!res.ok) notify("danger", res.error);
                else notify("success", "Storage connection deleted.");
              }}
            >
              Delete Connection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
