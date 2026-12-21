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
import { Input, NativeSelect } from "@/components/ui/input";
import {
  type PricingBillingBucket,
  type SelectedPricingLine,
} from "@/lib/calculations/website-pricing";
import {
  caretAfterDigitCount,
  formatCompactIdr,
  formatGroupedIdr,
  getBucketSuffix,
  parseIdrInput,
} from "./pricing-format";

export interface CustomItemDraft {
  name: string;
  description: string;
  billingBucket: PricingBillingBucket;
  unitPrice: number;
  quantity: number;
}

interface CustomItemDialogProps {
  open: boolean;
  editingLine: SelectedPricingLine | null;
  onOpenChange: (open: boolean) => void;
  onSave: (draft: CustomItemDraft, editingId: string | null) => void;
}

/**
 * Medium modal dialog for creating or editing custom ad-hoc estimate items.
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
  const [billingBucket, setBillingBucket] = useState<PricingBillingBucket>(
    editingLine?.billingBucket ?? "one_time",
  );
  const [priceDraft, setPriceDraft] = useState(
    editingLine ? formatGroupedIdr(editingLine.masterUnitPrice) : "",
  );
  const [qtyDraft, setQtyDraft] = useState(
    editingLine ? String(editingLine.quantity) : "1",
  );
  const [errors, setErrors] = useState<{
    name?: string;
    price?: string;
    qty?: string;
  }>({});

  const priceInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const parsedPrice = parseIdrInput(priceDraft) ?? 0;
  const parsedQty = Number.parseInt(qtyDraft.replace(/\D/g, ""), 10);
  const safeQty = Number.isFinite(parsedQty) && parsedQty >= 1 ? parsedQty : 1;
  const liveSubtotal = parsedPrice * safeQty;
  const suffix = getBucketSuffix(billingBucket);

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

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nextErrors: typeof errors = {};
    if (!name.trim()) nextErrors.name = "Item name is required.";
    const validPrice = parseIdrInput(priceDraft);
    if (validPrice === null) nextErrors.price = "Enter a valid unit price (IDR).";
    const validQty = Number.parseInt(qtyDraft.replace(/\D/g, ""), 10);
    if (!Number.isFinite(validQty) || validQty < 1) {
      nextErrors.qty = "Quantity must be at least 1.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    onSave(
      {
        name: name.trim(),
        description: description.trim(),
        billingBucket,
        unitPrice: validPrice ?? 0,
        quantity: validQty,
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
          <div className="space-y-1.5">
            <label
              htmlFor="custom-item-name"
              className="text-[12px] font-medium text-foreground"
            >
              Item Name <span className="text-primary">*</span>
            </label>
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
            {errors.name ? (
              <p role="alert" className="text-[11px] text-status-danger-foreground">
                {errors.name}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="custom-item-billing"
                className="text-[12px] font-medium text-foreground"
              >
                Billing Type <span className="text-primary">*</span>
              </label>
              <NativeSelect
                id="custom-item-billing"
                value={billingBucket}
                onChange={(e) => setBillingBucket(e.target.value as PricingBillingBucket)}
                className="w-full"
              >
                <option value="one_time">One-Time</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </NativeSelect>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="custom-item-qty"
                className="text-[12px] font-medium text-foreground"
              >
                Quantity <span className="text-primary">*</span>
              </label>
              <Input
                id="custom-item-qty"
                type="text"
                inputMode="numeric"
                value={qtyDraft}
                aria-invalid={Boolean(errors.qty) || undefined}
                onChange={(e) => {
                  setQtyDraft(e.target.value.replace(/\D/g, ""));
                  setErrors((prev) => ({ ...prev, qty: undefined }));
                }}
                className="tabular-nums"
              />
              {errors.qty ? (
                <p role="alert" className="text-[11px] text-status-danger-foreground">
                  {errors.qty}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="custom-item-price"
              className="text-[12px] font-medium text-foreground"
            >
              Unit Price (IDR) <span className="text-primary">*</span>
            </label>
            <div
              className={`flex h-control items-center rounded-control border bg-field-surface transition-colors focus-within:border-link focus-within:ring-2 focus-within:ring-ring/20 ${
                errors.price ? "border-destructive" : "border-input"
              }`}
            >
              <span className="select-none pl-3 pr-1.5 text-[12px] font-medium text-muted-foreground">
                Rp
              </span>
              <input
                ref={priceInputRef}
                id="custom-item-price"
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={priceDraft}
                aria-invalid={Boolean(errors.price) || undefined}
                onChange={handlePriceChange}
                className="h-full w-full min-w-0 bg-transparent pr-3 text-[14px] text-foreground tabular-nums focus:outline-none"
              />
            </div>
            {errors.price ? (
              <p role="alert" className="text-[11px] text-status-danger-foreground">
                {errors.price}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="custom-item-desc"
              className="text-[12px] font-medium text-foreground"
            >
              Description <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <textarea
              id="custom-item-desc"
              rows={2}
              placeholder="Short scope or notes for this item…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full resize-none rounded-control border border-input bg-field-surface px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
            />
          </div>

          {/* Live Subtotal Preview */}
          <div className="flex items-center justify-between rounded-panel border border-border bg-surface px-3.5 py-2.5 text-[13px]">
            <span className="text-text-secondary">Estimated base subtotal</span>
            <span className="font-semibold text-foreground tabular-nums">
              {formatCompactIdr(liveSubtotal)}
              {suffix ? (
                <span className="ml-1 text-[12px] font-normal text-muted-foreground">
                  {suffix}
                </span>
              ) : null}
            </span>
          </div>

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
