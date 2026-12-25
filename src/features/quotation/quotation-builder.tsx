"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  GitBranch,
  History,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton, Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import {
  FormField,
  FormSection,
  Input,
  NativeSelect,
  NumericInput,
  Textarea,
} from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  buildQuotationFilename,
  buildQuotationPdfFilename,
  calculateQuotationTotals,
  createEmptyQuotation,
  formatQuotationIdr,
  groupQuotationItems,
  QUOTATION_TRANSFER_STORAGE_KEY,
  quotationDocumentSchema,
  toExportPayload,
  ungroupQuotationItem,
  type QuotationDocument,
} from "./model";
import {
  DEFAULT_NUMBERING_CONFIG,
  formatQuotationNumber,
  formatRevisionNumber,
  type QuotationNumberingConfig,
  type QuotationNumberingMode,
} from "./numbering";
import {
  canCreateRevisionFromStatus,
  getAllowedStatusActions,
  hasMeaningfulQuotationContent,
  isQuotationContentEditable,
  QUOTATION_STATUS_META,
  type QuotationRecord,
  type QuotationStatus,
  type QuotationStatusAction,
} from "./persistence-model";
import {
  CreateRevisionDialog,
  DuplicateQuotationDialog,
  RevisionComparisonDialog,
  RevisionHistoryDialog,
} from "./components/quotation-dialogs";
import { inspectQuotationPdfCharacters } from "./pagination";
import type { QuotationTemplateRecord } from "./template-model";
import { QuotationItemsEditor } from "./components/quotation-items-editor";
import {
  QuotationPreview,
  type QuotationZoomSetting,
} from "./components/quotation-preview";

const ZOOM_STEPS: readonly QuotationZoomSetting[] = ["fit", 75, 90, 100, 115];

