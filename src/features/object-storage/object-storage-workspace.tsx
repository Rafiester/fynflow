"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  Info,
  KeyRound,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Plus,
  Power,
  Trash2,
  XCircle,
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
import { Input, NativeSelect } from "@/components/ui/input";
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

function StageRow({
  label,
  passed,
  failed,
}: {
  label: string;
  passed: boolean;
  failed?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="inline-flex items-center gap-1 font-medium text-foreground">
        {passed ? (
          <>
            <CheckCircle2 className="size-3.5 text-status-success-icon" aria-hidden="true" />
            <span>OK</span>
          </>
        ) : failed ? (
          <>
            <XCircle className="size-3.5 text-destructive" aria-hidden="true" />
            <span className="text-destructive">Failed</span>
          </>
        ) : (
          <>
            <XCircle className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">Not verified</span>
          </>
        )}
      </span>
    </div>
  );
}

function TestResultPanel({ result }: { result: ObjectStorageTestResult }) {
  const category =
    result.diagnostics?.category ?? errorCodeCategory(result.errorCode);
  const diagParts: string[] = [];
  if (result.diagnostics?.stage) diagParts.push(`Stage: ${result.diagnostics.stage}`);
  if (typeof result.diagnostics?.httpStatus === "number") {
    diagParts.push(`HTTP ${result.diagnostics.httpStatus}`);
  }
  if (result.diagnostics?.providerErrorCode) {
    diagParts.push(`Provider: ${result.diagnostics.providerErrorCode}`);
  }
  if (result.diagnostics?.networkErrorCode) {
    diagParts.push(`Network: ${result.diagnostics.networkErrorCode}`);
  }

  return (
    <div className="space-y-1.5 rounded-panel border border-border bg-muted/25 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {!result.ok && category ? (
          <Badge variant={errorCategoryBadgeVariant(category)}>
            {errorCategoryLabel(category)}
          </Badge>
        ) : result.ok ? (
          <Badge variant="success">Verified</Badge>
        ) : null}
        <p className="font-medium text-foreground">{result.message}</p>
      </div>
      {diagParts.length > 0 ? (
        <p className="font-mono text-[11px] text-muted-foreground">
          {diagParts.join(" · ")}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1">
        <StageRow
          label="Connection"
          passed={result.stages.connection}
          failed={!result.ok && result.failedStage === "connection"}
        />
        <StageRow
          label="Authentication"
          passed={result.stages.authentication}
          failed={!result.ok && result.failedStage === "authentication"}
        />
        <StageRow
          label="Bucket Access"
          passed={result.stages.bucketAccess}
          failed={!result.ok && result.failedStage === "bucketAccess"}
        />
        <StageRow
          label="Read"
          passed={result.stages.read}
          failed={!result.ok && result.failedStage === "read"}
        />
        <StageRow
          label="Write"
          passed={result.stages.write}
          failed={!result.ok && result.failedStage === "write"}
        />
        <StageRow
          label="Delete"
          passed={result.stages.delete}
          failed={!result.ok && result.failedStage === "delete"}
        />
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
  const connections = data?.connections ?? [];
  const canConfigure = data?.canConfigure ?? false;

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
  const [showAccessKey, setShowAccessKey] = useState(false);
  const [showSecretKey, setShowSecretKey] = useState(false);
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
    setShowAccessKey(false);
    setShowSecretKey(false);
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
          <p className="text-xs text-muted-foreground">
            Manage storage connections for your workspace.
          </p>
        </div>
        {canConfigure ? (
          <Button size="sm" onClick={openAddDialog}>
            <Plus className="size-4" aria-hidden="true" />
            <span>Add Connection</span>
          </Button>
        ) : null}
      </div>

      {data && !data.encryptionConfigured && canConfigure ? (
        <SectionMessage tone="warning">
          Set <code className="font-mono text-xs">OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY</code> (32-byte base64) on the server before saving encrypted credentials. Other integrations are unaffected.
        </SectionMessage>
      ) : null}

      {data && !data.signingConfigured && canConfigure ? (
        <SectionMessage tone="warning">
          S3 SigV4 request signing is currently unavailable on this server.
        </SectionMessage>
      ) : null}

      {connections.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-border bg-card px-6 py-12 text-center">
          <HardDrive className="mb-2 size-7 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">No storage connections yet.</p>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">
            Supabase Storage and Local Filesystem continue to work without an Object Storage connection. Add Altare U3, AWS S3, Cloudflare R2, MinIO, or another S3-compatible bucket when ready.
          </p>
          {canConfigure ? (
            <Button size="sm" variant="outline" className="mt-4" onClick={openAddDialog}>
              <Plus className="size-4" aria-hidden="true" />
              <span>Add Connection</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-panel border border-border bg-card">
          <TableViewport label="Object Storage connections">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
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
                      <td className="px-3 py-2.5 font-mono text-[11px] text-foreground">{conn.bucket}</td>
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
                            <DropdownMenuItem onSelect={() => setDetailsTarget(conn)} className="gap-2 text-xs">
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
                                  className="gap-2 text-xs"
                                >
                                  <PlugZap className="size-3.5" aria-hidden="true" />
                                  <span>Test Connection</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => openEditDialog(conn)} className="gap-2 text-xs">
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
                                  className="gap-2 text-xs"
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
                                  className="gap-2 text-xs"
                                >
                                  <Power className="size-3.5" aria-hidden="true" />
                                  <span>{conn.enabled ? "Disconnect" : "Enable"}</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={!conn.canDelete}
                                  onSelect={() => setDeleteTarget(conn)}
                                  className="gap-2 text-xs text-destructive focus:text-destructive"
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
      )}

      {/* Add / Edit Connection Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Storage Connection" : "Add Storage Connection"}</DialogTitle>
            <DialogDescription className="text-xs">
              Credentials are encrypted server-side with AES-256-GCM and never sent back to your browser.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            {formError ? (
              <SectionMessage tone="danger" role="alert">
                {formError}
              </SectionMessage>
            ) : null}
            {locationLocked ? (
              <SectionMessage tone="info">
                Managed assets depend on this connection, so provider, endpoint, region, bucket, and prefix are locked. Rotate credentials or create a new connection to change location.
              </SectionMessage>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-foreground">Connection Name *</span>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Altare U3 - FynFlow"
                  className="h-9"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-foreground">Provider *</span>
                <NativeSelect
                  value={provider}
                  disabled={locationLocked}
                  onChange={(e) => handleProviderChange(e.target.value as ObjectStorageProvider)}
                  className="h-9 w-full"
                >
                  {OBJECT_STORAGE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </NativeSelect>
              </label>

              {activePreset.regions.length > 0 ? (
                <label className="space-y-1">
                  <span className="font-medium text-foreground">Location</span>
                  <NativeSelect
                    value={locationId}
                    disabled={locationLocked}
                    onChange={(e) => handleLocationChange(e.target.value)}
                    className="h-9 w-full"
                  >
                    {activePreset.regions.map((reg) => (
                      <option key={reg.id} value={reg.id}>
                        {reg.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              ) : (
                <label className="space-y-1">
                  <span className="font-medium text-foreground">Region *</span>
                  <Input
                    value={region}
                    disabled={locationLocked}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder={activePreset.defaultRegion}
                    className="h-9"
                  />
                </label>
              )}

              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-foreground">Endpoint URL *</span>
                <Input
                  value={endpoint}
                  disabled={locationLocked}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://u3-asia.altare.global"
                  className="h-9 font-mono text-xs"
                />
              </label>

              {activePreset.regions.length > 0 ? (
                <label className="space-y-1">
                  <span className="font-medium text-foreground">Signing Region *</span>
                  <Input
                    value={region}
                    disabled={locationLocked}
                    onChange={(e) => setRegion(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </label>
              ) : null}

              <label className="space-y-1">
                <span className="font-medium text-foreground">Bucket Name *</span>
                <Input
                  value={bucket}
                  disabled={locationLocked}
                  onChange={(e) => setBucket(e.target.value)}
                  placeholder="my-bucket-name"
                  className="h-9 font-mono text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-foreground">Object Prefix</span>
                <Input
                  value={objectPrefix}
                  disabled={locationLocked}
                  onChange={(e) => setObjectPrefix(e.target.value)}
                  placeholder="fynflow"
                  className="h-9 font-mono text-xs"
                />
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 self-end pb-2 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={forcePathStyle}
                  onChange={(e) => setForcePathStyle(e.target.checked)}
                  className="size-3.5 accent-primary"
                />
                <span>Use path-style addressing (recommended for Altare U3, R2, MinIO)</span>
              </label>
            </div>

            {!editing ? (
              <div className="space-y-2.5 border-t border-border pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Access Credentials
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="font-medium text-foreground">Access Key ID *</span>
                    <div className="relative">
                      <Input
                        type={showAccessKey ? "text" : "password"}
                        value={accessKeyId}
                        onChange={(e) => setAccessKeyId(e.target.value)}
                        autoComplete="off"
                        className="h-9 pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAccessKey((p) => !p)}
                        aria-label={showAccessKey ? "Hide access key" : "Show access key"}
                        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {showAccessKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </button>
                    </div>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-foreground">Secret Access Key *</span>
                    <div className="relative">
                      <Input
                        type={showSecretKey ? "text" : "password"}
                        value={secretAccessKey}
                        onChange={(e) => setSecretAccessKey(e.target.value)}
                        autoComplete="off"
                        className="h-9 pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecretKey((p) => !p)}
                        aria-label={showSecretKey ? "Hide secret key" : "Show secret key"}
                        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {showSecretKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </button>
                    </div>
                  </label>
                </div>
              </div>
            ) : null}

            {formTestResult ? <TestResultPanel result={formTestResult} /> : null}
          </div>

          <DialogFooter className="justify-between">
            <div>
              {!editing ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={Boolean(storage.busy) || !endpoint || !bucket || !accessKeyId || !secretAccessKey}
                  onClick={() => void handleTestDraft()}
                >
                  <PlugZap className="size-3.5" aria-hidden="true" />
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
                disabled={
                  Boolean(storage.busy) ||
                  !name.trim() ||
                  !endpoint.trim() ||
                  !bucket.trim() ||
                  (!editing && (!accessKeyId.trim() || !secretAccessKey.trim()))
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
            <DialogDescription className="text-xs">
              {credsTarget?.name} · Existing key {credsTarget?.accessKeyMask ?? "not configured"}. Active credentials are preserved if verification fails.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            {rotateError ? <SectionMessage tone="danger">{rotateError}</SectionMessage> : null}
            <label className="block space-y-1">
              <span className="font-medium text-foreground">New Access Key ID *</span>
              <Input
                type="password"
                value={rotateKeyId}
                onChange={(e) => setRotateKeyId(e.target.value)}
                autoComplete="off"
                className="h-9 font-mono text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-foreground">New Secret Access Key *</span>
              <Input
                type="password"
                value={rotateSecret}
                onChange={(e) => setRotateSecret(e.target.value)}
                autoComplete="off"
                className="h-9 font-mono text-xs"
              />
            </label>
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
            <DialogDescription className="text-xs">
              Safe metadata only. Secrets are never exposed to the browser.
            </DialogDescription>
          </DialogHeader>
          {detailsTarget ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-muted-foreground">Provider</dt>
                <dd className="font-medium text-foreground">{getObjectStoragePreset(detailsTarget.provider).label}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="font-medium text-foreground">{statusBadgeLabel(detailsTarget.connectionStatus)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">Endpoint</dt>
                <dd className="break-all font-mono text-[11px] text-foreground">{detailsTarget.endpoint}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Bucket</dt>
                <dd className="font-mono text-[11px] text-foreground">{detailsTarget.bucket}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Region</dt>
                <dd className="font-medium text-foreground">{detailsTarget.region}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Access Key</dt>
                <dd className="font-mono text-[11px] text-foreground">{detailsTarget.accessKeyMask ?? "Not set"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Path-style</dt>
                <dd className="font-medium text-foreground">{detailsTarget.forcePathStyle ? "Enabled" : "Virtual-hosted"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Referenced Assets</dt>
                <dd className="tabular-nums font-medium text-foreground">{detailsTarget.usage.referencedAssets}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Protected Assets</dt>
                <dd className="tabular-nums font-medium text-foreground">{detailsTarget.usage.protectedAssets}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">FynFlow Usage</dt>
                <dd className="tabular-nums font-medium text-foreground">{formatBytes(detailsTarget.usage.managedBytes)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Active Bindings</dt>
                <dd className="font-medium text-foreground">
                  {detailsTarget.usage.usedBy.length > 0 ? detailsTarget.usage.usedBy.join(", ") : "None"}
                </dd>
              </div>
              {detailsTarget.lastErrorCode ? (
                <div className="col-span-2 flex flex-wrap items-center gap-2">
                  <dt className="text-muted-foreground">Last Error</dt>
                  <dd className="flex flex-wrap items-center gap-1.5">
                    {errorCodeCategory(detailsTarget.lastErrorCode) ? (
                      <Badge variant={errorCategoryBadgeVariant(errorCodeCategory(detailsTarget.lastErrorCode)!)}>
                        {errorCategoryLabel(errorCodeCategory(detailsTarget.lastErrorCode)!)}
                      </Badge>
                    ) : null}
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {detailsTarget.lastErrorCode}
                    </span>
                  </dd>
                </div>
              ) : null}
              {detailsTarget.deleteBlockReason ? (
                <div className="col-span-2 rounded-control border border-border bg-muted/30 px-2.5 py-1.5 text-[11px] text-muted-foreground">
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
            <DialogDescription className="text-xs">
              Sanitized diagnostic result. Credentials and authorization headers are never logged or displayed.
            </DialogDescription>
          </DialogHeader>
          {savedTestTarget ? <TestResultPanel result={savedTestTarget.result} /> : null}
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
            <DialogDescription className="text-xs">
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
