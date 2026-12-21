import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  loadMasterPricingCatalog,
  replaceMasterPricingCatalog,
} from "@/services/pricing/store";
import { diffPricingCatalog } from "./model";
import { parseWebsitePackageWorkbook } from "./parse-website-package";

interface CellSpec {
  ref: string;
  v: string | number;
  formula?: string;
  inlineStr?: boolean;
}

function escapeXml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function buildWebsitePackageXlsx(
  sheetName: string,
  rows: Record<number, CellSpec[]>,
): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
  );

  const rowNums = Object.keys(rows)
    .map(Number)
    .sort((a, b) => a - b);
  const sheetRowsXml = rowNums
    .map((r) => {
      const cellsXml = rows[r]!
        .map((c) => {
          if (c.formula !== undefined) {
            const vTag = c.v === "" ? "" : `<v>${escapeXml(String(c.v))}</v>`;
            return `<c r="${c.ref}"><f>${escapeXml(c.formula)}</f>${vTag}</c>`;
          }
          if (typeof c.v === "number") {
            return `<c r="${c.ref}"><v>${c.v}</v></c>`;
          }
          return `<c r="${c.ref}" t="inlineStr"><is><t>${escapeXml(c.v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r}">${cellsXml}</row>`;
    })
    .join("");

  zip.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`,
  );

  return zip.generateAsync({ type: "nodebuffer" });
}

function addBlockRows(
  rows: Record<number, CellSpec[]>,
  startRow: number,
  cols: readonly [string, string, string, string, string, string],
  title: string,
  headers: readonly [string, string, string, string, string, string],
  entries: readonly (CellSpec["v"] | { v: CellSpec["v"]; formula?: string })[][],
) {
  const push = (r: number, cells: CellSpec[]) => {
    rows[r] = [...(rows[r] ?? []), ...cells];
  };
  push(startRow, [{ ref: `${cols[0]}${startRow}`, v: title }]);
  push(
    startRow + 1,
    headers.map((h, i) => ({ ref: `${cols[i]}${startRow + 1}`, v: h })),
  );
  entries.forEach((entry, idx) => {
    const r = startRow + 2 + idx;
    push(
      r,
      entry.map((val, i) => {
        if (typeof val === "object" && val !== null) {
          return { ref: `${cols[i]}${r}`, v: val.v, formula: val.formula };
        }
        return { ref: `${cols[i]}${r}`, v: val };
      }),
    );
  });
}

function buildAuthentic58ItemRows(): Record<number, CellSpec[]> {
  const rows: Record<number, CellSpec[]> = {};
  const stdHeaders = ["Category", "Item / Scope", "Billing Model", "Low", "Medium", "High"] as const;
  const thirdHeaders = ["Category", "Item / Scope", "Billing Model", "Modal USD", "Modal IDR", "+30%"] as const;

  addBlockRows(rows, 2, ["B", "C", "D", "E", "F", "G"], "Website Development Package", stdHeaders, [
    ["Landing Page", "One Page Website (Campaign, Event, Product Launch)", "One-Time", 10500000, 15000000, 19500000],
    ["Company Profile", "Multi-page Corporate Website (5–15 pages, CMS)", "One-Time", 35000000, 50000000, 65000000],
    ["Microsite", "Interactive Microsite (Campaign / Activation)", "One-Time", 28000000, 40000000, 52000000],
    ["E-Commerce", "E-Commerce Website (Shopify / WooCommerce / Custom)", "One-Time", 70000000, 100000000, 130000000],
    ["Custom Web App", "Custom Web Application (Dashboard, Portal, Booking System)", "One-Time", 105000000, 150000000, 195000000],
    ["Website Revamp / Redesign", "Full UI/UX Redesign + Redevelopment", "One-Time", 49000000, 70000000, 91000000],
    ["Landing Page + CMS", "One Page Website with Editable CMS Admin", "One-Time", 21000000, 30000000, 39000000],
    ["Multi-Dealer / Hyperlocal Web", "Centralized Multi-Branch / Dealer CMS Portal up to 10 dealer", "One-Time", 84000000, 120000000, 156000000],
    ["Digital Showroom / Interactive Web", "Product Showcase with 3D/360 & Lead Gen Flow", "One-Time", 77000000, 110000000, 143000000],
  ]);

  addBlockRows(rows, 2, ["I", "J", "K", "L", "M", "N"], "Website Development Breakdown", stdHeaders, [
    ["Landing Page", "One Page Website (Campaign, Event, Product Launch)", "One-Time", 10500000, 15000000, 19500000],
    ["Website UI/UX Design", "Wireframe, Prototype, Design System (Figma)", "One-Time", 10500000, 15000000, 19500000],
    ["3D / 360 Web Experience", "Interactive 3D Viewer / 360 Product View (Three.js / WebGL)", "Add-On (per model)", 24500000, 35000000, 45500000],
    ["Front-End Development", "Slicing UI, Responsive Web, Component Integration", "One-Time", 28000000, 40000000, 52000000],
    ["Back-End Development + CMS", "Database Architecture, API, Custom CMS Admin", "One-Time", 35000000, 50000000, 65000000],
    ["Interactive / Motion Web", "Micro-interactions, Scroll Animation (GSAP / Lottie)", "Add-On", 14000000, 20000000, 26000000],
    ["CRM / Lead Integration", "Form to CRM (HubSpot, Salesforce, Zoho, Webhook)", "Per Integration", 9800000, 14000000, 18200000],
    ["Content Migration & Entry", "Initial Content Upload, Asset Formatting & URL Redirects", "One-Time", 5250000, 7500000, 9750000],
    ["QA & UAT Testing", "Cross-Browser, Mobile Responsive, Performance & Security QA", "One-Time", 7000000, 10000000, 13000000],
    ["Deployment & Go-Live Setup", "Staging to Production Setup, DNS, SSL & Handover", "One-Time", 3500000, 5000000, 6500000],
    ["Technical SEO Setup", "On-page SEO, Sitemap, Schema Markup, Robots.txt", "One-Time", 8400000, 12000000, 15600000],
    ["Analytics & Tracking", "GA4, Google Tag Manager, Meta Pixel, Conversion Tracking", "One-Time", 5600000, 8000000, 10400000],
    ["Multilingual Setup", "Multi-language Support (ID/EN or more)", "Add-On (per language)", 8400000, 12000000, 15600000],
    ["Performance Optimization", "Speed Optimization (Core Web Vitals, Caching, CDN)", "One-Time", 8400000, 12000000, 15600000],
  ]);

  addBlockRows(rows, 2, ["P", "Q", "R", "S", "T", "U"], "Website Server Hosting & 3rd Party", thirdHeaders, [
    ["API Integration", "Custom REST/GraphQL API Integration (Maps, ERP, Booking)", "Per Integration", "-", 15000000, { v: 19500000, formula: "T4*(1+30%)" }],
    ["AI / Chatbot Integration", "AI Chatbot / Omnichannel Lead Qualification (WhatsApp / Web)", "Per Integration", "-", 25000000, { v: 32500000, formula: "T5*(1+30%)" }],
    ["Setup Server & Hosting Management", "VPS / Cloud Server Setup, Monitoring, Deployment", "One-Time Setup", "-", 6000000, { v: 7800000, formula: "T6*(1+30%)" }],
    ["Payment Gateway", "Midtrans, Xendit, Stripe Integration", "Per Integration", "-", 12000000, { v: 15600000, formula: "T7*(1+30%)" }],
    ["AWS Storage", "(ST) 128 GB\n", "Monthly", 12, { v: 220686, formula: 'IFERROR(__xludf.dummyfunction("S8*GOOGLEFINANCE(""CURRENCY:USDIDR"")"),220686)' }, { v: 286892, formula: "T8*(1+30%)" }],
    ["AWS Storage", "(ST) 256 GB\n", "Monthly", 26, { v: 478153, formula: "S9*18390.5" }, 621599],
    ["AWS Storage", "(ST) 440 GB", "Monthly", 44, { v: 809182, formula: "S10*18390.5" }, 1051937],
    ["AWS Lightsail", "(LS) 1 GB RAM, 2 vCPUs, 40 GB SSD", "Monthly", 7, { v: 128733.5, formula: "S11*18390.5" }, 167354],
    ["AWS Lightsail", "(LS) 4 GB RAM, 2 vCPUs, 80 GB SSD\n", "Monthly", 24, { v: 441372, formula: "S12*18390.5" }, 573784],
    ["AWS Lightsail", "(LS) 8 GB RAM, 2 vCPUs, 160 GB SSD\n", "Monthly", 44, { v: 809182, formula: "S13*18390.5" }, 1051937],
    ["AWS Lightsail", "(LS) 16 GB RAM, 4 vCPUs, 320 GB SSD", "Monthly", 84, { v: 1544802, formula: "S14*18390.5" }, 2008243],
    ["AWS Database", "(DB) 4 GB RAM, 2 vCPUs, 120 GB SSD\n", "Monthly", 60, { v: 1103430, formula: "S15*18390.5" }, 1434459],
    ["Domain (.com / .co.id)", "Domain Registration & Annual Renewal", "Yearly", "-", 350000, 455000],
    ["SSL Certificate (Commercial)", "Wildcard / OV SSL Certificate Setup", "Yearly", 80, { v: 1471240, formula: "S17*18390.5" }, 1912612],
    ["Cloudflare Pro / CDN", "Web Application Firewall (WAF), CDN & DDoS Protection", "Monthly", 25, { v: 459762.5, formula: "S18*18390.5" }, 597691],
    ["Google Maps Platform API", "Places, Geocoding, Distance Matrix (Est. Pay-As-You-Go)", "Monthly (Est.)", 120, { v: 2206860, formula: "S19*18390.5" }, 2868918],
    ["OTP / SMS / WhatsApp Auth", "User Verification Gateway (Est. 2,500 OTP/mo)", "Monthly", "-", 2500000, 3250000],
    ["Email Subscription", "User Verification Gateway (Est. 100k email/mo)", "Monthly", 60, { v: 1103430, formula: "S21*18390.5" }, 1434459],
  ]);

  addBlockRows(rows, 24, ["B", "C", "D", "E", "F", "G"], "Website Maintenance", stdHeaders, [
    ["Maintenance Basic (Landing Page)", "Uptime Monitoring, Weekly Backup, Security Patch, Minor Update (up to 4x/mo)", "Monthly", 3500000, 5000000, 6500000],
    ["Maintenance Standard (Company Profile)", "Daily Backup, Core/Plugin Update, Content Update (up to 10x/mo), Monthly Report", "Monthly", 7000000, 10000000, 13000000],
    ["Maintenance Pro (FE-BE / E-Commerce)", "Full FE-BE Support, Bug Fixing, Performance Tuning, Priority SLA, Staging", "Monthly", 10500000, 15000000, 19500000],
    ["Maintenance Enterprise (Custom App)", "Dedicated Support SLA, 24/7 Server Monitoring, API Maintenance, Minor Feature", "Monthly", 17500000, 25000000, 32500000],
    ["Annual Maintenance Retainer (12 Mo)", "Full-Year Pro Coverage (Equivalent to 11 Months Paid + 1 Month Free)", "Yearly", 115500000, 165000000, 214500000],
  ]);

  addBlockRows(rows, 24, ["I", "J", "K", "L", "M", "N"], "Website Maintenance Breakdown", stdHeaders, [
    ["Monthly Maintenance", "Regular Update, Backup, Security Patch, Minor Content Update", "Monthly", 5600000, 8000000, 10400000],
    ["Bug Fixing / On-Demand", "Ad-hoc Technical Support & Bug Fixing", "Monthly", 2450000, 3500000, 4550000],
    ["Security Audit & Hardening", "Vulnerability Scan, SSL, Firewall Setup", "One-Time / Annual", 10500000, 15000000, 19500000],
    ["Server & Uptime Monitoring", "24/7 Server Health Check, Log Monitoring & Alerting", "Monthly", 3500000, 5000000, 6500000],
    ["Content & Banner Update", "Ad-hoc Page Content, Promo Banner & CMS Asset Update", "Monthly", 2100000, 3000000, 3900000],
  ]);

  addBlockRows(rows, 24, ["P", "Q", "R", "S", "T", "U"], "Man Power Pricing", stdHeaders, [
    ["Project Manager", "Project Planning, Timeline Control, Client Communication & Delivery", "Monthly", 14000000, 20000000, 26000000],
    ["UI/UX", "Wireframing, UI Design, Interactive Prototype, Design System (Figma)", "Monthly", 10500000, 15000000, 19500000],
    ["Front End", "Responsive Web Slicing, Interactive Components, API Integration", "Monthly", 12500000, 17500000, 23000000],
    ["Back End", "Database Architecture, REST/GraphQL API, CMS & 3rd-Party Integrations", "Monthly", 15000000, 20000000, 25000000],
    ["QA", "Test Case Execution, Cross-Browser/Device Testing, Bug Tracking & UAT", "Monthly", 10500000, 15000000, 19500000],
    ["Admin Support", "CMS Content Entry, Basic Asset Upload, Routine Website Administration", "Monthly", 2100000, 3000000, 3900000],
    ["DevOps / Cloud Engineer", "Server Provisioning, CI/CD Pipeline, Security & Cloud Cost Optimization", "Monthly", 17500000, 25000000, 32500000],
  ]);

  return rows;
}

describe("Phase 10.1 Master Pricing Excel parser & local store", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-pricing-"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("parses all 6 sections (58 items) from Website Package using Low & Modal IDR without markup", async () => {
    const buffer = await buildWebsitePackageXlsx(
      "Website Package",
      buildAuthentic58ItemRows(),
    );
    const parsed = await parseWebsitePackageWorkbook(buffer);

    expect(parsed.missingSections).toHaveLength(0);
    expect(parsed.invalid).toHaveLength(0);
    expect(parsed.items).toHaveLength(58);
    expect(parsed.countsBySection).toEqual({
      "Website Development Package": 9,
      "Website Development Breakdown": 14,
      "Website Server Hosting & 3rd Party": 18,
      "Website Maintenance": 5,
      "Website Maintenance Breakdown": 5,
      "Man Power Pricing": 7,
    });

    // Standard section uses Low as modal cost.
    const lp = parsed.items.find(
      (i) => i.section === "Website Development Package" && i.category === "Landing Page",
    );
    expect(lp?.modalPrice).toBe(10_500_000);
    expect(lp?.costBasis).toBe("low");
    expect(lp?.currency).toBe("IDR");

    // 3rd-party formula row reads cached Modal IDR WITHOUT +30% markup & trims trailing newline.
    const aws = parsed.items.find(
      (i) => i.section === "Website Server Hosting & 3rd Party" && i.scope === "(ST) 128 GB",
    );
    expect(aws?.modalPrice).toBe(220_686);
    expect(aws?.modalUsd).toBe(12);
    expect(aws?.costBasis).toBe("modal_idr");

    // "-" Modal USD becomes null.
    const apiInt = parsed.items.find(
      (i) => i.category === "API Integration",
    );
    expect(apiInt?.modalUsd).toBeNull();
    expect(apiInt?.modalPrice).toBe(15_000_000);
  });

  it("flags formulas without cached values as invalid instead of coercing to zero", async () => {
    const rows: Record<number, CellSpec[]> = {};
    addBlockRows(
      rows,
      2,
      ["P", "Q", "R", "S", "T", "U"],
      "Website Server Hosting & 3rd Party",
      ["Category", "Item / Scope", "Billing Model", "Modal USD", "Modal IDR", "+30%"],
      [
        ["AWS Broken", "No cached formula", "Monthly", 10, { v: "", formula: "S4*16000" }, 0],
        ["Valid Item", "Has cached modal", "Monthly", "-", 500000, 650000],
      ],
    );
    const parsed = await parseWebsitePackageWorkbook(
      await buildWebsitePackageXlsx("Website Package", rows),
    );
    expect(parsed.items).toHaveLength(1);
    expect(parsed.invalid).toHaveLength(1);
    expect(parsed.invalid[0]?.reason).toMatch(/no cached numeric value/i);
  });

  it("computes idempotent diffs and persists atomically in local JSON without duplicates", async () => {
    const buffer = await buildWebsitePackageXlsx(
      "Website Package",
      buildAuthentic58ItemRows(),
    );
    const parsed = await parseWebsitePackageWorkbook(buffer);

    const firstDiff = diffPricingCatalog([], parsed.items, parsed.invalid);
    expect(firstDiff.added).toHaveLength(58);
    expect(firstDiff.updated).toHaveLength(0);
    expect(firstDiff.removed).toHaveLength(0);

    await replaceMasterPricingCatalog(
      {
        fileName: "pricing.xlsx",
        sheetName: "Website Package",
        addedCount: 58,
        updatedCount: 0,
        removedCount: 0,
        invalidCount: 0,
        items: parsed.items,
      },
      { isLocal: true, actorUserId: null, rootOverride: tmpDir },
    );

    const loaded = await loadMasterPricingCatalog({
      isLocal: true,
      rootOverride: tmpDir,
    });
    expect(loaded.items).toHaveLength(58);
    expect(loaded.lastBatch?.fileName).toBe("pricing.xlsx");

    // Reimporting unchanged workbook yields zero added/updated/removed.
    const reimportDiff = diffPricingCatalog(loaded.items, parsed.items);
    expect(reimportDiff.added).toHaveLength(0);
    expect(reimportDiff.updated).toHaveLength(0);
    expect(reimportDiff.removed).toHaveLength(0);
    expect(reimportDiff.unchanged).toHaveLength(58);

    // Updating 1 price & dropping 1 item reports exact counts.
    const modified = parsed.items.slice(1).map((item, idx) =>
      idx === 0 ? { ...item, modalPrice: item.modalPrice + 100_000 } : item,
    );
    const modDiff = diffPricingCatalog(loaded.items, modified);
    expect(modDiff.updated).toHaveLength(1);
    expect(modDiff.removed).toHaveLength(1);
  });

  it("throws a clear error when Website Package sheet is missing", async () => {
    const buffer = await buildWebsitePackageXlsx("Other Sheet", {});
    await expect(parseWebsitePackageWorkbook(buffer)).rejects.toThrow(
      /Website Package/i,
    );
  });
});
