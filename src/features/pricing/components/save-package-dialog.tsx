"use client";

import { useRef, useState } from "react";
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
import { FormField, Input, Textarea } from "@/components/ui/input";
import type {
  SelectedPricingLine,
  WebsitePricingSummary,
} from "@/lib/calculations/website-pricing";
import {
  PACKAGE_DESCRIPTION_MAX,
  PACKAGE_NAME_MAX,
  type CustomPackageRecord,
} from "../packages-model";
import {
  formatCompactIdr,
  formatMarkupPct,
  getLineDisplayText,
} from "./pricing-format";

interface SavePackageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lines: readonly SelectedPricingLine[];
  summary: WebsitePricingSummary;
  activePackage: CustomPackageRecord | null;
  saving: boolean;
  error: string | null;
  onSubmit: (payload: {
    mode: "create" | "update";
    name: string;
    description: string;
  }) => Promise<boolean>;
}

/**
 * Centered modal to save the current estimate as a reusable Custom Package,
 * or explicitly choose between "Save as New Package" vs "Update Existing Package".
 */
export function SavePackageDialog({
  open,
  onOpenChange,
  lines,
  summary,
  activePackage,
  saving,
  error,
  onSubmit,
}: SavePackageDialogProps) {
  const formKey = `${activePackage?.id ?? "new"}-${open ? "open" : "closed"}`;
  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      {open ? (
        <SavePackageForm
          key={formKey}
          lines={lines}
          summary={summary}
          activePackage={activePackage}
          saving={saving}
          error={error}
          onOpenChange={onOpenChange}
          onSubmit={onSubmit}
        />
      ) : null}
    </Dialog>
  );
}

function SavePackageForm({
  lines,
  summary,
  activePackage,
  saving,
  error,
  onOpenChange,
  onSubmit,
}: Omit<SavePackageDialogProps, "open">) {
  const [mode, setMode] = useState<"create" | "update">(
    activePackage ? "update" : "create",
  );
  const [name, setName] = useState(activePackage?.name ?? "");
  const [description, setDescription] = useState(activePackage?.description ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setNameError("Package name is required.");
      nameRef.current?.focus();
      return;
    }
    setNameError(null);
    const ok = await onSubmit({
      mode,
      name: name.trim(),
      description: description.trim(),
    });
    if (ok) {
      onOpenChange(false);
    }
  }

  return (
    <DialogContent
      className="max-w-lg"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        nameRef.current?.focus();
      }}
    >
      <DialogHeader>
        <DialogTitle>Save as Package</DialogTitle>
        <DialogDescription>
          Save these items and their quantities, frequencies, and markups as a reusable template.
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {activePackage ? (
          <div
            role="radiogroup"
            aria-label="Save mode"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "update"}
              onClick={() => {
                setMode("update");
                setName(activePackage.name);
                setDescription(activePackage.description ?? "");
              }}
              className={`cursor-pointer rounded-control border px-3 py-2 text-left text-[12.5px] transition-colors ${
                mode === "update"
                  ? "border-primary bg-primary-subtle font-semibold text-primary-deep"
                  : "border-border bg-surface text-foreground hover:bg-hover-surface"
              }`}
            >
              Update Existing Package
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "create"}
              onClick={() => {
                setMode("create");
                if (name === activePackage.name) {
                  setName(`${activePackage.name} (Copy)`);
                }
              }}
              className={`cursor-pointer rounded-control border px-3 py-2 text-left text-[12.5px] transition-colors ${
                mode === "create"
                  ? "border-primary bg-primary-subtle font-semibold text-primary-deep"
                  : "border-border bg-surface text-foreground hover:bg-hover-surface"
              }`}
            >
              Save as New Package
            </button>
          </div>
        ) : null}

        {error ? <SectionMessage tone="danger">{error}</SectionMessage> : null}

        <FormField label="Package Name" htmlFor="save-pkg-name" required error={nameError}>
          <Input
            ref={nameRef}
            id="save-pkg-name"
            maxLength={PACKAGE_NAME_MAX}
            placeholder="e.g., Company Profile Standard"
            value={name}
            disabled={saving}
            aria-invalid={Boolean(nameError) || undefined}
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
          />
        </FormField>

        <FormField label="Description" htmlFor="save-pkg-desc" optional>
          <Textarea
            id="save-pkg-desc"
            rows={2}
            maxLength={PACKAGE_DESCRIPTION_MAX}
            placeholder="Short summary of when to use this package…"
            value={description}
            disabled={saving}
            onChange={(e) => setDescription(e.target.value)}
            className="min-h-18 resize-none text-[13px]"
          />
        </FormField>

        {/* Summary Snapshot */}
        <dl className="grid grid-cols-2 gap-2 rounded-panel border border-border bg-surface/80 p-3 text-support tabular-nums sm:grid-cols-4">
          <div>
            <dt className="text-[11px] text-text-secondary">Included Items</dt>
            <dd className="mt-0.5 font-semibold text-foreground">{lines.length}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-text-secondary">Total Cost</dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {formatCompactIdr(summary.totalCost)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-text-secondary">Total Markup</dt>
            <dd className="mt-0.5 font-semibold text-status-success-foreground">
              {summary.totalMarkup > 0
                ? `+${formatCompactIdr(summary.totalMarkup)}`
                : formatCompactIdr(0)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-text-secondary">Final Price</dt>
            <dd className="mt-0.5 font-semibold text-foreground">
              {formatCompactIdr(summary.finalPrice)}
            </dd>
          </div>
        </dl>

        {/* Short Preview of Included Items */}
        <div className="max-h-36 overflow-y-auto rounded-panel border border-border bg-card">
          <ul className="divide-y divide-border/60 text-support">
            {lines.map((line) => {
              const res = summary.lineResults[line.id];
              const { title } = getLineDisplayText(line);
              return (
                <li
                  key={line.id}
                  className="flex items-center justify-between gap-2 px-3 py-1.5"
                >
                  <span className="min-w-0 truncate text-foreground">
                    {title}
                    {res ? (
                      <span className="ml-1.5 text-[11px] text-text-secondary">
                        {res.quantity}× {res.frequencyInfo.shortLabel}
                        {res.markupPct > 0 ? ` · ${formatMarkupPct(res.markupPct)}` : ""}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 font-medium text-foreground tabular-nums">
                    {formatCompactIdr(res?.finalSubtotal ?? 0)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving
              ? "Saving…"
              : mode === "update"
                ? "Update Package"
                : "Save Package"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
