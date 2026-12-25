"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Eraser } from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { sanitizeRichTextHtml } from "@/lib/utils/sanitize-html";
import { deriveStatusPalette } from "@/lib/utils/status-colors";
import type {
  ActivityStatusMaster,
  RichTextJson,
  TimelineRow,
} from "@/types/domain";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  EMPTY_RICH_TEXT_DOC,
  RichTextEditorField,
  usePmRichTextEditor,
} from "@/components/timeline/rich-text-editor";

export interface ActivityNotesDialogProps {
  row: TimelineRow | null;
  projectName: string;
  status: ActivityStatusMaster | null;
  readOnly?: boolean;
  onClose: () => void;
}

function buildInitialNotesDoc(row: TimelineRow): RichTextJson {
  if (row.notesJson) return row.notesJson;
  const plain = row.notes?.trim() ?? "";
  if (!plain) return EMPTY_RICH_TEXT_DOC;
  return {
    type: "doc",
    content: plain.split("\n").map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line }] : [],
    })),
  };
}

export default function ActivityNotesDialog({
  row,
  projectName,
  status,
  readOnly = false,
  onClose,
}: ActivityNotesDialogProps) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      {row ? (
        <ActivityNotesInner
          key={row.id}
          row={row}
          projectName={projectName}
          status={status}
          readOnly={readOnly}
          onClose={onClose}
        />
      ) : null}
    </Dialog>
  );
}

function ActivityNotesInner({
  row,
  projectName,
  status,
  readOnly,
  onClose,
}: {
  row: TimelineRow;
  projectName: string;
  status: ActivityStatusMaster | null;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { user } = useAuthSession();
  const { saveTimelineRowNotes } = useReportingStore();
  const [notesDirty, setNotesDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const initialContent = useMemo(() => buildInitialNotesDoc(row), [row]);
  const [hasEditorContent, setHasEditorContent] = useState(
    () => (row.notes?.trim().length ?? 0) > 0 || Boolean(row.notesJson)
  );

  const editor = usePmRichTextEditor({
    initialContent,
    editable: !readOnly,
    ariaLabel: "Activity notes rich text editor",
    editorClassName: "min-h-[220px] max-h-[320px]",
    onUpdate: () => {
      setNotesDirty(true);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const syncContentState = () => {
      const text = editor.getText({ blockSeparator: "\n" }).trim();
      setHasEditorContent(text.length > 0);
    };
    syncContentState();
    editor.on("update", syncContentState);
    return () => {
      editor.off("update", syncContentState);
    };
  }, [editor]);

  const handleSave = useCallback(() => {
    if (readOnly || !editor) return;
    const plainText = editor.getText({ blockSeparator: "\n" }).trim();
    const hasNotes = plainText.length > 0;

    saveTimelineRowNotes({
      rowId: row.id,
      plainText,
      notesJson: hasNotes ? (editor.getJSON() as RichTextJson) : null,
      notesHtml: hasNotes ? sanitizeRichTextHtml(editor.getHTML()) : null,
      updatedBy: user?.fullName ?? user?.email ?? null,
    });

    setNotesDirty(false);
    onClose();
  }, [readOnly, editor, saveTimelineRowNotes, row.id, user, onClose]);

  const handleClearNotes = useCallback(() => {
    if (readOnly || !editor) return;
    editor.commands.setContent(EMPTY_RICH_TEXT_DOC);
    setHasEditorContent(false);
    setNotesDirty(true);
    editor.commands.focus();
  }, [readOnly, editor]);

  const requestClose = useCallback(() => {
    if (notesDirty && !readOnly) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [notesDirty, readOnly, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  const statusStyle = useMemo(() => {
    if (!status) return undefined;
    const palette = deriveStatusPalette(status.colorHex);
    return {
      "--status-bg": palette.lightBg,
      "--status-border": palette.lightBorder,
      "--status-text": palette.lightText,
      "--status-dark-bg": palette.darkBg,
      "--status-dark-border": palette.darkBorder,
      "--status-dark-text": palette.darkText,
    } as React.CSSProperties;
  }, [status]);

  return (
    <>
      <DialogContent
        className="flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-[640px] flex-col rounded-dialog border border-border bg-dialog-surface p-0 shadow-overlay sm:p-0"
        onEscapeKeyDown={(e) => {
          if (notesDirty && !readOnly) {
            e.preventDefault();
            setConfirmDiscardOpen(true);
          }
        }}
        onInteractOutside={(e) => {
          if (notesDirty && !readOnly) {
            e.preventDefault();
            setConfirmDiscardOpen(true);
          }
        }}
      >
        <DialogHeader className="mb-0 shrink-0 border-b border-border px-4 py-3 pr-10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-sm font-semibold">
              Activity Notes
            </DialogTitle>
            <span
              style={statusStyle}
              className={
                status
                  ? "inline-flex items-center rounded-[6px] border border-[var(--status-border)] bg-[var(--status-bg)] px-2 py-0.5 text-support font-medium text-[var(--status-text)] dark:border-[var(--status-dark-border)] dark:bg-[var(--status-dark-bg)] dark:text-[var(--status-dark-text)]"
                  : "inline-flex items-center rounded-[6px] border border-border bg-muted px-2 py-0.5 text-support font-medium text-muted-foreground"
              }
            >
              {status ? status.name : "No status"}
            </span>
          </div>
          <DialogDescription className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-support">
            <span className="font-medium text-foreground">{projectName}</span>
            <span>/</span>
            <span className="text-foreground/85">{row.name}</span>
          </DialogDescription>
        </DialogHeader>

        <div
          data-lenis-prevent
          className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-2.5"
        >
          <RichTextEditorField editor={editor} readOnly={readOnly} />

          {row.notesUpdatedAt && (row.notes?.trim() ?? "").length > 0 ? (
            <div className="text-support text-muted-foreground tabular-nums-mono">
              Last saved {formatTimestampJakarta(row.notesUpdatedAt)} WIB
              {row.notesUpdatedBy ? ` by ${row.notesUpdatedBy}` : ""}
            </div>
          ) : null}
        </div>

        <DialogFooter className="mt-0 shrink-0 flex-wrap justify-between border-t border-border px-4 py-2.5">
          <div>
            {!readOnly ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!hasEditorContent}
                onClick={handleClearNotes}
                className="text-muted-foreground hover:text-error"
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Notes</span>
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {readOnly ? (
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={requestClose}
                >
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={handleSave}>
                  Save Notes
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>

      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Discard Unsaved Notes?</DialogTitle>
            <DialogDescription>
              You have unsaved changes in Activity Notes. Closing now will
              discard your edits.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDiscardOpen(false)}
            >
              Keep Editing
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmDiscardOpen(false);
                onClose();
              }}
            >
              Discard Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