function readTransferredQuotation(): QuotationDocument | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(QUOTATION_TRANSFER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = quotationDocumentSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

type SaveState = "idle" | "unsaved" | "saving" | "saved" | "failed" | "conflict";

const AUTOSAVE_DEBOUNCE_MS = 1200;

export function QuotationBuilder() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromCalculator = searchParams.get("from") === "calculator";
  const initialParamId = searchParams.get("id");

  // Always start with deterministic empty state so SSR and initial CSR match without hydration warnings.
  const [doc, setDoc] = useState<QuotationDocument>(() => createEmptyQuotation());
  const [recordId, setRecordId] = useState<string | null>(initialParamId);
  const [status, setStatus] = useState<QuotationStatus>("draft");
  const [revisionNumber, setRevisionNumber] = useState<number>(0);
  const [baseQuoteNumber, setBaseQuoteNumber] = useState<string>("");
  const [revisionReason, setRevisionReason] = useState<string>("");
  const [numberingMode, setNumberingMode] = useState<QuotationNumberingMode>("manual");
  const [projectCode, setProjectCode] = useState<string>("");
  const [numConfig, setNumConfig] = useState<QuotationNumberingConfig>(DEFAULT_NUMBERING_CONFIG);
  const [nextSeq, setNextSeq] = useState<number>(1);
  const [templates, setTemplates] = useState<QuotationTemplateRecord[]>([]);
  const [pendingTemplateSwitch, setPendingTemplateSwitch] =
    useState<QuotationTemplateRecord | null>(null);
  const [keepCustomCopy, setKeepCustomCopy] = useState(true);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [comparePair, setComparePair] = useState<{
    previous: QuotationRecord;
    current: QuotationRecord;
  } | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [loadingRecord, setLoadingRecord] = useState<boolean>(Boolean(initialParamId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState<QuotationStatusAction | null>(null);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const [transferredNotice, setTransferredNotice] = useState(false);

  const [mobilePane, setMobilePane] = useState<"edit" | "preview">("edit");
  const [zoomIdx, setZoomIdx] = useState<number>(0); // Auto-fit inside preview pane by default
  const [pageCount, setPageCount] = useState<number>(1);
  const [exportKind, setExportKind] = useState<"xlsx" | "pdf" | null>(null);
  const [pdfWarningDialogOpen, setPdfWarningDialogOpen] = useState(false);
  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [newTermDraft, setNewTermDraft] = useState("");
  const isExporting = exportKind !== null;
  const isEditable = isQuotationContentEditable(status);
  const allowedActions = useMemo(() => getAllowedStatusActions(status), [status]);

  // Single-flight persistence refs prevent duplicate records during initial autosave.
  const recordIdRef = useRef<string | null>(initialParamId);
  const revisionRef = useRef<number>(1);
  const statusRef = useRef<QuotationStatus>("draft");
  const savingRef = useRef<boolean>(false);
  const queuedDocRef = useRef<QuotationDocument | null>(null);
  const lastSavedJsonRef = useRef<string>("");
  const hydratedRef = useRef<boolean>(!initialParamId && !fromCalculator);

  const serializeDoc = useCallback(
    (d: QuotationDocument) => JSON.stringify(toExportPayload(d)),
    [],
  );

  const loadSavedRecord = useCallback(
    async (id: string) => {
      setLoadingRecord(true);
      setLoadError(null);
      try {
        const res = await fetch(`/api/workspace/quotations/${id}`, {
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as
          | { quotation?: QuotationRecord; error?: string }
          | null;
        if (!res.ok || !body?.quotation) {
          throw new Error(body?.error ?? "Could not load quotation.");
        }
        const q = body.quotation;
        setDoc(q.snapshot);
        setRecordId(q.id);
        setStatus(q.status);
        setRevisionNumber(q.revisionNumber);
        setBaseQuoteNumber(q.baseQuoteNumber);
        setRevisionReason(q.revisionReason);
        setNumberingMode(q.numberingMode);
        setProjectCode(q.projectCode);
        recordIdRef.current = q.id;
        revisionRef.current = q.revision;
        statusRef.current = q.status;
        lastSavedJsonRef.current = serializeDoc(q.snapshot);
        setSaveState("saved");
        setSaveErrorText(null);
        hydratedRef.current = true;
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Could not load quotation.");
        hydratedRef.current = true;
      } finally {
        setLoadingRecord(false);
      }
    },
    [serializeDoc],
  );

  useEffect(() => {
    if (initialParamId) {
      let cancelled = false;
      const frame = window.requestAnimationFrame(() => {
        if (!cancelled) void loadSavedRecord(initialParamId);
      });
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(frame);
      };
    }
    if (fromCalculator) {
      const transferred = readTransferredQuotation();
      const id = window.requestAnimationFrame(() => {
        if (transferred) {
          setDoc(transferred);
          setTransferredNotice(true);
          setSaveState("unsaved");
          lastSavedJsonRef.current = "";
        } else {
          lastSavedJsonRef.current = serializeDoc(createEmptyQuotation());
        }
        hydratedRef.current = true;
      });
      return () => window.cancelAnimationFrame(id);
    }
    lastSavedJsonRef.current = serializeDoc(doc);
    hydratedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialParamId, fromCalculator]);

  // Load active quotation templates & apply default snapshot to brand-new quotations.
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      try {
        const res = await fetch("/api/workspace/quotations/templates?includeArchived=false", {
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as {
          templates?: QuotationTemplateRecord[];
        } | null;
        if (cancelled || !body?.templates) return;
        setTemplates(body.templates);
        const defTpl =
          body.templates.find((t) => t.isDefault) ?? body.templates[0] ?? null;
        if (defTpl && !initialParamId) {
          setDoc((prev) =>
            prev.templateSnapshot
              ? prev
              : {
                  ...prev,
                  templateId: defTpl.id,
                  templateSnapshot: structuredClone(defTpl.config),
                },
          );
        }
      } catch {
        // Fallback smoothly to built-in Floothink template
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialParamId]);

  // Load workspace numbering config & next annual sequence suggestion.
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      try {
        const res = await fetch("/api/workspace/quotations/settings", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as {
          config?: QuotationNumberingConfig;
          nextSequence?: number;
        } | null;
        if (!cancelled && body?.config) {
          setNumConfig(body.config);
          setNextSeq(body.nextSequence ?? 1);
          if (!initialParamId) setNumberingMode(body.config.defaultMode);
        }
      } catch {
        // Keep safe manual defaults
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialParamId]);

  const numberingRef = useRef({ numberingMode, projectCode });
  useEffect(() => {
    numberingRef.current = { numberingMode, projectCode };
  }, [numberingMode, projectCode]);

  const notify = useCallback((tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const persistSnapshot = useCallback(
    async (targetDoc: QuotationDocument, opts?: { forceCreate?: boolean }): Promise<boolean> => {
      if (statusRef.current !== "draft") return false;
      if (!opts?.forceCreate && !recordIdRef.current && !hasMeaningfulQuotationContent(targetDoc)) {
        return false;
      }

      if (savingRef.current) {
        queuedDocRef.current = targetDoc;
        return false;
      }

      const payloadDoc = toExportPayload(targetDoc);
      const serialized = JSON.stringify(payloadDoc);
      if (recordIdRef.current && serialized === lastSavedJsonRef.current) {
        setSaveState("saved");
        return true;
      }

      savingRef.current = true;
      setSaveState("saving");
      setSaveErrorText(null);

      try {
        let pendingDoc: QuotationDocument | null = targetDoc;
        while (pendingDoc) {
          const payloadDoc = toExportPayload(pendingDoc);
          const serialized = JSON.stringify(payloadDoc);
          if (recordIdRef.current && serialized === lastSavedJsonRef.current) {
            break;
          }

          const isUpdate = Boolean(recordIdRef.current);
          const res = await fetch(
            isUpdate
              ? `/api/workspace/quotations/${recordIdRef.current}`
              : "/api/workspace/quotations",
            {
              method: isUpdate ? "PATCH" : "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                isUpdate
                  ? {
                      expectedRevision: revisionRef.current,
                      document: payloadDoc,
                      numberingMode: numberingRef.current.numberingMode,
                      projectCode: numberingRef.current.projectCode,
                    }
                  : {
                      document: payloadDoc,
                      numberingMode: numberingRef.current.numberingMode,
                      projectCode: numberingRef.current.projectCode,
                    },
              ),
            },
          );
          const body = (await res.json().catch(() => null)) as
            | { quotation?: QuotationRecord; error?: string; code?: string }
            | null;

          if (res.status === 409 && body?.code === "revision_conflict") {
            setSaveState("conflict");
            setSaveErrorText(body.error ?? "Updated in another session. Reload latest version.");
            return false;
          }
          if (!res.ok || !body?.quotation) {
            throw new Error(body?.error ?? "Could not save quotation draft.");
          }

          const saved = body.quotation;
          const wasNew = !recordIdRef.current;
          recordIdRef.current = saved.id;
          revisionRef.current = saved.revision;
          statusRef.current = saved.status;
          lastSavedJsonRef.current = serialized;
          setRecordId(saved.id);
          setStatus(saved.status);

          if (wasNew && typeof window !== "undefined") {
            window.sessionStorage.removeItem(QUOTATION_TRANSFER_STORAGE_KEY);
            window.history.replaceState(null, "", `/tools/quotation?id=${saved.id}`);
          }

          // Flush any edits made while the previous request was in flight.
          if (queuedDocRef.current) {
            pendingDoc = queuedDocRef.current;
            queuedDocRef.current = null;
          } else {
            pendingDoc = null;
          }
        }

        setSaveState("saved");
        return true;
      } catch (err) {
        setSaveState("failed");
        setSaveErrorText(err instanceof Error ? err.message : "Could not save draft.");
        return false;
      } finally {
        savingRef.current = false;
      }
    },
    [],
  );

  // Debounced autosave after meaningful changes (never creates blank empty records).
  useEffect(() => {
    if (!hydratedRef.current || loadingRecord || !isEditable) return;
    if (saveState === "conflict") return;

    const currentJson = serializeDoc(doc);
    const hasContent = hasMeaningfulQuotationContent(doc);
    if (!recordIdRef.current && !hasContent) {
      return;
    }
    if (lastSavedJsonRef.current && currentJson === lastSavedJsonRef.current) {
      return;
    }

    const markId = window.requestAnimationFrame(() => {
      setSaveState((prev) => (prev === "saving" ? prev : "unsaved"));
    });
    const timer = window.setTimeout(() => {
      void persistSnapshot(doc);
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => {
      window.cancelAnimationFrame(markId);
      window.clearTimeout(timer);
    };
  }, [doc, isEditable, loadingRecord, persistSnapshot, saveState, serializeDoc]);

  const isDirty = saveState === "unsaved" || saveState === "saving" || saveState === "failed";

  // Browser navigation warning when unsaved changes exist.
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  async function handleStatusTransition(action: QuotationStatusAction) {
    if (statusBusy) return;
    setStatusBusy(action);
    try {
      // Ensure latest draft edits are persisted before finalizing or archiving.
      if (statusRef.current === "draft") {
        const needsSave =
          !recordIdRef.current || serializeDoc(doc) !== lastSavedJsonRef.current;
        if (needsSave) {
          const ok = await persistSnapshot(doc, { forceCreate: true });
          if (!ok || !recordIdRef.current) return;
        }
      }

      if (!recordIdRef.current) return;
      const res = await fetch(`/api/workspace/quotations/${recordIdRef.current}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: revisionRef.current,
          action,
          ...(action === "finalize"
            ? {
                numberingMode,
                projectCode,
                prefix: numConfig.prefix,
                manualQuoteNumber: doc.header.quoteNumber.trim(),
              }
            : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { quotation?: QuotationRecord; error?: string; code?: string }
        | null;
      if (res.status === 409 && body?.code === "revision_conflict") {
        setSaveState("conflict");
        setSaveErrorText(body.error ?? "Updated in another session. Reload latest version.");
        return;
      }
      if (res.status === 409 && body?.code === "duplicate_quote_number") {
        notify("danger", body.error ?? "Duplicate quotation number rejected.");
        return;
      }
      if (!res.ok || !body?.quotation) {
        throw new Error(body?.error ?? "Could not update status.");
      }

      const updated = body.quotation;
      revisionRef.current = updated.revision;
      statusRef.current = updated.status;
      lastSavedJsonRef.current = serializeDoc(updated.snapshot);
      setStatus(updated.status);
      setDoc(updated.snapshot);
      setSaveState("saved");
      notify("success", `Status updated to ${QUOTATION_STATUS_META[updated.status].label}.`);
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setStatusBusy(null);
    }
  }

  function handleBackToQuotations() {
    if (isDirty) {
      setLeaveDialogOpen(true);
      return;
    }
    router.push("/tools/quotation");
  }

  const summary = useMemo(
    () => calculateQuotationTotals(doc),
    [doc],
  );
  const pdfCharWarning = useMemo(
    () => inspectQuotationPdfCharacters(doc),
    [doc],
  );

  const zoom = ZOOM_STEPS[zoomIdx] ?? "fit";

  function updateHeader(patch: Partial<QuotationDocument["header"]>) {
    setDoc((prev) => ({ ...prev, header: { ...prev.header, ...patch } }));
  }

  function updateFinancial(patch: Partial<QuotationDocument["financial"]>) {
    setDoc((prev) => ({ ...prev, financial: { ...prev.financial, ...patch } }));
  }

  function updateApproval(patch: Partial<QuotationDocument["approval"]>) {
    setDoc((prev) => ({ ...prev, approval: { ...prev.approval, ...patch } }));
  }

  function addTerm() {
    const trimmed = newTermDraft.trim();
    if (!trimmed) return;
    setDoc((prev) => ({
      ...prev,
      paymentTerms: [
        ...prev.paymentTerms,
        { id: crypto.randomUUID(), text: trimmed },
      ],
    }));
    setNewTermDraft("");
  }

  function moveTerm(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= doc.paymentTerms.length) return;
    setDoc((prev) => {
      const copy = [...prev.paymentTerms];
      const [moved] = copy.splice(index, 1);
      if (!moved) return prev;
      copy.splice(target, 0, moved);
      return { ...prev, paymentTerms: copy };
    });
  }

  async function handleExport(kind: "xlsx" | "pdf", skipCharWarning = false) {
    if (exportKind !== null) return;
    if (kind === "pdf" && !skipCharWarning && pdfCharWarning.count > 0) {
      setPdfWarningDialogOpen(true);
      return;
    }
    setExportKind(kind);
    const endpoint =
      kind === "pdf"
        ? "/api/workspace/quotation/export-pdf"
        : "/api/workspace/quotation/export";
    const downloadName =
      kind === "pdf" ? buildQuotationPdfFilename(doc) : buildQuotationFilename(doc);

    try {
      const payload = toExportPayload(doc);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(
          body?.error ??
            (kind === "pdf"
              ? "Could not generate quotation PDF. Please review inputs and retry."
              : "Could not generate quotation Excel file. Please retry."),
        );
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      const substitutedCount =
        kind === "pdf"
          ? Number(res.headers.get("X-Quotation-Pdf-Substituted-Chars") ?? 0)
          : 0;
      if (substitutedCount > 0) {
        notify(
          "success",
          `Exported ${downloadName} (${substitutedCount} unsupported PDF char${substitutedCount === 1 ? "" : "s"} rendered as ?).`,
        );
      } else {
        notify("success", `Exported ${downloadName}`);
      }
    } catch (err) {
      notify(
        "danger",
        err instanceof Error
          ? err.message
          : kind === "pdf"
            ? "Could not export quotation PDF."
            : "Could not export quotation Excel.",
      );
    } finally {
      setExportKind(null);
    }
  }

  const statusMeta = QUOTATION_STATUS_META[status];

  const renderEditorPanel = (prefix: string) => (
    <div className="min-w-0 space-y-4 rounded-panel border border-border bg-card p-3 shadow-panel sm:p-4">
      {!isEditable ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-status-info-border bg-status-info-surface px-3 py-2 text-table text-status-info-foreground"
        >
          <span className="flex items-center gap-1.5">
            <Lock className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              This quotation is <strong>{statusMeta.label}</strong> and protected from accidental edits. Preview and exports remain available.
            </span>
          </span>
        </div>
      ) : null}

      {saveState === "conflict" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-status-danger-border bg-status-danger-surface px-3 py-2 text-table text-status-danger-foreground"
        >
          <span>{saveErrorText ?? "This quotation was modified elsewhere."}</span>
          {recordId ? (
            <Button
              variant="outline"
              size="xs"
              className="shrink-0"
              onClick={() => void loadSavedRecord(recordId)}
            >
              Reload Latest
            </Button>
          ) : null}
        </div>
      ) : null}

      {transferredNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-panel border border-status-success-border bg-status-success-surface px-3 py-2 text-table text-status-success-foreground"
        >
          <span className="min-w-0">
            Transferred final selling prices from Price Calculator (original estimate unchanged).
          </span>
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            onClick={() => setTransferredNotice(false)}
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      <fieldset disabled={!isEditable} className="min-w-0 space-y-6 disabled:opacity-80">

      {/* 1. Header Details */}
      <FormSection title="Quotation Header" description="Document title, client information, and numbering.">
        <div className="space-y-3">
          {isEditable && templates.length > 0 ? (
            <FormField label="Template" htmlFor={prefix + "template"}>
              <NativeSelect
                id={prefix + "template"}
                fieldSize="compact"
                value={doc.templateId ?? templates.find((t) => t.isDefault)?.id ?? ""}
                onChange={(e) => {
                  const chosen = templates.find((t) => t.id === e.target.value);
                  if (!chosen || chosen.id === doc.templateId) return;
                  setPendingTemplateSwitch(chosen);
                }}
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.isDefault ? " (Default)" : ""}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_112px]">
            <FormField label="Title" htmlFor={prefix + "title"}>
              <Input
                id={prefix + "title"}
                fieldSize="compact"
                value={doc.header.title}
                onChange={(e) => updateHeader({ title: e.target.value })}
              />
            </FormField>
            <FormField label="Year" htmlFor={prefix + "year"}>
              <Input
                id={prefix + "year"}
                fieldSize="compact"
                value={doc.header.year}
                onChange={(e) => updateHeader({ year: e.target.value })}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Attention" htmlFor={prefix + "attention"}>
              <Input
                id={prefix + "attention"}
                fieldSize="compact"
                value={doc.header.attention}
                placeholder="Client contact name"
                onChange={(e) => updateHeader({ attention: e.target.value })}
              />
            </FormField>
            <FormField label="Company" htmlFor={prefix + "company"}>
              <Input
                id={prefix + "company"}
                fieldSize="compact"
                value={doc.header.company}
                placeholder="Client company name"
                onChange={(e) => {
                  const company = e.target.value;
                  updateHeader({ company });
                }}
              />
            </FormField>
            <FormField label="Project Name" htmlFor={prefix + "project"}>
              <Input
                id={prefix + "project"}
                fieldSize="compact"
                value={doc.header.projectName}
                placeholder="Project or campaign title"
                onChange={(e) => updateHeader({ projectName: e.target.value })}
              />
            </FormField>
            <FormField label="Date" htmlFor={prefix + "date"}>
              <Input
                id={prefix + "date"}
                type="date"
                fieldSize="compact"
                value={doc.header.quotationDate}
                className="[color-scheme:light] dark:[color-scheme:dark]"
                onChange={(e) => updateHeader({ quotationDate: e.target.value })}
              />
            </FormField>
            <FormField label="Quote Number" htmlFor={prefix + "number"}>
              <Input
                id={prefix + "number"}
                fieldSize="compact"
                disabled={revisionNumber > 0 || numberingMode === "automatic"}
                value={doc.header.quoteNumber}
                placeholder={
                  numberingMode === "automatic"
                    ? "Assigned on finalize"
                    : "e.g., 107/Quo.Proj-ProjectCode/XI-2026"
                }
                onChange={(e) => updateHeader({ quoteNumber: e.target.value })}
              />
            </FormField>
            <FormField label="Agency Name" htmlFor={prefix + "agency"}>
              <Input
                id={prefix + "agency"}
                fieldSize="compact"
                value={doc.header.agencyName}
                onChange={(e) => updateHeader({ agencyName: e.target.value })}
              />
            </FormField>
          </div>

          {isEditable && revisionNumber === 0 ? (
            <div className="rounded-control bg-muted/60 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Numbering Mode" htmlFor={prefix + "num-mode"}>
                  <NativeSelect
                    id={prefix + "num-mode"}
                    fieldSize="compact"
                    value={numberingMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as QuotationNumberingMode;
                      setNumberingMode(nextMode);
                      if (nextMode === "automatic") {
                        updateHeader({ quoteNumber: "" });
                      }
                    }}
                  >
                    <option value="manual">Manual Entry</option>
                    <option value="automatic">Automatic on Finalize</option>
                  </NativeSelect>
                </FormField>
                <FormField label="Project Reference Code" htmlFor={prefix + "proj-code"}>
                  <Input
                    id={prefix + "proj-code"}
                    fieldSize="compact"
                    disabled={numberingMode !== "automatic"}
                    value={projectCode}
                    placeholder="e.g., ProjectCode"
                    onChange={(e) => setProjectCode(e.target.value)}
                  />
                </FormField>
              </div>
              {numberingMode === "automatic" ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-helper-text">
                  <span>Next number preview (assigned only on Finalize):</span>
                  <span className="font-mono text-foreground">
                    {formatQuotationNumber({
                      sequence: Math.max(nextSeq, numConfig.startingSequence),
                      prefix: numConfig.prefix,
                      projectCode,
                      quotationDate: doc.header.quotationDate,
                    })}
                  </span>
                </div>
              ) : null}
            </div>
          ) : revisionNumber > 0 ? (
            <div className="rounded-panel border border-status-info-border bg-status-info-surface px-3 py-2 text-[12px] text-status-info-foreground">
              <span className="font-medium">Revision {revisionNumber}</span>
              {baseQuoteNumber ? (
                <span> of <span className="font-mono">{baseQuoteNumber}</span></span>
              ) : null}
              {revisionReason ? <span> — {revisionReason}</span> : null}
            </div>
          ) : null}
        </div>
      </FormSection>

      {/* 2. Items & Grouping */}
      <FormSection
        title="Quotation Items & Grouping"
        description="Group selected items into one package with included scope underneath, or keep them priced individually."
      >
        <QuotationItemsEditor
          items={doc.items}
          onChange={(items) => setDoc((prev) => ({ ...prev, items }))}
          onGroupSelected={(ids, packageTitle) =>
            setDoc((prev) => ({
              ...prev,
              items: groupQuotationItems(prev.items, ids, packageTitle),
            }))
          }
          onUngroupItem={(packageId) =>
            setDoc((prev) => ({
              ...prev,
              items: ungroupQuotationItem(prev.items, packageId),
            }))
          }
        />
      </FormSection>

      {/* 3. Financial Settings (ASF & VAT) */}
      <FormSection
        title="Fees & Tax"
        description="VAT is always calculated from the subtotal after Agency Services Fee (ASF)."
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface/50 px-3 py-2.5">
            <label
              htmlFor={prefix + "asf-toggle"}
              className="flex cursor-pointer items-center gap-2.5 text-body text-foreground"
            >
              <Switch
                id={prefix + "asf-toggle"}
                checked={doc.financial.asfEnabled}
                onCheckedChange={(asfEnabled) => updateFinancial({ asfEnabled })}
              />
              <span>Agency Services Fee (ASF)</span>
            </label>
            <div className="w-24">
              <NumericInput
                aria-label="ASF percentage"
                fieldSize="compact"
                allowDecimal
                suffix="%"
                disabled={!doc.financial.asfEnabled}
                value={String(doc.financial.asfPct)}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "" || /^\d{0,3}(\.\d{0,2})?$/.test(raw)) {
                    const num = Number(raw);
                    updateFinancial({
                      asfPct: Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : 0,
                    });
                  }
                }}
                className="text-right"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface/50 px-3 py-2.5">
            <label
              htmlFor={prefix + "vat-toggle"}
              className="flex cursor-pointer items-center gap-2.5 text-body text-foreground"
            >
              <Switch
                id={prefix + "vat-toggle"}
                checked={doc.financial.vatEnabled}
                onCheckedChange={(vatEnabled) => updateFinancial({ vatEnabled })}
              />
              <span>VAT (Tax)</span>
            </label>
            <div className="w-24">
              <NumericInput
                aria-label="VAT percentage"
                fieldSize="compact"
                allowDecimal
                suffix="%"
                disabled={!doc.financial.vatEnabled}
                value={String(doc.financial.vatPct)}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "" || /^\d{0,3}(\.\d{0,2})?$/.test(raw)) {
                    const num = Number(raw);
                    updateFinancial({
                      vatPct: Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : 0,
                    });
                  }
                }}
                className="text-right"
              />
            </div>
          </div>

          <dl className="space-y-1.5 rounded-panel border border-border bg-surface px-3.5 py-3 text-table tabular-nums">
            <div className="flex justify-between text-text-secondary">
              <dt>Subtotal</dt>
              <dd className="font-medium text-foreground">
                {formatQuotationIdr(summary.subtotal, true)}
              </dd>
            </div>
            {summary.asfEnabled ? (
              <>
                <div className="flex justify-between text-text-secondary">
                  <dt>ASF ({summary.asfPct}%)</dt>
                  <dd className="text-foreground">
                    {formatQuotationIdr(summary.asfAmount, true)}
                  </dd>
                </div>
                <div className="flex justify-between text-text-secondary">
                  <dt>Total after ASF</dt>
                  <dd className="font-medium text-foreground">
                    {formatQuotationIdr(summary.totalAfterAsf, true)}
                  </dd>
                </div>
              </>
            ) : null}
            {summary.vatEnabled ? (
              <div className="flex justify-between text-text-secondary">
                <dt>VAT ({summary.vatPct}%)</dt>
                <dd className="text-foreground">
                  {formatQuotationIdr(summary.vatAmount, true)}
                </dd>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between border-t border-border pt-2">
              <dt className="font-medium text-foreground">
                {summary.vatEnabled ? "Grand Total after Tax" : "Grand Total"}
              </dt>
              <dd className="text-section font-semibold tabular-nums text-foreground">
                {formatQuotationIdr(summary.grandTotal, true)}
              </dd>
            </div>
          </dl>
        </div>
      </FormSection>

      {/* 4. Payment Terms */}
      <FormSection title="Term of Payment" description="Editable default payment terms from the reference template.">
        <div className="space-y-2">
          {doc.paymentTerms.map((term, idx) => (
            <div key={term.id} className="flex items-center gap-1.5">
              <Input
                aria-label={`Payment term ${idx + 1}`}
                fieldSize="compact"
                value={term.text}
                onChange={(e) =>
                  setDoc((prev) => ({
                    ...prev,
                    paymentTerms: prev.paymentTerms.map((t) =>
                      t.id === term.id ? { ...t, text: e.target.value } : t,
                    ),
                  }))
                }
                className="flex-1 text-[12.5px]"
              />
              <IconButton
                label={`Move term ${idx + 1} up`}
                tooltip="Move up"
                disabled={idx === 0}
                onClick={() => moveTerm(idx, -1)}
              >
                <ArrowUp className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                label={`Move term ${idx + 1} down`}
                tooltip="Move down"
                disabled={idx === doc.paymentTerms.length - 1}
                onClick={() => moveTerm(idx, 1)}
              >
                <ArrowDown className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                label={`Remove term ${idx + 1}`}
                tooltip="Remove"
                onClick={() =>
                  setDoc((prev) => ({
                    ...prev,
                    paymentTerms: prev.paymentTerms.filter((t) => t.id !== term.id),
                  }))
                }
              >
                <Trash2 className="size-3.5 text-destructive" aria-hidden="true" />
              </IconButton>
            </div>
          ))}

          <div className="flex items-center gap-2 pt-1">
            <Input
              aria-label="New payment term"
              fieldSize="compact"
              value={newTermDraft}
              placeholder="Add payment term…"
              onChange={(e) => setNewTermDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTerm();
                }
              }}
              className="flex-1 text-[12.5px]"
            />
            <Button size="xs" variant="outline" onClick={addTerm}>
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add Term</span>
            </Button>
          </div>
        </div>
      </FormSection>

      {/* 5. Approval & Footer */}
      <FormSection title="Approval & Footer" description="Signature placeholders only — historical signatures are never included.">
        <div className="space-y-3">
          <FormField label="Approval Statement" htmlFor={prefix + "app-intro"}>
            <Textarea
              id={prefix + "app-intro"}
              rows={2}
              value={doc.approval.introText}
              onChange={(e) => updateApproval({ introText: e.target.value })}
              className="min-h-14 py-1.5 text-[12.5px]"
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Agency Company" htmlFor={prefix + "ag-co"}>
              <Input
                id={prefix + "ag-co"}
                fieldSize="compact"
                value={doc.approval.agencyCompany}
                onChange={(e) => updateApproval({ agencyCompany: e.target.value })}
              />
            </FormField>
            <FormField label="Client Company" htmlFor={prefix + "cl-co"}>
              <Input
                id={prefix + "cl-co"}
                fieldSize="compact"
                value={doc.approval.clientCompany}
                placeholder={doc.header.company || "Client company"}
                onChange={(e) => updateApproval({ clientCompany: e.target.value })}
              />
            </FormField>
            <FormField label="Agency Representative" htmlFor={prefix + "ag-rep"}>
              <Input
                id={prefix + "ag-rep"}
                fieldSize="compact"
                value={doc.approval.agencyRepresentative}
                placeholder="Full name"
                onChange={(e) => updateApproval({ agencyRepresentative: e.target.value })}
              />
            </FormField>
            <FormField label="Client Representative" htmlFor={prefix + "cl-rep"}>
              <Input
                id={prefix + "cl-rep"}
                fieldSize="compact"
                value={doc.approval.clientRepresentative}
                placeholder="Full name"
                onChange={(e) => updateApproval({ clientRepresentative: e.target.value })}
              />
            </FormField>
            <FormField label="Agency Position" htmlFor={prefix + "ag-pos"}>
              <Input
                id={prefix + "ag-pos"}
                fieldSize="compact"
                value={doc.approval.agencyPosition}
                placeholder="e.g., IT Project Manager"
                onChange={(e) => updateApproval({ agencyPosition: e.target.value })}
              />
            </FormField>
            <FormField label="Client Position" htmlFor={prefix + "cl-pos"}>
              <Input
                id={prefix + "cl-pos"}
                fieldSize="compact"
                value={doc.approval.clientPosition}
                placeholder="e.g., Marketing Head"
                onChange={(e) => updateApproval({ clientPosition: e.target.value })}
              />
            </FormField>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface/50 px-3 py-2">
            <label
              htmlFor={prefix + "proc-toggle"}
              className="flex cursor-pointer items-center gap-2.5 text-table text-foreground"
            >
              <Switch
                id={prefix + "proc-toggle"}
                checked={doc.approval.includeProcurement}
                onCheckedChange={(includeProcurement) =>
                  updateApproval({ includeProcurement })
                }
              />
              <span>Include Procurement Approval Box</span>
            </label>
            <Input
              aria-label="Procurement label"
              fieldSize="compact"
              disabled={!doc.approval.includeProcurement}
              value={doc.approval.procurementLabel}
              onChange={(e) => updateApproval({ procurementLabel: e.target.value })}
              className="w-40 text-[12px]"
            />
          </div>

          <FormField label="Footer Text" htmlFor={prefix + "footer"}>
            <Input
              id={prefix + "footer"}
              fieldSize="compact"
              value={doc.footerText}
              onChange={(e) => setDoc((prev) => ({ ...prev, footerText: e.target.value }))}
            />
          </FormField>
        </div>
      </FormSection>
      </fieldset>
    </div>
  );

  const previewPanel = (
    <div className="space-y-2.5">
      <div className="ff-toolbar">
        <div className="flex items-center gap-2">
          <span className="text-table font-medium text-foreground">
            Live Document Preview
          </span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal tabular-nums text-text-secondary">
            {pageCount} {pageCount === 1 ? "page" : "pages"}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <IconButton
            label="Zoom out"
            disabled={zoomIdx <= 0}
            onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
          >
            <ZoomOut className="size-3.5" aria-hidden="true" />
          </IconButton>
          <button
            type="button"
            onClick={() => setZoomIdx(0)}
            title="Reset zoom to fit width"
            className="w-11 rounded px-1 py-0.5 text-center text-[12px] tabular-nums text-text-secondary transition-colors hover:bg-muted hover:text-foreground"
          >
            {zoom === "fit" ? "Fit" : `${zoom}%`}
          </button>
          <IconButton
            label="Zoom in"
            disabled={zoomIdx >= ZOOM_STEPS.length - 1}
            onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
          >
            <ZoomIn className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <QuotationPreview
        doc={doc}
        summary={summary}
        zoom={zoom}
        onPageCountChange={setPageCount}
      />
    </div>
  );

  if (loadingRecord) {
    return (
      <div className="rounded-panel border border-border bg-card p-8 text-center text-table text-helper-text">
        Loading quotation…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-3 rounded-panel border border-status-danger-border bg-status-danger-surface p-6 text-table text-status-danger-foreground">
        <div>{loadError}</div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="xs" onClick={() => router.push("/tools/quotation")}>
            Back to Quotations
          </Button>
          {initialParamId ? (
            <Button size="xs" onClick={() => void loadSavedRecord(initialParamId)}>
              Retry
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const saveIndicator = (() => {
    if (saveState === "saving") return { label: "Saving…", cls: "text-helper-text" };
    if (saveState === "saved") return { label: "Saved", cls: "text-status-success-foreground" };
    if (saveState === "unsaved") return { label: "Unsaved changes", cls: "text-status-warning-foreground" };
    if (saveState === "failed") return { label: "Save failed", cls: "text-status-danger-foreground" };
    if (saveState === "conflict") return { label: "Conflict", cls: "text-status-danger-foreground" };
    return { label: recordId ? "Saved" : "New draft", cls: "text-helper-text" };
  })();

  return (
    <div className="w-full min-w-0 space-y-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {/* Compact Two-Row Document Toolbar */}
      <div className="space-y-3 rounded-panel border border-border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <Button variant="ghost" size="xs" onClick={handleBackToQuotations}>
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Back to Quotations</span>
            </Button>

            <div className="hidden h-4 w-px bg-border sm:block" aria-hidden="true" />

            {isEditable ? (
              <Input
                aria-label="Document title"
                fieldSize="compact"
                placeholder="Untitled Quotation"
                value={doc.header.projectName}
                onChange={(e) => updateHeader({ projectName: e.target.value })}
                className="w-full max-w-[280px] font-medium"
              />
            ) : (
              <span className="truncate text-body font-medium text-foreground">
                {doc.header.projectName.trim() || "Untitled Quotation"}
              </span>
            )}

            <Badge variant={statusMeta.badgeVariant}>{statusMeta.label}</Badge>

            <span className={`text-[12px] font-normal tabular-nums ${saveIndicator.cls}`}>
              {saveIndicator.label}
            </span>
            {saveState === "failed" ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => void persistSnapshot(doc, { forceCreate: true })}
              >
                Retry
              </Button>
            ) : null}
          </div>

          <div className="text-subsection font-semibold tabular-nums text-foreground">
            {formatQuotationIdr(summary.grandTotal, true)}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-start gap-2 border-t border-border pt-3 sm:justify-end">
          {isEditable ? (
            <Button
              variant="outline"
              size="xs"
              loading={saveState === "saving"}
              disabled={saveState === "saving" || saveState === "conflict"}
              onClick={() => void persistSnapshot(doc, { forceCreate: true })}
            >
              {saveState !== "saving" ? <Save className="size-3.5" aria-hidden="true" /> : null}
              <span>Save Draft</span>
            </Button>
          ) : null}

          {allowedActions.includes("finalize") ? (
            <Button
              variant="outline"
              size="xs"
              loading={statusBusy === "finalize"}
              disabled={statusBusy !== null || saveState === "conflict"}
              onClick={() => void handleStatusTransition("finalize")}
            >
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              <span>Finalize</span>
            </Button>
          ) : null}

          {allowedActions.includes("mark_sent") ? (
            <Button
              variant="outline"
              size="xs"
              loading={statusBusy === "mark_sent"}
              disabled={statusBusy !== null}
              onClick={() => void handleStatusTransition("mark_sent")}
            >
              <Send className="size-3.5" aria-hidden="true" />
              <span>Mark Sent</span>
            </Button>
          ) : null}

          {allowedActions.includes("mark_approved") ? (
            <Button
              variant="outline"
              size="xs"
              loading={statusBusy === "mark_approved"}
              disabled={statusBusy !== null}
              onClick={() => void handleStatusTransition("mark_approved")}
            >
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              <span>Approve</span>
            </Button>
          ) : null}

          {allowedActions.includes("mark_rejected") ? (
            <Button
              variant="outline"
              size="xs"
              loading={statusBusy === "mark_rejected"}
              disabled={statusBusy !== null}
              onClick={() => void handleStatusTransition("mark_rejected")}
            >
              <span>Reject</span>
            </Button>
          ) : null}

          {canCreateRevisionFromStatus(status) && recordId ? (
            <Button
              variant="outline"
              size="xs"
              disabled={statusBusy !== null}
              onClick={() => setRevisionOpen(true)}
            >
              <GitBranch className="size-3.5" aria-hidden="true" />
              <span>Create Revision</span>
            </Button>
          ) : null}

          {recordId ? (
            <>
              <Button
                variant="outline"
                size="xs"
                disabled={statusBusy !== null}
                onClick={() => setDuplicateOpen(true)}
              >
                <Copy className="size-3.5" aria-hidden="true" />
                <span>Duplicate</span>
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={statusBusy !== null}
                onClick={() => setHistoryOpen(true)}
              >
                <History className="size-3.5" aria-hidden="true" />
                <span>History</span>
              </Button>
            </>
          ) : null}

          {allowedActions.includes("restore") ? (
            <Button
              variant="outline"
              size="xs"
              loading={statusBusy === "restore"}
              disabled={statusBusy !== null}
              onClick={() => void handleStatusTransition("restore")}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>Restore</span>
            </Button>
          ) : null}

          {allowedActions.includes("archive") && recordId ? (
            <IconButton
              label="Archive quotation"
              disabled={statusBusy !== null}
              onClick={() => void handleStatusTransition("archive")}
            >
              <Archive className="size-3.5" aria-hidden="true" />
            </IconButton>
          ) : null}

          <div className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

          <Button
            variant="outline"
            size="sm"
            loading={exportKind === "xlsx"}
            disabled={isExporting}
            onClick={() => void handleExport("xlsx")}
          >
            {exportKind !== "xlsx" ? <Download className="size-4" aria-hidden="true" /> : null}
            <span>{exportKind === "xlsx" ? "Exporting…" : "Export Excel"}</span>
          </Button>
          <Button
            size="sm"
            loading={exportKind === "pdf"}
            disabled={isExporting}
            onClick={() => void handleExport("pdf")}
          >
            {exportKind !== "pdf" ? <FileText className="size-4" aria-hidden="true" /> : null}
            <span>{exportKind === "pdf" ? "Exporting…" : "Export PDF"}</span>
          </Button>
        </div>
      </div>

      {/* Unsaved Changes Leave Confirmation */}
      <Dialog open={leaveDialogOpen} onOpenChange={setLeaveDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              You have unsaved changes on this quotation. Save your draft before returning to the quotations list?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" size="sm" onClick={() => setLeaveDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setLeaveDialogOpen(false);
                router.push("/tools/quotation");
              }}
            >
              Leave Without Saving
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                const ok = await persistSnapshot(doc, { forceCreate: true });
                if (ok) {
                  setLeaveDialogOpen(false);
                  router.push("/tools/quotation");
                }
              }}
            >
              Save & Leave
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Duplicate, Revision, History & Comparison Dialogs */}
      <DuplicateQuotationDialog
        open={duplicateOpen}
        onOpenChange={setDuplicateOpen}
        sourceLabel={doc.header.quoteNumber || doc.header.projectName || "Quotation"}
        busy={dialogBusy}
        onConfirm={async (keepClientInfo) => {
          if (!recordIdRef.current) return;
          setDialogBusy(true);
          try {
            const res = await fetch(`/api/workspace/quotations/${recordIdRef.current}/duplicate`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ keepClientInfo }),
            });
            const body = (await res.json().catch(() => null)) as {
              quotation?: QuotationRecord;
              error?: string;
            } | null;
            if (!res.ok || !body?.quotation) throw new Error(body?.error ?? "Duplicate failed.");
            setDuplicateOpen(false);
            notify("success", "Independent duplicate draft created.");
            router.push(`/tools/quotation?id=${body.quotation.id}`);
          } catch (err) {
            notify("danger", err instanceof Error ? err.message : "Could not duplicate quotation.");
          } finally {
            setDialogBusy(false);
          }
        }}
      />

      <CreateRevisionDialog
        open={revisionOpen}
        onOpenChange={setRevisionOpen}
        sourceLabel={doc.header.quoteNumber || doc.header.projectName || "Quotation"}
        nextRevLabel={
          formatRevisionNumber(
            baseQuoteNumber || doc.header.quoteNumber,
            revisionNumber + 1,
            numConfig.revisionSuffix,
          ) || `R${revisionNumber + 1}`
        }
        busy={dialogBusy}
        onConfirm={async (reason) => {
          if (!recordIdRef.current) return;
          setDialogBusy(true);
          try {
            const res = await fetch(`/api/workspace/quotations/${recordIdRef.current}/revisions`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ reason }),
            });
            const body = (await res.json().catch(() => null)) as {
              quotation?: QuotationRecord;
              error?: string;
            } | null;
            if (!res.ok || !body?.quotation) throw new Error(body?.error ?? "Could not create revision.");
            setRevisionOpen(false);
            notify(
              "success",
              `Revision ${body.quotation.quoteNumber || `R${body.quotation.revisionNumber}`} created.`,
            );
            router.push(`/tools/quotation?id=${body.quotation.id}`);
          } catch (err) {
            notify("danger", err instanceof Error ? err.message : "Could not create revision.");
          } finally {
            setDialogBusy(false);
          }
        }}
      />

      <RevisionHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        quotationId={recordId}
        onOpenRecord={(id) => router.push(`/tools/quotation?id=${id}`)}
        onCompare={(previous, current) => {
          setHistoryOpen(false);
          setComparePair({ previous, current });
        }}
        onExportRecord={async (rec, kind) => {
          try {
            const endpoint =
              kind === "pdf"
                ? "/api/workspace/quotation/export-pdf"
                : "/api/workspace/quotation/export";
            const downloadName =
              kind === "pdf"
                ? buildQuotationPdfFilename(rec.snapshot)
                : buildQuotationFilename(rec.snapshot);
            const res = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(toExportPayload(rec.snapshot)),
            });
            if (!res.ok) throw new Error(`Export ${kind.toUpperCase()} failed.`);
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = downloadName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            const substitutedCount =
              kind === "pdf"
                ? Number(res.headers.get("X-Quotation-Pdf-Substituted-Chars") ?? 0)
                : 0;
            const substitutedFields =
              res.headers.get("X-Quotation-Pdf-Substituted-Fields") ?? "";
            notify(
              "success",
              substitutedCount > 0
                ? `Exported ${downloadName} (${substitutedCount} unsupported PDF char${substitutedCount === 1 ? "" : "s"} rendered as ?${substitutedFields ? ` in ${substitutedFields}` : ""}).`
                : `Exported ${downloadName}`,
            );
          } catch (err) {
            notify("danger", err instanceof Error ? err.message : "Export failed.");
          }
        }}
      />

      <RevisionComparisonDialog
        open={comparePair !== null}
        onOpenChange={(open) => {
          if (!open) setComparePair(null);
        }}
        previous={comparePair?.previous ?? null}
        current={comparePair?.current ?? null}
      />

      {/* Confirm Template Switch Dialog */}
      <Dialog
        open={pendingTemplateSwitch !== null}
        onOpenChange={(open) => {
          if (!open) setPendingTemplateSwitch(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Switch Quotation Template</DialogTitle>
            <DialogDescription>
              Apply <strong>{pendingTemplateSwitch?.name}</strong> branding, colors, and layout? All existing items, selling prices, quantities, and frequencies are preserved.
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-panel border border-border bg-surface px-3 py-2.5 text-table">
            <Switch checked={keepCustomCopy} onCheckedChange={setKeepCustomCopy} />
            <span>Keep customized title, intro, terms &amp; approval text</span>
          </label>
          <DialogFooter className="gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPendingTemplateSwitch(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (!pendingTemplateSwitch) return;
                const cfg = structuredClone(pendingTemplateSwitch.config);
                setDoc((prev) => ({
                  ...prev,
                  templateId: pendingTemplateSwitch.id,
                  templateSnapshot: cfg,
                  header: keepCustomCopy
                    ? prev.header
                    : {
                        ...prev.header,
                        title: cfg.document.title,
                        agencyName: cfg.agency.displayName,
                        introText: cfg.document.introText,
                      },
                  financial: keepCustomCopy
                    ? prev.financial
                    : {
                        asfEnabled: cfg.financialDefaults.asfEnabled,
                        asfPct: cfg.financialDefaults.asfPct,
                        vatEnabled: cfg.financialDefaults.vatEnabled,
                        vatPct: cfg.financialDefaults.vatPct,
                      },
                  paymentTerms: keepCustomCopy
                    ? prev.paymentTerms
                    : cfg.paymentTerms
                        .filter((t) => t.enabled)
                        .map((t) => ({ id: t.id, text: t.text })),
                  approval: keepCustomCopy
                    ? prev.approval
                    : {
                        ...prev.approval,
                        introText: cfg.document.closingText,
                        agencyCompany: cfg.signatories.agency.companyName || cfg.agency.legalName,
                        agencyRepresentative: cfg.signatories.agency.representativeName,
                        agencyPosition: cfg.signatories.agency.jobTitle,
                        clientLabel: cfg.signatories.client.label,
                        includeProcurement: cfg.signatories.procurement.visible,
                        procurementLabel: cfg.signatories.procurement.label,
                      },
                  footerText: keepCustomCopy ? prev.footerText : cfg.agency.footerText,
                }));
                notify("success", `Applied template "${pendingTemplateSwitch.name}".`);
                setPendingTemplateSwitch(null);
              }}
            >
              Apply Template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsupported PDF Character Warning Dialog */}
      <Dialog open={pdfWarningDialogOpen} onOpenChange={setPdfWarningDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Unsupported PDF characters detected</DialogTitle>
            <DialogDescription>
              Standard PDF fonts (WinAnsi / Helvetica) cannot render{" "}
              {pdfCharWarning.count} character{pdfCharWarning.count === 1 ? "" : "s"} found in{" "}
              {pdfCharWarning.fields.join(", ")}. They will appear as <strong>?</strong> in the
              downloaded PDF.
            </DialogDescription>
          </DialogHeader>
          <SectionMessage tone="warning" className="text-table">
            <div>
              Characters:{" "}
              <span className="font-mono font-medium">
                {pdfCharWarning.uniqueChars.join(" ")}
              </span>
              <div className="mt-1 text-caption">
                Replace them with plain ASCII/Latin punctuation before sending to clients, or
                export Excel to preserve full Unicode text.
              </div>
            </div>
          </SectionMessage>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPdfWarningDialogOpen(false)}
            >
              Cancel &amp; Edit
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setPdfWarningDialogOpen(false);
                void handleExport("pdf", true);
              }}
            >
              Download PDF Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pdfCharWarning.count > 0 ? (
        <SectionMessage tone="warning" role="alert">
          <span>
            <strong>{pdfCharWarning.count}</strong> character
            {pdfCharWarning.count === 1 ? "" : "s"} ({" "}
            <span className="font-mono">{pdfCharWarning.uniqueChars.join(" ")}</span> ) in{" "}
            {pdfCharWarning.fields.join(", ")} cannot be encoded in standard PDF fonts and will
            render as <strong>?</strong>. Excel preserves them natively.
          </span>
        </SectionMessage>
      ) : null}

      {/* Desktop Split Layout (Editor + Live Preview) */}
      <div className="hidden gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(460px,1fr)] xl:items-start">
        <div className="min-w-0">{renderEditorPanel("q-")}</div>
        <div className="sticky top-4 min-w-0">{previewPanel}</div>
      </div>

      {/* Tablet / Mobile Tabbed Layout */}
      <div className="xl:hidden">
        <Tabs
          value={mobilePane}
          onValueChange={(v) => setMobilePane(v === "preview" ? "preview" : "edit")}
          className="space-y-3"
        >
          <TabsList>
            <TabsTrigger value="edit">Edit Quotation</TabsTrigger>
            <TabsTrigger value="preview">Live Preview</TabsTrigger>
          </TabsList>
          <TabsContent value="edit">{renderEditorPanel("mobile-q-")}</TabsContent>
          <TabsContent value="preview">{previewPanel}</TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
