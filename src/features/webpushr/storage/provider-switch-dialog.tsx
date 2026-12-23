"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, Loader2, ShieldCheck, XCircle } from "lucide-react";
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
import { formatBytes } from "../images/image-validation";
import type { StorageMigrationPreflight } from "./storage-model";
import type { StorageProviderCardDescriptor } from "./storage-provider-cards";

export function ProviderSwitchDialog({
  open,
  targetCard,
  sourceLabel,
  totalExistingAssets,
  preflight,
  preflightLoading,
  busy,
  onOpenChange,
  onConfirmSwitchOnly,
  onConfirmSwitchAndMigrate,
}: {
  open: boolean;
  targetCard: StorageProviderCardDescriptor | null;
  sourceLabel: string;
  totalExistingAssets: number;
  preflight: StorageMigrationPreflight | null;
  preflightLoading: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmSwitchOnly: () => void;
  onConfirmSwitchAndMigrate: () => void;
}) {
  const [mode, setMode] = useState<"switch_only" | "switch_and_migrate">("switch_only");
  const [confirmed, setConfirmed] = useState(false);

  const hasExistingAssets = totalExistingAssets > 0;
  const eligibleCount = preflight?.eligibleCount ?? 0;
  const canStartMigration =
    Boolean(preflight?.targetVerified) && eligibleCount > 0 && confirmed && !busy;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {hasExistingAssets ? "Switch Storage Provider" : "Switch Storage?"}
          </DialogTitle>
          <DialogDescription>
            {targetCard ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <strong className="font-medium text-foreground">{sourceLabel}</strong>
                <ArrowRight className="size-3.5" aria-hidden="true" />
                <strong className="font-medium text-foreground">{targetCard.title}</strong>
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {!hasExistingAssets ? (
          <p className="text-xs text-muted-foreground">
            There are no existing managed campaign images to migrate. Switching sets{" "}
            <strong className="font-medium text-foreground">{targetCard?.title}</strong> as the
            default provider for future uploads immediately without redeployment.
          </p>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setMode("switch_only");
                  setConfirmed(false);
                }}
                className={`rounded-panel border p-3 text-left transition-colors ${
                  mode === "switch_only"
                    ? "border-primary bg-primary/[0.03]"
                    : "border-border hover:border-border-strong"
                }`}
              >
                <span className="block font-semibold text-foreground">Switch Only</span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  New uploads go to {targetCard?.title}. Existing images stay in their current
                  providers and keep serving normally.
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode("switch_and_migrate");
                  setConfirmed(false);
                }}
                className={`rounded-panel border p-3 text-left transition-colors ${
                  mode === "switch_and_migrate"
                    ? "border-primary bg-primary/[0.03]"
                    : "border-border hover:border-border-strong"
                }`}
              >
                <span className="block font-semibold text-foreground">Switch &amp; Migrate</span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  Switch default for new uploads and start resumable, SHA-256 verified transfer
                  with 7-day source recovery.
                </span>
              </button>
            </div>

            {mode === "switch_and_migrate" ? (
              <div className="space-y-2.5 rounded-panel border border-border bg-muted/25 p-3">
                {preflightLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    <span>Verifying target storage and scanning eligible assets…</span>
                  </div>
                ) : preflight ? (
                  <>
                    <div className="flex items-center gap-1.5 font-medium">
                      {preflight.targetVerified ? (
                        <>
                          <CheckCircle2 className="size-3.5 text-status-success-icon" aria-hidden="true" />
                          <span className="text-status-success-foreground">
                            Destination verified (read &amp; write)
                          </span>
                        </>
                      ) : (
                        <>
                          <XCircle className="size-3.5 text-status-danger-icon" aria-hidden="true" />
                          <span className="text-status-danger-foreground">
                            {preflight.targetError ?? "Destination verification failed"}
                          </span>
                        </>
                      )}
                    </div>

                    <dl className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                      <div>
                        <dt className="text-muted-foreground">Eligible</dt>
                        <dd className="font-semibold text-foreground tabular-nums">
                          {preflight.eligibleCount}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Transfer Size</dt>
                        <dd className="font-semibold text-foreground tabular-nums">
                          {formatBytes(preflight.transferBytes)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Protected / Skip</dt>
                        <dd className="font-semibold text-foreground tabular-nums">
                          {preflight.protectedSkippedCount}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Published URLs</dt>
                        <dd className="font-semibold text-foreground tabular-nums">
                          {preflight.publishedUrlCount}
                        </dd>
                      </div>
                    </dl>

                    <SectionMessage tone="info">
                      <span className="inline-flex items-start gap-1.5 text-[11px]">
                        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Original copies are retained for {preflight.retentionDays} days for
                          rollback. Published image URLs stay unchanged and no campaign approval
                          or delivery is triggered.
                        </span>
                      </span>
                    </SectionMessage>

                    <label className="flex items-start gap-2 pt-0.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        disabled={!preflight.targetVerified || eligibleCount === 0}
                        onChange={(e) => setConfirmed(e.target.checked)}
                        className="mt-0.5 size-3.5 accent-primary"
                      />
                      <span className="text-foreground">
                        I confirm switching new uploads to{" "}
                        <strong>{targetCard?.title}</strong> and migrating{" "}
                        <strong>{eligibleCount}</strong> managed image
                        {eligibleCount === 1 ? "" : "s"} ({formatBytes(preflight.transferBytes)}).
                      </span>
                    </label>
                  </>
                ) : (
                  <p className="text-status-danger-foreground">
                    Could not load migration preflight summary.
                  </p>
                )}
              </div>
            ) : null}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {!hasExistingAssets || mode === "switch_only" ? (
            <Button size="sm" disabled={busy} onClick={onConfirmSwitchOnly}>
              {busy ? "Switching…" : "Confirm Switch"}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!canStartMigration}
              onClick={onConfirmSwitchAndMigrate}
            >
              {busy ? "Starting…" : "Switch & Start Migration"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
