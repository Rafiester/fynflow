"use client";

import {
  Bell,
  Check,
  ClipboardCopy,
  ClipboardPaste,
  Columns3,
  MousePointerClick,
  Percent,
  Plus,
  Send,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SectionMessage, Skeleton, Toast } from "@/components/ui/feedback";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import {
  ReportMetricCard,
  ReportMonthPicker,
  ReportPageHeader,
} from "@/components/shared/reporting-tools";
import { useAuthSession } from "@/hooks/use-auth-context";
import { isReadOnlyViewer } from "@/lib/auth/permissions";
import {
  calculatePushReport,
  CTR_DESCRIPTION,
} from "@/lib/calculations/push-notification-report";
import {
  FIELDS,
  LABELS,
  METRICS,
  periodSchema,
  rowsSchema,
  type Field,
  type ReportRow,
} from "./model";
import { PasteDialog, type PasteDialogState } from "./paste-dialog";
import {
  applyPaste,
  parseTsv,
  planPaste,
  tsvCell,
  type PasteField,
} from "./paste";
import { PerformanceHighlights } from "./performance-highlights";
import { formatCount } from "./ranking-visual-data";
import { formatCtr, ReportGrid } from "./report-grid";
import { useReportDraft } from "./use-report-draft";

type Report = ReturnType<typeof calculatePushReport>;

