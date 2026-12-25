"use client";

import { useMemo, useRef, useState, type DragEvent } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/controls";
import { SectionMessage } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput, Textarea } from "@/components/ui/input";
import { TableViewport } from "@/components/ui/table";
import { parseTsv } from "@/features/push-notifications/paste";
import { cn } from "@/lib/utils/cn";
import { formatPlannedDateLabel } from "../campaigns/calendar-utils";
import type { PushCampaign } from "../campaigns/model";
import { formatBytes } from "../images/image-validation";
import { listExcelWorksheets, parseExcelWorksheet } from "./excel-reader";
import {
  IMPORT_FIELD_DEFS,
  indexToColumnLetter,
  MAX_IMPORT_FILE_BYTES,
  SUZUKI_PRESET,
  type BulkImportResult,
  type ColumnMapping,
  type HeaderDetectionResult,
  type ImportFieldKey,
  type ImportSourceType,
  type MappingTemplate,
  type NormalizedImportRow,
  type ParsedSpreadsheetData,
  type WorksheetRecommendation,
} from "./import-model";
import {
  applyMappingTemplate,
  buildMappingTemplateFromState,
  getAllMappingTemplates,
  renameCustomMappingTemplate,
  saveCustomMappingTemplates,
} from "./mapping-templates";
import { detectHeaderAndMapping, recommendWorksheets } from "./parsers";
import { buildImportPreview } from "./validation";
import {
  disposeBulkProcessedImages,
  type BulkProcessedImage,
} from "../images/bulk-images";
import { ImageMatchingReview } from "../matching/image-matching-review";
import { ImageSourcePanel, type ImageSourceState } from "../matching/image-source-panel";
import { matchCampaignImages } from "../matching/matcher";
import type {
  CampaignImageMatchResult,
  MatchCandidateCampaign,
} from "../matching/matching-model";
import { SUZUKI_PRODUCT_ALIASES } from "../matching/suzuki-aliases";
import { uploadDeduplicatedImages } from "../matching/upload-helper";
import { CampaignReviewGrid } from "../review/campaign-review-grid";
import {
  createEmptyHistory,
  type ReviewHistoryState,
} from "../review/review-history";
import type { ReviewRow } from "../review/review-model";
import { computeAllRowValidations } from "../review/review-validation";

type ImportStep = "source" | "mapping" | "images" | "review" | "results";

const EMPTY_IMAGE_SOURCE: ImageSourceState = {
  archiveName: null,
  archiveInspection: null,
  selectedFolderKeys: [],
  processedImages: [],
  failedItems: [],
  ignoredCount: 0,
  totalDiscovered: 0,
};

function approvalBadge(status: NormalizedImportRow["approvalStatus"]) {
  switch (status) {
    case "approved":
      return { label: "Approved", variant: "success" as const };
    case "pending":
      return { label: "Pending", variant: "warning" as const };
    case "rejected":
      return { label: "Rejected", variant: "error" as const };
    case "missing":
      return { label: "Missing", variant: "neutral" as const };
    default:
      return { label: "Unknown", variant: "warning" as const };
  }
}

function severityBadge(severity: NormalizedImportRow["severity"]) {
  switch (severity) {
    case "ready":
      return { label: "Ready", variant: "success" as const };
    case "warning":
      return { label: "Warning", variant: "warning" as const };
    case "needs_review":
      return { label: "Needs Review", variant: "warning" as const };
    case "duplicate":
      return { label: "Duplicate", variant: "neutral" as const };
    case "blocked":
      return { label: "Blocked", variant: "error" as const };
  }
}

