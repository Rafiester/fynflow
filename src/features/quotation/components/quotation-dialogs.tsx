"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  GitBranch,
  GitCompare,
  Hash,
  History,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, IconButton } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  FormField,
  Input,
  NativeSelect,
  Textarea,
} from "@/components/ui/input";
import { formatQuotationIdr } from "../model";
import {
  DEFAULT_NUMBERING_CONFIG,
  formatQuotationNumber,
  formatRevisionNumber,
  type QuotationNumberingConfig,
} from "../numbering";
import {
  QUOTATION_STATUS_META,
  type QuotationRecord,
} from "../persistence-model";
import { compareQuotationRevisions } from "../revision-compare";

function formatTs(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(new Date(ts));
}

export function NumberingSettingsDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (config: QuotationNumberingConfig, nextSequence: number) => void;
}) {
  const [config, setConfig] = useState<QuotationNumberingConfig>(DEFAULT_NUMBERING_CONFIG);
  const [nextSequence, setNextSequence] = useState<number>(1);
  const [year, setYear] = useState<number>(2026);
  const [sampleCode, setSampleCode] = useState("MyProject2026");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/workspace/quotations/settings", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as {
          config?: QuotationNumberingConfig;
          nextSequence?: number;
          year?: number;
          error?: string;
        } | null;
        if (!res.ok || !body?.config) throw new Error(body?.error ?? "Failed to load numbering settings.");
        if (!cancelled) {
          setConfig(body.config);
          setNextSequence(body.nextSequence ?? 1);
          setYear(body.year ?? 2026);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load settings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const previewSeq = Math.max(nextSequence, config.startingSequence);
  const sampleBase = formatQuotationNumber({
    sequence: previewSeq,
    prefix: config.prefix,
    projectCode: sampleCode,
    quotationDate: `${year}-11-15`,
  });
  const sampleRev = formatRevisionNumber(sampleBase, 1, config.revisionSuffix);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/workspace/quotations/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      const body = (await res.json().catch(() => null)) as {
        config?: QuotationNumberingConfig;
        nextSequence?: number;
        error?: string;
      } | null;
      if (!res.ok || !body?.config) {
        throw new Error(body?.error ?? "Could not save numbering settings.");
      }
      onSaved?.(body.config, body.nextSequence ?? previewSeq);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Hash className="size-4 text-brand" aria-hidden="true" />
            <span>Quotation Numbering Settings</span>
          </DialogTitle>
          <DialogDescription>
            Official numbers are allocated atomically during finalization. Draft autosave never consumes sequence numbers.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-6 text-center text-table text-helper-text">Loading settings…</div>
        ) : (
          <div className="space-y-3.5">
            {error ? (
              <div className="rounded-panel border border-status-danger-border bg-status-danger-surface px-3 py-2 text-table text-status-danger-foreground">
                {error}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="Default Mode" htmlFor="num-mode">
                <NativeSelect
                  id="num-mode"
                  fieldSize="compact"
                  value={config.defaultMode}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      defaultMode: e.target.value as "manual" | "automatic",
                    }))
                  }
                >
                  <option value="manual">Manual Entry</option>
                  <option value="automatic">Automatic on Finalize</option>
                </NativeSelect>
              </FormField>
              <FormField label="Prefix" htmlFor="num-prefix">
                <Input
                  id="num-prefix"
                  fieldSize="compact"
                  value={config.prefix}
                  onChange={(e) => setConfig((prev) => ({ ...prev, prefix: e.target.value }))}
                  placeholder="Quo.Proj"
                />
              </FormField>
              <FormField
                label="Starting Sequence"
                htmlFor="num-start"
                helperText={`Next available for ${year}: ${nextSequence}`}
              >
                <Input
                  id="num-start"
                  type="number"
                  min={1}
                  max={999999}
                  fieldSize="compact"
                  value={config.startingSequence}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      startingSequence: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                />
              </FormField>
              <FormField label="Revision Suffix" htmlFor="num-suffix" helperText="Appended as /R1, /R2…">
                <Input
                  id="num-suffix"
                  fieldSize="compact"
                  value={config.revisionSuffix}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, revisionSuffix: e.target.value }))
                  }
                  placeholder="R"
                />
              </FormField>
            </div>

            <FormField label="Preview Project Code" htmlFor="num-sample-code">
              <Input
                id="num-sample-code"
                fieldSize="compact"
                value={sampleCode}
                onChange={(e) => setSampleCode(e.target.value)}
                placeholder="MyProject2026"
              />
            </FormField>

            <div className="space-y-1.5 rounded-panel border border-border bg-surface p-3 text-[12px]">
              <div className="font-medium text-text-secondary">Live Preview</div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-helper-text">Original:</span>
                <span className="font-mono text-foreground">{sampleBase}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-helper-text">Revision 1:</span>
                <span className="font-mono text-foreground">{sampleRev}</span>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" loading={saving} disabled={loading} onClick={() => void handleSave()}>
            Save Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DuplicateQuotationDialog({
  open,
  onOpenChange,
  sourceLabel,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceLabel: string;
  busy: boolean;
  onConfirm: (keepClientInfo: boolean) => void;
}) {
  const [keepClientInfo, setKeepClientInfo] = useState(true);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Copy className="size-4 text-brand" aria-hidden="true" />
            <span>Duplicate Quotation</span>
          </DialogTitle>
          <DialogDescription>
            Creates a brand-new independent draft from <strong>{sourceLabel}</strong> without modifying the original.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-table">
          <p className="text-helper-text">
            Quotation number, status, revision history, approval names, and timestamps will be reset. Date defaults to today (Asia/Jakarta).
          </p>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-panel border border-border bg-surface px-3 py-2.5">
            <Checkbox
              checked={keepClientInfo}
              onCheckedChange={(checked) => setKeepClientInfo(Boolean(checked))}
            />
            <span className="text-foreground">Retain client information (company &amp; attention)</span>
          </label>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" loading={busy} onClick={() => onConfirm(keepClientInfo)}>
            Create Duplicate Draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CreateRevisionDialog({
  open,
  onOpenChange,
  sourceLabel,
  nextRevLabel,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceLabel: string;
  nextRevLabel: string;
  busy: boolean;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setReason("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitBranch className="size-4 text-brand" aria-hidden="true" />
            <span>Create Revision</span>
          </DialogTitle>
          <DialogDescription>
            Preserve <strong>{sourceLabel}</strong> unchanged and create an editable revision draft{" "}
            <span className="font-mono text-foreground">{nextRevLabel}</span>.
          </DialogDescription>
        </DialogHeader>

        <FormField
          label="Revision Reason"
          htmlFor="rev-reason"
          helperText="Recorded in revision history for audit clarity."
        >
          <Textarea
            id="rev-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Adjusted timeline scope and updated maintenance duration per client feedback"
          />
        </FormField>

        <DialogFooter className="gap-2">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            loading={busy}
            onClick={() => {
              onConfirm(reason.trim());
              setReason("");
            }}
          >
            Create Revision Draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RevisionHistoryDialog({
  open,
  onOpenChange,
  quotationId,
  onOpenRecord,
  onCompare,
  onExportRecord,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quotationId: string | null;
  onOpenRecord: (id: string) => void;
  onCompare: (prev: QuotationRecord, curr: QuotationRecord) => void;
  onExportRecord: (rec: QuotationRecord, kind: "xlsx" | "pdf") => void;
}) {
  const [revisions, setRevisions] = useState<QuotationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !quotationId) return;
    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/workspace/quotations/${quotationId}/revisions`, {
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as {
          revisions?: QuotationRecord[];
          error?: string;
        } | null;
        if (!res.ok || !body?.revisions) throw new Error(body?.error ?? "Could not load revisions.");
        if (!cancelled) setRevisions(body.revisions);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load history.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, quotationId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="size-4 text-brand" aria-hidden="true" />
            <span>Revision History</span>
          </DialogTitle>
          <DialogDescription>
            Every historical snapshot remains immutable and exportable in Excel or PDF.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-6 text-center text-table text-helper-text">Loading history…</div>
        ) : error ? (
          <div className="rounded-panel border border-status-danger-border bg-status-danger-surface px-3 py-2 text-table text-status-danger-foreground">
            {error}
          </div>
        ) : (
          <div className="max-h-[56dvh] space-y-2.5 overflow-y-auto pr-1">
            {[...revisions].reverse().map((rev) => {
              const idxAsc = revisions.findIndex((r) => r.id === rev.id);
              const prevRev = idxAsc > 0 ? revisions[idxAsc - 1] : undefined;
              const meta = QUOTATION_STATUS_META[rev.status];

              return (
                <div
                  key={rev.id}
                  className="rounded-panel border border-border bg-surface/60 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[12px] font-medium text-foreground">
                        {rev.quoteNumber || (rev.revisionNumber === 0 ? "Original Draft" : `Revision ${rev.revisionNumber}`)}
                      </span>
                      <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
                      {rev.isLatestRevision ? (
                        <Badge variant="teal">Latest</Badge>
                      ) : null}
                    </div>
                    <span className="text-[13px] font-medium tabular-nums text-foreground">
                      {formatQuotationIdr(rev.totals.grandTotal, true)}
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-2 text-support text-helper-text">
                    <span>{rev.revisionNumber === 0 ? "Original" : `Rev ${rev.revisionNumber}`}</span>
                    <span>·</span>
                    <span>{formatTs(rev.updatedAt)}</span>
                    <span>·</span>
                    <span>Author: {rev.updatedBy || rev.createdBy || "local"}</span>
                  </div>

                  {rev.revisionReason ? (
                    <p className="mt-1.5 text-[12px] text-text-secondary">
                      Reason: {rev.revisionReason}
                    </p>
                  ) : null}

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenRecord(rev.id);
                      }}
                    >
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      <span>Open</span>
                    </Button>
                    {prevRev ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onCompare(prevRev, rev)}
                      >
                        <GitCompare className="size-3.5" aria-hidden="true" />
                        <span>Compare vs {prevRev.revisionNumber === 0 ? "Original" : `R${prevRev.revisionNumber}`}</span>
                      </Button>
                    ) : null}
                    <IconButton
                      label="Export Excel"
                      onClick={() => onExportRecord(rev, "xlsx")}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label="Export PDF"
                      onClick={() => onExportRecord(rev, "pdf")}
                    >
                      <FileText className="size-3.5" aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RevisionComparisonDialog({
  open,
  onOpenChange,
  previous,
  current,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previous: QuotationRecord | null;
  current: QuotationRecord | null;
}) {
  if (!previous || !current) return null;
  const diff = compareQuotationRevisions(previous, current);
  const deltaSign = diff.financial.grandTotalDelta > 0 ? "+" : "";
  const deltaClass =
    diff.financial.grandTotalDelta > 0
      ? "text-status-warning-foreground"
      : diff.financial.grandTotalDelta < 0
        ? "text-status-success-foreground"
        : "text-foreground";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitCompare className="size-4 text-brand" aria-hidden="true" />
            <span>Revision Comparison</span>
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
            <span>{diff.previousLabel}</span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
            <span className="text-foreground">{diff.currentLabel}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[62dvh] space-y-4 overflow-y-auto overscroll-contain tabular-nums pr-1">
          {/* Financial Summary Delta */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-panel border border-border bg-surface p-3">
              <div className="text-support text-helper-text">Previous Grand Total</div>
              <div className="mt-0.5 text-subsection font-semibold wrap-anywhere tabular-nums text-foreground">
                {formatQuotationIdr(diff.financial.previousGrandTotal, true)}
              </div>
            </div>
            <div className="rounded-panel border border-border bg-surface p-3">
              <div className="text-support text-helper-text">Current Grand Total</div>
              <div className="mt-0.5 text-subsection font-semibold wrap-anywhere tabular-nums text-foreground">
                {formatQuotationIdr(diff.financial.currentGrandTotal, true)}
              </div>
            </div>
            <div className="rounded-panel border border-border bg-surface p-3">
              <div className="text-support text-helper-text">Difference</div>
              <div className={`mt-0.5 text-subsection font-semibold wrap-anywhere tabular-nums ${deltaClass}`}>
                {deltaSign}
                {formatQuotationIdr(diff.financial.grandTotalDelta, true)}
                {diff.financial.grandTotalDeltaPct !== null ? (
                  <span className="ml-1.5 text-[12px]">
                    ({deltaSign}
                    {diff.financial.grandTotalDeltaPct}%)
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* ASF & VAT Changes */}
          {diff.financial.asfChanged || diff.financial.vatChanged ? (
            <div className="rounded-panel border border-border bg-surface/50 p-3 text-[12px]">
              <div className="mb-1.5 font-medium text-foreground">Fee &amp; Tax Changes</div>
              {diff.financial.asfChanged ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
                  <span className="text-text-secondary">
                    {diff.financial.previousAsfLabel} → {diff.financial.currentAsfLabel}
                  </span>
                  <span className="tabular-nums text-foreground">
                    {formatQuotationIdr(diff.financial.previousAsfAmount, true)} →{" "}
                    {formatQuotationIdr(diff.financial.currentAsfAmount, true)}
                  </span>
                </div>
              ) : null}
              {diff.financial.vatChanged ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
                  <span className="text-text-secondary">
                    {diff.financial.previousVatLabel} → {diff.financial.currentVatLabel}
                  </span>
                  <span className="tabular-nums text-foreground">
                    {formatQuotationIdr(diff.financial.previousVatAmount, true)} →{" "}
                    {formatQuotationIdr(diff.financial.currentVatAmount, true)}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Item Diff Counts */}
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <Badge variant="success">+{diff.addedCount} Added</Badge>
            <Badge variant="error">−{diff.removedCount} Removed</Badge>
            <Badge variant="info">~{diff.modifiedCount} Modified</Badge>
          </div>

          {/* Item Changes List */}
          {diff.items.length === 0 ? (
            <div className="rounded-panel border border-border bg-surface/40 p-4 text-center text-table text-helper-text">
              No item differences detected between these revisions.
            </div>
          ) : (
            <div className="space-y-2">
              {diff.items.map((entry, idx) => (
                <div
                  key={`${entry.kind}-${idx}`}
                  className={
                    entry.kind === "added"
                      ? "rounded-panel border border-status-success-border bg-status-success-surface p-3"
                      : entry.kind === "removed"
                        ? "rounded-panel border border-status-danger-border bg-status-danger-surface p-3"
                        : "rounded-panel border border-status-info-border bg-status-info-surface p-3"
                  }
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          entry.kind === "added"
                            ? "success"
                            : entry.kind === "removed"
                              ? "error"
                              : "info"
                        }
                      >
                        {entry.kind === "added"
                          ? "Added"
                          : entry.kind === "removed"
                            ? "Removed"
                            : "Modified"}
                      </Badge>
                      <span className="font-medium text-foreground">{entry.title}</span>
                    </div>
                    <span className="text-[12px] font-medium tabular-nums text-foreground">
                      {entry.kind === "added"
                        ? formatQuotationIdr(entry.afterTotal, true)
                        : entry.kind === "removed"
                          ? formatQuotationIdr(entry.beforeTotal, true)
                          : `${formatQuotationIdr(entry.beforeTotal, true)} → ${formatQuotationIdr(entry.afterTotal, true)}`}
                    </span>
                  </div>

                  {entry.deltas.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-[12px] text-text-secondary">
                      {entry.deltas.map((d, di) => (
                        <li key={di} className="flex flex-wrap gap-1.5">
                          <span className="font-medium text-foreground">{d.field}:</span>
                          <span className="line-through opacity-75">
                            {d.field === "Unit Price"
                              ? formatQuotationIdr(Number(d.before), true)
                              : d.before}
                          </span>
                          <ArrowRight className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                          <span className="font-medium text-foreground">
                            {d.field === "Unit Price"
                              ? formatQuotationIdr(Number(d.after), true)
                              : d.after}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
