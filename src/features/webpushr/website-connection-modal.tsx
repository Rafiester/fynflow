"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Eye, EyeOff, Info, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage } from "@/components/ui/feedback";
import { Input, NativeSelect } from "@/components/ui/input";
import {
  type WebpushrEnvironment,
  type WebpushrWebsiteConnectionSummary,
} from "./connections-model";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  WEBPUSHR_COMMON_TIMEZONES,
  webpushrCredentialsSchema,
  webpushrWebsiteNameSchema,
  webpushrWebsiteUrlSchema,
} from "./model";

export type WebsiteConnectionModalMode =
  | "create"
  | "edit"
  | "replace_credentials"
  | "preferences";

export function WebsiteConnectionModal({
  open,
  mode,
  connection,
  busy,
  onOpenChange,
  onTestDraft,
  onCreate,
  onUpdate,
  onReplaceCredentials,
}: {
  open: boolean;
  mode: WebsiteConnectionModalMode;
  connection: WebpushrWebsiteConnectionSummary | null;
  busy: string | null;
  onOpenChange: (open: boolean) => void;
  onTestDraft: (creds: { apiKey: string; authToken: string }) => Promise<{
    ok: boolean;
    message: string;
  }>;
  onCreate: (input: {
    websiteName: string;
    websiteUrl: string;
    environment: WebpushrEnvironment;
    credentials: { apiKey: string; authToken: string };
    preferences: { timezone: string; defaultDeliveryTime: string; defaultAudience: "all_subscribers" };
    acknowledgeWebsiteIdentity: true;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdate: (
    id: string,
    revision: string,
    patch: {
      websiteName?: string;
      websiteUrl?: string;
      environment?: WebpushrEnvironment;
      deliveryEnabled?: boolean;
      preferences?: { timezone: string; defaultDeliveryTime: string; defaultAudience: "all_subscribers" };
    },
  ) => Promise<{ ok: boolean; error?: string }>;
  onReplaceCredentials: (
    id: string,
    revision: string,
    credentials: { apiKey: string; authToken: string },
    acknowledgeWebsiteIdentity: true,
  ) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [apiKey, setApiKey] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [websiteName, setWebsiteName] = useState(connection?.websiteName ?? "");
  const [websiteUrl, setWebsiteUrl] = useState(connection?.websiteUrl ?? "");
  const [environment, setEnvironment] = useState<WebpushrEnvironment>(
    connection?.environment ?? "staging",
  );
  const [timezone, setTimezone] = useState(
    connection?.timezone ?? DEFAULT_WEBPUSHR_TIMEZONE,
  );
  const [deliveryTime, setDeliveryTime] = useState(
    connection?.defaultDeliveryTime ?? DEFAULT_WEBPUSHR_DELIVERY_TIME,
  );
  const [deliveryEnabled, setDeliveryEnabled] = useState(
    connection?.deliveryEnabled ?? false,
  );
  const [ackIdentity, setAckIdentity] = useState(false);
  const [error, setError] = useState("");
  const [testOkMsg, setTestOkMsg] = useState("");

  const showCreds = mode === "create" || mode === "replace_credentials";
  const showIdentity = mode === "create" || mode === "edit";
  const showPrefs = mode === "create" || mode === "preferences";

  async function handleTest() {
    setError("");
    setTestOkMsg("");
    const parsed = webpushrCredentialsSchema.safeParse({ apiKey, authToken });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Enter valid API credentials.");
      return;
    }
    const res = await onTestDraft(parsed.data);
    if (!res.ok) setError(res.message);
    else setTestOkMsg(res.message);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");

    if (mode === "create") {
      const creds = webpushrCredentialsSchema.safeParse({ apiKey, authToken });
      if (!creds.success) {
        setError(creds.error.issues[0]?.message ?? "Enter valid REST API Key and Auth Token.");
        return;
      }
      const name = webpushrWebsiteNameSchema.safeParse(websiteName);
      if (!name.success) {
        setError(name.error.issues[0]?.message ?? "Enter a valid website name.");
        return;
      }
      const url = webpushrWebsiteUrlSchema.safeParse(websiteUrl);
      if (!url.success) {
        setError(url.error.issues[0]?.message ?? "Enter a valid HTTPS website origin.");
        return;
      }
      if (!ackIdentity) {
        setError("Confirm that these credentials belong to the specified website URL.");
        return;
      }
      const res = await onCreate({
        websiteName: name.data,
        websiteUrl: url.data,
        environment,
        credentials: creds.data,
        preferences: {
          timezone,
          defaultDeliveryTime: deliveryTime,
          defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
        },
        acknowledgeWebsiteIdentity: true,
      });
      if (!res.ok) setError(res.error ?? "Could not save website connection.");
      else onOpenChange(false);
      return;
    }

    if (!connection) return;

    if (mode === "edit") {
      const name = webpushrWebsiteNameSchema.safeParse(websiteName);
      if (!name.success) {
        setError(name.error.issues[0]?.message ?? "Enter a valid website name.");
        return;
      }
      const url = webpushrWebsiteUrlSchema.safeParse(websiteUrl);
      if (!url.success) {
        setError(url.error.issues[0]?.message ?? "Enter a valid HTTPS website origin.");
        return;
      }
      const res = await onUpdate(connection.id, connection.revision, {
        websiteName: name.data,
        websiteUrl: url.data,
        environment,
      });
      if (!res.ok) setError(res.error ?? "Could not update website.");
      else onOpenChange(false);
      return;
    }

    if (mode === "preferences") {
      const res = await onUpdate(connection.id, connection.revision, {
        deliveryEnabled,
        preferences: {
          timezone,
          defaultDeliveryTime: deliveryTime,
          defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
        },
      });
      if (!res.ok) setError(res.error ?? "Could not update delivery preferences.");
      else onOpenChange(false);
      return;
    }

    if (mode === "replace_credentials") {
      const creds = webpushrCredentialsSchema.safeParse({ apiKey, authToken });
      if (!creds.success) {
        setError(creds.error.issues[0]?.message ?? "Enter valid replacement credentials.");
        return;
      }
      if (!ackIdentity) {
        setError("Confirm that these replacement credentials belong to this website.");
        return;
      }
      const res = await onReplaceCredentials(
        connection.id,
        connection.revision,
        creds.data,
        true,
      );
      if (!res.ok) setError(res.error ?? "Could not replace credentials.");
      else onOpenChange(false);
    }
  }

  const title =
    mode === "create"
      ? "Add Website"
      : mode === "edit"
        ? "Edit Website"
        : mode === "replace_credentials"
          ? "Replace Credentials"
          : "Delivery Preferences";

  const isBusy = Boolean(busy);

  return (
    <Dialog open={open} onOpenChange={(o) => !isBusy && onOpenChange(o)}>
      <DialogContent className="flex max-h-[90dvh] max-w-xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0 [overflow-wrap:anywhere]">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "Connect a website to Webpushr."
              : connection
                ? `${connection.websiteName} (${connection.websiteUrl})`
                : ""}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-col text-xs">
          <div className="min-h-0 space-y-3.5 overflow-y-auto overscroll-contain px-1 py-1">
          {showCreds ? (
            <div className="space-y-3 rounded-panel border border-border bg-muted/20 p-3">
              <div className="flex items-start gap-2 text-[11px] text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Webpushr verifies credentials only. Confirm the website domain manually.
                </span>
              </div>

              <div className="min-w-0 space-y-1">
                <label htmlFor="wp-conn-api-key" className="block font-medium text-foreground">
                  REST API Key
                </label>
                <div className="relative">
                  <Input
                    id="wp-conn-api-key"
                    type={showKey ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    value={apiKey}
                    disabled={isBusy}
                    placeholder={connection?.apiKeyMask ?? "Enter REST API Key"}
                    className="pr-9"
                    onChange={(e) => {
                      setError("");
                      setAckIdentity(false);
                      setTestOkMsg("");
                      setApiKey(e.target.value);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="absolute right-1 top-1 h-7 w-7"
                    aria-label={showKey ? "Hide API Key" : "Show API Key"}
                    onClick={() => setShowKey((v) => !v)}
                  >
                    {showKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </Button>
                </div>
              </div>

              <div className="min-w-0 space-y-1">
                <label htmlFor="wp-conn-auth-token" className="block font-medium text-foreground">
                  Authentication Token
                </label>
                <div className="relative">
                  <Input
                    id="wp-conn-auth-token"
                    type={showToken ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    value={authToken}
                    disabled={isBusy}
                    placeholder={connection?.credentialsConfigured ? "••••••••" : "Enter Authentication Token"}
                    className="pr-9"
                    onChange={(e) => {
                      setError("");
                      setAckIdentity(false);
                      setTestOkMsg("");
                      setAuthToken(e.target.value);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="absolute right-1 top-1 h-7 w-7"
                    aria-label={showToken ? "Hide Authentication Token" : "Show Authentication Token"}
                    onClick={() => setShowToken((v) => !v)}
                  >
                    {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={isBusy || !apiKey.trim() || !authToken.trim()}
                  onClick={() => void handleTest()}
                >
                  {busy === "test_draft" ? (
                    <>
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      <span>Testing…</span>
                    </>
                  ) : (
                    "Test Connection"
                  )}
                </Button>
                {testOkMsg ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-status-success-foreground">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    <span>Credentials verified</span>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {showIdentity ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <label htmlFor="wp-conn-name" className="block font-medium text-foreground">
                  Website Name
                </label>
                <Input
                  id="wp-conn-name"
                  value={websiteName}
                  disabled={isBusy}
                  placeholder="Enter website name"
                  onChange={(e) => {
                    setError("");
                    setWebsiteName(e.target.value);
                  }}
                />
              </div>

              <div className="min-w-0 space-y-1 sm:col-span-2 sm:row-start-2">
                <label htmlFor="wp-conn-url" className="block font-medium text-foreground">
                  Website URL (HTTPS)
                </label>
                <Input
                  id="wp-conn-url"
                  type="url"
                  value={websiteUrl}
                  disabled={isBusy}
                  placeholder="https://example.com"
                  onChange={(e) => {
                    setError("");
                    setAckIdentity(false);
                    setWebsiteUrl(e.target.value);
                  }}
                />
              </div>

              <div className="min-w-0 space-y-1">
                <label htmlFor="wp-conn-env" className="block font-medium text-foreground">
                  Environment
                </label>
                <NativeSelect
                  className="w-full min-w-0 truncate"
                  id="wp-conn-env"
                  value={environment}
                  disabled={isBusy}
                  onChange={(e) => setEnvironment(e.target.value as WebpushrEnvironment)}
                >
                  <option value="production">Production</option>
                  <option value="staging">Staging</option>
                  <option value="development">Development</option>
                </NativeSelect>
              </div>
            </div>
          ) : null}

          {showPrefs ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <label htmlFor="wp-conn-tz" className="block font-medium text-foreground">
                  Timezone
                </label>
                <NativeSelect
                  className="w-full min-w-0 truncate"
                  id="wp-conn-tz"
                  value={timezone}
                  disabled={isBusy}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  {WEBPUSHR_COMMON_TIMEZONES.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="min-w-0 space-y-1">
                <label htmlFor="wp-conn-time" className="block font-medium text-foreground">
                  Default Delivery Time
                </label>
                <Input
                  id="wp-conn-time"
                  type="time"
                  value={deliveryTime}
                  disabled={isBusy}
                  onChange={(e) => setDeliveryTime(e.target.value)}
                />
              </div>
              {mode === "preferences" ? (
                <label className="flex items-start justify-between gap-3 rounded-panel border border-border bg-muted/20 p-3 sm:col-span-2">
                  <div>
                    <span className="block font-medium text-foreground">
                      Per-Website Delivery Permission
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Default disabled. Always subordinate to global server execution flags.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={deliveryEnabled}
                    disabled={isBusy}
                    onChange={(e) => setDeliveryEnabled(e.target.checked)}
                    className="mt-0.5 size-4 accent-primary"
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          {mode === "replace_credentials" ? (
            <SectionMessage tone="warning">
              Replacing credentials upgrades encryption to v2 AAD, disables per-website delivery,
              and requires reapproval before scheduling existing campaigns.
            </SectionMessage>
          ) : null}

          {showCreds ? (
            <label className="flex items-start gap-2 rounded-panel border border-border bg-muted/15 p-2.5 text-[11px]">
              <input
                type="checkbox"
                checked={ackIdentity}
                disabled={isBusy}
                onChange={(e) => {
                  setError("");
                  setAckIdentity(e.target.checked);
                }}
                className="mt-0.5 size-3.5 shrink-0 accent-primary"
              />
              <span className="text-foreground">
                I confirm that these API credentials belong to{" "}
                <strong className="[overflow-wrap:anywhere]">{websiteUrl.trim() || connection?.websiteUrl || "this website"}</strong>.
              </span>
            </label>
          ) : null}

          {error ? <SectionMessage tone="danger">{error}</SectionMessage> : null}

          </div>
          <DialogFooter className="mt-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isBusy}>
              {mode === "create"
                ? "Save Website"
                : mode === "replace_credentials"
                  ? "Replace Credentials"
                  : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
