"use client";

import { DataTable } from "@/components/ui/table";
import { AlertCircle, AlertTriangle, Bell, Trash2 } from "lucide-react";
import { useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { ReportEmptyState } from "@/components/shared/reporting-tools";
import {
  CTR_DESCRIPTION,
  type calculatePushReport,
} from "@/lib/calculations/push-notification-report";
import { cn } from "@/lib/utils/cn";
import { LABELS, METRICS, type Field, type ReportRow } from "./model";
import { formatCount } from "./ranking-visual-data";

const formatPercentage = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export function formatCtr(value: number | null) {
  return value === null || !Number.isFinite(value)
    ? "—"
    : formatPercentage.format(value);
}

type Detail = ReturnType<typeof calculatePushReport>["details"][number];
type EditableField = Exclude<Field, "sourceCtr">;
const label = (field: Field, index: number) =>
  `${LABELS[field]}, row ${index + 1}`;

function ReportCell({
  row,
  index,
  field,
  display,
  derived,
  error,
  numeric,
  editable,
  onEdit,
}: {
  row: ReportRow;
  index: number;
  field: EditableField;
  display: string;
  derived?: boolean;
  error?: string;
  numeric?: boolean;
  editable: boolean;
  onEdit: (id: string, field: Field, value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const raw = row.cells[field] ?? "";
  const description = `${row.id}-${field}-error`;
  const props = {
    "aria-label": label(field, index),
    "aria-invalid": Boolean(error),
    "aria-describedby": error ? description : undefined,
    "data-field": field,
    "data-index": index,
    title:
      error ??
      (derived ? "Derived from the other two counts" : raw || undefined),
    value: focused ? raw : display,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onEdit(row.id, field, event.target.value),
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    className: cn(
      "h-7 rounded-sm border-transparent bg-transparent px-1.5 hover:border-border",
      numeric && "tabular-nums-mono text-right",
      derived && "italic text-muted-foreground",
      error && "border-error/60 text-error hover:border-error",
    ),
  };

  if (!editable) {
    return (
      <span
        className={cn(
          "block px-1.5 py-1 whitespace-pre-wrap wrap-anywhere",
          numeric && "tabular-nums-mono text-right",
          derived && "italic text-muted-foreground",
          error && "text-error",
        )}
        title={props.title}
      >
        {display || "—"}
        {error ? <span className="sr-only"> {error}</span> : null}
      </span>
    );
  }
  return (
    <>
      {field === "name" ? (
        <Textarea
          {...props}
          rows={1}
          className={cn(
            props.className,
            "min-h-7 resize-none py-1.5 whitespace-pre leading-4 focus:field-sizing-content focus:h-auto focus:max-h-28 focus:whitespace-pre-wrap focus:wrap-anywhere",
          )}
        />
      ) : (
        <div className="relative">
          <Input
            {...props}
            className={cn(props.className, error && "pl-5")}
            inputMode={numeric ? "numeric" : "text"}
          />
          {error ? (
            <span
              className="absolute left-1.5 top-1.5 text-error"
              title={error}
            >
              <AlertCircle className="size-3.5" aria-hidden="true" />
              <span id={description} className="sr-only">
                {error}
              </span>
            </span>
          ) : null}
        </div>
      )}
    </>
  );
}

export function ReportGrid({
  rows,
  report,
  fields,
  editable,
  onEdit,
  onPaste,
  onPasteAction,
  onRemove,
  onSourceCtr,
}: {
  rows: ReportRow[];
  report: ReturnType<typeof calculatePushReport>;
  fields: readonly Field[];
  editable: boolean;
  onEdit: (id: string, field: Field, value: string) => void;
  onPaste: (text: string, start: number, target: readonly Field[]) => void;
  onPasteAction?: () => void;
  onRemove: (row: ReportRow) => void;
  onSourceCtr: (row: ReportRow) => void;
}) {
  function paste(event: ClipboardEvent<HTMLDivElement>) {
    if (
      !editable ||
      !(
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      )
    )
      return;
    const field = event.target.dataset.field as Field | undefined;
    const start = Number(event.target.dataset.index);
    if (!field || !Number.isInteger(start)) return;
    const text = event.clipboardData.getData("text/plain");
    if (!/[\t\r\n]/.test(text)) return;
    event.preventDefault();
    onPaste(text, start, fields.slice(fields.indexOf(field)));
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    const target = event.target;
    if (
      !(
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      ) ||
      !target.dataset.field
    )
      return;
    event.preventDefault();
    const next = Number(target.dataset.index) + 1;
    event.currentTarget
      .querySelector<HTMLElement>(
        `[data-index="${next}"][data-field="${target.dataset.field}"]`,
      )
      ?.focus();
  }

  if (!rows.length) {
    return (
      <ReportEmptyState
        icon={Bell}
        title="No notifications yet."
        description={
          editable
            ? "Paste spreadsheet data to start building your report."
            : "This period has no saved notifications."
        }
      />
    );
  }

  return (
    <div
      role="region"
      aria-label="Notification data grid"
      tabIndex={0}
      data-lenis-prevent
      className="max-h-[min(63vh,44rem)] overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-ring"
      onPaste={paste}
      onKeyDown={navigate}
    >
      <DataTable caption="Push notification reporting data" className="min-w-max table-fixed border-separate border-spacing-0">
        <thead className="sticky top-0 z-10 bg-table-header text-table font-medium text-text-secondary">
          <tr className="h-row">
            <th
              scope="col"
              className="w-10 border-b border-border px-2 text-center font-medium"
            >
              No
            </th>
            {fields.map((field) => (
              <th
                key={field}
                scope="col"
                title={field === "sourceCtr" ? CTR_DESCRIPTION : undefined}
                className={cn(
                  "border-b border-border px-2 font-medium",
                  columnClass(field),
                )}
              >
                {field === "sourceCtr" ? "CTR" : LABELS[field]}
              </th>
            ))}
            {editable ? (
              <th
                scope="col"
                className="w-14 border-b border-border px-2 text-center font-medium"
              >
                Actions
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const detail = report.details[index];
            if (!detail) return null;
            return (
              <tr key={row.id} className="group hover:bg-table-row-hover">
                <th
                  scope="row"
                  className="tabular-nums-mono border-b border-border px-2 py-1 text-center font-normal text-muted-foreground"
                >
                  {index + 1}
                </th>
                {fields.map((field) => (
                  <td
                    key={field}
                    className={cn(
                      "border-b border-l border-border/70 px-0.5 py-0.5 align-top",
                      columnClass(field),
                    )}
                  >
                    {field === "sourceCtr" ? (
                      <div className="tabular-nums-mono px-1.5 py-1">
                        <span title={CTR_DESCRIPTION}>
                          {formatCtr(detail.ctr)}
                        </span>
                        {row.cells.sourceCtr?.trim() ? (
                          editable ? (
                            <button
                              type="button"
                              aria-label={`Source CTR, row ${index + 1}`}
                              title={
                                detail.errors.sourceCtr ??
                                (detail.ctrDiffers
                                  ? "Source CTR differs from calculated CTR."
                                  : `Pasted CTR: ${row.cells.sourceCtr}`)
                              }
                              onClick={() => onSourceCtr(row)}
                              className={cn(
                                "ml-1 rounded text-[10px] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
                                detail.errors.sourceCtr
                                  ? "text-error"
                                  : detail.ctrDiffers
                                    ? "text-warning"
                                    : "text-muted-foreground",
                              )}
                            >
                              {detail.errors.sourceCtr || detail.ctrDiffers
                                ? "Check"
                                : "Source"}
                            </button>
                          ) : detail.errors.sourceCtr || detail.ctrDiffers ? (
                            <p
                              className="text-[10px] text-warning"
                              title={row.cells.sourceCtr}
                            >
                              Check source
                            </p>
                          ) : null
                        ) : null}
                      </div>
                    ) : (
                      <>
                        <ReportCell
                          row={row}
                          index={index}
                          field={field}
                          editable={editable}
                          onEdit={onEdit}
                          display={cellDisplay(row, field, detail)}
                          numeric={isMetric(field)}
                          derived={detail.derived === field}
                          error={detail.errors[field]}
                        />
                        {field === "name" ? (
                          <RowWarnings
                            detail={detail}
                            hiddenDate={!fields.includes("sentAt")}
                          />
                        ) : null}
                      </>
                    )}
                  </td>
                ))}
                {editable ? (
                  <td className="border-b border-l border-border/70 px-1 text-center align-top">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove row ${index + 1}`}
                      onClick={() => onRemove(row)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    </div>
  );
}

function isMetric(field: Field): field is (typeof METRICS)[number] {
  return (METRICS as readonly Field[]).includes(field);
}

function columnClass(field: Field) {
  if (field === "name") return "w-[28%] min-w-44 text-left";
  if (field === "sentAt") return "w-39 min-w-39 text-left";
  if (field === "status") return "w-24 min-w-24 text-left";
  if (field === "sourceCtr") return "w-24 min-w-24 text-right";
  return "w-20 min-w-20 text-right";
}

function cellDisplay(row: ReportRow, field: EditableField, detail: Detail) {
  if (field === "sentAt" && detail.sentAt) return detail.sentAt.display;
  if (isMetric(field)) {
    const count = detail.counts[field];
    if (count !== null) return formatCount.format(count);
  }
  return row.cells[field] ?? "";
}

function RowWarnings({
  detail,
  hiddenDate,
}: {
  detail: Detail;
  hiddenDate: boolean;
}) {
  const warnings =
    hiddenDate && detail.errors.sentAt
      ? [...detail.warnings, "Check Sent At."]
      : detail.warnings;
  if (!warnings.length) return null;
  return (
    <div className="flex items-start gap-1 px-1.5 pb-1 text-[10px] leading-3.5 text-warning">
      <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
      <span>{warnings.join(" ")}</span>
    </div>
  );
}
