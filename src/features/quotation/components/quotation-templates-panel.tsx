"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Star,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton, Switch } from "@/components/ui/controls";
import { SectionMessage, Toast } from "@/components/ui/feedback";
import {
  FormField,
  FormSection,
  Input,
  Textarea,
} from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  calculateQuotationTotals,
  type QuotationDocument,
} from "../model";
import {
  BUILTIN_FLOOTHINK_TEMPLATE_ID,
  createBuiltInFloothinkConfig,
  DEFAULT_TEMPLATE_PAYMENT_TERMS,
  type QuotationTemplateConfig,
  type QuotationTemplateRecord,
} from "../template-model";
import { QuotationPreview } from "./quotation-preview";

function buildPreviewDoc(config: QuotationTemplateConfig): QuotationDocument {
  const year = config.document.autoYear ? "2026" : "";
  return {
    header: {
      title: config.document.title || "Quotation Project",
      year,
      agencyName: config.agency.displayName || "Agency Name",
      attention: "Digital Marketing Team",
      company: config.signatories.client.companyName || "PT Sample Client Indonesia",
      projectName: "Sample Campaign Microsite",
      quotationDate: "2026-12-25",
      quoteNumber: "107/Quo.Proj-Sample/XII-2026",
      introText: config.document.introText,
    },
    items: [
      {
        id: "preview-pkg",
        kind: "package",
        title: "Website Development Package",
        description: "",
        scopeIntro: "are include :",
        scopeItems: [
          { id: "ps-1", text: "UI/UX Design Desktop & Mobile" },
          { id: "ps-2", text: "Responsive Implementation & QA" },
          { id: "ps-3", text: "Staging Deployment & Handover" },
        ],
        qty: 1,
        qtyUnit: config.financialDefaults.defaultQtyUnit || "Pckg",
        freq: 1,
        freqUnit: config.financialDefaults.defaultFreqUnit || "Pckg",
        pricePerUnit: 36_000_000,
        remarks: "",
      },
    ],
    financial: {
      asfEnabled: config.financialDefaults.asfEnabled,
      asfPct: config.financialDefaults.asfPct,
      vatEnabled: config.financialDefaults.vatEnabled,
      vatPct: config.financialDefaults.vatPct,
    },
    paymentTerms: config.paymentTerms
      .filter((t) => t.enabled && t.text.trim().length > 0)
      .map((t) => ({ id: t.id, text: t.text })),
    approval: {
      introText: config.document.closingText,
      agencyCompany: config.signatories.agency.companyName || config.agency.legalName,
      agencyRepresentative: config.signatories.agency.representativeName,
      agencyPosition: config.signatories.agency.jobTitle,
      clientCompany: config.signatories.client.companyName || "PT Sample Client Indonesia",
      clientLabel: config.signatories.client.label || "Approved By",
      clientRepresentative: config.signatories.client.representativeName,
      clientPosition: config.signatories.client.jobTitle,
      includeProcurement: config.signatories.procurement.visible,
      procurementLabel: config.signatories.procurement.label || "Procurement",
    },
    footerText: config.agency.footerText,
    templateSnapshot: config,
  };
}

/**
 * Validates and resizes uploaded PNG/JPEG logos in-browser preserving aspect ratio
 * so template snapshots stay compact, self-contained, and immutable across exports.
 */
