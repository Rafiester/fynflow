"use client";

import * as React from "react";
import { ChevronDown, Eye, EyeOff, LoaderCircle, Search, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export type FieldSize = "compact" | "default" | "large";

export const fieldSizeClasses: Record<FieldSize, string> = {
  compact: "h-control-compact px-2.5 text-table",
  default: "h-control px-3 text-body",
  large: "h-control-large px-3.5 text-body",
};

/**
 * Shared Atlassian-inspired × Linear form control class recipe.
 * Single focus border + subtle outer focus ring (never double browser outline).
 * Distinct read-only vs disabled appearance. Fully themed for Light & Dark.
 */
export const fieldClassName =
  "min-w-0 rounded-control border border-input-border bg-input-bg text-body text-foreground transition-[border-color,box-shadow,background-color] duration-(--motion-control) placeholder:text-input-placeholder hover:not-disabled:not-read-only:border-input-border-hover focus-visible:outline-none focus-visible:border-input-border-focus focus-visible:ring-[3px] focus-visible:ring-input-focus-ring aria-invalid:border-input-error-border aria-invalid:bg-input-error-bg/40 aria-invalid:focus-visible:border-input-error-border aria-invalid:focus-visible:ring-input-error-ring read-only:cursor-default read-only:border-input-readonly-border read-only:bg-input-readonly-bg disabled:cursor-not-allowed disabled:border-input-disabled-border disabled:bg-input-disabled-bg disabled:text-input-disabled-text file:me-3 file:cursor-pointer file:font-medium file:text-link";

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size" | "prefix"> {
  fieldSize?: FieldSize;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  success?: boolean;
  wrapperClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      wrapperClassName,
      type = "text",
      fieldSize = "default",
      leadingIcon,
      trailingIcon,
      prefix,
      suffix,
      success,
      disabled,
      readOnly,
      ...props
    },
    ref,
  ) => {
    const hasAdornments = Boolean(leadingIcon || trailingIcon || prefix || suffix);

    if (!hasAdornments) {
      return (
        <input
          ref={ref}
          type={type}
          disabled={disabled}
          readOnly={readOnly}
          className={cn(
            fieldClassName,
            "flex w-full min-w-0",
            fieldSizeClasses[fieldSize],
            success && "border-input-success-border",
            className,
          )}
          {...props}
        />
      );
    }

    return (
      <div
        className={cn(
          "flex w-full min-w-0 items-center min-w-0 rounded-control border border-input-border bg-input-bg text-foreground transition-[border-color,box-shadow,background-color] duration-(--motion-control)",
          fieldSize === "compact"
            ? "h-control-compact text-table"
            : fieldSize === "large"
              ? "h-control-large text-body"
              : "h-control text-body",
          !disabled && !readOnly && "hover:border-input-border-hover",
          "focus-within:border-input-border-focus focus-within:ring-[3px] focus-within:ring-input-focus-ring",
          props["aria-invalid"] &&
            "border-input-error-border bg-input-error-bg/40 focus-within:border-input-error-border focus-within:ring-input-error-ring",
          success && "border-input-success-border",
          readOnly && "border-input-readonly-border bg-input-readonly-bg",
          disabled &&
            "cursor-not-allowed border-input-disabled-border bg-input-disabled-bg text-input-disabled-text",
          wrapperClassName,
        )}
      >
        {leadingIcon ? (
          <span className="pointer-events-none flex shrink-0 items-center pl-2.5 text-icon">
            {leadingIcon}
          </span>
        ) : null}
        {prefix ? (
          <span className="pointer-events-none flex shrink-0 select-none items-center pl-3 pr-1.5 text-support font-medium text-helper-text">
            {prefix}
          </span>
        ) : null}
        <input
          ref={ref}
          type={type}
          disabled={disabled}
          readOnly={readOnly}
          className={cn(
            "h-full w-full min-w-0 flex-1 bg-transparent text-inherit placeholder:text-input-placeholder focus:outline-none focus-visible:outline-none focus-visible:ring-0 disabled:cursor-not-allowed disabled:text-input-disabled-text file:me-3 file:cursor-pointer file:font-medium file:text-link",
            leadingIcon ? "pl-2" : prefix ? "pl-0" : "pl-3",
            trailingIcon ? "pr-2" : suffix ? "pr-1.5" : "pr-3",
            className,
          )}
          {...props}
        />
        {suffix ? (
          <span className="pointer-events-none flex shrink-0 select-none items-center pr-3 text-support font-medium text-helper-text">
            {suffix}
          </span>
        ) : null}
        {trailingIcon ? (
          <span className="flex shrink-0 items-center pr-1.5 text-icon">
            {trailingIcon}
          </span>
        ) : null}
      </div>
    );
  },
);
Input.displayName = "Input";

export interface PasswordInputProps
  extends Omit<InputProps, "type" | "trailingIcon"> {
  toggleLabelShow?: string;
  toggleLabelHide?: string;
}

export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  (
    {
      toggleLabelShow = "Show value",
      toggleLabelHide = "Hide value",
      disabled,
      className,
      ...props
    },
    ref,
  ) => {
    const [visible, setVisible] = React.useState(false);

    return (
      <Input
        ref={ref}
        type={visible ? "text" : "password"}
        disabled={disabled}
        autoComplete={props.autoComplete ?? "off"}
        className={cn("font-mono text-table", className)}
        trailingIcon={
          <button
            type="button"
            disabled={disabled}
            onClick={() => setVisible((prev) => !prev)}
            aria-label={visible ? toggleLabelHide : toggleLabelShow}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-compact text-icon transition-colors duration-(--motion-control) hover:bg-hover-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {visible ? (
              <EyeOff className="size-4" aria-hidden="true" />
            ) : (
              <Eye className="size-4" aria-hidden="true" />
            )}
          </button>
        }
        {...props}
      />
    );
  },
);
PasswordInput.displayName = "PasswordInput";

