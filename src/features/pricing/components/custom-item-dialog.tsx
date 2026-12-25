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
import { FormField, Input, NumericInput, Textarea } from "@/components/ui/input";
import {
  calculateLinePricing,
  frequencyToBreakdownBucket,
  parseMarkupPctInput,
  type PricingFrequency,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import { FrequencySelector } from "./frequency-selector";
import {
  caretAfterDigitCount,
  formatCompactIdr,
  formatGroupedIdr,
  formatMarkupPct,
  parseIdrInput,
} from "./pricing-format";

export interface CustomItemDraft {
  name: string;
  description: string;
  frequency: PricingFrequency;
  unitPrice: number;
  quantity: number;
  markupPct: number;
}

interface CustomItemDialogProps {
  open: boolean;
  editingLine: SelectedPricingLine | null;
  onOpenChange: (open: boolean) => void;
  onSave: (draft: CustomItemDraft, editingId: string | null) => void;
}

/**
 * Medium modal dialog for creating or editing custom ad-hoc estimate items.
 * Uses the unified Frequency Control and individual item Markup Percentage.
 * Never writes back to Master Pricing.
 */
export function CustomItemDialog({
  open,
  editingLine,
  onOpenChange,
  onSave,
}: CustomItemDialogProps) {
  const formKey = `${editingLine?.id ?? "new"}-${open ? "open" : "closed"}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <CustomItemFormContent
          key={formKey}
          editingLine={editingLine}
          onOpenChange={onOpenChange}
          onSave={onSave}
        />
      ) : null}
    </Dialog>
  );
}

function CustomItemFormContent({
  editingLine,
  onOpenChange,
  onSave,
}: Omit<CustomItemDialogProps, "open">) {
  const [name, setName] = useState(editingLine?.name ?? "");
  const [description, setDescription] = useState(editingLine?.description ?? "");
  const [frequency, setFrequency] = useState<PricingFrequency>(
    editingLine?.frequency ?? { kind: "one_time" },
  );
  const [priceDraft, setPriceDraft] = useState(
    editingLine ? formatGroupedIdr(editingLine.masterUnitPrice) : "",
  );
  const [qtyDraft, setQtyDraft] = useState(
    editingLine ? String(editingLine.quantity) : "1",
  );
  const [markupDraft, setMarkupDraft] = useState(
    editingLine ? String(editingLine.markupPct > 0 ? Number(editingLine.markupPct.toFixed(2)) : 0) : "0",
  );
  const [errors, setErrors] = useState<{
    name?: string;
    price?: string;
    qty?: string;
    markup?: string;
  }>({});

  const priceInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const parsedPrice = parseIdrInput(priceDraft) ?? 0;
  const parsedQty = Number.parseInt(qtyDraft.replace(/\D/g, ""), 10);
  const safeQty = Number.isFinite(parsedQty) && parsedQty >= 1 ? parsedQty : 1;
  const parsedMarkup = parseMarkupPctInput(markupDraft) ?? 0;

  const liveResult = calculateLinePricing({
    masterUnitPrice: parsedPrice,
    overrideUnitPrice: null,
    quantity: safeQty,
    masterBillingBucket: frequencyToBreakdownBucket(frequency),
    frequency,
    markupPct: parsedMarkup,
  });

  function handlePriceChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    const caret = e.target.selectionStart ?? raw.length;
    const digitsBeforeCaret = raw.slice(0, caret).replace(/\D/g, "").length;
    const digits = raw.replace(/\D/g, "");
    if (!digits) {
      setPriceDraft("");
      return;
    }
    const numeric = Number(digits);
    if (!Number.isSafeInteger(numeric)) return;
    const formatted = formatGroupedIdr(numeric);
    setPriceDraft(formatted);
    setErrors((prev) => ({ ...prev, price: undefined }));
    requestAnimationFrame(() => {
      if (priceInputRef.current && document.activeElement === priceInputRef.current) {
        const nextPos = caretAfterDigitCount(formatted, digitsBeforeCaret);
        priceInputRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  function handleMarkupChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    if (raw === "" || /^\d{0,4}(\.\d{0,2})?$/.test(raw)) {
      setMarkupDraft(raw);
      setErrors((prev) => ({ ...prev, markup: undefined }));
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextErrors: typeof errors = {};
    if (!name.trim()) nextErrors.name = "Item name is required.";
    const validPrice = parseIdrInput(priceDraft);
    if (validPrice === null) nextErrors.price = "Enter a valid unit price (IDR).";
    const validQty = Number.parseInt(qtyDraft.replace(/\D/g, ""), 10);
    if (!Number.isFinite(validQty) || validQty < 1) {
      nextErrors.qty = "Qty must be ≥ 1.";
    }
    const validMarkup = parseMarkupPctInput(markupDraft);
    if (validMarkup === null) {
      nextErrors.markup = "Enter a valid markup percentage (0–1000%).";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    onSave(
      {
        name: name.trim(),
        description: description.trim(),
        frequency,
        unitPrice: validPrice ?? 0,
        quantity: validQty,
        markupPct: validMarkup ?? 0,
      },
      editingLine?.id ?? null,
    );
    onOpenChange(false);
  }

  return (
    <DialogContent
      className="max-w-md"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        nameInputRef.current?.focus();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {editingLine ? "Edit Custom Item" : "Add Custom Item"}
        </DialogTitle>
        <DialogDescription>
          Custom items apply only to this estimate and do not change Master Pricing.
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Item Name" htmlFor="custom-item-name" required error={errors.name}>
          <Input
            ref={nameInputRef}
            id="custom-item-name"
            placeholder="e.g., Payment Gateway Integration"
            value={name}
            aria-invalid={Boolean(errors.name) || undefined}
            onChange={(e) => {
              setName(e.target.value);
              setErrors((prev) => ({ ...prev, name: undefined }));
            }}
          />
        </FormField>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Quantity" htmlFor="custom-item-qty" required error={errors.qty}>
            <NumericInput
              id="custom-item-qty"
              value={qtyDraft}
              aria-invalid={Boolean(errors.qty) || undefined}
              onChange={(e) => {
                setQtyDraft(e.target.value.replace(/\D/g, ""));
                setErrors((prev) => ({ ...prev, qty: undefined }));
              }}
              className="text-center tabular-nums"
            />
          </FormField>

          <FormField label="Frequency" required>
            <FrequencySelector
              value={frequency}
              masterBillingBucket={frequencyToBreakdownBucket(frequency)}
              unitPrice={parsedPrice}
              ariaLabel="Custom item frequency"
              variant="field"
              onChange={setFrequency}
            />
          </FormField>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_124px]">
          <FormField label="Unit Price (IDR)" htmlFor="custom-item-price" required error={errors.price}>
            <NumericInput
              ref={priceInputRef}
              id="custom-item-price"
              prefix="Rp"
              placeholder="0"
              value={priceDraft}
              aria-invalid={Boolean(errors.price) || undefined}
              onChange={handlePriceChange}
            />
          </FormField>

          <FormField label="Markup" htmlFor="custom-item-markup" error={errors.markup}>
            <NumericInput
              id="custom-item-markup"
              allowDecimal
              suffix="%"
              placeholder="0"
              value={markupDraft}
              aria-invalid={Boolean(errors.markup) || undefined}
              onChange={handleMarkupChange}
              className="text-right font-medium tabular-nums"
            />
          </FormField>
        </div>

        <FormField label="Description" htmlFor="custom-item-desc" optional>
          <Textarea
            id="custom-item-desc"
            rows={2}
            placeholder="Short scope or notes for this item…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="min-h-20 resize-y text-table"
          />
        </FormField>

        {/* Live Subtotal Preview */}
        <dl className="space-y-1 rounded-panel border border-border bg-surface px-3.5 py-2.5 text-[12.5px] tabular-nums">
          <div className="flex items-center justify-between text-text-secondary">
            <dt>Base Cost ({liveResult.frequencyInfo.periodLabel})</dt>
            <dd className="font-medium text-foreground">
              {formatCompactIdr(liveResult.baseCost)}
            </dd>
          </div>
          {liveResult.markupPct > 0 ? (
            <div className="flex items-center justify-between text-text-secondary">
              <dt>Markup {formatMarkupPct(liveResult.markupPct)}</dt>
              <dd className="font-semibold text-status-success-foreground">
                +{formatCompactIdr(liveResult.markupAmount)}
              </dd>
            </div>
          ) : null}
          <div className="flex items-center justify-between border-t border-border/70 pt-1.5 text-[13px] font-semibold text-foreground">
            <dt>Final Subtotal</dt>
            <dd>{formatCompactIdr(liveResult.finalSubtotal)}</dd>
          </div>
        </dl>

        <DialogFooter className="mt-2 pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit">
            {editingLine ? "Save Changes" : "Add Item"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
