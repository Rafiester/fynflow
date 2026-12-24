import { z } from "zod";

export const BUILTIN_FLOOTHINK_TEMPLATE_ID = "00000000-0000-4000-8000-000000000001";
export const DEFAULT_TEMPLATE_LOGO_PATH = "/images/floothink-logo.png";

export const DEFAULT_TEMPLATE_PAYMENT_TERMS: readonly string[] = [
  "This offer only applies to related jobs",
  "Payment to be made on a monthly basis.",
  "Full payment by due 14 days after invoicing complete receive",
  "All payment include Tax based on regulation",
  "All payment are free from bank adm",
  "Project cancelation only valid before sign project",
  "Cancelation fee are 50%",
  "Subject not mentions above, will be charged as additional cost",
  "Please email this quotations after being signed and stamped",
];

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Color must be a 6-digit hex code (e.g., #2D2066).");

const safeLogoDataUrlSchema = z
  .string()
  .max(600_000, "Logo image is too large. Please upload a smaller PNG or JPEG.")
  .refine(
    (v) =>
      v === "" ||
      v.startsWith("data:image/png;base64,") ||
      v.startsWith("data:image/jpeg;base64,"),
    "Logo must be a valid PNG or JPEG image.",
  )
  .nullable()
  .optional();

export const templatePaymentTermSchema = z.object({
  id: z.string().min(1).max(120),
  text: z.string().max(500),
  enabled: z.boolean().default(true),
});

export const quotationTemplateConfigSchema = z.object({
  agency: z.object({
    displayName: z.string().max(120).default("Floothink 360 Agency"),
    legalName: z.string().max(200).default("PT Flo Digital Indonesia"),
    logoDataUrl: safeLogoDataUrlSchema,
    website: z.string().max(200).default("www.floothink.com"),
    email: z.string().max(200).default("admin@floothink.com"),
    address: z.string().max(400).default(""),
    footerText: z.string().max(240).default("www.floothink.com // admin@floothink.com"),
  }),
  document: z.object({
    title: z.string().max(120).default("Quotation Project"),
    autoYear: z.boolean().default(true),
    introText: z
      .string()
      .max(500)
      .default("Along with this, We {agency} please to send offers for jobs as directed :"),
    closingText: z
      .string()
      .max(500)
      .default(
        "Should the above quotation meet your approval, please kindly sign below as an acknowledgment to proceed with the project initiation.",
      ),
    tableHeaders: z.object({
      no: z.string().max(24).default("No"),
      item: z.string().max(40).default("Item"),
      description: z.string().max(40).default("Description"),
      qty: z.string().max(24).default("Qty"),
      freq: z.string().max(24).default("Freq"),
      priceUnit: z.string().max(40).default("Price/Unit"),
      total: z.string().max(40).default("Total"),
      remarks: z.string().max(40).default("Remarks"),
    }),
    primaryColor: hexColorSchema.default("#2D2066"),
    secondaryColor: hexColorSchema.default("#4A4A6A"),
    headerBgColor: hexColorSchema.default("#2D2066"),
    totalRowColor: hexColorSchema.default("#D1C4E9"),
    tintRowColor: hexColorSchema.default("#EDE7F6"),
    currencyPrefix: z.string().max(10).default("Rp"),
    currencySpace: z.boolean().default(true),
    showApproval: z.boolean().default(true),
    showFooter: z.boolean().default(true),
  }),
  financialDefaults: z.object({
    asfEnabled: z.boolean().default(true),
    asfPct: z.number().finite().min(0).max(100).default(5),
    asfLabel: z.string().max(80).default("ASF (Agency Services Fee)"),
    vatEnabled: z.boolean().default(true),
    vatPct: z.number().finite().min(0).max(100).default(11),
    vatLabel: z.string().max(80).default("VAT"),
    defaultQtyUnit: z.string().max(40).default("Pckg"),
    defaultFreqUnit: z.string().max(40).default("Pckg"),
  }),
  paymentTerms: z.array(templatePaymentTermSchema).max(50),
  signatories: z.object({
    agency: z.object({
      visible: z.boolean().default(true),
      companyName: z.string().max(200).default("PT Flo Digital Indonesia"),
      representativeName: z.string().max(160).default(""),
      jobTitle: z.string().max(160).default(""),
      label: z.string().max(80).default(""),
    }),
    client: z.object({
      visible: z.boolean().default(true),
      companyName: z.string().max(200).default(""),
      representativeName: z.string().max(160).default(""),
      jobTitle: z.string().max(160).default(""),
      label: z.string().max(80).default("Approved By"),
    }),
    procurement: z.object({
      visible: z.boolean().default(true),
      label: z.string().max(80).default("Procurement"),
    }),
  }),
});

export type QuotationTemplateConfig = z.infer<typeof quotationTemplateConfigSchema>;

export interface QuotationTemplateRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  isDefault: boolean;
  status: "active" | "archived";
  version: number;
  config: QuotationTemplateConfig;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createBuiltInFloothinkConfig(): QuotationTemplateConfig {
  return {
    agency: {
      displayName: "Floothink 360 Agency",
      legalName: "PT Flo Digital Indonesia",
      logoDataUrl: null,
      website: "www.floothink.com",
      email: "admin@floothink.com",
      address: "",
      footerText: "www.floothink.com // admin@floothink.com",
    },
    document: {
      title: "Quotation Project",
      autoYear: true,
      introText:
        "Along with this, We {agency} please to send offers for jobs as directed :",
      closingText:
        "Should the above quotation meet your approval, please kindly sign below as an acknowledgment to proceed with the project initiation.",
      tableHeaders: {
        no: "No",
        item: "Item",
        description: "Description",
        qty: "Qty",
        freq: "Freq",
        priceUnit: "Price/Unit",
        total: "Total",
        remarks: "Remarks",
      },
      primaryColor: "#2D2066",
      secondaryColor: "#4A4A6A",
      headerBgColor: "#2D2066",
      totalRowColor: "#D1C4E9",
      tintRowColor: "#EDE7F6",
      currencyPrefix: "Rp",
      currencySpace: true,
      showApproval: true,
      showFooter: true,
    },
    financialDefaults: {
      asfEnabled: true,
      asfPct: 5,
      asfLabel: "ASF (Agency Services Fee)",
      vatEnabled: true,
      vatPct: 11,
      vatLabel: "VAT",
      defaultQtyUnit: "Pckg",
      defaultFreqUnit: "Pckg",
    },
    paymentTerms: DEFAULT_TEMPLATE_PAYMENT_TERMS.map((text, idx) => ({
      id: `ft-term-${idx + 1}`,
      text,
      enabled: true,
    })),
    signatories: {
      agency: {
        visible: true,
        companyName: "PT Flo Digital Indonesia",
        representativeName: "",
        jobTitle: "",
        label: "",
      },
      client: {
        visible: true,
        companyName: "",
        representativeName: "",
        jobTitle: "",
        label: "Approved By",
      },
      procurement: {
        visible: true,
        label: "Procurement",
      },
    },
  };
}

export function createBuiltInFloothinkRecord(
  nowIso = "2026-12-25T00:00:00.000Z",
): QuotationTemplateRecord {
  return {
    id: BUILTIN_FLOOTHINK_TEMPLATE_ID,
    workspaceId: "default",
    name: "Floothink Default",
    description:
      "Built-in sanitized quotation layout preserving original Floothink branding, A4 proportions, and 9 payment terms.",
    isBuiltIn: true,
    isDefault: true,
    status: "active",
    version: 1,
    config: createBuiltInFloothinkConfig(),
    createdBy: null,
    updatedBy: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface PlaceholderVars {
  year?: string;
  client?: string;
  project?: string;
  agency?: string;
  quotation_number?: string;
}

/**
 * Safely substitutes predefined `{year}`, `{client}`, `{project}`, `{agency}`,
 * and `{quotation_number}` placeholders without evaluating arbitrary expressions.
 */
export function resolveTemplatePlaceholders(
  rawText: string,
  vars: PlaceholderVars,
): string {
  if (!rawText) return "";
  return rawText.replace(
    /\{(year|client|project|agency|quotation_number)\}/g,
    (_, key: keyof PlaceholderVars) => {
      const val = vars[key];
      return typeof val === "string" ? val : "";
    },
  );
}

/**
 * Safely resolves the active template config for a quotation, preserving backward
 * compatibility with Phase 12.0–12.3 records lacking `templateSnapshot`.
 */
export function resolveEffectiveTemplate(
  templateSnapshot?: QuotationTemplateConfig | null,
): QuotationTemplateConfig {
  if (!templateSnapshot) return createBuiltInFloothinkConfig();
  const parsed = quotationTemplateConfigSchema.safeParse(templateSnapshot);
  return parsed.success ? parsed.data : createBuiltInFloothinkConfig();
}

export function formatCurrencyWithTemplate(
  amount: number,
  config: Pick<QuotationTemplateConfig["document"], "currencyPrefix" | "currencySpace">,
  forceSpace?: boolean,
): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(safe);
  const prefix = config.currencyPrefix.trim() || "Rp";
  const addSpace = forceSpace ?? config.currencySpace;
  return addSpace ? `${prefix} ${formatted}` : `${prefix}${formatted}`;
}

export const createQuotationTemplateSchema = z.object({
  name: z.string().trim().min(1, "Template name is required.").max(120),
  description: z.string().max(400).default(""),
  config: quotationTemplateConfigSchema,
});

export const templateMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    name: z.string().trim().min(1, "Template name is required.").max(120),
    description: z.string().max(400).default(""),
    config: quotationTemplateConfigSchema,
  }),
  z.object({
    action: z.literal("duplicate"),
    name: z.string().trim().min(1).max(120).optional(),
  }),
  z.object({ action: z.literal("set_default") }),
  z.object({ action: z.literal("archive") }),
  z.object({ action: z.literal("restore") }),
  z.object({ action: z.literal("reset_default") }),
]);