export interface NumericInputProps extends Omit<InputProps, "type"> {
  allowDecimal?: boolean;
}

export const NumericInput = React.forwardRef<HTMLInputElement, NumericInputProps>(
  ({ allowDecimal = false, className, ...props }, ref) => (
    <Input
      ref={ref}
      type="text"
      inputMode={allowDecimal ? "decimal" : "numeric"}
      className={cn("tabular-nums", className)}
      {...props}
    />
  ),
);
NumericInput.displayName = "NumericInput";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  showCount?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, showCount, maxLength, value, defaultValue, ...props }, ref) => {
    const currentLen =
      typeof value === "string"
        ? value.length
        : typeof defaultValue === "string"
          ? defaultValue.length
          : 0;

    const textarea = (
      <textarea
        ref={ref}
        maxLength={maxLength}
        value={value}
        defaultValue={defaultValue}
        className={cn(
          fieldClassName,
          "flex min-h-24 w-full resize-y px-3 py-2 leading-relaxed",
          className,
        )}
        {...props}
      />
    );

    if (!showCount) return textarea;

    return (
      <div className="space-y-1">
        {textarea}
        <p className="text-right text-[11px] tabular-nums text-helper-text">
          {currentLen}
          {maxLength ? ` / ${maxLength}` : ""}
        </p>
      </div>
    );
  },
);
Textarea.displayName = "Textarea";

/**
 * Styled native select fallback with crisp chevron and unified form tokens.
 * Use Radix `Select` or `Combobox` for primary interactive forms.
 */
export const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { fieldSize?: FieldSize }
>(({ className, fieldSize = "default", ...props }, ref) => (
  <span className="relative inline-flex w-auto max-w-full min-w-0 items-center has-[.w-full]:w-full">
    <select
      ref={ref}
      className={cn(
        fieldClassName,
        "cursor-pointer appearance-none bg-no-repeat [&>option]:bg-dropdown-bg [&>option]:text-foreground",
        fieldSizeClasses[fieldSize],
        "pr-8",
        className,
      )}
      {...props}
    />
    <ChevronDown
      className="pointer-events-none absolute right-2.5 size-4 shrink-0 text-icon"
      aria-hidden="true"
    />
  </span>
));
NativeSelect.displayName = "NativeSelect";

export interface SearchInputProps extends Omit<InputProps, "type" | "leadingIcon"> {
  loading?: boolean;
  onClear?: () => void;
}

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      className,
      wrapperClassName,
      value,
      loading = false,
      onClear,
      onKeyDown,
      placeholder = "Search…",
      ...props
    },
    ref,
  ) => {
    const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value);
    const showClear = hasValue && Boolean(onClear) && !props.disabled && !props.readOnly;

    return (
      <Input
        ref={ref}
        type="search"
        value={value}
        placeholder={placeholder}
        leadingIcon={
          loading ? (
            <LoaderCircle className="size-4 motion-safe:animate-spin text-muted-foreground" aria-hidden="true" />
          ) : (
            <Search className="size-4 text-icon" aria-hidden="true" />
          )
        }
        trailingIcon={
          showClear ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={onClear}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-compact text-icon transition-colors duration-(--motion-control) hover:bg-hover-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null
        }
        onKeyDown={(e) => {
          if (e.key === "Escape" && hasValue && onClear) {
            e.preventDefault();
            onClear();
          }
          onKeyDown?.(e);
        }}
        wrapperClassName={cn("min-w-0", wrapperClassName)}
        className={cn(
          "[&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden",
          className,
        )}
        {...props}
      />
    );
  },
);
SearchInput.displayName = "SearchInput";

export interface FormFieldProps {
  label: React.ReactNode;
  htmlFor?: string;
  required?: boolean;
  optional?: boolean;
  helperText?: React.ReactNode;
  error?: React.ReactNode;
  labelAside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  required,
  optional,
  helperText,
  error,
  labelAside,
  className,
  children,
}: FormFieldProps) {
  const LabelTag = htmlFor ? "label" : "span";
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LabelTag
          {...(htmlFor ? { htmlFor } : {})}
          className="inline-flex items-center gap-1 text-[13px] font-normal leading-tight text-label-text"
        >
          <span>{label}</span>
          {required ? (
            <span className="text-primary" aria-hidden="true">
              *
            </span>
          ) : optional ? (
            <span className="text-[12px] font-normal text-helper-text">
              (optional)
            </span>
          ) : null}
        </LabelTag>
        {labelAside}
      </div>
      {children}
      {error ? (
        <p
          role="alert"
          className="flex items-start gap-1.5 text-[12px] leading-snug text-status-danger-foreground"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-status-danger-icon" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : helperText ? (
        <p className="text-[12px] font-light leading-snug text-helper-text">{helperText}</p>
      ) : null}
    </div>
  );
}

export function FormSection({
  title,
  description,
  className,
  children,
}: {
  title: string;
  description?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("space-y-3", className)}>
      <div className="space-y-0.5 border-b border-border/70 pb-2">
        <h4 className="text-[13px] font-medium text-foreground">{title}</h4>
        {description ? (
          <p className="text-[12px] font-light text-helper-text">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}
