"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NativeSelect, Textarea } from "@/components/ui/input";
import { FIELDS, LABELS, type Field } from "./model";
import { type PasteField, type planPaste } from "./paste";

export type PasteDialogState = {
  text: string;
  start: number;
  target?: readonly Field[];
  plan?: ReturnType<typeof planPaste>;
  error?: string;
};

export function PasteDialog({
  state,
  onChange,
  onSubmit,
  onApply,
  onClose,
}: {
  state: PasteDialogState;
  onChange: (state: PasteDialogState) => void;
  onSubmit: (state: PasteDialogState) => void;
  onApply: (matrix: string[][], mapping: PasteField[], start: number) => void;
  onClose: () => void;
}) {
  const { plan } = state;
  const mapped = plan?.mapping.filter(Boolean) ?? [];
  const validMapping =
    mapped.some((field) => field !== "no") &&
    new Set(mapped).size === mapped.length;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {plan ? "Match pasted columns" : "Paste Data"}
          </DialogTitle>
          <DialogDescription>
            {plan
              ? "Choose a destination for each column you want to keep."
              : "Paste cells copied from your spreadsheet or notification platform. Column headings are optional."}
          </DialogDescription>
        </DialogHeader>
        {plan ? (
          <div
            className="max-h-60 overflow-auto rounded-md border border-border"
            data-lenis-prevent
          >
            <table className="ff-table w-full table-fixed text-support">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="p-2 text-left font-medium">Pasted column</th>
                  <th className="p-2 text-left font-medium">Destination</th>
                </tr>
              </thead>
              <tbody>
                {plan.mapping.map((field, index) => (
                  <tr key={index} className="border-t border-border">
                    <td className="whitespace-pre-wrap wrap-anywhere p-2">
                      <span className="text-muted-foreground">
                        {index + 1}.{" "}
                      </span>
                      <span className="line-clamp-2">
                        {(plan.hasHeader
                          ? plan.headers[index]
                          : plan.rows.find((row) => row[index]?.trim())?.[
                              index
                            ]) || "Empty"}
                      </span>
                    </td>
                    <td className="p-2">
                      <NativeSelect
                        className="w-full"
                        aria-label={`Destination for column ${index + 1}`}
                        value={field}
                        onChange={(event) =>
                          onChange({
                            ...state,
                            plan: {
                              ...plan,
                              mapping: plan.mapping.map((value, column) =>
                                column === index
                                  ? (event.target.value as PasteField)
                                  : value,
                              ),
                            },
                          })
                        }
                      >
                        <option value="">Ignore column</option>
                        <option value="no">No (ignored)</option>
                        {FIELDS.map((value) => (
                          <option key={value} value={value}>
                            {LABELS[value]}
                          </option>
                        ))}
                      </NativeSelect>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Textarea
            aria-label="Clipboard data"
            className="min-h-32 font-mono"
            value={state.text}
            onChange={(event) =>
              onChange({ ...state, text: event.target.value, error: undefined })
            }
          />
        )}
        {state.error ? (
          <p role="alert" className="mt-2 text-xs text-error">
            {state.error}
          </p>
        ) : null}
        <DialogFooter>
          {plan ? (
            <Button
              variant="ghost"
              onClick={() => onChange({ ...state, plan: undefined })}
            >
              Edit pasted text
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={plan ? !validMapping : !state.text.trim()}
            onClick={() =>
              plan
                ? onApply(plan.rows, plan.mapping, state.start)
                : onSubmit(state)
            }
          >
            Paste {plan ? `${plan.rows.length} rows` : "Data"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
