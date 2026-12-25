"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuthSession } from "@/hooks/use-auth-context";
import { canConfigureIntegrations } from "@/lib/auth/permissions";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { ImageStorageTab } from "./storage/image-storage-tab";
import { WebsiteConnectionsManager } from "./website-connections-manager";
import {
  DEFAULT_WEBPUSHR_AUDIENCE,
  DEFAULT_WEBPUSHR_DELIVERY_TIME,
  DEFAULT_WEBPUSHR_TIMEZONE,
  WEBPUSHR_COMMON_TIMEZONES,
  webpushrCredentialsSchema,
  webpushrDeliveryTimeSchema,
  webpushrWebsiteNameSchema,
  webpushrWebsiteUrlSchema,
  type WebpushrStatus,
} from "./model";
import type { useWebpushr } from "./use-webpushr";

const MASK = "••••••••";

export type WebpushrHookState = ReturnType<typeof useWebpushr>;

export function resolveWebpushrBadge(
  status: WebpushrStatus | undefined,
  opts: {
    available: boolean;
    isPending: boolean;
    isError: boolean;
    lastTestErrorCode?: string | null;
  },
): {
  label: string;
  variant: "neutral" | "success" | "warning" | "error";
} {
  if (opts.available && opts.isPending) {
    return { label: "Checking…", variant: "neutral" };
  }
  if (opts.isError) {
    return { label: "Verification Failed", variant: "error" };
  }
  if (opts.lastTestErrorCode === "invalid_credentials") {
    return { label: "Verification Failed", variant: "error" };
  }
  if (opts.lastTestErrorCode === "provider_unavailable" || opts.lastTestErrorCode === "rate_limited") {
    return { label: "Verification Failed", variant: "warning" };
  }
  if (!status) {
    return { label: "Not Connected", variant: "neutral" };
  }
  if (status.state === "configuration_required" || !status.encryptionReady) {
    return { label: "Configuration Required", variant: "warning" };
  }
  if (status.state === "connected" && status.connected) {
    return { label: "Connected", variant: "success" };
  }
  if (status.state === "verification_failed") {
    return { label: "Verification Failed", variant: "error" };
  }
  return { label: "Not Connected", variant: "neutral" };
}

function formatHostname(origin: string | null): string {
  if (!origin) return "—";
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
}

