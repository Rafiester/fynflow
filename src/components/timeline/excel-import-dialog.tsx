"use client";

import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  FileSpreadsheet,
  Loader2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/controls";
import { Input, NativeSelect } from "@/components/ui/input";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import {
  defaultProjectSelection,
  importOptions,
  planImport,
  previousMappings,
  projectMatches,
  suggestedStatus,
  type ImportOptions,
} from "@/features/excel/import-plan";
import {
  sourceCounts,
  type ParsedTimeline,
} from "@/features/excel/parser-boundary";
import { cn } from "@/lib/utils/cn";
import type { ImportBatch, ReportingDataset } from "@/types/domain";

const MAX_FILE_BYTES = 8 * 1024 * 1024;

const label = (s: string) =>
  s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateWorkbookFile(selected: File): string | null {
  if (!/\.xlsx$/i.test(selected.name)) {
    return "Unsupported file format. Please select a valid .xlsx workbook.";
  }
  if (selected.size <= 0) {
    return "The selected workbook is empty.";
  }
  if (selected.size > MAX_FILE_BYTES) {
    return "Workbook exceeds the 8 MB size limit.";
  }
  return null;
}

function Counts({ values }: { values: Record<string, number> }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {Object.entries(values).map(([k, v]) => (
        <div
          key={k}
          className="flex items-center justify-between gap-2 rounded-control border border-border bg-muted/30 px-2.5 py-1.5 text-xs"
        >
          <dt className="truncate text-muted-foreground">{label(k)}</dt>
          <dd className="font-semibold text-foreground tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

async function submit(form: FormData) {
  const response = await fetch("/api/workspace/excel-import", {
    method: "POST",
    body: form,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? "Import request failed.");
  return result;
}

export default function ExcelImportDialog({
  onClose,
  onView,
}: {
  onClose: () => void;
  onView: (start: string, end: string) => void;
}) {
  const { dataset, reloadWorkspace } = useReportingStore();
  const { effectiveRole, supabaseConfigured, user } = useAuthSession();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const [file, setFile] = useState<File>();
  const [isDragging, setIsDragging] = useState(false);
  const [book, setBook] = useState<ParsedTimeline>();
  const [base, setBase] = useState<ReportingDataset>();
  const [revision, setRevision] = useState<string | null>(null);
  const [options, setOptions] = useState<ImportOptions>(() =>
    importOptions.parse({}),
  );
  const [step, setStep] = useState<"upload" | "review" | "confirm" | "done">(
    "upload",
  );
  const [busy, setBusy] = useState("");
  const running = useRef(false);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const [undoRevision, setUndoRevision] = useState<string>();
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    batch: ImportBatch;
    skipped: string[];
    snapshotId?: string;
  }>();
  const admin = effectiveRole === "administrator";

  const plan = useMemo(
    () =>
      book && base
        ? planImport(
            base,
            book,
            options,
            effectiveRole,
            user?.id ?? "Local editor",
          )
        : null,
    [base, book, options, effectiveRole, user],
  );
  const counts = useMemo(() => (book ? sourceCounts(book) : null), [book]);

  const choose = (
    key: "projects" | "projectNames" | "groups" | "statuses" | "activities",
    source: string,
    value: string,
  ) => setOptions((o) => ({ ...o, [key]: { ...o[key], [source]: value } }));

  const toggle = (key: "saveAliases" | "useImported", value: string) =>
    setOptions((o) => ({
      ...o,
      [key]: o[key].includes(value)
        ? o[key].filter((s) => s !== value)
        : [...o[key], value],
    }));

  function selectFile(selected: File | undefined) {
    if (!selected || running.current) return;
    const validationError = validateWorkbookFile(selected);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (validationError) {
      setError(validationError);
      return;
    }
    setError("");
    setFile(selected);
  }

  function clearFile() {
    if (running.current) return;
    setFile(undefined);
    setError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function read(selected: File) {
    if (running.current) return;
    const validationError = validateWorkbookFile(selected);
    if (validationError) {
      setError(validationError);
      return;
    }
    running.current = true;
    setBusy("Analyzing workbook…");
    setError("");
    try {
      const form = new FormData();
      form.set("file", selected);
      form.set("action", "review");
      const data = await submit(form);
      setRevision(data.revision);
      setBook(data.book);
      const snapshot = data.base;
      setBase(snapshot);
      setOptions(
        importOptions.parse(
          previousMappings(snapshot, data.book.fingerprint) ?? {},
        ),
      );
      setStep("review");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to parse workbook.",
      );
    } finally {
      running.current = false;
      setBusy("");
    }
  }

  async function confirm() {
    if (
      running.current ||
      !plan ||
      !base ||
      !file ||
      !book ||
      plan.issues.length ||
      (plan?.replacesSavedData && !confirmReplacement)
    )
      return;
    running.current = true;
    setBusy("Importing timeline…");
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("action", "confirm");
      form.set("revision", revision ?? "");
      form.set("options", JSON.stringify(options));
      form.set("fingerprint", book.fingerprint);
      form.set("replaceConfirmed", confirmReplacement ? "yes" : "no");
      const data = await submit(form);
      setResult(data);
      setUndoRevision(data.workspaceUpdatedAt);
      setStep("done");
      await reloadWorkspace(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save import.");
    } finally {
      running.current = false;
      setBusy("");
    }
  }

  const recentBatches = useMemo(
    () => dataset.importBatches.filter((b) => b.details).slice(0, 5),
    [dataset.importBatches],
  );

  const modalTitle =
    step === "done"
      ? "Import Complete"
      : step === "review"
        ? "Review Import"
        : step === "confirm"
          ? plan?.replacesSavedData
            ? "Confirm Replacement"
            : "Confirm Import"
          : "Import Timeline";

  const modalDescription =
    step === "upload"
      ? "Upload an Excel workbook to import your weekly project timeline."
      : step === "done"
        ? result?.batch.fileName
        : `${file?.name ?? ""} · ${formatFileSize(file?.size ?? 0)} · ${book?.worksheet ?? ""}`;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !running.current) onClose();
      }}
    >
      <DialogContent
        className={cn(
          "flex flex-col gap-4 overflow-hidden p-5 text-[13px] sm:p-6 [&_select]:min-w-0 [&_select]:max-w-full [&_input[type=checkbox]]:accent-primary",
          step === "upload" ? "max-w-[500px]" : "max-h-[86dvh] max-w-2xl"
        )}
      >
        <DialogHeader className="mb-0 shrink-0 pr-7">
          <div className="flex items-start gap-2.5">
            <span
              className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-border bg-muted/50 text-foreground"
              aria-hidden="true"
            >
              <FileSpreadsheet className="size-4 text-primary" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <DialogTitle className="text-[15px] font-semibold leading-snug">
                {modalTitle}
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                {modalDescription}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* STEP 1: UPLOAD */}
        {step === "upload" && (
          <div className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              disabled={Boolean(busy)}
              onChange={(e) => selectFile(e.target.files?.[0])}
            />

            {!file ? (
              <div
                role="button"
                tabIndex={busy ? -1 : 0}
                aria-label="Upload Excel workbook"
                onClick={() => !busy && fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && !busy) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  dragDepthRef.current += 1;
                  setIsDragging(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
                  if (dragDepthRef.current === 0) setIsDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  dragDepthRef.current = 0;
                  setIsDragging(false);
                  selectFile(e.dataTransfer.files[0]);
                }}
                className={cn(
                  "flex h-[170px] cursor-pointer flex-col items-center justify-center gap-2.5 rounded-[10px] border border-dashed px-4 text-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isDragging
                    ? "border-primary bg-accent/60"
                    : error
                      ? "border-error/60 bg-error/5 hover:border-error"
                      : "border-border-strong bg-muted/30 hover:border-foreground/30 hover:bg-muted/50"
                )}
              >
                <span
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-[8px] border transition-colors duration-150",
                    isDragging
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-surface text-muted-foreground"
                  )}
                  aria-hidden="true"
                >
                  <CloudUpload className="size-4" />
                </span>
                <div className="space-y-0.5">
                  <p className="text-[13px] font-medium text-foreground">
                    {isDragging
                      ? "Drop your workbook here"
                      : "Drag and drop your workbook here"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Supported format: .xlsx (max 8 MB)
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-control px-3 text-xs font-medium"
                  disabled={Boolean(busy)}
                  onClick={(e) => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                >
                  Browse Files
                </Button>
              </div>
            ) : (
              <div className="flex min-h-[68px] items-center justify-between gap-3 rounded-[10px] border border-border bg-muted/25 px-3.5 py-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  >
                    <FileSpreadsheet className="size-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <p className="truncate text-[13px] font-medium text-foreground">
                          {file.name}
                        </p>
                      </TooltipTrigger>
                      <TooltipContent>{file.name}</TooltipContent>
                    </Tooltip>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>{formatFileSize(file.size)}</span>
                      <span className="text-border">·</span>
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="size-3" aria-hidden="true" />
                        <span>Ready</span>
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-7 rounded-[6px] px-2 text-xs"
                    disabled={Boolean(busy)}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Replace
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                    disabled={Boolean(busy)}
                    aria-label="Remove selected workbook"
                    onClick={clearFile}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}

            {recentBatches.length > 0 && !busy ? (
              <details className="rounded-[8px] border border-border bg-muted/20 px-3 py-2 text-xs">
                <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                  Recent imports ({recentBatches.length})
                </summary>
                <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
                  {recentBatches.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="min-w-0 truncate text-muted-foreground">
                        {b.fileName}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-6 shrink-0 px-2 text-[11px]"
                        onClick={() => onView(b.details!.start, b.details!.end)}
                      >
                        View period
                      </Button>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </div>
        )}

        {/* STEP 2: REVIEW */}
        {step === "review" && book && base && plan && counts && (
          <div
            data-lenis-prevent
            className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 text-xs"
          >
            <section className="space-y-1.5">
              <h3 className="text-[13px] font-semibold text-foreground">
                Workbook Summary · {plan.batch.details.start} –{" "}
                {plan.batch.details.end}
              </h3>
              <Counts values={counts} />
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-foreground">
                  Project Mapping
                </h3>
                <span className="text-[11px] text-muted-foreground">
                  Missing projects register automatically
                </span>
              </div>
              <div className="divide-y divide-border/70 rounded-[8px] border border-border">
                {book.projects.map((p) => {
                  const matches = projectMatches(base.projects, p);
                  const selectedValue =
                    options.projects[p] ??
                    defaultProjectSelection(base.projects, p, admin);
                  const isAutoCreate =
                    matches.length === 0 && selectedValue === "new";
                  const isAmbiguous = matches.length > 1 && !options.projects[p];
                  return (
                    <div
                      key={p}
                      className="grid grid-cols-1 items-center gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]"
                    >
                      <div className="min-w-0">
                        <span className="block truncate font-medium text-foreground">
                          {p.trim()}
                        </span>
                        {isAutoCreate ? (
                          <span className="text-[11px] text-muted-foreground">
                            Will auto-register in Workspace Settings
                          </span>
                        ) : isAmbiguous ? (
                          <span className="text-[11px] text-warning">
                            Ambiguous match — confirm target project
                          </span>
                        ) : null}
                      </div>
                      <NativeSelect
                        aria-label={`Project for ${p}`}
                        className="h-8 rounded-[6px] text-xs"
                        value={selectedValue}
                        onChange={(e) => choose("projects", p, e.target.value)}
                      >
                        <option value="">Select project</option>
                        <option value="skip">Skip this project</option>
                        {base.projects
                          .filter((x) => !x.isArchived)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                        {admin &&
                          (matches.length !== 1 || matches[0]?.isArchived) && (
                            <option value="new">
                              {matches.length === 0
                                ? "Create new project (auto)"
                                : "Create new project"}
                            </option>
                          )}
                      </NativeSelect>
                      {admin && (
                        <label className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={options.saveAliases.includes(p)}
                            onChange={() => toggle("saveAliases", p)}
                          />
                          <span>Save alias</span>
                        </label>
                      )}
                      {selectedValue === "new" && (
                        <label className="col-span-full grid grid-cols-[auto_1fr] items-center gap-2 pt-1">
                          <span className="text-muted-foreground">
                            New project name
                          </span>
                          <Input
                            className="h-8 rounded-[6px]"
                            value={options.projectNames[p] ?? p.trim()}
                            onChange={(e) =>
                              choose("projectNames", p, e.target.value)
                            }
                            maxLength={250}
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="space-y-1.5">
              <h3 className="text-[13px] font-semibold text-foreground">
                Status Mapping
              </h3>
              <p className="text-muted-foreground">
                Blank statuses remain unassigned on newly created activities.
              </p>
              <div className="divide-y divide-border/70 rounded-[8px] border border-border">
                {[
                  ...new Set(
                    book.activities.map((a) => a.status.trim()).filter(Boolean)
                  ),
                ].map((s) => (
                  <label
                    key={s}
                    className="grid grid-cols-2 items-center gap-2 px-3 py-2"
                  >
                    <span className="truncate font-medium text-foreground">
                      {s}
                    </span>
                    <NativeSelect
                      className="h-8 rounded-[6px] text-xs"
                      value={options.statuses[s] ?? suggestedStatus(base, s)}
                      onChange={(e) => choose("statuses", s, e.target.value)}
                    >
                      {base.statuses
                        .filter((x) => !x.isArchived)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      <option value="none">Unassigned</option>
                      {admin ? (
                        <option value="new">Create {s}</option>
                      ) : (
                        <option value="new" disabled>
                          Select an existing status
                        </option>
                      )}
                    </NativeSelect>
                  </label>
                ))}
              </div>
            </section>

            {plan.groupConflicts.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-[13px] font-semibold text-foreground">
                  Activity Group Mapping
                </h3>
                {plan.groupConflicts.map((match) => (
                  <div
                    key={match.row}
                    className="space-y-1.5 rounded-[8px] border border-border p-3"
                  >
                    <p className="font-medium text-foreground">
                      Row {match.row} — {match.label}
                    </p>
                    <p className="text-muted-foreground">
                      These groups share the same name in this project. Choose
                      the existing group to use for this workbook.
                    </p>
                    <ul className="space-y-0.5 pl-3 text-muted-foreground">
                      {match.candidates.map((candidate) => (
                        <li key={candidate.id} className="break-words">
                          {candidate.name} · Order {candidate.order} · ID{" "}
                          {candidate.id}
                        </li>
                      ))}
                    </ul>
                    <NativeSelect
                      aria-label={`Group match for ${match.label}, Excel row ${match.row}`}
                      className="h-8 w-full rounded-[6px] text-xs"
                      value={match.selected ?? ""}
                      onChange={(e) =>
                        choose("groups", String(match.row), e.target.value)
                      }
                    >
                      <option value="">Select an existing group</option>
                      {match.candidates.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name} · Order {candidate.order} · ID{" "}
                          {candidate.id}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                ))}
              </section>
            )}

            {plan.ambiguous.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-[13px] font-semibold text-foreground">
                  Activity Matches to Review
                </h3>
                {plan.ambiguous.map((match) => (
                  <div
                    key={match.row}
                    className="space-y-1.5 rounded-[8px] border border-border p-3"
                  >
                    <p className="font-medium text-foreground">{match.label}</p>
                    <p className="text-muted-foreground">
                      Excel row {match.row} · {match.reason}
                    </p>
                    <ul className="space-y-0.5 pl-3 text-muted-foreground">
                      {match.candidates.map((candidate) => (
                        <li key={candidate.id}>
                          {candidate.label}
                          {candidate.used ? " · Already assigned" : ""}
                        </li>
                      ))}
                    </ul>
                    <NativeSelect
                      aria-label={`Activity match for ${match.label}, Excel row ${match.row}`}
                      className="h-8 w-full rounded-[6px] text-xs"
                      value={options.activities[String(match.row)] ?? ""}
                      onChange={(e) =>
                        choose("activities", String(match.row), e.target.value)
                      }
                    >
                      <option value="">
                        Choose how to import this activity
                      </option>
                      <option value="new">Create New Activity</option>
                      {match.candidates.map((candidate) => (
                        <option
                          key={candidate.id}
                          value={candidate.id}
                          disabled={candidate.used}
                        >
                          {candidate.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                ))}
              </section>
            )}

            {plan.conflicts.map((conflict) => (
              <label
                key={conflict.key}
                className="block space-y-1 rounded-[8px] border border-border p-3"
              >
                <span className="block font-medium text-foreground">
                  {conflict.label}
                </span>
                <p className="whitespace-pre-wrap text-muted-foreground">
                  Existing · {conflict.existing}
                </p>
                <p className="whitespace-pre-wrap text-muted-foreground">
                  Workbook · {conflict.incoming}
                </p>
                {conflict.reason && (
                  <p className="text-muted-foreground">{conflict.reason}</p>
                )}
                <span className="inline-flex items-center gap-1.5 pt-1 font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={options.useImported.includes(conflict.key)}
                    onChange={() => toggle("useImported", conflict.key)}
                  />
                  <span>Use workbook value</span>
                </span>
              </label>
            ))}

            <details className="rounded-[8px] border border-border px-3 py-2">
              <summary className="flex cursor-pointer items-center gap-1 font-medium text-foreground">
                <ChevronRight className="size-3.5" aria-hidden="true" />
                <span>
                  Inspect activities, notes and weekly cells (
                  {book.activities.length})
                </span>
              </summary>
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto border-t border-border/70 pt-2">
                {book.activities.map((a) => (
                  <details key={a.row} className="border-b border-border/50 py-1">
                    <summary className="cursor-pointer">
                      {a.row} · {a.project} / {a.group && a.group + " / "}
                      {a.name} ({a.cells.length})
                    </summary>
                    <p className="whitespace-pre-wrap text-muted-foreground">
                      {a.notes}
                    </p>
                    {a.cells.map((c) => (
                      <div
                        key={c.address}
                        className="whitespace-pre-wrap pl-3 text-muted-foreground"
                      >
                        {c.address} · {c.year}-{c.month} W{c.week} ·{" "}
                        {c.raw ?? (c.fill ? "Marker" : "Comment")}
                        {c.comments.map((v, i) => (
                          <p key={i}>{v.body}</p>
                        ))}
                      </div>
                    ))}
                  </details>
                ))}
              </div>
            </details>

            <section className="space-y-2.5 rounded-[8px] border border-border bg-muted/20 p-3">
              <label className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">Import mode</span>
                <NativeSelect
                  className="h-8 rounded-[6px] text-xs"
                  value={options.replace ? "replace" : "merge"}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      replace: e.target.value === "replace",
                    })
                  }
                >
                  <option value="merge">Merge / Update Existing</option>
                  <option value="replace">Replace Timeline Data</option>
                </NativeSelect>
              </label>
              <label className="flex items-center gap-2 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={options.markersAsOne}
                  onChange={(e) =>
                    setOptions({ ...options, markersAsOne: e.target.checked })
                  }
                />
                <span>Count each non-numeric position as one</span>
              </label>
            </section>

            {options.replace && (
              <section className="space-y-1.5 rounded-[8px] border border-warning/40 bg-warning/5 p-3">
                <h3 className="font-semibold text-foreground">
                  Replacement Impact
                </h3>
                <p className="font-medium text-foreground">
                  {plan.projectNames.join(", ") ||
                    "Select projects in Project mapping"}
                </p>
                <p className="text-muted-foreground">
                  {plan.scope.periods.length} workbook weeks ·{" "}
                  {plan.batch.details.start} through {plan.batch.details.end}
                </p>
                <p className="text-muted-foreground">
                  Replaces Excel and historical entries in the selected projects
                  and workbook weeks, including activities absent from this
                  file. Existing activity rows, manual entries and overrides,
                  recorded time, and linked or synchronized records are
                  preserved.
                </p>
                {plan.issues.length ? (
                  <p className="text-muted-foreground">
                    Resolve the blocking issues to see which entries will be
                    removed.
                  </p>
                ) : (
                  <p className="font-medium text-foreground tabular-nums">
                    {plan.removals.length} existing entries to remove ·{" "}
                    {plan.counts.cellsUpdated} workbook cells to update
                  </p>
                )}
              </section>
            )}

            {plan.removals.length > 0 && (
              <details className="rounded-[8px] border border-border px-3 py-2">
                <summary className="cursor-pointer font-medium">
                  Existing entries to remove ({plan.removals.length})
                </summary>
                <div className="mt-1.5 space-y-0.5 text-muted-foreground">
                  {plan.removals.map((itemLabel, index) => (
                    <p key={index} className="break-words">{itemLabel}</p>
                  ))}
                </div>
              </details>
            )}

            {plan.skipped.length > 0 && (
              <details className="rounded-[8px] border border-border px-3 py-2">
                <summary className="cursor-pointer font-medium">
                  Records kept or skipped ({plan.skipped.length})
                </summary>
                <div className="mt-1.5 space-y-0.5 text-muted-foreground">
                  {plan.skipped.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                </div>
              </details>
            )}

            <section className="space-y-1.5">
              <h3 className="text-[13px] font-semibold text-foreground">
                Expected Changes
              </h3>
              <Counts values={plan.counts} />
            </section>

            {book.warnings.map((w) => (
              <p
                key={w}
                className="flex items-start gap-1.5 rounded-control border border-warning/30 bg-warning/5 px-3 py-2 text-warning"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>Warning · {w}</span>
              </p>
            ))}

            {plan.issues.map((s, i) => (
              <p
                key={i}
                className="flex items-start gap-1.5 rounded-control border border-error/30 bg-error/5 px-3 py-2 text-error"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span>Blocking · {s}</span>
              </p>
            ))}
          </div>
        )}

        {/* STEP 3: CONFIRM */}
        {step === "confirm" && plan && (
          <div className="space-y-3 text-xs">
            <p className="text-[13px] text-foreground">
              {options.replace
                ? `Replace timeline data for ${plan.projectNames.join(", ")} across ${plan.scope.periods.length} workbook weeks. This removes ${plan.removals.length} existing entries.`
                : "Confirm the reviewed changes to the Excel baseline."}
            </p>
            <Counts values={plan.counts} />
            {plan.replacesSavedData && (
              <label className="flex items-center gap-2 rounded-[8px] border border-error/30 bg-error/5 px-3 py-2.5 font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={confirmReplacement}
                  onChange={(e) => setConfirmReplacement(e.target.checked)}
                />
                <span>I approve replacing the reviewed timeline data.</span>
              </label>
            )}
          </div>
        )}

        {/* STEP 4: DONE */}
        {step === "done" && result && (
          <div className="space-y-3 text-xs">
            <Counts values={result.batch.details!.counts} />
            <div className="rounded-[8px] border border-border bg-muted/25 px-3 py-2 text-muted-foreground">
              <p className="break-all font-medium text-foreground">
                Batch {result.batch.id}
              </p>
              {result.snapshotId && (
                <a
                  href={`/api/workspace/backup?operation=${result.snapshotId}`}
                  className="mt-0.5 inline-block font-medium underline underline-offset-2"
                >
                  Download verified recovery snapshot
                </a>
              )}
              <p className="mt-0.5 tabular-nums">
                Skipped {result.skipped.length} · Unresolved conflicts 0
              </p>
              {result.skipped.length > 0 && (
                <div className="mt-1.5 space-y-0.5 border-t border-border/60 pt-1.5">
                  {result.skipped.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Parsing / Saving Progress Indicator */}
        {busy && (
          <div
            role="status"
            className="space-y-1.5 rounded-[8px] border border-border bg-muted/30 px-3 py-2.5 text-xs"
          >
            <div className="flex items-center gap-2 font-medium text-foreground">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              <span>{busy}</span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-1/3 rounded-full bg-primary/80 motion-safe:animate-pulse" />
            </div>
          </div>
        )}

        {/* Inline Error Message */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[8px] border border-error/30 bg-error/5 px-3 py-2 text-xs text-error"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="flex-1 wrap-anywhere">{error}</span>
          </div>
        )}

        <DialogFooter className="mt-0 shrink-0 flex-wrap gap-2 border-t border-border/70 pt-3">
          {step !== "done" && (
            <Button
              variant="outline"
              size="sm"
              className="h-[34px] rounded-control px-3 text-[13px] font-medium"
              disabled={Boolean(busy)}
              onClick={onClose}
            >
              Cancel
            </Button>
          )}
          {step === "upload" && (
            <Button
              size="sm"
              className="h-[34px] rounded-control px-3.5 text-[13px] font-medium"
              disabled={!file || Boolean(busy)}
              onClick={() => {
                if (file) void read(file);
              }}
            >
              Continue
            </Button>
          )}
          {step === "review" && (
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-[34px] rounded-control px-3 text-[13px] font-medium"
                disabled={Boolean(busy)}
                onClick={() => {
                  setStep("upload");
                  setError("");
                }}
              >
                Back
              </Button>
              <Button
                size="sm"
                className="h-[34px] rounded-control px-3.5 text-[13px] font-medium"
                disabled={Boolean(plan?.issues.length) || Boolean(busy)}
                onClick={async () => {
                  if (running.current || !file || !book) return;
                  setConfirmReplacement(false);
                  if (plan?.replacesSavedData) {
                    running.current = true;
                    setBusy("Saving pre-import snapshot…");
                    try {
                      const form = new FormData();
                      form.set("action", "snapshot");
                      form.set("file", file);
                      form.set("revision", revision ?? "");
                      form.set("fingerprint", book.fingerprint);
                      form.set("options", JSON.stringify(options));
                      await submit(form);
                    } catch (err) {
                      setError(
                        err instanceof Error
                          ? err.message
                          : "Could not save the pre-import snapshot."
                      );
                      return;
                    } finally {
                      running.current = false;
                      setBusy("");
                    }
                  }
                  setStep("confirm");
                }}
              >
                Preview Import
              </Button>
            </>
          )}
          {step === "confirm" && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-[34px] rounded-control px-3 text-[13px] font-medium"
                disabled={Boolean(busy)}
                onClick={() => setStep("review")}
              >
                Back
              </Button>
              <Button
                size="sm"
                variant={plan?.replacesSavedData ? "destructive" : "default"}
                className="h-[34px] rounded-control px-3.5 text-[13px] font-medium"
                disabled={
                  Boolean(busy) || (plan?.replacesSavedData && !confirmReplacement)
                }
                onClick={() => void confirm()}
              >
                {plan?.replacesSavedData ? "Confirm replacement" : "Confirm import"}
              </Button>
            </>
          )}
          {error && step === "confirm" && file && (
            <Button
              variant="outline"
              size="sm"
              className="h-[34px] rounded-control px-3 text-[13px] font-medium"
              onClick={() => void read(file)}
            >
              Reload review
            </Button>
          )}
          {step === "done" && !supabaseConfigured && plan && base && result && (
            <>
              {confirmUndo && (
                <span className="text-xs text-muted-foreground">
                  Restore workspace to pre-import state?
                </span>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-[34px] rounded-control px-3 text-[13px] font-medium"
                disabled={Boolean(busy)}
                onClick={async () => {
                  if (!confirmUndo) {
                    setConfirmUndo(true);
                    return;
                  }
                  if (running.current) return;
                  running.current = true;
                  setBusy("Restoring workspace…");
                  try {
                    const response = await fetch(
                      "/api/workspace/excel-import",
                      {
                        method: "DELETE",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ revision: undoRevision }),
                      }
                    );
                    if (!response.ok) throw Error("Cannot undo import.");
                    await reloadWorkspace(true);
                    onClose();
                  } catch {
                    setError(
                      "Workspace changed after import. Undo is unavailable."
                    );
                    setConfirmUndo(false);
                  } finally {
                    running.current = false;
                    setBusy("");
                  }
                }}
              >
                {confirmUndo ? "Confirm undo" : "Undo this import"}
              </Button>
            </>
          )}
          {step === "done" && result && (
            <Button
              size="sm"
              className="h-[34px] rounded-control px-3.5 text-[13px] font-medium"
              disabled={Boolean(busy)}
              onClick={async () => {
                try {
                  if (error && supabaseConfigured) await reloadWorkspace(true);
                  onView(
                    result.batch.details!.start,
                    result.batch.details!.end
                  );
                } catch {
                  setError("Import saved. Workspace reload failed. Retry.");
                }
              }}
            >
              View Master Timeline
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