function subscribePeriod(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export function PushNotificationReportView({
  initialPeriod,
  embedded = false,
}: {
  initialPeriod: string;
  embedded?: boolean;
}) {
  const { effectiveRole, user } = useAuthSession();
  const search = useSearchParams();
  const urlPeriod = periodSchema.safeParse(search.get("period")).data;
  const [showSentAt, setShowSentAt] = useState(false);
  const [showStatus, setShowStatus] = useState(false);
  const key = `pm-cortex:push-notifications:period:v1:${user?.id ?? "local"}`;
  const remembered = useSyncExternalStore(
    subscribePeriod,
    useCallback(() => {
      try {
        return periodSchema.safeParse(localStorage.getItem(key)).data;
      } catch {
        return undefined;
      }
    }, [key]),
    () => undefined,
  );
  const period = urlPeriod ?? remembered ?? initialPeriod;

  useEffect(() => {
    if (!urlPeriod) return;
    try {
      localStorage.setItem(key, urlPeriod);
    } catch {
      // The URL still holds the selection when browser preferences are unavailable.
    }
  }, [key, urlPeriod]);

  function selectPeriod(next: string) {
    const parsed = periodSchema.safeParse(next);
    if (!parsed.success) return;
    const url = new URL(window.location.href);
    url.searchParams.set("period", parsed.data);
    window.history.replaceState(null, "", url);
  }

  return (
    <PeriodReport
      key={`${key}:${period}`}
      period={period}
      onSelectPeriod={selectPeriod}
      showSentAt={showSentAt}
      showStatus={showStatus}
      onToggleSentAt={() => setShowSentAt((prev) => !prev)}
      onToggleStatus={() => setShowStatus((prev) => !prev)}
      userId={user?.id ?? "local"}
      editable={!isReadOnlyViewer(effectiveRole)}
      embedded={embedded}
    />
  );
}

function PeriodReport({
  period,
  onSelectPeriod,
  showSentAt,
  showStatus,
  onToggleSentAt,
  onToggleStatus,
  userId,
  editable,
  embedded = false,
}: {
  period: string;
  onSelectPeriod: (value: string) => void;
  showSentAt: boolean;
  showStatus: boolean;
  onToggleSentAt: () => void;
  onToggleStatus: () => void;
  userId: string;
  editable: boolean;
  embedded?: boolean;
}) {
  const { rows, status, write, reload } = useReportDraft(period, userId);
  const [paste, setPaste] = useState<PasteDialogState | null>(null);
  const [undo, setUndo] = useState<ReportRow[] | null>(null);
  const [remove, setRemove] = useState<ReportRow | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);

  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<{
    kind: "success" | "error";
    text: string;
    id: number;
  } | null>(null);

  function showToast(kind: "success" | "error", text: string) {
    const id = ++toastIdRef.current;
    setToast({ kind, text, id });
    window.setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, 3600);
  }

  const report = useMemo(
    () => calculatePushReport(rows, period),
    [rows, period],
  );
  const fields = useMemo(
    () =>
      FIELDS.filter((field) => {
        if (field === "sentAt") return showSentAt;
        if (field === "status") return showStatus;
        return true;
      }),
    [showSentAt, showStatus],
  );
  const sourceRow = source ? rows.find((row) => row.id === source) : undefined;
  const sourceDetail = source
    ? report.details[rows.findIndex((row) => row.id === source)]
    : undefined;
  const loaded = status.phase !== "loading" && status.phase !== "load-error";
  const edit = editable && loaded;

  function update(next: ReportRow[]) {
    setUndo(null);
    write(next);
  }

  function editCell(id: string, field: Field, value: string) {
    if (!edit) return;
    update(
      rows.map((row) =>
        row.id === id
          ? { ...row, cells: { ...row.cells, [field]: value } }
          : row,
      ),
    );
  }

  function openPasteDialog() {
    setPaste({
      text: "",
      start:
        rows.findLastIndex((row) =>
          Object.values(row.cells).some((value) => value.trim()),
        ) + 1,
    });
  }

  function addRow() {
    const id = crypto.randomUUID();
    update([...rows, { id, cells: {} }]);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>(
          `[data-index="${rows.length}"][data-field="name"]`,
        )
        ?.focus(),
    );
  }

  function apply(
    matrix: string[][],
    mapping: readonly PasteField[],
    start: number,
  ) {
    const result = applyPaste(rows, matrix, mapping, start, () =>
      crypto.randomUUID(),
    );
    if (!rowsSchema.safeParse(result.rows).success) {
      setPaste(
        (current) =>
          current && {
            ...current,
            error: "The pasted data contains unsupported characters.",
          },
      );
      showToast("error", "Could not paste the supplied text.");
      return;
    }
    setUndo(result.overwritten ? rows : null);
    write(result.rows);
    setPaste(null);
    showToast(
      "success",
      `Pasted ${matrix.length} ${matrix.length === 1 ? "row" : "rows"}.`,
    );
  }

  function preview(state: PasteDialogState) {
    try {
      const plan = planPaste(parseTsv(state.text), state.target);
      if (!plan.rows.length) {
        setPaste({ ...state, error: "There are no data rows to paste." });
      } else if (plan.needsMapping) {
        setPaste({ ...state, plan });
      } else {
        apply(plan.rows, plan.mapping, state.start);
      }
    } catch (error) {
      setPaste({
        ...state,
        error:
          error instanceof Error
            ? error.message
            : "The pasted text could not be read.",
      });
    }
  }

  async function copySummary() {
    const summary = buildSummary(period, report);
    try {
      await navigator.clipboard.writeText(summary);
      showToast("success", "Summary copied to clipboard.");
    } catch {
      setCopyFallback(summary);
    }
  }

  return (
    <div className="w-full min-w-0 space-y-5">
      {toast ? (
        <Toast tone={toast.kind === "error" ? "danger" : "success"} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {!embedded ? (
        <ReportPageHeader
          title="Notifications"
          subtitle="Manage notification data and performance reports."
          actions={
            editable ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={!edit}
                  onClick={addRow}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Add Row</span>
                </Button>
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={!edit}
                  onClick={openPasteDialog}
                >
                  <ClipboardPaste className="size-3.5" aria-hidden="true" />
                  <span>Paste Data</span>
                </Button>
              </>
            ) : undefined
          }
        />
      ) : null}

      {status.error ? (
        <SectionMessage tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>{status.error}</span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                if (status.conflict) setConfirmReload(true);
                else if (status.phase === "load-error") reload();
                else write(rows);
              }}
            >
              {status.conflict ? "Load latest" : "Retry"}
            </Button>
          </div>
        </SectionMessage>
      ) : null}

      {!loaded ? (
        <div className="space-y-4" role="status">
          <span className="sr-only">Loading notification report…</span>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((slot) => <Skeleton key={slot} className="h-24" />)}
          </div>
          <Skeleton className="h-44" />
        </div>
      ) : (
        <>
          {/* 4 Compact SaaS KPI Summary Cards */}
          <section
            aria-label="Notification summary metrics"
            className="grid grid-cols-2 gap-3 lg:grid-cols-4"
          >
            <ReportMetricCard
              label="Notifications"
              value={formatCount.format(report.notifications)}
              icon={Bell}
            />
            <ReportMetricCard
              label={`Total ${LABELS.delivered}`}
              value={
                report.totals.delivered === null
                  ? "—"
                  : formatCount.format(report.totals.delivered)
              }
              icon={Send}
              supporting={
                report.missing.delivered
                  ? `${report.missing.delivered} named rows incomplete`
                  : undefined
              }
            />
            <ReportMetricCard
              label={`Total ${LABELS.clicked}`}
              value={
                report.totals.clicked === null
                  ? "—"
                  : formatCount.format(report.totals.clicked)
              }
              icon={MousePointerClick}
              supporting={
                report.missing.clicked
                  ? `${report.missing.clicked} named rows incomplete`
                  : undefined
              }
            />
            <ReportMetricCard
              label="Workbook CTR"
              value={formatCtr(report.ctr)}
              icon={Percent}
              tooltip={`${CTR_DESCRIPTION} Distinct from ordinary Click Rate (Clicked / Delivered).`}
              tooltipLabel="Workbook CTR formula explanation"
              supporting={
                report.ctrRows < report.activeRows
                  ? `${report.ctrRows} of ${report.activeRows} rows included`
                  : undefined
              }
            />
          </section>

          {/* Unified Data Table Card with Integrated Toolbar */}
          <Card className="w-full min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <ReportMonthPicker
                  period={period}
                  onSelectPeriod={onSelectPeriod}
                />
                {report.dateMismatches > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {report.dateMismatches}{" "}
                    {report.dateMismatches === 1
                      ? "timestamp outside period"
                      : "timestamps outside period"}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {undo ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-[30px] px-2 text-xs"
                    onClick={() => {
                      update(undo);
                      showToast("success", "Paste undone.");
                    }}
                  >
                    Undo Paste
                  </Button>
                ) : null}
                {status.phase === "saving" ? (
                  <span className="text-xs text-muted-foreground">Saving…</span>
                ) : status.phase === "saved" ? (
                  <span className="text-xs text-muted-foreground">Saved</span>
                ) : null}

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[12.5px] font-medium"
                    >
                      <Columns3
                        className="size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span>Columns</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault();
                        onToggleSentAt();
                      }}
                    >
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border border-border">
                        {showSentAt ? (
                          <Check className="size-2.5 text-primary" />
                        ) : null}
                      </span>
                      <span>Sent At</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault();
                        onToggleStatus();
                      }}
                    >
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border border-border">
                        {showStatus ? (
                          <Check className="size-2.5 text-primary" />
                        ) : null}
                      </span>
                      <span>Status</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                <Button
                  variant="outline"
                  size="sm"
                  className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[12.5px] font-medium"
                  disabled={!loaded || !report.activeRows}
                  onClick={() => void copySummary()}
                >
                  <ClipboardCopy className="size-3.5" aria-hidden="true" />
                  <span>Copy Summary</span>
                </Button>

                {embedded && editable ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[12.5px] font-medium"
                      disabled={!edit}
                      onClick={addRow}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Add Row</span>
                    </Button>
                    <Button
                      size="sm"
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[12.5px] font-medium"
                      disabled={!edit}
                      onClick={openPasteDialog}
                    >
                      <ClipboardPaste className="size-3.5" aria-hidden="true" />
                      <span>Paste Data</span>
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            <ReportGrid
              rows={rows}
              report={report}
              fields={fields}
              editable={edit}
              onEdit={editCell}
              onPaste={(text, start, target) =>
                preview({ text, start, target })
              }
              onPasteAction={openPasteDialog}
              onRemove={setRemove}
              onSourceCtr={(row) => setSource(row.id)}
            />
          </Card>

          <PerformanceHighlights
            top={report.top}
            bottom={report.bottom}
            period={period}
          />
        </>
      )}

      {paste ? (
        <PasteDialog
          state={paste}
          onChange={setPaste}
          onClose={() => setPaste(null)}
          onSubmit={preview}
          onApply={apply}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(remove)}
        title="Remove notification row?"
        description={
          remove?.cells.name ||
          "This will remove the selected row from the report."
        }
        action="Remove Row"
        onClose={() => setRemove(null)}
        onConfirm={() => {
          update(rows.filter((row) => row.id !== remove?.id));
          setRemove(null);
        }}
      />
      <ConfirmDialog
        open={confirmReload}
        title="Load the latest report?"
        description="Your unsaved edits for this period will be discarded."
        action="Discard Edits"
        onClose={() => setConfirmReload(false)}
        onConfirm={() => {
          setConfirmReload(false);
          setUndo(null);
          reload();
        }}
      />

      {sourceRow ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSource(null);
          }}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Source CTR</DialogTitle>
              <DialogDescription>
                {CTR_DESCRIPTION} Calculated CTR is{" "}
                {formatCtr(sourceDetail?.ctr ?? null)}.
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Pasted source CTR"
              value={sourceRow.cells.sourceCtr ?? ""}
              aria-invalid={Boolean(sourceDetail?.errors.sourceCtr)}
              onChange={(event) =>
                editCell(sourceRow.id, "sourceCtr", event.target.value)
              }
            />
            {sourceDetail?.errors.sourceCtr || sourceDetail?.ctrDiffers ? (
              <p className="mt-2 text-xs text-warning">
                {sourceDetail.errors.sourceCtr ??
                  "Source CTR differs from calculated CTR at workbook precision."}
              </p>
            ) : null}
            <DialogFooter>
              <Button onClick={() => setSource(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {copyFallback !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setCopyFallback(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Copy Summary</DialogTitle>
              <DialogDescription>
                Select and copy the summary text.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              aria-label="Summary TSV"
              className="min-h-36"
              value={copyFallback}
              readOnly
              onFocus={(event) => event.target.select()}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function buildSummary(period: string, report: Report) {
  const lines: (string | number | bigint)[][] = [
    ["Push Notification Report", period],
    ["Notifications", report.notifications],
    ["Metric", "Total", "Named rows incomplete"],
    ...METRICS.map((metric) => [
      LABELS[metric],
      report.totals[metric] ?? "",
      report.missing[metric],
    ]),
    [
      "Workbook CTR",
      formatCtr(report.ctr),
      `${report.ctrRows} of ${report.activeRows} rows included`,
    ],
    [],
    ["Top 3 Notification Clicked"],
    ["Name", "Clicked"],
    ...report.top.map(({ name, clicked }) => [name, clicked]),
    [],
    ["Bottom 3 Notification Clicked"],
    ["Name", "Clicked"],
    ...report.bottom.map(({ name, clicked }) => [name, clicked]),
  ];
  return lines.map((line) => line.map(tsvCell).join("\t")).join("\n");
}

function ConfirmDialog({
  open,
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
