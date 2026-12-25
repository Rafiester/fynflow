"use client";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Layers,
  Package,
  Plus,
  Trash2,
  Ungroup,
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
import { FormField, Input, NumericInput, Textarea } from "@/components/ui/input";
import { formatGroupedIdr, parseIdrInput } from "@/features/pricing/components/pricing-format";
import {
  computeQuotationItemTotal,
  formatQuotationIdr,
  QUOTATION_UNIT_PRESETS,
  type QuotationItem,
} from "../model";

interface QuotationItemsEditorProps {
  items: QuotationItem[];
  onChange: (next: QuotationItem[]) => void;
  onGroupSelected: (ids: string[], packageTitle: string) => void;
  onUngroupItem: (packageId: string) => void;
}

function UnitInput({
  value,
  ariaLabel,
  listId,
  onChange,
}: {
  value: string;
  ariaLabel: string;
  listId: string;
  onChange: (next: string) => void;
}) {
  return (
    <>
      <Input
        aria-label={ariaLabel}
        list={listId}
        fieldSize="compact"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Unit"
        className="w-full text-[12px]"
      />
      <datalist id={listId}>
        {QUOTATION_UNIT_PRESETS.map((preset) => (
          <option key={preset} value={preset} />
        ))}
      </datalist>
    </>
  );
}

