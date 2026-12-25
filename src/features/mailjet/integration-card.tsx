"use client";

import { SectionMessage, Toast } from "@/components/ui/feedback";
import {
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuthSession } from "@/hooks/use-auth-context";
import {
  canConfigureIntegrations,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { cn } from "@/lib/utils/cn";
import { formatStatsRetrievedAt } from "./campaign-report-model";
import { credentialsSchema } from "./model";
import { MailjetSyncProgressView } from "./sync-progress";
import { useMailjet } from "./use-mailjet";

const MASK = "••••••••";
const number = new Intl.NumberFormat("en-US");

export type MailjetHookState = ReturnType<typeof useMailjet>;

export function MailjetWorkspace({
  local,
  mailjet,
  onDirtyChange,
}: {
  local: boolean;
  mailjet: MailjetHookState;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { effectiveRole } = useAuthSession();
  const canConfigure = canConfigureIntegrations(effectiveRole);
  const canSync = canTriggerSync(effectiveRole);
  const {
    query,
    run,
    busy,
    error,
    message,
    available,
    sync,
    syncToast,
    dismissSyncToast,
    reconnect,
  } = mailjet;
  const status = query.data?.status;
  const hasKeys = status?.credentialsConfigured ?? status?.connected;
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [inputError, setInputError] = useState("");

  function updateApiKey(value: string) {
    setInputError("");
    setApiKey(value);
    onDirtyChange?.(Boolean(value.trim() || secretKey.trim()));
  }

  function updateSecretKey(value: string) {
    setInputError("");
    setSecretKey(value);
    onDirtyChange?.(Boolean(apiKey.trim() || value.trim()));
  }

  function clearKeys() {
    setApiKey("");
    setSecretKey("");
    setVisible(false);
    onDirtyChange?.(false);
  }

  async function verify(action: "test" | "save") {
    setInputError("");
    if (action === "test" && !apiKey && !secretKey && hasKeys) {
      await run({ action });
      return;
    }
    const credentials = credentialsSchema.safeParse({ apiKey, secretKey });
    if (!credentials.success) {
      setInputError("Enter a valid Mailjet API Key and Secret Key.");
      return;
    }
    const success = await run({ action, credentials: credentials.data });
    setVisible(false);
    if (success && action === "save") {
      clearKeys();
      setUpdateDialogOpen(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void verify("save");
  }

  const locked = Boolean(busy || status?.syncing);
  const statusLabel =
    available && query.isPending
      ? "Checking…"
      : status?.connected
        ? "Connected"
        : query.isError
          ? "Unavailable"
          : hasKeys
            ? "Ready to test"
            : "Disconnected";

  const toastText = syncToast
    ? syncToast.kind === "error"
      ? `${syncToast.message} Check your credentials and retry.`
      : syncToast.count > 0
        ? `Synchronized ${syncToast.count} ${syncToast.count === 1 ? "campaign" : "campaigns"}.`
        : (status?.campaignCount ?? 0) > 0
          ? "Campaigns are already up to date."
          : "Sync completed — no campaigns retrieved."
    : null;

  const credentialInputs = (idPrefix: string) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-xs font-medium text-foreground">
        <span>API Key</span>
        <Input
          type="text"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={256}
          disabled={locked}
          value={apiKey}
          placeholder="Enter Mailjet API key"
          className="h-control rounded-control text-table"
          onChange={(event) => updateApiKey(event.target.value)}
        />
      </label>
      <div className="space-y-1">
        <label
          htmlFor={`${idPrefix}-secret`}
          className="block text-xs font-medium text-foreground"
        >
          Secret Key
        </label>
        <div className="relative">
          <Input
            id={`${idPrefix}-secret`}
            className="h-control rounded-control pr-9 text-table"
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            disabled={locked}
            spellCheck={false}
            autoCapitalize="none"
            maxLength={256}
            value={secretKey}
            placeholder="Enter Mailjet secret key"
            onChange={(event) => updateSecretKey(event.target.value)}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="absolute right-1 top-1 size-[30px]"
            aria-label={visible ? "Hide Secret Key" : "Show Secret Key"}
            onClick={() => setVisible(!visible)}
          >
            {visible ? (
              <EyeOff className="size-3.5" aria-hidden="true" />
            ) : (
              <Eye className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div id="mailjet" className="space-y-4 scroll-mt-4">
      {syncToast && toastText ? (
        <Toast tone={syncToast.kind === "error" ? "danger" : "success"} onDismiss={dismissSyncToast}>
          {toastText}
        </Toast>
      ) : null}

      {/* Mailjet Workspace Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-subsection font-semibold text-foreground">
            Mailjet Configuration
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Manage encrypted API credentials and manually synchronize email campaign reports.
          </p>
        </div>
        {(local || hasKeys) && canSync ? (
          <Button
            size="sm"
            className="shrink-0 gap-1.5"
            disabled={locked || !hasKeys || !status?.encryptionReady}
            onClick={() => void run({ action: "sync" })}
          >
            <RefreshCw
              className={cn("size-[15px]", busy === "sync" && "animate-spin")}
              aria-hidden="true"
            />
            <span>{busy === "sync" ? "Syncing…" : "Sync Now"}</span>
          </Button>
        ) : null}
      </div>

      <MailjetSyncProgressView
        state={sync}
        status={status}
        reconnect={() => void reconnect()}
      />

      {query.isError ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>{query.error.message}</span>
            <Button variant="outline" size="xs" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        </SectionMessage>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* Section 1: Connection Credentials */}
        <Card className="min-w-0 lg:col-span-7">
          <CardHeader className="h-[46px] px-4 py-0">
            <CardTitle className="text-sm font-semibold">
              Connection Credentials
            </CardTitle>
            <Badge variant={status?.connected ? "success" : "neutral"}>
              {statusLabel}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4 p-4">
            {!available ? (
              <p className="text-table text-muted-foreground">
                Sign in with an active workspace account to configure Mailjet credentials.
              </p>
            ) : null}

            {available && canConfigure && status && !status.encryptionReady ? (
              <p className="rounded-control border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Set the server encryption key before saving or using stored Mailjet credentials.
              </p>
            ) : null}

            {status?.connected ? (
              <div className="space-y-4">
                {status.secureStorage ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <ShieldCheck
                      className="size-4 shrink-0 text-success"
                      aria-hidden="true"
                    />
                    <span>Credentials stored encrypted at rest on the server.</span>
                  </div>
                ) : null}

                {canConfigure ? (
                  <>
                    <dl className="grid grid-cols-1 gap-3 rounded-[8px] border border-border bg-muted/25 p-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">
                          Saved API Key
                        </dt>
                        <dd
                          aria-label="Masked API Key"
                          className="mt-1 font-mono text-table text-foreground"
                        >
                          {MASK}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-medium text-muted-foreground">
                          Saved Secret Key
                        </dt>
                        <dd
                          aria-label="Masked Secret Key"
                          className="mt-1 font-mono text-table text-foreground"
                        >
                          {MASK}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-control gap-1.5 rounded-control px-3 text-table font-medium"
                        disabled={locked}
                        onClick={() => {
                          clearKeys();
                          setInputError("");
                          setUpdateDialogOpen(true);
                        }}
                      >
                        <KeyRound className="size-3.5" aria-hidden="true" />
                        <span>Update Credentials</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-control rounded-control px-3 text-table font-medium text-error hover:bg-error/10 hover:text-error"
                        disabled={locked}
                        onClick={() => setConfirmDisconnect(true)}
                      >
                        Disconnect
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Only administrators and project managers can update Mailjet credentials.
                  </p>
                )}
              </div>
            ) : available && canConfigure ? (
              <form onSubmit={save} autoComplete="off" className="space-y-3.5">
                {credentialInputs("mailjet-connect")}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-control rounded-control px-3 text-table font-medium"
                    disabled={locked}
                    onClick={() => void verify("test")}
                  >
                    {busy === "test" ? "Testing…" : "Test Connection"}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    className="h-control rounded-control px-3 text-table font-medium"
                    disabled={locked || !status?.encryptionReady}
                  >
                    {busy === "save" ? "Saving…" : "Save Integration"}
                  </Button>
                </div>
              </form>
            ) : null}

            {inputError || error ? (
              <p role="alert" className="text-xs text-error">
                {inputError || error}
              </p>
            ) : null}
            {message && !inputError ? (
              <p role="status" className="text-xs text-foreground">
                {message}
              </p>
            ) : null}
          </CardContent>
        </Card>

        {/* Section 2: Synchronization */}
        <Card className="min-w-0 lg:col-span-5">
          <CardHeader className="h-[46px] px-4 py-0">
            <CardTitle className="text-sm font-semibold">
              Synchronization
            </CardTitle>
            <span className="text-xs font-medium text-muted-foreground">
              Manual only
            </span>
          </CardHeader>
          <CardContent className="space-y-3.5 p-4">
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-[8px] border border-border bg-muted/25 p-3">
                <dt className="text-[11px] font-medium text-muted-foreground">
                  Last Successful Sync
                </dt>
                <dd className="mt-1 text-table font-medium text-foreground tabular-nums">
                  {status?.lastSyncAt
                    ? formatStatsRetrievedAt(status.lastSyncAt)
                    : "Never"}
                </dd>
              </div>
              <div className="rounded-[8px] border border-border bg-muted/25 p-3">
                <dt className="text-[11px] font-medium text-muted-foreground">
                  Retrieved Campaigns
                </dt>
                <dd className="mt-1 text-table font-medium text-foreground tabular-nums">
                  {number.format(status?.campaignCount ?? 0)}
                </dd>
              </div>
            </dl>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Mailjet campaign metrics and creatives synchronize manually on demand. Previously synchronized reports stay available even if credentials are rotated.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Update Credentials Dialog */}
      <Dialog
        open={updateDialogOpen}
        onOpenChange={(open) => {
          if (!open && !locked) {
            clearKeys();
            setInputError("");
            setUpdateDialogOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Update Mailjet Credentials</DialogTitle>
            <DialogDescription>
              Enter new Mailjet API credentials. Previously stored keys are never displayed.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={save} autoComplete="off" className="space-y-3.5">
            {credentialInputs("mailjet-update")}
            {inputError || error ? (
              <p role="alert" className="text-xs text-error">
                {inputError || error}
              </p>
            ) : null}
            {message && !inputError ? (
              <p role="status" className="text-xs text-foreground">
                {message}
              </p>
            ) : null}
            <DialogFooter className="flex-wrap sm:justify-between">
              <Button
                variant="outline"
                size="sm"
                className="h-control rounded-control px-3 text-table"
                disabled={locked}
                onClick={() => void verify("test")}
              >
                {busy === "test" ? "Testing…" : "Test Connection"}
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-control rounded-control px-3 text-table"
                  disabled={locked}
                  onClick={() => {
                    clearKeys();
                    setInputError("");
                    setUpdateDialogOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-control rounded-control px-3 text-table"
                  disabled={locked || !status?.encryptionReady}
                >
                  {busy === "save" ? "Saving…" : "Save Credentials"}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Disconnect Confirmation Dialog */}
      <Dialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Disconnect Mailjet?</DialogTitle>
            <DialogDescription>
              FynFlow will remove the saved credentials. Previously synchronized reports are retained. Reconnect the same Mailjet account to access them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-control rounded-control px-3 text-table"
              onClick={() => setConfirmDisconnect(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-control rounded-control px-3 text-table"
              onClick={() => {
                setConfirmDisconnect(false);
                setInputError("");
                clearKeys();
                setUpdateDialogOpen(false);
                void run({ action: "disconnect" });
              }}
            >
              Disconnect Mailjet
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function MailjetIntegrationCard({ local }: { local: boolean }) {
  const mailjet = useMailjet(undefined, local);
  return <MailjetWorkspace local={local} mailjet={mailjet} />;
}
