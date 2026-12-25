"use client";

import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  caretAfterDigitCount,
  formatCompactIdr,
  formatGroupedIdr,
  parseIdrInput,
} from "./pricing-format";

interface InlineCurrencyEditorProps {
  value: number;
  ariaLabel: string;
  onCommit: (nextValue: number) => void;
  /** Allows parent actions (like contextual menu) to trigger edit mode programmatically. */
  editSignal?: number;
  align?: "left" | "right";
  size?: "sm" | "md";
  className?: string;
}

/**
 * Atlassian-inspired inline currency editor.
 * Displays formatted IDR at rest; activates grouped Rp input only when interacted with.
 */
export function InlineCurrencyEditor({
  value,
  ariaLabel,
  onCommit,
  editSignal,
  align = "right",
  size = "sm",
  className,
}: InlineCurrencyEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const prevSignalRef = useRef(editSignal);
  const cancelledRef = useRef(false);

  function startEdit() {
    cancelledRef.current = false;
    setDraft(formatGroupedIdr(value));
    setError(null);
    setEditing(true);
  }

  useEffect(() => {
    if (editSignal !== undefined && editSignal !== prevSignalRef.current) {
      prevSignalRef.current = editSignal;
      startEdit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editSignal]);

  useEffect(() => {
    if (editing) {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }
  }, [editing]);

  function finishCommit() {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    const parsed = parseIdrInput(draft);
    if (parsed === null) {
      setError("Enter a valid amount (0 or higher).");
      // Keep previous valid price unchanged and exit cleanly on blur without corrupting state.
      setEditing(false);
      setError(null);
      return;
    }
    setError(null);
    setEditing(false);
    if (parsed !== value) {
      onCommit(parsed);
    }
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    const digitsBeforeCaret = raw.slice(0, caret).replace(/\D/g, "").length;

    const cleanedDigits = raw.replace(/\D/g, "");
    if (!cleanedDigits) {
      setDraft("");
      setError("Enter a valid amount.");
      return;
    }
    const numeric = Number(cleanedDigits);
    if (!Number.isSafeInteger(numeric) || numeric < 0) {
      setError("Amount is too large.");
      return;
    }
    const formatted = formatGroupedIdr(numeric);
    setDraft(formatted);
    setError(null);

    requestAnimationFrame(() => {
      if (inputRef.current && document.activeElement === inputRef.current) {
        const nextPos = caretAfterDigitCount(formatted, digitsBeforeCaret);
        inputRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData("text");
    const parsed = parseIdrInput(pasted);
    if (parsed !== null) {
      e.preventDefault();
      const formatted = formatGroupedIdr(parsed);
      setDraft(formatted);
      setError(null);
      requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.setSelectionRange(formatted.length, formatted.length);
        }
      });
    } else {
      e.preventDefault();
      setError("Invalid pasted price.");
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      const parsed = parseIdrInput(draft);
      if (parsed === null) {
        setError("Enter a valid amount (0 or higher).");
        return;
      }
      setError(null);
      setEditing(false);
      if (parsed !== value) {
        onCommit(parsed);
      }
      requestAnimationFrame(() => triggerRef.current?.focus());
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelledRef.current = true;
      setError(null);
      setEditing(false);
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }

  if (editing) {
    return (
      <div className={cn("inline-flex flex-col", align === "right" ? "items-end" : "items-start", className)}>
        <div
          className={cn(
            "flex items-center rounded-control border bg-field-surface transition-colors duration-(--motion-control)",
            error
              ? "border-destructive ring-2 ring-destructive/20"
              : "border-link ring-2 ring-ring/20",
            size === "md" ? "h-8 w-40" : "h-8 w-[112px] max-w-full",
          )}
        >
          <span className="select-none pl-2.5 pr-1 text-[12px] font-medium text-text-secondary">
            Rp
          </span>
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            aria-label={ariaLabel}
            aria-invalid={Boolean(error) || undefined}
            value={draft}
            onChange={handleChange}
            onPaste={handlePaste}
            onBlur={finishCommit}
            onKeyDown={handleKeyDown}
            className={cn(
              "h-full w-full min-w-0 bg-transparent pr-2 text-foreground tabular-nums focus:outline-none",
              size === "md" ? "text-[14px] font-semibold" : "text-table font-medium",
              align === "right" ? "text-right" : "text-left",
            )}
          />
        </div>
        {error ? (
          <span role="alert" className="mt-0.5 text-[12px] text-status-danger-foreground">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      onClick={startEdit}
      aria-label={`${ariaLabel}: ${formatCompactIdr(value)}. Click to edit.`}
      title="Click to edit unit price"
      className={cn(
        "group/price relative inline-flex cursor-pointer items-center whitespace-nowrap rounded-control border border-transparent px-1.5 py-1 tabular-nums transition-colors duration-(--motion-control) hover:border-border-strong hover:bg-hover-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        size === "md"
          ? "text-[15px] font-semibold text-foreground"
          : "text-table font-normal text-text-secondary hover:text-foreground",
        align === "right" ? "justify-end lg:hover:pr-5" : "justify-start",
        className,
      )}
    >
      <span className="border-b border-dashed border-border-strong/80 pb-px group-hover/price:border-transparent">
        {formatCompactIdr(value)}
      </span>
      <Pencil
        className={cn(
          "size-3 shrink-0 text-text-secondary transition-opacity duration-(--motion-control)",
          align === "right"
            ? "ml-1.5 opacity-60 lg:absolute lg:right-1 lg:ml-0 lg:opacity-0 lg:group-hover/price:opacity-100 lg:group-focus-visible/price:opacity-100"
            : "ml-1.5 opacity-65 lg:opacity-0 lg:group-hover/price:opacity-100 lg:group-focus-visible/price:opacity-100",
        )}
        aria-hidden="true"
      />
    </button>
  );
}