export function QuotationItemsEditor({
  items,
  onChange,
  onGroupSelected,
  onUngroupItem,
}: QuotationItemsEditorProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [groupTitle, setGroupTitle] = useState("Bundled Package");
  const [newScopeDrafts, setNewScopeDrafts] = useState<Record<string, string>>({});

  const validSelectedIds = selectedIds.filter((id) => items.some((i) => i.id === id));

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function updateItem(id: string, patch: Partial<QuotationItem>) {
    onChange(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function removeItem(id: string) {
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    onChange(items.filter((item) => item.id !== id));
  }

  function moveItem(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(index, 1);
    if (!moved) return;
    copy.splice(target, 0, moved);
    onChange(copy);
  }

  function addCustomItem(kind: "individual" | "package") {
    const next: QuotationItem = {
      id: crypto.randomUUID(),
      kind,
      title: kind === "package" ? "New Package" : "New Item",
      description: "",
      scopeIntro: "are include :",
      scopeItems:
        kind === "package"
          ? [{ id: crypto.randomUUID(), text: "Planning & Strategy" }]
          : [],
      qty: 1,
      qtyUnit: "Pckg",
      freq: 1,
      freqUnit: "Pckg",
      pricePerUnit: 0,
      remarks: "",
    };
    onChange([...items, next]);
  }

  function addScopeLine(itemId: string) {
    const text = (newScopeDrafts[itemId] ?? "").trim();
    if (!text) return;
    const target = items.find((i) => i.id === itemId);
    if (!target) return;
    updateItem(itemId, {
      scopeItems: [...target.scopeItems, { id: crypto.randomUUID(), text }],
    });
    setNewScopeDrafts((prev) => ({ ...prev, [itemId]: "" }));
  }

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {validSelectedIds.length >= 2 ? (
            <Button
              size="xs"
              variant="secondary"
              onClick={() => {
                setGroupTitle("Bundled Package");
                setGroupDialogOpen(true);
              }}
            >
              <Layers className="size-3.5" aria-hidden="true" />
              <span>Group Selected ({validSelectedIds.length})</span>
            </Button>
          ) : validSelectedIds.length === 1 ? (
            <span className="text-support font-normal text-helper-text">
              Select 2+ items to group as one package.
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="outline"
            onClick={() => addCustomItem("package")}
          >
            <Package className="size-3.5" aria-hidden="true" />
            <span>Add Package</span>
          </Button>
          <Button
            size="xs"
            onClick={() => addCustomItem("individual")}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add Item</span>
          </Button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-panel border border-dashed border-border bg-surface/40 px-4 py-8 text-center">
          <p className="text-body font-medium text-foreground">
            No quotation items yet
          </p>
          <p className="mt-1 text-support font-normal text-helper-text">
            Add individual items, create a grouped package, or transfer an estimate from Price Calculator.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((item, idx) => {
            const isPkg = item.kind === "package";
            const lineTotal = computeQuotationItemTotal(item);
            const checked = validSelectedIds.includes(item.id);
            const qtyListId = `q-qty-unit-${item.id}`;
            const freqListId = `q-freq-unit-${item.id}`;

            return (
              <div
                key={item.id}
                className="min-w-0 space-y-3 border-s-2 border-border bg-surface p-3 tabular-nums transition-colors hover:border-input-border-hover focus-within:border-ring"
              >
                {/* Row Top: Checkbox, Badge, Title, Total, Actions */}
                <div className="flex items-start gap-2.5">
                  <div className="pt-2">
                    <Checkbox
                      aria-label={`Select ${item.title || `item ${idx + 1}`}`}
                      checked={checked}
                      onCheckedChange={() => toggleSelect(item.id)}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant={isPkg ? "discovery" : "neutral"}>
                          #{idx + 1} · {isPkg ? "Package" : "Item"}
                        </Badge>
                        <span className="text-[12.5px] font-medium tabular-nums text-foreground">
                          {formatQuotationIdr(lineTotal)}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5">
                        {isPkg ? (
                          <IconButton
                            label={`Ungroup ${item.title}`}
                            tooltip="Ungroup package"
                            onClick={() => onUngroupItem(item.id)}
                          >
                            <Ungroup className="size-3.5" aria-hidden="true" />
                          </IconButton>
                        ) : null}
                        <IconButton
                          label={`Move ${item.title} up`}
                          tooltip="Move up"
                          disabled={idx === 0}
                          onClick={() => moveItem(idx, -1)}
                        >
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={`Move ${item.title} down`}
                          tooltip="Move down"
                          disabled={idx === items.length - 1}
                          onClick={() => moveItem(idx, 1)}
                        >
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={`Remove ${item.title}`}
                          tooltip="Remove"
                          onClick={() => removeItem(item.id)}
                        >
                          <Trash2 className="size-3.5 text-destructive" aria-hidden="true" />
                        </IconButton>
                      </div>
                    </div>

                    <Input
                      aria-label={`Title for item ${idx + 1}`}
                      fieldSize="compact"
                      value={item.title}
                      placeholder={isPkg ? "Package name" : "Item name"}
                      onChange={(e) => updateItem(item.id, { title: e.target.value })}
                      className="font-medium"
                    />

                    {!isPkg ? (
                      <Textarea
                        aria-label={`Description for item ${idx + 1}`}
                        rows={2}
                        value={item.description}
                        placeholder="Scope description (optional)"
                        onChange={(e) =>
                          updateItem(item.id, { description: e.target.value })
                        }
                        className="min-h-14 py-1.5 text-[12.5px]"
                      />
                    ) : (
                      <div className="space-y-2 rounded-control border border-border/70 bg-surface/60 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium text-text-secondary">
                            Included Scope ({item.scopeItems.length})
                          </span>
                          <Input
                            aria-label="Scope intro line"
                            fieldSize="compact"
                            value={item.scopeIntro}
                            onChange={(e) =>
                              updateItem(item.id, { scopeIntro: e.target.value })
                            }
                            placeholder="are include :"
                            className="h-7 w-36 text-[11.5px]"
                          />
                        </div>

                        <ul className="space-y-1.5">
                          {item.scopeItems.map((scope, sIdx) => (
                            <li key={scope.id} className="flex items-center gap-1.5">
                              <span className="select-none text-[12px] text-muted-foreground">
                                •
                              </span>
                              <Input
                                aria-label={`Scope line ${sIdx + 1}`}
                                fieldSize="compact"
                                value={scope.text}
                                onChange={(e) =>
                                  updateItem(item.id, {
                                    scopeItems: item.scopeItems.map((s) =>
                                      s.id === scope.id
                                        ? { ...s, text: e.target.value }
                                        : s,
                                    ),
                                  })
                                }
                                className="h-7 flex-1 text-[12px]"
                              />
                              <IconButton
                                label={`Remove scope line ${sIdx + 1}`}
                                tooltip="Remove scope"
                                onClick={() =>
                                  updateItem(item.id, {
                                    scopeItems: item.scopeItems.filter(
                                      (s) => s.id !== scope.id,
                                    ),
                                  })
                                }
                              >
                                <Trash2 className="size-3 text-muted-foreground" aria-hidden="true" />
                              </IconButton>
                            </li>
                          ))}
                        </ul>

                        <div className="flex items-center gap-1.5 pt-0.5">
                          <Input
                            aria-label="Add new scope item"
                            fieldSize="compact"
                            value={newScopeDrafts[item.id] ?? ""}
                            placeholder="Add included scope…"
                            onChange={(e) =>
                              setNewScopeDrafts((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addScopeLine(item.id);
                              }
                            }}
                            className="h-7 flex-1 text-[12px]"
                          />
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => addScopeLine(item.id)}
                          >
                            Add
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Numeric & Unit Grid */}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                      <div className="space-y-1">
                        <span className="block text-[11px] text-helper-text">Qty</span>
                        <NumericInput
                          aria-label={`Qty for item ${idx + 1}`}
                          fieldSize="compact"
                          value={String(item.qty)}
                          onChange={(e) => {
                            const n = Number.parseInt(e.target.value.replace(/\D/g, ""), 10);
                            updateItem(item.id, { qty: Number.isFinite(n) && n >= 1 ? n : 1 });
                          }}
                          className="text-right text-[12px]"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-[11px] text-helper-text">Qty Unit</span>
                        <UnitInput
                          value={item.qtyUnit}
                          ariaLabel={`Qty Unit for item ${idx + 1}`}
                          listId={qtyListId}
                          onChange={(qtyUnit) => updateItem(item.id, { qtyUnit })}
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-[11px] text-helper-text">Freq</span>
                        <NumericInput
                          aria-label={`Freq for item ${idx + 1}`}
                          fieldSize="compact"
                          value={String(item.freq)}
                          onChange={(e) => {
                            const n = Number.parseInt(e.target.value.replace(/\D/g, ""), 10);
                            updateItem(item.id, { freq: Number.isFinite(n) && n >= 1 ? n : 1 });
                          }}
                          className="text-right text-[12px]"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-[11px] text-helper-text">Freq Unit</span>
                        <UnitInput
                          value={item.freqUnit}
                          ariaLabel={`Freq Unit for item ${idx + 1}`}
                          listId={freqListId}
                          onChange={(freqUnit) => updateItem(item.id, { freqUnit })}
                        />
                      </div>
                      <div className="col-span-2 space-y-1">
                        <span className="block text-[11px] text-helper-text">Price / Unit (IDR)</span>
                        <NumericInput
                          aria-label={`Price per unit for item ${idx + 1}`}
                          fieldSize="compact"
                          prefix="Rp"
                          value={formatGroupedIdr(item.pricePerUnit)}
                          onChange={(e) => {
                            const parsed = parseIdrInput(e.target.value);
                            updateItem(item.id, { pricePerUnit: parsed ?? 0 });
                          }}
                          className="text-right text-[12px]"
                        />
                      </div>
                    </div>

                    <Input
                      aria-label={`Remarks for item ${idx + 1}`}
                      fieldSize="compact"
                      value={item.remarks}
                      placeholder="Remarks (optional)"
                      onChange={(e) => updateItem(item.id, { remarks: e.target.value })}
                      className="text-[12px]"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Group Selected Modal */}
      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Group into Package</DialogTitle>
            <DialogDescription>
              Combines {validSelectedIds.length} selected items into one priced package with included scope descriptions underneath.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Package Name" htmlFor="group-pkg-title" required>
            <Input
              id="group-pkg-title"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              placeholder="e.g., Landing Page Package"
            />
          </FormField>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setGroupDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!groupTitle.trim()}
              onClick={() => {
                onGroupSelected(validSelectedIds, groupTitle.trim());
                setSelectedIds([]);
                setGroupDialogOpen(false);
              }}
            >
              Group Items
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