async function processLogoUpload(file: File): Promise<string> {
  if (file.type !== "image/png" && file.type !== "image/jpeg") {
    throw new Error("Only PNG and JPEG logos are supported.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Logo file must be 5 MB or smaller.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const maxW = 800;
    const maxH = 220;
    const scale = Math.min(1, maxW / bitmap.width, maxH / bitmap.height);
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    const outMime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    const dataUrl = canvas.toDataURL(outMime, 0.9);
    if (dataUrl.length > 580_000) {
      throw new Error("Processed logo exceeds size limit. Please use a simpler or smaller image.");
    }
    return dataUrl;
  } finally {
    bitmap.close();
  }
}

type EditorSectionTab = "general" | "branding" | "financial" | "terms" | "approval";

export function QuotationTemplatesPanel({ isAdmin }: { isAdmin: boolean }) {
  const [templates, setTemplates] = useState<QuotationTemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<QuotationTemplateRecord | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftConfig, setDraftConfig] = useState<QuotationTemplateConfig>(
    createBuiltInFloothinkConfig(),
  );
  const [sectionTab, setSectionTab] = useState<EditorSectionTab>("general");
  const [mobilePane, setMobilePane] = useState<"config" | "preview">("config");
  const [saving, setSaving] = useState(false);
  const [newTermText, setNewTermText] = useState("");
  const [toast, setToast] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<string>("");

  const notify = useCallback((tone: "success" | "danger", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/workspace/quotations/templates?includeArchived=true", {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as {
        templates?: QuotationTemplateRecord[];
        error?: string;
      } | null;
      if (!res.ok || !body?.templates) throw new Error(body?.error ?? "Could not load templates.");
      setTemplates(body.templates);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load templates.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (!cancelled) void loadTemplates();
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [loadTemplates]);

  const currentSerialized = JSON.stringify({
    name: draftName,
    description: draftDescription,
    config: draftConfig,
  });
  const isDirty = (editing !== null || isCreating) && currentSerialized !== initialSnapshot;

  const previewDoc = useMemo(() => buildPreviewDoc(draftConfig), [draftConfig]);
  const previewSummary = useMemo(() => calculateQuotationTotals(previewDoc), [previewDoc]);

  function openNewTemplate() {
    const cfg = createBuiltInFloothinkConfig();
    setEditing(null);
    setIsCreating(true);
    setDraftName("Custom Agency Template");
    setDraftDescription("");
    setDraftConfig(cfg);
    setSectionTab("general");
    setInitialSnapshot(JSON.stringify({
      name: "Custom Agency Template",
      description: "",
      config: cfg,
    }));
  }

  function openEditTemplate(rec: QuotationTemplateRecord) {
    const cfg = structuredClone(rec.config);
    setIsCreating(false);
    setEditing(rec);
    setDraftName(rec.name);
    setDraftDescription(rec.description);
    setDraftConfig(cfg);
    setSectionTab("general");
    setInitialSnapshot(JSON.stringify({
      name: rec.name,
      description: rec.description,
      config: cfg,
    }));
  }

  async function handleSaveEditor() {
    if (!draftName.trim()) {
      notify("danger", "Template name is required.");
      return;
    }
    setSaving(true);
    try {
      if (isCreating) {
        const res = await fetch("/api/workspace/quotations/templates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: draftName.trim(),
            description: draftDescription.trim(),
            config: draftConfig,
          }),
        });
        const body = (await res.json().catch(() => null)) as {
          template?: QuotationTemplateRecord;
          error?: string;
        } | null;
        if (!res.ok || !body?.template) throw new Error(body?.error ?? "Could not create template.");
        notify("success", `Created template "${body.template.name}".`);
        setIsCreating(false);
        setEditing(body.template);
        setInitialSnapshot(currentSerialized);
      } else if (editing) {
        const res = await fetch(`/api/workspace/quotations/templates/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            name: draftName.trim(),
            description: draftDescription.trim(),
            config: draftConfig,
          }),
        });
        const body = (await res.json().catch(() => null)) as {
          template?: QuotationTemplateRecord;
          error?: string;
        } | null;
        if (!res.ok || !body?.template) throw new Error(body?.error ?? "Could not save template.");
        notify("success", `Saved "${body.template.name}" (v${body.template.version}).`);
        setEditing(body.template);
        setInitialSnapshot(currentSerialized);
      }
      await loadTemplates();
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Could not save template.");
    } finally {
      setSaving(false);
    }
  }

  async function handleMutation(
    id: string,
    action: "duplicate" | "set_default" | "archive" | "restore" | "reset_default",
    successMsg: string,
  ) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/workspace/quotations/templates/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = (await res.json().catch(() => null)) as {
        template?: QuotationTemplateRecord;
        error?: string;
      } | null;
      if (!res.ok || !body?.template) throw new Error(body?.error ?? "Action failed.");
      notify("success", successMsg);
      if (action === "reset_default" && editing?.id === id) {
        openEditTemplate(body.template);
      }
      await loadTemplates();
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Template action failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleLogoFile(file: File | undefined) {
    if (!file) return;
    try {
      const dataUrl = await processLogoUpload(file);
      setDraftConfig((prev) => ({
        ...prev,
        agency: { ...prev.agency, logoDataUrl: dataUrl },
      }));
      notify("success", "Logo updated. Save template changes to apply.");
    } catch (err) {
      notify("danger", err instanceof Error ? err.message : "Invalid logo file.");
    }
  }

  function moveTerm(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= draftConfig.paymentTerms.length) return;
    setDraftConfig((prev) => {
      const next = [...prev.paymentTerms];
      const [moved] = next.splice(index, 1);
      if (!moved) return prev;
      next.splice(target, 0, moved);
      return { ...prev, paymentTerms: next };
    });
  }

  if (editing || isCreating) {
    const configPanel = (
      <div className="space-y-4 rounded-panel border border-border bg-card p-4">
        <Tabs
          value={sectionTab}
          onValueChange={(v) => setSectionTab(v as EditorSectionTab)}
          className="space-y-4"
        >
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="general" className="px-2.5 text-[12px] whitespace-nowrap">
              General
            </TabsTrigger>
            <TabsTrigger value="branding" className="px-2.5 text-[12px] whitespace-nowrap">
              Branding
            </TabsTrigger>
            <TabsTrigger value="financial" className="px-2.5 text-[12px] whitespace-nowrap">
              Financial
            </TabsTrigger>
            <TabsTrigger value="terms" className="px-2.5 text-[12px] whitespace-nowrap">
              Payment Terms
            </TabsTrigger>
            <TabsTrigger value="approval" className="px-2.5 text-[12px] whitespace-nowrap">
              Approval
            </TabsTrigger>
          </TabsList>

          <TabsContent value="general" className="space-y-3">
            <FormSection title="Template Identity & Copy" description="Name, quotation title, and safe placeholders ({year}, {client}, {project}, {agency}, {quotation_number}).">
              <div className="space-y-3">
                <FormField label="Template Name" htmlFor="tpl-name">
                  <Input
                    id="tpl-name"
                    fieldSize="compact"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                  />
                </FormField>
                <FormField label="Description" htmlFor="tpl-desc">
                  <Input
                    id="tpl-desc"
                    fieldSize="compact"
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                    placeholder="Short internal description"
                  />
                </FormField>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="Quotation Title" htmlFor="tpl-title">
                    <Input
                      id="tpl-title"
                      fieldSize="compact"
                      value={draftConfig.document.title}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          document: { ...prev.document, title: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <label className="mt-5 flex items-center gap-2 text-table text-foreground">
                    <Switch
                      checked={draftConfig.document.autoYear}
                      onCheckedChange={(autoYear) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          document: { ...prev.document, autoYear },
                        }))
                      }
                    />
                    <span>Automatic document year</span>
                  </label>
                </div>
                <FormField label="Introductory Paragraph" htmlFor="tpl-intro">
                  <Textarea
                    id="tpl-intro"
                    rows={2}
                    value={draftConfig.document.introText}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        document: { ...prev.document, introText: e.target.value },
                      }))
                    }
                  />
                </FormField>
                <FormField label="Closing Statement" htmlFor="tpl-closing">
                  <Textarea
                    id="tpl-closing"
                    rows={2}
                    value={draftConfig.document.closingText}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        document: { ...prev.document, closingText: e.target.value },
                      }))
                    }
                  />
                </FormField>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      ["no", "Col: No"],
                      ["item", "Col: Item"],
                      ["description", "Col: Desc"],
                      ["qty", "Col: Qty"],
                      ["freq", "Col: Freq"],
                      ["priceUnit", "Col: Price"],
                      ["total", "Col: Total"],
                      ["remarks", "Col: Remarks"],
                    ] as const
                  ).map(([key, label]) => (
                    <FormField key={key} label={label} htmlFor={`tpl-th-${key}`}>
                      <Input
                        id={`tpl-th-${key}`}
                        fieldSize="compact"
                        value={draftConfig.document.tableHeaders[key]}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            document: {
                              ...prev.document,
                              tableHeaders: {
                                ...prev.document.tableHeaders,
                                [key]: e.target.value,
                              },
                            },
                          }))
                        }
                      />
                    </FormField>
                  ))}
                </div>
              </div>
            </FormSection>
          </TabsContent>

          <TabsContent value="branding" className="space-y-3">
            <FormSection title="Agency Profile & Colors" description="Upload a PNG or JPEG logo (resized safely to preserve aspect ratio) and configure brand colors.">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3 rounded-panel border border-border bg-surface/60 p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={draftConfig.agency.logoDataUrl || "/images/floothink-logo.png"}
                    alt="Agency logo preview"
                    className="h-10 w-auto rounded bg-white p-1 ring-1 ring-border"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => void handleLogoFile(e.target.files?.[0])}
                    />
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImagePlus className="size-3.5" aria-hidden="true" />
                      <span>Upload Logo</span>
                    </Button>
                    {draftConfig.agency.logoDataUrl ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            agency: { ...prev.agency, logoDataUrl: null },
                          }))
                        }
                      >
                        Reset Logo
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="Display Name" htmlFor="tpl-agency-display">
                    <Input
                      id="tpl-agency-display"
                      fieldSize="compact"
                      value={draftConfig.agency.displayName}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          agency: { ...prev.agency, displayName: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Legal Company Name" htmlFor="tpl-agency-legal">
                    <Input
                      id="tpl-agency-legal"
                      fieldSize="compact"
                      value={draftConfig.agency.legalName}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          agency: { ...prev.agency, legalName: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Website" htmlFor="tpl-website">
                    <Input
                      id="tpl-website"
                      fieldSize="compact"
                      value={draftConfig.agency.website}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          agency: { ...prev.agency, website: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Email" htmlFor="tpl-email">
                    <Input
                      id="tpl-email"
                      fieldSize="compact"
                      value={draftConfig.agency.email}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          agency: { ...prev.agency, email: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                </div>

                <FormField label="Address (optional)" htmlFor="tpl-address">
                  <Input
                    id="tpl-address"
                    fieldSize="compact"
                    value={draftConfig.agency.address}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        agency: { ...prev.agency, address: e.target.value },
                      }))
                    }
                  />
                </FormField>

                <FormField label="Footer Text" htmlFor="tpl-footer">
                  <Input
                    id="tpl-footer"
                    fieldSize="compact"
                    value={draftConfig.agency.footerText}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        agency: { ...prev.agency, footerText: e.target.value },
                      }))
                    }
                  />
                </FormField>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {(
                    [
                      ["primaryColor", "Primary Color"],
                      ["secondaryColor", "Secondary Color"],
                      ["headerBgColor", "Header Bg"],
                      ["totalRowColor", "Subtotal Row"],
                      ["tintRowColor", "Tax Tint Row"],
                    ] as const
                  ).map(([key, label]) => (
                    <FormField key={key} label={label} htmlFor={`tpl-color-${key}`}>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="color"
                          aria-label={label}
                          value={draftConfig.document[key]}
                          onChange={(e) =>
                            setDraftConfig((prev) => ({
                              ...prev,
                              document: { ...prev.document, [key]: e.target.value.toUpperCase() },
                            }))
                          }
                          className="h-8 w-8 shrink-0 cursor-pointer rounded border border-input-border bg-transparent p-0.5"
                        />
                        <Input
                          id={`tpl-color-${key}`}
                          fieldSize="compact"
                          value={draftConfig.document[key]}
                          onChange={(e) =>
                            setDraftConfig((prev) => ({
                              ...prev,
                              document: { ...prev.document, [key]: e.target.value },
                            }))
                          }
                          className="font-mono text-[11.5px]"
                        />
                      </div>
                    </FormField>
                  ))}
                </div>

                <div className="flex flex-wrap gap-5 pt-1 text-table">
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={draftConfig.document.showApproval}
                      onCheckedChange={(showApproval) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          document: { ...prev.document, showApproval },
                        }))
                      }
                    />
                    <span>Show approval section</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={draftConfig.document.showFooter}
                      onCheckedChange={(showFooter) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          document: { ...prev.document, showFooter },
                        }))
                      }
                    />
                    <span>Show footer</span>
                  </label>
                </div>
              </div>
            </FormSection>
          </TabsContent>

          <TabsContent value="financial" className="space-y-3">
            <FormSection title="Financial Defaults" description="Default fee/tax labels and units applied to new quotations created from this template. Existing quotations are never recalculated.">
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex items-center gap-2 text-table">
                    <Switch
                      checked={draftConfig.financialDefaults.asfEnabled}
                      onCheckedChange={(asfEnabled) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: { ...prev.financialDefaults, asfEnabled },
                        }))
                      }
                    />
                    <span>Enable ASF</span>
                  </label>
                  <FormField label="ASF %" htmlFor="tpl-asf-pct">
                    <Input
                      id="tpl-asf-pct"
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      fieldSize="compact"
                      value={draftConfig.financialDefaults.asfPct}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: {
                            ...prev.financialDefaults,
                            asfPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                          },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="ASF Label" htmlFor="tpl-asf-label">
                    <Input
                      id="tpl-asf-label"
                      fieldSize="compact"
                      value={draftConfig.financialDefaults.asfLabel}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: { ...prev.financialDefaults, asfLabel: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex items-center gap-2 text-table">
                    <Switch
                      checked={draftConfig.financialDefaults.vatEnabled}
                      onCheckedChange={(vatEnabled) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: { ...prev.financialDefaults, vatEnabled },
                        }))
                      }
                    />
                    <span>Enable VAT</span>
                  </label>
                  <FormField label="VAT %" htmlFor="tpl-vat-pct">
                    <Input
                      id="tpl-vat-pct"
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      fieldSize="compact"
                      value={draftConfig.financialDefaults.vatPct}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: {
                            ...prev.financialDefaults,
                            vatPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                          },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="VAT Label" htmlFor="tpl-vat-label">
                    <Input
                      id="tpl-vat-label"
                      fieldSize="compact"
                      value={draftConfig.financialDefaults.vatLabel}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: { ...prev.financialDefaults, vatLabel: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <FormField label="Default Qty Unit" htmlFor="tpl-qty-unit">
                    <Input
                      id="tpl-qty-unit"
                      fieldSize="compact"
                      value={draftConfig.financialDefaults.defaultQtyUnit}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: { ...prev.financialDefaults, defaultQtyUnit: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Default Freq Unit" htmlFor="tpl-freq-unit">
                    <Input
                      id="tpl-freq-unit"
                      fieldSize="compact"
                      value={draftConfig.financialDefaults.defaultFreqUnit}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          financialDefaults: { ...prev.financialDefaults, defaultFreqUnit: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Currency Display Prefix" htmlFor="tpl-currency-prefix">
                    <Input
                      id="tpl-currency-prefix"
                      fieldSize="compact"
                      value={draftConfig.document.currencyPrefix}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          document: { ...prev.document, currencyPrefix: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <label className="mt-5 flex items-center gap-2 text-table">
                    <Switch
                      checked={draftConfig.document.currencySpace}
                      onCheckedChange={(currencySpace) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          document: { ...prev.document, currencySpace },
                        }))
                      }
                    />
                    <span>Space after prefix (Rp 36,000,000)</span>
                  </label>
                </div>
              </div>
            </FormSection>
          </TabsContent>

          <TabsContent value="terms" className="space-y-3">
            <FormSection title="Payment Terms" description="Enable, disable, edit, reorder, or restore the original 9 Floothink terms.">
              <div className="space-y-2">
                {draftConfig.paymentTerms.map((term, idx) => (
                  <div key={term.id} className="flex items-start gap-2 rounded-panel border border-border bg-surface/50 p-2">
                    <Switch
                      checked={term.enabled}
                      onCheckedChange={(enabled) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          paymentTerms: prev.paymentTerms.map((t) =>
                            t.id === term.id ? { ...t, enabled } : t,
                          ),
                        }))
                      }
                      aria-label={`Enable term ${idx + 1}`}
                      className="mt-1.5"
                    />
                    <Textarea
                      rows={2}
                      value={term.text}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          paymentTerms: prev.paymentTerms.map((t) =>
                            t.id === term.id ? { ...t, text: e.target.value } : t,
                          ),
                        }))
                      }
                      className="flex-1 text-[12px]"
                    />
                    <div className="flex flex-col gap-0.5">
                      <IconButton label="Move up" disabled={idx === 0} onClick={() => moveTerm(idx, -1)}>
                        <ArrowUp className="size-3.5" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        label="Move down"
                        disabled={idx === draftConfig.paymentTerms.length - 1}
                        onClick={() => moveTerm(idx, 1)}
                      >
                        <ArrowDown className="size-3.5" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        label="Remove term"
                        onClick={() =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            paymentTerms: prev.paymentTerms.filter((t) => t.id !== term.id),
                          }))
                        }
                      >
                        <Trash2 className="size-3.5 text-status-danger-icon" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>
                ))}

                <div className="flex gap-2 pt-1">
                  <Input
                    fieldSize="compact"
                    placeholder="Add payment term…"
                    value={newTermText}
                    onChange={(e) => setNewTermText(e.target.value)}
                  />
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      const trimmed = newTermText.trim();
                      if (!trimmed) return;
                      setDraftConfig((prev) => ({
                        ...prev,
                        paymentTerms: [
                          ...prev.paymentTerms,
                          { id: crypto.randomUUID(), text: trimmed, enabled: true },
                        ],
                      }));
                      setNewTermText("");
                    }}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>Add</span>
                  </Button>
                </div>

                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      paymentTerms: DEFAULT_TEMPLATE_PAYMENT_TERMS.map((text, i) => ({
                        id: `ft-term-${i + 1}`,
                        text,
                        enabled: true,
                      })),
                    }))
                  }
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Restore Original 9 Terms</span>
                </Button>
              </div>
            </FormSection>
          </TabsContent>

          <TabsContent value="approval" className="space-y-3">
            <FormSection title="Signatory Defaults" description="Signature spaces always remain blank by default. Historical signatures are never inserted.">
              <div className="space-y-4">
                <div className="space-y-2.5 rounded-panel border border-border p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-table font-medium">Agency Representative</span>
                    <Switch
                      checked={draftConfig.signatories.agency.visible}
                      onCheckedChange={(visible) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            agency: { ...prev.signatories.agency, visible },
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      fieldSize="compact"
                      placeholder="Company name"
                      value={draftConfig.signatories.agency.companyName}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            agency: { ...prev.signatories.agency, companyName: e.target.value },
                          },
                        }))
                      }
                    />
                    <Input
                      fieldSize="compact"
                      placeholder="Representative name"
                      value={draftConfig.signatories.agency.representativeName}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            agency: { ...prev.signatories.agency, representativeName: e.target.value },
                          },
                        }))
                      }
                    />
                    <Input
                      fieldSize="compact"
                      placeholder="Job title"
                      value={draftConfig.signatories.agency.jobTitle}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            agency: { ...prev.signatories.agency, jobTitle: e.target.value },
                          },
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-2.5 rounded-panel border border-border p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-table font-medium">Client Representative</span>
                    <Switch
                      checked={draftConfig.signatories.client.visible}
                      onCheckedChange={(visible) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            client: { ...prev.signatories.client, visible },
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      fieldSize="compact"
                      placeholder="Approval label (e.g., Approved By)"
                      value={draftConfig.signatories.client.label}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            client: { ...prev.signatories.client, label: e.target.value },
                          },
                        }))
                      }
                    />
                    <Input
                      fieldSize="compact"
                      placeholder="Default company (optional)"
                      value={draftConfig.signatories.client.companyName}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            client: { ...prev.signatories.client, companyName: e.target.value },
                          },
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-panel border border-border p-3">
                  <span className="text-table font-medium">Procurement Approval</span>
                  <div className="flex items-center gap-2">
                    <Input
                      fieldSize="compact"
                      className="w-36"
                      value={draftConfig.signatories.procurement.label}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            procurement: { ...prev.signatories.procurement, label: e.target.value },
                          },
                        }))
                      }
                    />
                    <Switch
                      checked={draftConfig.signatories.procurement.visible}
                      onCheckedChange={(visible) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          signatories: {
                            ...prev.signatories,
                            procurement: { ...prev.signatories.procurement, visible },
                          },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </FormSection>
          </TabsContent>
        </Tabs>
      </div>
    );

    const previewPane = (
      <div className="space-y-2">
        <div className="flex items-center justify-between rounded-panel border border-border bg-surface px-3 py-2">
          <span className="text-table font-medium text-foreground">Live Template Preview</span>
          <Badge variant="neutral">A4 Portrait</Badge>
        </div>
        <QuotationPreview doc={previewDoc} summary={previewSummary} zoom="fit" />
      </div>
    );

    return (
      <div className="space-y-4">
        {toast ? (
          <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
            {toast.text}
          </Toast>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-surface/60 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                if (isDirty && !window.confirm("Discard unsaved template changes?")) return;
                setEditing(null);
                setIsCreating(false);
              }}
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Back to Templates</span>
            </Button>
            <span className="text-[14px] font-medium text-foreground">{draftName || "Untitled Template"}</span>
            {editing?.isBuiltIn ? <Badge variant="info">Built-in</Badge> : null}
            {isDirty ? <Badge variant="warning">Unsaved</Badge> : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {editing?.id === BUILTIN_FLOOTHINK_TEMPLATE_ID ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  void handleMutation(editing.id, "reset_default", "Built-in Floothink template reset.")
                }
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>Reset to Default</span>
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="xs"
              disabled={!isDirty || saving}
              onClick={() => {
                if (editing) openEditTemplate(editing);
                else openNewTemplate();
              }}
            >
              Discard
            </Button>
            <Button size="sm" loading={saving} disabled={!isAdmin} onClick={() => void handleSaveEditor()}>
              {!saving ? <Save className="size-4" aria-hidden="true" /> : null}
              <span>Save Changes</span>
            </Button>
          </div>
        </div>

        <div className="hidden gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(500px,1.05fr)] xl:items-start">
          <div className="min-w-0">{configPanel}</div>
          <div className="sticky top-4 min-w-0">{previewPane}</div>
        </div>

        <div className="xl:hidden">
          <Tabs
            value={mobilePane}
            onValueChange={(v) => setMobilePane(v === "preview" ? "preview" : "config")}
            className="space-y-3"
          >
            <TabsList>
              <TabsTrigger value="config">Configure</TabsTrigger>
              <TabsTrigger value="preview">Live Preview</TabsTrigger>
            </TabsList>
            <TabsContent value="config">{configPanel}</TabsContent>
            <TabsContent value="preview">{previewPane}</TabsContent>
          </Tabs>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {toast ? (
        <Toast tone={toast.tone} onDismiss={() => setToast(null)}>
          {toast.text}
        </Toast>
      ) : null}

      {!isAdmin ? (
        <SectionMessage tone="info">
          Template management is restricted to administrators. You can still select active templates inside Quotation Builder.
        </SectionMessage>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-medium text-foreground">Quotation Templates</h3>
          <p className="text-table font-light text-helper-text">
            Reusable branding, placeholders, financial defaults, payment terms, and signatory blocks.
          </p>
        </div>
        {isAdmin ? (
          <Button size="sm" onClick={openNewTemplate}>
            <Plus className="size-4" aria-hidden="true" />
            <span>New Template</span>
          </Button>
        ) : null}
      </div>

      {error ? (
        <SectionMessage tone="danger">{error}</SectionMessage>
      ) : loading ? (
        <div className="rounded-panel border border-border bg-card p-6 text-center text-table text-helper-text">
          Loading templates…
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {templates.map((tpl) => {
            const busy = busyId === tpl.id;
            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between gap-3 rounded-panel border border-border bg-card p-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-block size-3.5 rounded-sm ring-1 ring-black/15"
                        style={{ backgroundColor: tpl.config.document.primaryColor }}
                        aria-hidden="true"
                      />
                      <span className="text-[14px] font-medium text-foreground">{tpl.name}</span>
                      <span className="text-[11px] text-helper-text">v{tpl.version}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {tpl.isBuiltIn ? <Badge variant="info">Built-in</Badge> : null}
                      {tpl.isDefault ? (
                        <Badge variant="success">
                          <Check className="size-3" aria-hidden="true" />
                          <span>Default</span>
                        </Badge>
                      ) : null}
                      {tpl.status === "archived" ? <Badge variant="secondary">Archived</Badge> : null}
                    </div>
                  </div>
                  <p className="text-[12px] font-light text-helper-text">
                    {tpl.description || tpl.config.agency.displayName}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2.5">
                  <Button variant="outline" size="xs" onClick={() => openEditTemplate(tpl)}>
                    <Pencil className="size-3.5" aria-hidden="true" />
                    <span>{isAdmin ? "Edit" : "Preview"}</span>
                  </Button>
                  {isAdmin ? (
                    <>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleMutation(tpl.id, "duplicate", "Template duplicated.")}
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        <span>Duplicate</span>
                      </Button>
                      {!tpl.isDefault && tpl.status === "active" ? (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() => void handleMutation(tpl.id, "set_default", `"${tpl.name}" set as default.`)}
                        >
                          <Star className="size-3.5" aria-hidden="true" />
                          <span>Set Default</span>
                        </Button>
                      ) : null}
                      {tpl.status === "archived" ? (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() => void handleMutation(tpl.id, "restore", "Template restored.")}
                        >
                          <RotateCcw className="size-3.5" aria-hidden="true" />
                          <span>Restore</span>
                        </Button>
                      ) : !tpl.isBuiltIn && !tpl.isDefault ? (
                        <IconButton
                          label="Archive template"
                          disabled={busy}
                          onClick={() => void handleMutation(tpl.id, "archive", "Template archived.")}
                        >
                          <Archive className="size-3.5" aria-hidden="true" />
                        </IconButton>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