export function WebpushrWorkspace({
  webpushr,
  local = false,
  onDirtyChange,
  onDemoModeChange,
}: {
  webpushr: WebpushrHookState;
  local?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onDemoModeChange?: (demo: boolean) => void;
}) {
  const { effectiveRole } = useAuthSession();
  const { query, run, busy, error, message, lastErrorCode, available, clearFeedback } = webpushr;
  const status = query.data;
  const canConfigure = status?.permissions.canConfigure ?? canConfigureIntegrations(effectiveRole);
  const isConnected = Boolean(status?.connected);

  const [websiteName, setWebsiteName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [showAuthToken, setShowAuthToken] = useState(false);

  const [timezone, setTimezone] = useState<string>(DEFAULT_WEBPUSHR_TIMEZONE);
  const [deliveryTime, setDeliveryTime] = useState<string>(DEFAULT_WEBPUSHR_DELIVERY_TIME);

  const [replaceDialogOpen, setReplaceDialogOpen] = useState(false);
  const [disconnectDialogOpen, setDisconnectDialogOpen] = useState(false);
  const [inputError, setInputError] = useState("");
  const [prefError, setPrefError] = useState("");
  const [innerTab, setInnerTab] = useState<"configuration" | "storage">("configuration");
  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  useEffect(() => {
    if (!status) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Legacy singleton form sync preserved until removal
    setTimezone(status.timezone || DEFAULT_WEBPUSHR_TIMEZONE);
    setDeliveryTime(status.defaultDeliveryTime || DEFAULT_WEBPUSHR_DELIVERY_TIME);
    if (status.websiteName && !apiKey && !authToken) {
      setWebsiteName(status.websiteName);
    }
    if (status.websiteUrl && !apiKey && !authToken) {
      setWebsiteUrl(status.websiteUrl);
    }
  }, [status, apiKey, authToken]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notifyDirty = (nextKey: string, nextToken: string) => {
    onDirtyChange?.(Boolean(nextKey.trim() || nextToken.trim()));
  };

  const clearPlaintextCredentials = () => {
    setApiKey("");
    setAuthToken("");
    setShowApiKey(false);
    setShowAuthToken(false);
    onDirtyChange?.(false);
  };

  const locked = Boolean(busy);
  const badge = resolveWebpushrBadge(status, {
    available,
    isPending: query.isPending,
    isError: query.isError,
    lastTestErrorCode: lastErrorCode,
  });

  const timezoneOptions = WEBPUSHR_COMMON_TIMEZONES.some((t) => t.value === timezone)
    ? WEBPUSHR_COMMON_TIMEZONES
    : [{ value: timezone, label: timezone }, ...WEBPUSHR_COMMON_TIMEZONES];

  async function handleTest() {
    setInputError("");
    if (!apiKey.trim() && !authToken.trim() && status?.credentialsConfigured) {
      const ok = await run({ action: "test" });
      if (ok) {
        setToast({ tone: "success", text: "Webpushr connection verified." });
      }
      return;
    }
    const parsed = webpushrCredentialsSchema.safeParse({ apiKey, authToken });
    if (!parsed.success) {
      setInputError("Enter a valid REST API Key and Authentication Token.");
      return;
    }
    const ok = await run({ action: "test", credentials: parsed.data });
    if (ok) {
      setToast({ tone: "success", text: "Webpushr credentials authorized." });
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInputError("");
    const parsedName = webpushrWebsiteNameSchema.safeParse(websiteName);
    if (!parsedName.success) {
      setInputError(parsedName.error.issues[0]?.message ?? "Enter a valid Website Name.");
      return;
    }
    const parsedUrl = webpushrWebsiteUrlSchema.safeParse(websiteUrl);
    if (!parsedUrl.success) {
      setInputError(parsedUrl.error.issues[0]?.message ?? "Enter a valid HTTPS Website URL.");
      return;
    }
    const parsedCreds = webpushrCredentialsSchema.safeParse({ apiKey, authToken });
    if (!parsedCreds.success) {
      setInputError("Enter a valid REST API Key and Authentication Token.");
      return;
    }
    const ok = await run({
      action: "save",
      websiteName: parsedName.data,
      websiteUrl: parsedUrl.data,
      credentials: parsedCreds.data,
      preferences: {
        timezone,
        defaultDeliveryTime: deliveryTime,
        defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
      },
    });
    if (ok) {
      clearPlaintextCredentials();
      setToast({ tone: "success", text: "Webpushr configuration saved." });
    }
  }

  async function handleReplaceCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInputError("");
    const parsedCreds = webpushrCredentialsSchema.safeParse({ apiKey, authToken });
    if (!parsedCreds.success) {
      setInputError("Enter a valid REST API Key and Authentication Token.");
      return;
    }
    const parsedName = websiteName.trim() ? webpushrWebsiteNameSchema.safeParse(websiteName) : null;
    if (parsedName && !parsedName.success) {
      setInputError(parsedName.error.issues[0]?.message ?? "Enter a valid Website Name.");
      return;
    }
    const parsedUrl = websiteUrl.trim() ? webpushrWebsiteUrlSchema.safeParse(websiteUrl) : null;
    if (parsedUrl && !parsedUrl.success) {
      setInputError(parsedUrl.error.issues[0]?.message ?? "Enter a valid HTTPS Website URL.");
      return;
    }
    const ok = await run({
      action: "replace_credentials",
      websiteName: parsedName?.data,
      websiteUrl: parsedUrl?.data,
      credentials: parsedCreds.data,
    });
    if (ok) {
      clearPlaintextCredentials();
      setReplaceDialogOpen(false);
      setToast({ tone: "success", text: "Webpushr credentials updated." });
    }
  }

  async function handleSavePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPrefError("");
    const parsedTime = webpushrDeliveryTimeSchema.safeParse(deliveryTime);
    if (!parsedTime.success) {
      setPrefError(parsedTime.error.issues[0]?.message ?? "Enter a valid 24-hour time.");
      return;
    }
    let nextName: string | undefined;
    let nextUrl: string | undefined;
    if (isConnected && (websiteName.trim() || websiteUrl.trim())) {
      const pn = webpushrWebsiteNameSchema.safeParse(websiteName);
      const pu = webpushrWebsiteUrlSchema.safeParse(websiteUrl);
      if (!pn.success || !pu.success) {
        setPrefError("Enter a valid Website Name and HTTPS Website URL.");
        return;
      }
      nextName = pn.data;
      nextUrl = pu.data;
    }
    const ok = await run({
      action: "update_preferences",
      websiteName: nextName,
      websiteUrl: nextUrl,
      timezone,
      defaultDeliveryTime: parsedTime.data,
      defaultAudience: DEFAULT_WEBPUSHR_AUDIENCE,
    });
    if (ok) {
      setToast({ tone: "success", text: "Default delivery preferences saved." });
    }
  }

  async function handleDisconnect() {
    setDisconnectDialogOpen(false);
    setInputError("");
    clearPlaintextCredentials();
    setReplaceDialogOpen(false);
    const ok = await run({ action: "disconnect" });
    if (ok) {
      setWebsiteName("");
      setWebsiteUrl("");
      setToast({ tone: "success", text: "Webpushr disconnected." });
    }
  }

  const renderCredentialFields = (prefix: string) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <label htmlFor={`${prefix}-api-key`} className="block text-xs font-medium text-foreground">
          REST API Key
        </label>
        <div className="relative">
          <Input
            id={`${prefix}-api-key`}
            type={showApiKey ? "text" : "password"}
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={512}
            disabled={locked}
            value={apiKey}
            placeholder={status?.credentialsConfigured ? MASK : "Enter REST API Key"}
            className="pr-9 text-table"
            onChange={(event) => {
              setInputError("");
              clearFeedback();
              setApiKey(event.target.value);
              notifyDirty(event.target.value, authToken);
            }}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="absolute right-1 top-1 h-7 w-7"
            aria-label={showApiKey ? "Hide REST API Key" : "Show REST API Key"}
            onClick={() => setShowApiKey((prev) => !prev)}
          >
            {showApiKey ? (
              <EyeOff className="size-3.5" aria-hidden="true" />
            ) : (
              <Eye className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor={`${prefix}-auth-token`} className="block text-xs font-medium text-foreground">
          Authentication Token
        </label>
        <div className="relative">
          <Input
            id={`${prefix}-auth-token`}
            type={showAuthToken ? "text" : "password"}
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={512}
            disabled={locked}
            value={authToken}
            placeholder={status?.credentialsConfigured ? MASK : "Enter Authentication Token"}
            className="pr-9 text-table"
            onChange={(event) => {
              setInputError("");
              clearFeedback();
              setAuthToken(event.target.value);
              notifyDirty(apiKey, event.target.value);
            }}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="absolute right-1 top-1 h-7 w-7"
            aria-label={showAuthToken ? "Hide Authentication Token" : "Show Authentication Token"}
            onClick={() => setShowAuthToken((prev) => !prev)}
          >
            {showAuthToken ? (
              <EyeOff className="size-3.5" aria-hidden="true" />
            ) : (
              <Eye className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );

  const renderWebsiteFields = (prefix: string) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <label htmlFor={`${prefix}-site-name`} className="block text-xs font-medium text-foreground">
          Website Name
        </label>
        <Input
          id={`${prefix}-site-name`}
          type="text"
          maxLength={120}
          disabled={locked}
          value={websiteName}
          placeholder="Suzuki Indonesia"
          className="text-table"
          onChange={(event) => {
            setInputError("");
            setWebsiteName(event.target.value);
          }}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor={`${prefix}-site-url`} className="block text-xs font-medium text-foreground">
          Website URL
        </label>
        <Input
          id={`${prefix}-site-url`}
          type="url"
          maxLength={2048}
          disabled={locked}
          value={websiteUrl}
          placeholder="https://suzuki.co.id"
          className="text-table"
          onChange={(event) => {
            setInputError("");
            setWebsiteUrl(event.target.value);
          }}
        />
      </div>
    </div>
  );

  return (
    <div id="webpushr" className="space-y-4 scroll-mt-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      <div className="flex flex-col gap-1">
        <h2 className="text-subsection font-semibold text-foreground">
          Webpushr
        </h2>
        <p className="text-xs text-muted-foreground">
          Connect your Webpushr account to manage push notification campaigns, delivery settings, and image storage.
        </p>
      </div>

      <Tabs
        value={canConfigure ? innerTab : "configuration"}
        onValueChange={(value) => {
          if (value === "configuration" || (value === "storage" && canConfigure)) {
            setInnerTab(value);
          }
        }}
        className="w-full min-w-0 space-y-4"
      >
        <TabsList aria-label="Webpushr sections" className="gap-1">
          <TabsTrigger value="configuration" className="min-h-9 px-3 text-table">
            Configuration
          </TabsTrigger>
          {canConfigure ? (
            <TabsTrigger value="storage" className="min-h-9 px-3 text-table">
              Image Storage
            </TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="configuration" className="mt-0 space-y-4">
          <WebsiteConnectionsManager
            local={local}
            canConfigure={canConfigure}
            credentialStorageMode={status?.storageMode ?? null}
            onDemoModeChange={onDemoModeChange}
          />
          {status?.websiteName || status?.credentialsConfigured ? (
          <details className="rounded-control border-s-2 border-border-strong bg-muted/50 px-3 py-2 text-table">
            <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
              Legacy Single-Website Connection (Read-only Compatibility &amp; Recovery)
            </summary>
            <div className="mt-3 space-y-4">
          {query.isError ? (
            <SectionMessage tone="danger" role="alert">
              <div className="flex flex-wrap items-center gap-2">
                <span>{query.error.message}</span>
                <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
                  Retry
                </Button>
              </div>
            </SectionMessage>
          ) : null}

          <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        {/* Left: Connection Credentials & Website Configuration */}
        <Card className="flex min-w-0 flex-col lg:col-span-7">
          <CardHeader className="min-h-12 flex-row items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <CardTitle className="text-sm font-semibold">
              Connection &amp; Website Configuration
            </CardTitle>
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-4 p-4">
            {!available ? (
              <p className="text-table text-muted-foreground">
                Sign in with an active workspace account to view Webpushr connection status.
              </p>
            ) : null}

            {available && canConfigure && status && !status.encryptionReady ? (
              <SectionMessage tone="warning">
                Set <code>WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY</code> (32-byte Base64) on the server before saving Webpushr credentials.
              </SectionMessage>
            ) : null}

            <dl className="grid grid-cols-2 gap-3 rounded-panel border border-border bg-muted/25 p-3 text-xs sm:grid-cols-4">
              <div className="min-w-0">
                <dt className="text-[11px] text-muted-foreground">Website</dt>
                <dd className="mt-0.5 truncate font-medium text-foreground">
                  {status?.websiteName ?? "—"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted-foreground">Domain</dt>
                <dd className="mt-0.5 truncate font-medium text-foreground">
                  {formatHostname(status?.websiteUrl ?? null)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted-foreground">Last Verified</dt>
                <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums" suppressHydrationWarning>
                  {status?.verifiedAt ? formatTimestampJakarta(status.verifiedAt) : "Never"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted-foreground">Credential Storage</dt>
                <dd className="mt-0.5 truncate font-medium text-foreground">
                  {status?.storageMode === "local_encrypted"
                    ? "Local File (Encrypted)"
                    : status?.storageMode === "hosted_supabase"
                      ? "Supabase (Encrypted)"
                      : "—"}
                </dd>
              </div>
            </dl>

            {status?.updatedAt ? (
              <p className="text-[11px] text-muted-foreground tabular-nums" suppressHydrationWarning>
                Last updated: {formatTimestampJakarta(status.updatedAt)}
              </p>
            ) : null}

            {isConnected ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="size-4 shrink-0 text-status-success-icon" aria-hidden="true" />
                  <span>Credentials stored encrypted at rest on the server and never sent back to the browser.</span>
                </div>

                <dl className="grid grid-cols-1 gap-3 rounded-panel border border-border bg-muted/25 p-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] font-medium text-muted-foreground">Saved REST API Key</dt>
                    <dd aria-label="Masked REST API Key" className="mt-1 font-mono text-table text-foreground">
                      {MASK}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-muted-foreground">Saved Authentication Token</dt>
                    <dd aria-label="Masked Authentication Token" className="mt-1 font-mono text-table text-foreground">
                      {MASK}
                    </dd>
                  </div>
                </dl>

                {canConfigure ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={locked}
                      onClick={() => void handleTest()}
                    >
                      {busy === "test" ? "Testing…" : "Test Connection"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      disabled={locked || !status?.encryptionReady}
                      onClick={() => {
                        clearPlaintextCredentials();
                        setInputError("");
                        clearFeedback();
                        setReplaceDialogOpen(true);
                      }}
                    >
                      <KeyRound className="size-3.5" aria-hidden="true" />
                      <span>Replace Credentials</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-status-danger-foreground hover:bg-status-danger-surface"
                      disabled={locked}
                      onClick={() => setDisconnectDialogOpen(true)}
                    >
                      Disconnect
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Only administrators can configure credentials, test connections, update defaults, or disconnect Webpushr.
                  </p>
                )}
              </div>
            ) : available && canConfigure ? (
              <form onSubmit={handleSave} autoComplete="off" className="flex flex-1 flex-col gap-3.5">
                {renderWebsiteFields("webpushr-connect")}
                {renderCredentialFields("webpushr-connect")}

                <p className="text-xs text-muted-foreground">
                  Find your credentials in Webpushr → Integration → API Keys.{" "}
                  <a
                    href="https://app.webpushr.com/"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 font-medium text-link hover:underline"
                  >
                    Open Webpushr
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Make sure these credentials belong to the selected website. Domain is not verified automatically.
                </p>

                <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={locked}
                    onClick={() => void handleTest()}
                  >
                    {busy === "test" ? "Testing…" : "Test Connection"}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={locked || !status?.encryptionReady}
                  >
                    {busy === "save" ? "Saving…" : "Save Configuration"}
                  </Button>
                </div>
              </form>
            ) : available ? (
              <p className="text-xs text-muted-foreground">
                Only administrators can configure the Webpushr integration.
              </p>
            ) : null}

            {inputError || error ? (
              <p role="alert" className="text-xs text-status-danger-foreground">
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

        {/* Right: Delivery Defaults */}
        <Card className="flex min-w-0 flex-col lg:col-span-5">
          <CardHeader className="min-h-12 flex-row items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <CardTitle className="text-sm font-semibold">
              Delivery Defaults
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col p-4">
            <form onSubmit={handleSavePreferences} className="flex flex-1 flex-col gap-3.5">
              <div className="space-y-1">
                <label htmlFor="webpushr-timezone" className="block text-xs font-medium text-foreground">
                  Timezone
                </label>
                <Select
                  value={timezone}
                  disabled={!canConfigure || locked}
                  onValueChange={(nextTz) => {
                    setPrefError("");
                    setTimezone(nextTz);
                  }}
                >
                  <SelectTrigger id="webpushr-timezone" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {timezoneOptions.map((tz) => (
                      <SelectItem key={tz.value} value={tz.value}>
                        {tz.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label htmlFor="webpushr-delivery-time" className="block text-xs font-medium text-foreground">
                  Delivery Time (24-hour)
                </label>
                <div className="flex w-full items-center gap-2">
                  <Input
                    id="webpushr-delivery-time"
                    type="time"
                    step={60}
                    value={deliveryTime}
                    disabled={!canConfigure || locked}
                    className="h-9 min-w-0 flex-1 tabular-nums"
                    onChange={(event) => {
                      setPrefError("");
                      setDeliveryTime(event.target.value);
                    }}
                  />
                  {timezone === "Asia/Jakarta" ? (
                    <Badge variant="neutral" className="shrink-0">
                      WIB
                    </Badge>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="webpushr-audience" className="block text-xs font-medium text-foreground">
                  Audience
                </label>
                <Select value={DEFAULT_WEBPUSHR_AUDIENCE} disabled>
                  <SelectTrigger id="webpushr-audience" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_WEBPUSHR_AUDIENCE}>All Subscribers</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <p className="text-xs text-muted-foreground">
                These defaults apply to new campaigns.
              </p>

              {prefError ? (
                <p role="alert" className="text-xs text-status-danger-foreground">
                  {prefError}
                </p>
              ) : null}

              {canConfigure ? (
                <div className="mt-auto pt-2">
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={locked || !available}
                  >
                    {busy === "update_preferences" ? "Saving…" : "Save Preferences"}
                  </Button>
                </div>
              ) : null}
            </form>
          </CardContent>
        </Card>
      </div>
            </div>
          </details>
          ) : null}
        </TabsContent>

        {canConfigure ? (
          <TabsContent value="storage" className="mt-0">
            <ImageStorageTab local={local} />
          </TabsContent>
        ) : null}
      </Tabs>

      {/* Replace Credentials Dialog */}
      <Dialog
        open={replaceDialogOpen}
        onOpenChange={(open) => {
          if (!open && !locked) {
            clearPlaintextCredentials();
            setInputError("");
            setReplaceDialogOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Replace Webpushr Credentials</DialogTitle>
            <DialogDescription>
              New credentials are verified with Webpushr before replacing your active configuration.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReplaceCredentials} autoComplete="off" className="space-y-3.5">
            {renderWebsiteFields("webpushr-replace")}
            {renderCredentialFields("webpushr-replace")}
            <p className="text-[11px] text-muted-foreground">
              Webpushr credentials are site-specific. Confirm Website Name and URL match the new credentials.
            </p>
            {inputError || error ? (
              <p role="alert" className="text-xs text-status-danger-foreground">
                {inputError || error}
              </p>
            ) : null}
            <DialogFooter className="flex-wrap sm:justify-between">
              <Button
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => void handleTest()}
              >
                {busy === "test" ? "Testing…" : "Test Connection"}
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked}
                  onClick={() => {
                    clearPlaintextCredentials();
                    setInputError("");
                    setReplaceDialogOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={locked || !status?.encryptionReady}
                >
                  {busy === "replace_credentials" ? "Saving…" : "Save New Credentials"}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Disconnect Confirmation Dialog */}
      <Dialog open={disconnectDialogOpen} onOpenChange={setDisconnectDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Disconnect Webpushr?</DialogTitle>
            <DialogDescription>
              FynFlow will remove the saved Webpushr credentials and website mapping from this workspace. Your external Webpushr account and existing Push Notification Reports will not be affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={locked}
              onClick={() => setDisconnectDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={locked}
              onClick={() => void handleDisconnect()}
            >
              {busy === "disconnect" ? "Disconnecting…" : "Disconnect Webpushr"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