export function ImportCampaignsDialog({
  open,
  onOpenChange,
  selectedPeriod,
  defaultTimezone,
  defaultDeliveryTime,
  existingCampaigns,
  onImportCompleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedPeriod: string;
  defaultTimezone: string;
  defaultDeliveryTime: string;
  existingCampaigns: readonly PushCampaign[];
  onImportCompleted: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<ImportStep>("source");
  const [sourceType, setSourceType] = useState<ImportSourceType>("excel");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileSize, setFileSize] = useState<number>(0);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [worksheets, setWorksheets] = useState<WorksheetRecommendation[]>([]);
  const [worksheetSearch, setWorksheetSearch] = useState("");
  const [selectedWorksheet, setSelectedWorksheet] = useState<string>("");
  const [pasteText, setPasteText] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [parsedData, setParsedData] = useState<ParsedSpreadsheetData | null>(null);
  const [detection, setDetection] = useState<HeaderDetectionResult | null>(null);
  const [headerRowIndex, setHeaderRowIndex] = useState<number | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [templates, setTemplates] = useState<MappingTemplate[]>(() => getAllMappingTemplates());
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(SUZUKI_PRESET.id);
  const [customTemplateName, setCustomTemplateName] = useState("");
  const [renamingTemplate, setRenamingTemplate] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  const [imageSource, setImageSource] = useState<ImageSourceState>(EMPTY_IMAGE_SOURCE);
  const [imageMatches, setImageMatches] = useState<CampaignImageMatchResult[]>([]);
  const uploadedCacheRef = useRef<Map<string, string>>(new Map());
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [reviewRows, setReviewRows] = useState<ReviewRow[]>([]);
  const [reviewHistory, setReviewHistory] = useState<ReviewHistoryState>(createEmptyHistory);
  const [reviewSignature, setReviewSignature] = useState<string>("");
  const [confirmDiscardReview, setConfirmDiscardReview] = useState(false);
  const [dismissMissingDates, setDismissMissingDates] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [batchId, setBatchId] = useState<string>("");
  const [importResult, setImportResult] = useState<BulkImportResult | null>(null);
  const [unselectedCount, setUnselectedCount] = useState(0);

  function resetAll() {
    setStep("source");
    setSourceType("excel");
    setFileName(null);
    setFileSize(0);
    setFileBuffer(null);
    setWorksheets([]);
    setWorksheetSearch("");
    setSelectedWorksheet("");
    setPasteText("");
    setDragging(false);
    setBusy(false);
    setError(null);
    setParsedData(null);
    setDetection(null);
    setHeaderRowIndex(null);
    setMapping({});
    setRenamingTemplate(false);
    setRenameValue("");
    setTemplateNotice(null);
    disposeBulkProcessedImages(imageSource.processedImages);
    setImageSource(EMPTY_IMAGE_SOURCE);
    setImageMatches([]);
    uploadedCacheRef.current = new Map();
    setUploadStatus(null);
    setSelectedKeys(new Set());
    setReviewRows([]);
    setReviewHistory(createEmptyHistory());
    setReviewSignature("");
    setConfirmDiscardReview(false);
    setDismissMissingDates(false);
    setBatchId("");
    setImportResult(null);
    setUnselectedCount(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleFile(file: File | null | undefined) {
    if (!file) return;
    setError(null);
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError("Please select a valid .xlsx Excel workbook.");
      return;
    }
    if (file.size <= 0) {
      setError("The selected Excel file is empty.");
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError("Excel file exceeds the 10 MB limit.");
      return;
    }
    setBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const names = await listExcelWorksheets(buffer);
      const recs = recommendWorksheets(names, selectedPeriod);
      setFileName(file.name);
      setFileSize(file.size);
      setFileBuffer(buffer);
      setWorksheets(recs);
      const recommended = recs.find((r) => r.recommended && !r.isEmailWorksheet);
      setSelectedWorksheet(recommended?.name ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read Excel workbook.");
    } finally {
      setBusy(false);
    }
  }

  async function proceedFromSource() {
    setError(null);
    setTemplateNotice(null);
    if (sourceType === "excel") {
      if (!fileBuffer || !fileName) {
        setError("Upload an .xlsx workbook first.");
        return;
      }
      if (!selectedWorksheet) {
        setError("Select a Push Notification worksheet to import.");
        return;
      }
      setBusy(true);
      try {
        const data = await parseExcelWorksheet(fileBuffer, selectedWorksheet, fileName);
        const det = detectHeaderAndMapping(data.rows);
        setParsedData(data);
        setDetection(det);
        setHeaderRowIndex(det.headerRowIndex);
        setMapping(det.mapping);
        setStep("mapping");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not parse worksheet.");
      } finally {
        setBusy(false);
      }
      return;
    }

    // Paste Spreadsheet mode using existing TSV parser
    if (!pasteText.trim()) {
      setError("Paste spreadsheet rows from Google Sheets or Excel first.");
      return;
    }
    try {
      const matrix = parseTsv(pasteText);
      if (matrix.length === 0) {
        setError("No valid rows found in pasted text.");
        return;
      }
      const columnCount = matrix.reduce((max, r) => Math.max(max, r.length), 0);
      const data: ParsedSpreadsheetData = {
        sourceType: "paste",
        fileName: null,
        worksheetName: "Clipboard Paste",
        date1904: false,
        hasAutoFilter: false,
        columnCount,
        rows: matrix.map((cells, idx) => ({
          rowNumber: idx + 1,
          hidden: false,
          cells: Array.from({ length: columnCount }, (_, col) => ({
            raw: cells[col] ?? "",
            text: cells[col] ?? "",
          })),
        })),
      };
      const det = detectHeaderAndMapping(data.rows);
      setParsedData(data);
      setDetection(det);
      setHeaderRowIndex(det.headerRowIndex);
      setMapping(det.mapping);
      setStep("mapping");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not parse pasted TSV data.");
    }
  }

  const headerOptions = useMemo(() => {
    if (!parsedData) return [];
    const headerRow =
      headerRowIndex !== null ? parsedData.rows[headerRowIndex] : null;
    const sampleRow =
      parsedData.rows[(headerRowIndex ?? -1) + 1] ?? null;
    return Array.from({ length: parsedData.columnCount }, (_, col) => {
      const letter = indexToColumnLetter(col);
      const headerLabel = headerRow?.cells[col]?.text.trim() || "Empty";
      const sample = sampleRow?.cells[col]?.text.trim() ?? "";
      return {
        col,
        label: `${letter} — ${headerLabel}`,
        sample: sample.slice(0, 60),
      };
    });
  }, [parsedData, headerRowIndex]);

  const preview = useMemo(() => {
    if (!parsedData) return { rows: [], summary: null };
    return buildImportPreview({
      data: parsedData,
      headerRowIndex,
      mapping,
      selectedPeriod,
      defaultTimezone,
      defaultDeliveryTime,
      existingCampaigns,
    });
  }, [
    parsedData,
    headerRowIndex,
    mapping,
    selectedPeriod,
    defaultTimezone,
    defaultDeliveryTime,
    existingCampaigns,
  ]);

  const matchCandidates = useMemo<MatchCandidateCampaign[]>(
    () =>
      preview.rows.map((r) => ({
        id: r.rowKey,
        sourceRowNumber: r.sourceRowNumber,
        plannedDate: r.plannedDate,
        campaignName: r.campaignName,
        notificationTitle: r.notificationTitle,
        notificationMessage: r.notificationMessage,
        targetUrl: r.targetUrl,
        imageReference: r.imageReference,
      })),
    [preview.rows],
  );

  const matchByRowKey = useMemo(
    () => new Map(imageMatches.map((m) => [m.campaignId, m])),
    [imageMatches],
  );

  const imageById = useMemo(
    () => new Map(imageSource.processedImages.map((i) => [i.id, i])),
    [imageSource.processedImages],
  );

  function runAutoMatch(
    imageList: readonly BulkProcessedImage[],
    forceResetManual = false,
  ) {
    const prev = new Map(imageMatches.map((m) => [m.campaignId, m]));
    const next = matchCampaignImages(
      matchCandidates,
      imageList.map((img) => ({
        id: img.id,
        originalFileName: img.image.originalFileName,
        folderLabel: img.folderLabel,
        folderKind: img.folderKind,
        checksum: img.checksum,
        duplicateOfId: img.duplicateOfId,
      })),
      prev,
      { aliases: SUZUKI_PRODUCT_ALIASES, forceResetManual },
    );
    setImageMatches(next);
  }

  function proceedToImages() {
    const missingRequired = IMPORT_FIELD_DEFS.filter(
      (d) => d.required && mapping[d.key] === undefined,
    );
    if (missingRequired.length > 0) {
      setError(
        `Map required fields first: ${missingRequired.map((d) => d.label).join(", ")}.`,
      );
      return;
    }
    setError(null);
    if (imageSource.processedImages.length > 0 && imageMatches.length === 0) {
      runAutoMatch(imageSource.processedImages, false);
    }
    setStep("images");
  }

  function buildReviewRowsFromImport(): ReviewRow[] {
    return preview.rows.map((r) => {
      const m = matchByRowKey.get(r.rowKey);
      const img =
        m && m.imageId && (m.status === "matched" || m.status === "manual" || m.status === "needs_review")
          ? imageById.get(m.imageId)
          : null;
      const imageRef = img
        ? {
            kind: "temp" as const,
            tempImageId: img.id,
            previewUrl: img.image.previewUrl,
            fileName: img.image.originalFileName,
            width: img.image.width,
            height: img.image.height,
            sizeBytes: img.image.optimizedSize,
            matchStatus: m?.status,
            matchScore: m?.score,
            matchReasons: m?.reasons,
          }
        : { kind: "none" as const };
      const snapshot = {
        plannedDate: r.plannedDate ?? "",
        plannedTime: r.plannedTime,
        timezone: r.timezone,
        campaignName: r.campaignName,
        notificationTitle: r.notificationTitle,
        notificationMessage: r.notificationMessage,
        targetUrl: r.targetUrl,
        remarks: r.remarks ?? "",
        image: imageRef,
        excluded: false,
        campaignNameManual: r.campaignName !== r.notificationTitle,
      };
      return {
        rowId: r.rowKey,
        mode: "import" as const,
        sourceRowNumber: r.sourceRowNumber,
        hidden: r.hidden,
        sourceApprovalStatus: r.approvalStatus,
        sourceApprovalRaw: r.approvalRaw,
        imageReference: r.imageReference,
        externalDuplicateReason: r.duplicateReason,
        original: { ...snapshot },
        values: { ...snapshot },
      };
    });
  }

  function proceedToReview() {
    const missingRequired = IMPORT_FIELD_DEFS.filter(
      (d) => d.required && mapping[d.key] === undefined,
    );
    if (missingRequired.length > 0) {
      setError(
        `Map required fields first: ${missingRequired.map((d) => d.label).join(", ")}.`,
      );
      return;
    }
    setError(null);
    const sig = `${parsedData?.worksheetName ?? ""}|${JSON.stringify(mapping)}|${preview.rows.length}`;
    if (reviewRows.length === 0 || reviewSignature !== sig) {
      const built = buildReviewRowsFromImport();
      setReviewRows(built);
      setReviewHistory(createEmptyHistory());
      setReviewSignature(sig);
      const defaultSel = new Set(
        preview.rows.filter((r) => r.defaultSelected).map((r) => r.rowKey),
      );
      setSelectedKeys(defaultSel);
    } else {
      // Preserve edits across Review ↔ Images while syncing any newly changed image match!
      setReviewRows((prev) =>
        prev.map((row) => {
          const m = matchByRowKey.get(row.rowId);
          const img =
            m && m.imageId && (m.status === "matched" || m.status === "manual" || m.status === "needs_review")
              ? imageById.get(m.imageId)
              : null;
          if (m?.status === "no_image") {
            return row.values.image.kind === "none"
              ? row
              : { ...row, values: { ...row.values, image: { kind: "none" } } };
          }
          if (!img && m?.status === "unmatched" && row.values.image.kind === "none") {
            return row;
          }
          if (!img) return row;
          const nextImg = {
            kind: "temp" as const,
            tempImageId: img.id,
            previewUrl: img.image.previewUrl,
            fileName: img.image.originalFileName,
            width: img.image.width,
            height: img.image.height,
            sizeBytes: img.image.optimizedSize,
            matchStatus: m?.status,
            matchScore: m?.score,
            matchReasons: m?.reasons,
          };
          return { ...row, values: { ...row.values, image: nextImg } };
        }),
      );
    }
    if (!batchId) setBatchId(crypto.randomUUID());
    setDismissMissingDates(false);
    setStep("review");
  }

  const filteredWorksheets = useMemo(() => {
    const q = worksheetSearch.trim().toLowerCase();
    if (!q) return worksheets;
    return worksheets.filter((w) => w.name.toLowerCase().includes(q));
  }, [worksheets, worksheetSearch]);

  const reviewValidation = useMemo(
    () => computeAllRowValidations(reviewRows),
    [reviewRows],
  );

  async function executeBulkImport(targetRows: readonly ReviewRow[]) {
    if (targetRows.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setUploadStatus(null);
    try {
      const eligibleRows = targetRows.filter((r) => !r.values.excluded && r.values.plannedDate);

      // 1. Deduplicate & upload ONLY images assigned to selected rows.
      const usedImages: BulkProcessedImage[] = [];
      for (const r of eligibleRows) {
        if (r.values.image.kind === "temp") {
          const img = imageById.get(r.values.image.tempImageId);
          if (img) usedImages.push(img);
        }
      }

      let uploadAssetByChecksum = new Map<string, string>(uploadedCacheRef.current);
      const uploadErrors = new Map<string, string>();
      if (usedImages.length > 0) {
        setUploadStatus("Uploading deduplicated campaign images…");
        const uploaded = await uploadDeduplicatedImages(
          usedImages,
          imageSource.processedImages,
          {
            uploadedCache: uploadedCacheRef.current,
            onProgress: (done, total, fileName) =>
              setUploadStatus(`Uploading image ${done}/${total}: ${fileName}`),
          },
        );
        uploadAssetByChecksum = uploaded.assetIdByChecksum;
        for (const [k, v] of uploaded.errorsByImageId) uploadErrors.set(k, v);
      }

      // 2. Build row payloads using latest edited grid values; never drop failed selected images.
      const preFailedItems: BulkImportResult["items"] = [];
      const payloadRows = [];
      for (const r of eligibleRows) {
        const v = r.values;
        let imageAssetId: string | null = null;
        if (v.image.kind === "temp") {
          const img = imageById.get(v.image.tempImageId);
          const canonical = img?.duplicateOfId
            ? (imageById.get(img.duplicateOfId) ?? img)
            : img;
          const uploadedId = canonical
            ? uploadAssetByChecksum.get(canonical.checksum)
            : undefined;
          if (!uploadedId) {
            preFailedItems.push({
              rowKey: r.rowId,
              sourceRowNumber: r.sourceRowNumber ?? 0,
              status: "failed",
              error:
                uploadErrors.get(v.image.tempImageId) ??
                "Assigned campaign image failed to upload.",
            });
            continue;
          }
          imageAssetId = uploadedId;
        } else if (v.image.kind === "asset") {
          imageAssetId = v.image.assetId;
        }

        const imageMatchStatus:
          | "matched"
          | "manual"
          | "needs_review"
          | "ambiguous"
          | "unmatched"
          | "no_image" =
          v.image.kind !== "none"
            ? v.image.matchStatus === "ambiguous"
              ? "ambiguous"
              : v.image.matchStatus === "needs_review"
                ? "needs_review"
                : v.image.matchStatus === "manual"
                  ? "manual"
                  : "matched"
            : r.imageReference &&
                r.imageReference.type !== "missing" &&
                r.imageReference.type !== "unknown"
              ? "unmatched"
              : "no_image";

        payloadRows.push({
          rowKey: r.rowId,
          sourceRowNumber: r.sourceRowNumber ?? 1,
          campaignName: v.campaignName.trim() || v.notificationTitle.trim() || "Untitled",
          notificationTitle: v.notificationTitle,
          notificationMessage: v.notificationMessage,
          targetUrl: v.targetUrl.trim(),
          plannedDate: v.plannedDate,
          plannedTime: v.plannedTime,
          timezone: v.timezone,
          approvalStatus: r.sourceApprovalStatus,
          approvalRaw: r.sourceApprovalRaw,
          remarks: v.remarks || null,
          imageReference: r.imageReference ?? {
            raw: null,
            type: "missing",
            label: null,
            url: null,
            filename: null,
          },
          imageAssetId,
          imageMatchStatus,
          originalContent: {
            notificationTitle: r.original.notificationTitle,
            notificationMessage: r.original.notificationMessage,
            targetUrl: r.original.targetUrl,
            hadImageReference: Boolean(
              r.imageReference &&
                r.imageReference.type !== "missing" &&
                r.imageReference.type !== "unknown",
            ),
          },
        });
      }

      setUploadStatus(null);

      if (payloadRows.length === 0) {
        setImportResult({
          batchId: batchId || crypto.randomUUID(),
          importedCount: 0,
          skippedDuplicates: 0,
          failedCount: preFailedItems.length,
          items: preFailedItems,
        });
        setUnselectedCount(Math.max(0, reviewRows.length - targetRows.length));
        setStep("results");
        return;
      }

      const res = await fetch("/api/workspace/webpushr/campaigns/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId: batchId || crypto.randomUUID(),
          sourceType,
          sourceFilename: fileName,
          sourceWorksheet: parsedData?.worksheetName ?? null,
          rows: payloadRows,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | (BulkImportResult & { error?: string })
        | null;
      if (!res.ok || !body) {
        setError(body?.error ?? "Bulk draft import failed.");
        return;
      }
      setUnselectedCount(Math.max(0, reviewRows.length - targetRows.length));
      setImportResult({
        batchId: body.batchId,
        importedCount: body.importedCount,
        skippedDuplicates: body.skippedDuplicates,
        failedCount: body.failedCount + preFailedItems.length,
        items: [...preFailedItems, ...body.items],
      });
      setStep("results");
      onImportCompleted();
    } catch {
      setError("Could not reach the server to import drafts.");
    } finally {
      setUploadStatus(null);
      setBusy(false);
    }
  }

  function handleApplyTemplate(templateId: string) {
    setSelectedTemplateId(templateId);
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl || !parsedData) return;
    const headers = headerOptions.map((h) => h.label.split(" — ").slice(1).join(" — "));
    const applied = applyMappingTemplate(tpl, headers);
    setMapping(applied.mapping);
    setTemplateNotice(
      applied.usedPositionalFallback
        ? `Applied "${tpl.name}" using positional fallback. Verify columns before continuing.`
        : `Applied "${tpl.name}".`,
    );
  }

  function handleSaveTemplate() {
    if (!customTemplateName.trim() || !parsedData) return;
    const headers = headerOptions.map((h) => h.label.split(" — ").slice(1).join(" — "));
    const created = buildMappingTemplateFromState(customTemplateName, headers, mapping);
    const next = [...templates, created];
    setTemplates(next);
    saveCustomMappingTemplates(next);
    setSelectedTemplateId(created.id);
    setCustomTemplateName("");
    setTemplateNotice(`Saved custom mapping "${created.name}".`);
  }

  function handleRenameTemplate() {
    const cleaned = renameValue.trim();
    if (!cleaned) return;
    const tpl = templates.find((t) => t.id === selectedTemplateId);
    if (!tpl || tpl.builtIn) return;
    const next = renameCustomMappingTemplate(templates, selectedTemplateId, cleaned);
    setTemplates(next);
    saveCustomMappingTemplates(next);
    setRenamingTemplate(false);
    setRenameValue("");
    setTemplateNotice(`Renamed custom mapping to "${cleaned}".`);
  }

  function handleDeleteTemplate(templateId: string) {
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl || tpl.builtIn) return;
    const next = templates.filter((t) => t.id !== templateId);
    setTemplates(next);
    saveCustomMappingTemplates(next);
    setSelectedTemplateId(SUZUKI_PRESET.id);
    setRenamingTemplate(false);
    setTemplateNotice(`Deleted custom mapping "${tpl.name}".`);
  }

  const selectedImportRows = reviewRows.filter((r) => {
    const val = reviewValidation.byRowId.get(r.rowId);
    return selectedKeys.has(r.rowId) && val?.importEligible;
  });
  const failedRowKeys = new Set(
    (importResult?.items ?? [])
      .filter((i) => i.status === "failed")
      .map((i) => i.rowKey),
  );

  function requestCloseImport() {
    if (busy) return;
    if (step !== "results" && reviewValidation.summary.modified > 0) {
      setConfirmDiscardReview(true);
      return;
    }
    resetAll();
    onOpenChange(false);
  }

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) requestCloseImport();
        else onOpenChange(true);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex flex-col gap-0 overflow-hidden p-0 transition-[width,height,max-width,max-height]",
          isFullscreen
            ? "h-[100dvh] max-h-[100dvh] w-screen max-w-none rounded-none border-0"
            : step === "review" || step === "images"
              ? "h-[94vh] max-h-[94vh] w-[96vw] max-w-[96vw]"
              : "h-[88vh] max-h-[90vh] w-[92vw] max-w-5xl",
        )}
      >
        {/* Sticky Header (single close button + fullscreen toggle) */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-sm font-semibold leading-tight">
              <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>Import Campaigns</span>
            </DialogTitle>
            {step !== "review" ? (
              <DialogDescription className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                Import campaigns as drafts. Nothing will be scheduled or sent.
              </DialogDescription>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              label={isFullscreen ? "Restore dialog size" : "Maximize dialog"}
              onClick={() => setIsFullscreen((prev) => !prev)}
            >
              {isFullscreen ? (
                <Minimize2 className="size-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="size-4" aria-hidden="true" />
              )}
            </IconButton>
            <IconButton label="Close import dialog" onClick={requestCloseImport}>
              <X className="size-4" aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        {/* Compact Step Navigation */}
        <ol className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/25 px-5 py-1.5 text-[11px]">
          {(
            [
              { id: "source", label: "Source" },
              { id: "mapping", label: "Mapping" },
              { id: "images", label: "Images" },
              { id: "review", label: "Review" },
              { id: "results", label: "Results" },
            ] as { id: ImportStep; label: string }[]
          ).map((s, idx, arr) => {
            const stepOrder: ImportStep[] = ["source", "mapping", "images", "review", "results"];
            const currentIdx = stepOrder.indexOf(step);
            const isActive = step === s.id;
            const isCompleted = idx < currentIdx;
            return (
              <li key={s.id} className="flex items-center gap-1.5">
                <span
                  aria-current={isActive ? "step" : undefined}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-control px-2 py-0.5 font-medium transition-colors",
                    isActive
                      ? "bg-card text-foreground shadow-xs ring-1 ring-ring/50"
                      : isCompleted
                        ? "text-foreground"
                        : "text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex size-4 items-center justify-center rounded-full text-[10px] tabular-nums",
                      isCompleted
                        ? "bg-status-success-surface text-status-success-foreground"
                        : isActive
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {isCompleted ? (
                      <Check className="size-2.5" aria-hidden="true" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <span>{s.label}</span>
                </span>
                {idx < arr.length - 1 ? (
                  <span className="text-border" aria-hidden="true">/</span>
                ) : null}
              </li>
            );
          })}
        </ol>

        {/* Scrollable Body */}
        <div
          className={cn(
            "min-h-0 flex-1 px-5 text-xs",
            step === "review" || step === "images" || (step === "source" && sourceType === "excel" && fileName)
              ? "flex flex-col gap-2 overflow-hidden py-2.5"
              : "space-y-3 overflow-y-auto py-3",
          )}
          data-lenis-prevent="true"
        >
          {error ? (
            <SectionMessage tone="danger" role="alert">
              {error}
            </SectionMessage>
          ) : null}

          {/* STEP 1: SOURCE */}
          {step === "source" ? (
            <div
              className={cn(
                sourceType === "excel" && fileName
                  ? "flex min-h-0 flex-1 flex-col gap-2.5"
                  : "space-y-3",
              )}
            >
              <div className="inline-flex w-fit shrink-0 rounded-control border border-border bg-muted/40 p-0.5">
                <Button
                  type="button"
                  size="xs"
                  variant={sourceType === "excel" ? "secondary" : "ghost"}
                  onClick={() => {
                    setError(null);
                    setSourceType("excel");
                  }}
                  className="gap-1.5"
                >
                  <Upload className="size-3.5" aria-hidden="true" />
                  <span>Upload Excel (.xlsx)</span>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={sourceType === "paste" ? "secondary" : "ghost"}
                  onClick={() => {
                    setError(null);
                    setSourceType("paste");
                  }}
                  className="gap-1.5"
                >
                  <ClipboardPaste className="size-3.5" aria-hidden="true" />
                  <span>Paste Spreadsheet</span>
                </Button>
              </div>

              {sourceType === "excel" ? (
                <div
                  className={cn(
                    fileName ? "flex min-h-0 flex-1 flex-col gap-2.5" : "space-y-3",
                  )}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx"
                    className="sr-only"
                    onChange={(e) => void handleFile(e.target.files?.[0])}
                  />
                  {!fileName ? (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => fileInputRef.current?.click()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      onDragOver={(e: DragEvent) => {
                        e.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={(e: DragEvent) => {
                        e.preventDefault();
                        setDragging(false);
                        void handleFile(e.dataTransfer.files?.[0]);
                      }}
                      className={cn(
                        "flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-panel border border-dashed px-6 py-8 text-center transition-colors",
                        dragging
                          ? "border-ring bg-muted/50"
                          : "border-border bg-muted/20 hover:bg-muted/35",
                      )}
                    >
                      {busy ? (
                        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <FileSpreadsheet className="size-6 text-muted-foreground" aria-hidden="true" />
                      )}
                      <p className="font-medium text-foreground">
                        {busy
                          ? "Reading Excel workbook locally…"
                          : "Drop an .xlsx workbook here or browse"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Parsed locally in your browser · Max 10 MB · Hidden rows are preserved
                      </p>
                    </div>
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col gap-2.5 rounded-panel border border-border bg-card p-3">
                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <p className="truncate font-medium text-foreground">{fileName}</p>
                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            · {formatBytes(fileSize)} · {worksheets.length} worksheet{worksheets.length === 1 ? "" : "s"}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Replace File
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-status-danger-foreground"
                            onClick={resetAll}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>

                      <div className="flex min-h-0 flex-1 flex-col gap-2 border-t border-border pt-2.5">
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                          <label htmlFor="import-ws-search" className="font-medium text-foreground">
                            Select Worksheet ({selectedPeriod})
                          </label>
                          <SearchInput
                            id="import-ws-search"
                            value={worksheetSearch}
                            onChange={(e) => setWorksheetSearch(e.target.value)}
                            placeholder="Filter worksheets…"
                            className="h-8 w-52 text-xs"
                          />
                        </div>
                        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-control border border-border p-1.5">
                          {filteredWorksheets.map((ws) => (
                            <button
                              key={ws.name}
                              type="button"
                              onClick={() => setSelectedWorksheet(ws.name)}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-left transition-colors",
                                selectedWorksheet === ws.name
                                  ? "bg-muted font-medium text-foreground ring-1 ring-ring"
                                  : "hover:bg-muted/40",
                              )}
                            >
                              <div className="min-w-0">
                                <p className="truncate">{ws.name}</p>
                                <p className="text-[11px] text-muted-foreground">{ws.reason}</p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {ws.recommended ? (
                                  <Badge variant="success">Recommended</Badge>
                                ) : null}
                                {ws.isEmailWorksheet ? (
                                  <Badge variant="neutral">Email</Badge>
                                ) : null}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <SectionMessage tone="info">
                    Only data copied to your clipboard can be processed. Hidden rows not copied from Excel or Google Sheets cannot be recovered automatically.
                  </SectionMessage>
                  <Textarea
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    rows={10}
                    placeholder="Paste tab-separated rows from Google Sheets or Excel here (headers optional)…"
                    className="font-mono text-xs"
                  />
                </div>
              )}
            </div>
          ) : null}

          {/* STEP 2: MAPPING */}
          {step === "mapping" && parsedData ? (
            <div className="space-y-4">
              {detection?.warnings.length ? (
                <SectionMessage tone="warning">
                  <ul className="list-disc space-y-0.5 pl-4">
                    {detection.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </SectionMessage>
              ) : null}

              {templateNotice ? (
                <SectionMessage tone="info">{templateNotice}</SectionMessage>
              ) : null}

              <div className="flex flex-wrap items-end justify-between gap-3 rounded-panel border border-border bg-muted/25 p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1">
                    <label htmlFor="header-row-sel" className="block text-[11px] font-medium text-muted-foreground">
                      Header Row
                    </label>
                    <NativeSelect
                      id="header-row-sel"
                      value={headerRowIndex === null ? "none" : String(headerRowIndex)}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextIdx = val === "none" ? null : Number(val);
                        setHeaderRowIndex(nextIdx);
                        if (nextIdx !== null) {
                          const det = detectHeaderAndMapping(parsedData.rows, nextIdx);
                          setDetection(det);
                          setMapping(det.mapping);
                        }
                      }}
                      className="w-40"
                    >
                      <option value="none">No Header Row</option>
                      {parsedData.rows.slice(0, 20).map((row, idx) => (
                        <option key={row.rowNumber} value={idx}>
                          Row {row.rowNumber}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="tpl-sel" className="block text-[11px] font-medium text-muted-foreground">
                      Mapping Template
                    </label>
                    <div className="flex items-center gap-1.5">
                      <NativeSelect
                        id="tpl-sel"
                        value={selectedTemplateId}
                        onChange={(e) => handleApplyTemplate(e.target.value)}
                        className="w-56"
                      >
                        {templates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.name}
                            {tpl.builtIn ? " (Preset)" : ""}
                          </option>
                        ))}
                      </NativeSelect>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const det = detectHeaderAndMapping(parsedData.rows, headerRowIndex);
                          setDetection(det);
                          setMapping(det.mapping);
                          setTemplateNotice("Reset to automatic column detection.");
                        }}
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        <span>Reset</span>
                      </Button>
                      {!templates.find((t) => t.id === selectedTemplateId)?.builtIn ? (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Rename custom mapping template"
                            onClick={() => {
                              const current = templates.find((t) => t.id === selectedTemplateId);
                              setRenameValue(current?.name ?? "");
                              setRenamingTemplate((prev) => !prev);
                            }}
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Delete custom mapping template"
                            className="text-status-danger-foreground"
                            onClick={() => handleDeleteTemplate(selectedTemplateId)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </Button>
                        </>
                      ) : null}
                    </div>
                    {renamingTemplate ? (
                      <div className="flex items-center gap-1.5 pt-1">
                        <Input
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          placeholder="New template name…"
                          className="h-8 w-44"
                        />
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={!renameValue.trim()}
                          onClick={handleRenameTemplate}
                        >
                          Save Name
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setRenamingTemplate(false)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-end gap-1.5">
                  <Input
                    value={customTemplateName}
                    onChange={(e) => setCustomTemplateName(e.target.value)}
                    placeholder="Save mapping as…"
                    className="h-9 w-40"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!customTemplateName.trim()}
                    onClick={handleSaveTemplate}
                  >
                    <Save className="size-3.5" aria-hidden="true" />
                    <span>Save</span>
                  </Button>
                </div>
              </div>

              <TableViewport label="Column mapping">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">FynFlow Field</th>
                      <th className="px-3 py-2">Spreadsheet Column</th>
                      <th className="px-3 py-2">Sample Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {IMPORT_FIELD_DEFS.map((field) => {
                      const mappedCol = mapping[field.key];
                      const sample =
                        mappedCol !== undefined
                          ? headerOptions.find((h) => h.col === mappedCol)?.sample ?? ""
                          : "";
                      return (
                        <tr key={field.key}>
                          <td className="px-3 py-2 font-medium text-foreground">
                            {field.label}{" "}
                            {field.required ? (
                              <span className="text-status-danger-foreground">*</span>
                            ) : null}
                            {field.helper ? (
                              <p className="text-[11px] font-normal text-muted-foreground">
                                {field.helper}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">
                            <NativeSelect
                              aria-label={`Map ${field.label}`}
                              value={mappedCol === undefined ? "ignore" : String(mappedCol)}
                              onChange={(e) => {
                                const val = e.target.value;
                                setMapping((prev) => ({
                                  ...prev,
                                  [field.key]: val === "ignore" ? undefined : Number(val),
                                }));
                              }}
                              className="w-64"
                            >
                              <option value="ignore">— Ignore —</option>
                              {headerOptions.map((opt) => (
                                <option key={opt.col} value={opt.col}>
                                  {opt.label}
                                </option>
                              ))}
                            </NativeSelect>
                          </td>
                          <td className="max-w-[260px] truncate px-3 py-2 text-muted-foreground" title={sample}>
                            {sample || "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableViewport>
            </div>
          ) : null}

          {/* STEP 3: IMAGES (OPTIONAL) */}
          {step === "images" ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
              <div className="shrink-0">
                <ImageSourcePanel
                  state={imageSource}
                  onChange={setImageSource}
                  onBatchReady={(imgs) => runAutoMatch(imgs, false)}
                  busyExternal={busy}
                  detailsExtra={
                    imageMatches.length > 0
                      ? {
                          matchedCount: imageMatches.filter(
                            (m) => m.status === "matched" || m.status === "manual",
                          ).length,
                          needsReviewCount: imageMatches.filter(
                            (m) => m.status === "needs_review",
                          ).length,
                          ambiguousCount: imageMatches.filter(
                            (m) => m.status === "ambiguous",
                          ).length,
                          unmatchedCount: imageMatches.filter(
                            (m) => m.status === "unmatched",
                          ).length,
                        }
                      : null
                  }
                />
              </div>
              {imageSource.processedImages.length > 0 ? (
                <ImageMatchingReview
                  campaigns={matchCandidates}
                  images={imageSource.processedImages}
                  matches={imageMatches}
                  onChangeMatches={setImageMatches}
                  onAutoMatch={(force) => runAutoMatch(imageSource.processedImages, force)}
                />
              ) : (
                <SectionMessage tone="info">
                  Images are optional. You can continue straight to Review to import spreadsheet drafts without images.
                </SectionMessage>
              )}
            </div>
          ) : null}

          {/* STEP 4: REVIEW (Editable Spreadsheet Grid) */}
          {step === "review" ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              {uploadStatus ? (
                <SectionMessage tone="info">{uploadStatus}</SectionMessage>
              ) : null}
              {parsedData?.hasAutoFilter ? (
                <SectionMessage tone="info">
                  AutoFilter is active in this worksheet. All rows stored in the workbook were read, including hidden rows.
                </SectionMessage>
              ) : null}
              {preview.summary && preview.summary.missingDates.length > 0 && !dismissMissingDates ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-status-warning-border bg-status-warning-surface px-3 py-1.5 text-status-warning-foreground">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="tabular-nums">
                      Missing dates: {preview.summary.missingDates.map(formatPlannedDateLabel).join(", ")}
                    </span>
                  </div>
                  <Button variant="ghost" size="xs" onClick={() => setDismissMissingDates(true)}>
                    Ignore
                  </Button>
                </div>
              ) : null}
              <CampaignReviewGrid
                mode="import"
                rows={reviewRows}
                onChangeRows={setReviewRows}
                history={reviewHistory}
                onChangeHistory={setReviewHistory}
                selectedIds={selectedKeys}
                onChangeSelectedIds={setSelectedKeys}
                defaultDeliveryTime={defaultDeliveryTime}
                headerMeta={{
                  worksheet: parsedData?.worksheetName,
                  period: selectedPeriod,
                  timezone: defaultTimezone,
                }}
                imageOptions={imageSource.processedImages.map((img) => ({
                  id: img.id,
                  fileName: img.image.originalFileName,
                  previewUrl: img.image.previewUrl,
                  width: img.image.width,
                  height: img.image.height,
                  sizeBytes: img.image.optimizedSize,
                  duplicateOfId: img.duplicateOfId,
                }))}
                imageSuggestionsByRowId={
                  new Map(
                    imageMatches.map((m) => [
                      m.campaignId,
                      new Map(
                        m.candidates.map((c) => [
                          c.imageId,
                          { score: c.score, reasons: c.reasons },
                        ]),
                      ),
                    ]),
                  )
                }
                onImageAssigned={(rowId, imageId, allowSharedReuse) => {
                  setImageMatches((prev) => {
                    const exists = prev.some((m) => m.campaignId === rowId);
                    if (!exists) {
                      return [
                        ...prev,
                        {
                          campaignId: rowId,
                          status: imageId ? "manual" : "no_image",
                          imageId,
                          score: imageId ? 100 : 0,
                          reasons: [
                            imageId
                              ? allowSharedReuse
                                ? "Manually assigned (shared image)"
                                : "Manually assigned"
                              : "Marked as no image",
                          ],
                          candidates: [],
                          conflictWithCampaignIds: [],
                          locked: true,
                          allowSharedReuse,
                        },
                      ];
                    }
                    return prev.map((m) =>
                      m.campaignId !== rowId
                        ? m
                        : {
                            ...m,
                            status: imageId ? "manual" : "no_image",
                            imageId,
                            locked: true,
                            allowSharedReuse,
                            conflictWithCampaignIds: [],
                            reasons: [
                              imageId
                                ? allowSharedReuse
                                  ? "Manually assigned (shared image)"
                                  : "Manually assigned"
                                : "Marked as no image",
                            ],
                          },
                    );
                  });
                }}
              />
            </div>
          ) : null}

          {/* STEP 4: RESULTS */}
          {step === "results" && importResult ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <CheckCircle2 className="size-5 text-status-success-icon" aria-hidden="true" />
                <span>Import Completed</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-panel border border-border bg-card p-3">
                  <dt className="text-[11px] text-muted-foreground">Drafts Created</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                    {importResult.importedCount}
                  </dd>
                </div>
                <div className="rounded-panel border border-border bg-card p-3">
                  <dt className="text-[11px] text-muted-foreground">Skipped Duplicates</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                    {importResult.skippedDuplicates}
                  </dd>
                </div>
                <div className="rounded-panel border border-border bg-card p-3">
                  <dt className="text-[11px] text-muted-foreground">Failed Rows</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                    {importResult.failedCount}
                  </dd>
                </div>
                <div className="rounded-panel border border-border bg-card p-3">
                  <dt className="text-[11px] text-muted-foreground">Unselected</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                    {unselectedCount}
                  </dd>
                </div>
              </dl>
              {importResult.failedCount > 0 ? (
                <SectionMessage tone="warning">
                  Some rows failed to import. You can retry only the failed rows safely without duplicating drafts that already succeeded.
                </SectionMessage>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Compact Sticky Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-2 text-xs">
          <div className="flex items-center gap-2.5">
            {step === "mapping" ? (
              <Button variant="outline" size="xs" onClick={() => setStep("source")}>
                Back
              </Button>
            ) : step === "images" ? (
              <Button variant="outline" size="xs" onClick={() => setStep("mapping")}>
                Back
              </Button>
            ) : step === "review" ? (
              <Button variant="outline" size="xs" onClick={() => setStep("images")}>
                Back
              </Button>
            ) : null}
            {step === "images" && imageSource.processedImages.length > 0 ? (() => {
              const unresolved = imageMatches.filter(
                (m) =>
                  m.status === "needs_review" ||
                  m.status === "ambiguous" ||
                  m.status === "unmatched",
              ).length;
              return unresolved > 0 ? (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {unresolved} unresolved image{unresolved === 1 ? "" : "s"} (images are optional)
                </span>
              ) : null;
            })() : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {step === "source" ? (
              <>
                <Button variant="outline" size="xs" onClick={requestCloseImport}>
                  Cancel
                </Button>
                <Button size="xs" disabled={busy} onClick={() => void proceedFromSource()}>
                  {busy ? "Reading…" : "Continue to Mapping"}
                </Button>
              </>
            ) : step === "mapping" ? (
              <>
                <Button variant="outline" size="xs" onClick={requestCloseImport}>
                  Cancel
                </Button>
                <Button size="xs" onClick={proceedToImages}>
                  Continue to Images
                </Button>
              </>
            ) : step === "images" ? (
              <>
                <Button variant="outline" size="xs" onClick={requestCloseImport}>
                  Cancel
                </Button>
                <Button size="xs" onClick={proceedToReview}>
                  Continue to Review ({preview.rows.length})
                </Button>
              </>
            ) : step === "review" ? (
              <>
                <span className="hidden text-[11px] text-muted-foreground sm:inline">
                  Drafts only. No notifications will be sent.
                </span>
                <Button variant="outline" size="xs" onClick={requestCloseImport}>
                  Cancel
                </Button>
                <Button
                  size="xs"
                  disabled={busy || selectedImportRows.length === 0}
                  onClick={() => void executeBulkImport(selectedImportRows)}
                >
                  {busy
                    ? uploadStatus
                      ? "Uploading…"
                      : "Importing…"
                    : `Import Selected Drafts (${selectedImportRows.length})`}
                </Button>
              </>
            ) : (
              <>
                {importResult && importResult.failedCount > 0 ? (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() =>
                      void executeBulkImport(
                        reviewRows.filter((r) => failedRowKeys.has(r.rowId)),
                      )
                    }
                  >
                    Retry Failed Rows
                  </Button>
                ) : null}
                <Button variant="outline" size="xs" onClick={resetAll}>
                  Import Another File
                </Button>
                <Button
                  size="xs"
                  onClick={() => {
                    resetAll();
                    onOpenChange(false);
                  }}
                >
                  View Campaigns
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={confirmDiscardReview} onOpenChange={setConfirmDiscardReview}>
      <DialogContent className="max-w-sm">
        <div className="space-y-2">
          <DialogTitle>Discard unsaved review edits?</DialogTitle>
          <DialogDescription className="text-xs">
            You have {reviewValidation.summary.modified} edited row(s) in Review. Closing now will discard your edits.
          </DialogDescription>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="xs" onClick={() => setConfirmDiscardReview(false)}>
            Keep Reviewing
          </Button>
          <Button
            variant="destructive"
            size="xs"
            onClick={() => {
              setConfirmDiscardReview(false);
              resetAll();
              onOpenChange(false);
            }}
          >
            Discard Edits
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
