"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { type QuotationDocument, type QuotationFinancialSummary } from "../model";
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  BODY_FONT_PT,
  BODY_LINE_HEIGHT_PT,
  CELL_PAD_X_PT,
  CELL_PAD_Y_PT,
  CONTENT_WIDTH_PT,
  META_FONT_PT,
  META_LINE_HEIGHT_PT,
  PAGE_MARGIN_BOTTOM_PT,
  PAGE_MARGIN_LEFT_PT,
  PAGE_MARGIN_RIGHT_PT,
  PAGE_MARGIN_TOP_PT,
  PDF_COL_WIDTHS_PT,
  PDF_COLORS,
  TABLE_HEADER_HEIGHT_PT,
  paginateQuotation,
} from "../pagination";

export type QuotationZoomSetting = "fit" | number;

/** CSS pixel width at 96 dpi equivalent to A4 width (595.28 pt * 96 / 72). */
const PT_TO_PX = 96 / 72;
const PAPER_WIDTH_PX = Math.round(A4_WIDTH_PT * PT_TO_PX); // 794px
const PAPER_HEIGHT_PX = Math.round(A4_HEIGHT_PT * PT_TO_PX); // 1123px
const PAGE_GAP_PX = 20;

const pt = (val: number) => `${val * PT_TO_PX}px`;

interface QuotationPreviewProps {
  doc: QuotationDocument;
  summary: QuotationFinancialSummary;
  zoom: QuotationZoomSetting;
  onPageCountChange?: (count: number) => void;
}

/**
 * Multi-page live A4 document preview driven by the exact same `paginateQuotation()`
 * layout plan as the native PDF exporter (`export-quotation-pdf.ts`).
 * Always renders crisp white paper sheets in both light and dark themes.
 */
export function QuotationPreview({
  doc,
  summary,
  zoom,
  onPageCountChange,
}: QuotationPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(0.66);

  const plan = useMemo(() => paginateQuotation(doc, summary), [doc, summary]);
  const tpl = plan.template;
  const primaryColor = tpl.document.primaryColor || PDF_COLORS.primaryPurple;
  const secondaryColor = tpl.document.secondaryColor || PDF_COLORS.headerTitle;
  const headerBgColor = tpl.document.headerBgColor || primaryColor;
  const th = tpl.document.tableHeaders;
  const logoSrc = tpl.agency.logoDataUrl || "/images/floothink-logo.png";

  useEffect(() => {
    onPageCountChange?.(plan.totalPages);
  }, [plan.totalPages, onPageCountChange]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const updateMetrics = () => {
      const available = Math.max(240, container.clientWidth - 28);
      const nextFit = Math.min(1, Math.max(0.36, available / PAPER_WIDTH_PX));
      setFitScale(nextFit);
    };

    updateMetrics();
    const ro = new ResizeObserver(updateMetrics);
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  const scale = zoom === "fit" ? fitScale : zoom / 100;
  const scaledWidth = Math.round(PAPER_WIDTH_PX * scale);
  const scaledPageHeight = Math.ceil(PAPER_HEIGHT_PX * scale);

  return (
    <div
      ref={containerRef}
      className="max-h-[calc(100vh-12rem)] overflow-auto rounded-panel border border-border bg-muted/60 p-3.5"
      data-lenis-prevent
    >
      <div
        className="mx-auto flex flex-col items-center"
        style={{
          width: `${scaledWidth}px`,
          gap: `${Math.max(12, Math.round(PAGE_GAP_PX * scale))}px`,
        }}
      >
        {plan.pages.map((page) => {
          const halfBoxW = (CONTENT_WIDTH_PT - 28) / 2;
          return (
            <div
              key={page.pageNumber}
              style={{
                width: `${scaledWidth}px`,
                height: `${scaledPageHeight}px`,
              }}
              className="relative overflow-hidden shadow-md ring-1 ring-black/10"
            >
              <article
                data-quotation-preview-page={page.pageNumber}
                aria-label={`Quotation page ${page.pageNumber} of ${page.totalPages}`}
                style={{
                  width: `${PAPER_WIDTH_PX}px`,
                  height: `${PAPER_HEIGHT_PX}px`,
                  paddingTop: pt(PAGE_MARGIN_TOP_PT),
                  paddingRight: pt(PAGE_MARGIN_RIGHT_PT),
                  paddingBottom: pt(PAGE_MARGIN_BOTTOM_PT),
                  paddingLeft: pt(PAGE_MARGIN_LEFT_PT),
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                  fontFamily: "Arial, Helvetica, sans-serif",
                  color: PDF_COLORS.bodyText,
                }}
                className="relative bg-white"
              >
                {/* 1. Document Header (Page 1 only) */}
                {page.header ? (
                  <div>
                    <div
                      className="flex items-start"
                      style={{ height: pt(page.header.logoHeightPt) }}
                    >
                      {logoSrc.startsWith("data:") ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={logoSrc}
                          alt={tpl.agency.displayName || "Agency logo"}
                          style={{ height: pt(page.header.logoHeightPt), width: "auto", objectFit: "contain" }}
                        />
                      ) : (
                        <Image
                          src={logoSrc}
                          alt={tpl.agency.displayName || "Agency logo"}
                          width={213}
                          height={53}
                          priority
                          style={{ height: pt(page.header.logoHeightPt), width: "auto" }}
                        />
                      )}
                    </div>

                    <div
                      style={{
                        marginTop: pt(4),
                        fontSize: pt(13.5),
                        lineHeight: pt(16.5),
                        color: secondaryColor,
                      }}
                      className="text-center font-bold"
                    >
                      {page.header.titleLines.map((line, i) => (
                        <div key={i}>{line}</div>
                      ))}
                    </div>

                    <div
                      className="flex justify-between"
                      style={{
                        marginTop: pt(10),
                        fontSize: pt(META_FONT_PT),
                        lineHeight: pt(META_LINE_HEIGHT_PT),
                      }}
                    >
                      <div style={{ width: pt(300) }} className="space-y-[2.6px]">
                        <div className="flex">
                          <span
                            style={{ width: pt(72), color: PDF_COLORS.primaryPurple }}
                            className="shrink-0 font-bold"
                          >
                            Attention :
                          </span>
                          <div className="min-w-0 break-words">
                            {page.header.attentionLines.map((l, i) => (
                              <div key={i}>{l}</div>
                            ))}
                          </div>
                        </div>
                        <div className="flex">
                          <span
                            style={{ width: pt(72), color: PDF_COLORS.primaryPurple }}
                            className="shrink-0 font-bold"
                          >
                            Company :
                          </span>
                          <div className="min-w-0 break-words">
                            {page.header.companyLines.map((l, i) => (
                              <div key={i}>{l}</div>
                            ))}
                          </div>
                        </div>
                        <div className="flex">
                          <span
                            style={{ width: pt(72), color: PDF_COLORS.primaryPurple }}
                            className="shrink-0 font-bold"
                          >
                            Project Name :
                          </span>
                          <div className="min-w-0 break-words">
                            {page.header.projectLines.map((l, i) => (
                              <div key={i}>{l}</div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div style={{ width: pt(226) }} className="space-y-[2.6px]">
                        <div className="flex">
                          <span
                            style={{
                              width: pt(72),
                              marginRight: pt(6),
                              color: PDF_COLORS.primaryPurple,
                            }}
                            className="shrink-0 text-right font-bold"
                          >
                            Date :
                          </span>
                          <span>{page.header.dateDisplay}</span>
                        </div>
                        <div className="flex">
                          <span
                            style={{
                              width: pt(72),
                              marginRight: pt(6),
                              color: PDF_COLORS.primaryPurple,
                            }}
                            className="shrink-0 text-right font-bold"
                          >
                            Quote Number :
                          </span>
                          <div className="min-w-0 break-all">
                            {page.header.quoteNumberLines.map((l, i) => (
                              <div key={i}>{l}</div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        marginTop: pt(8),
                        marginBottom: pt(7),
                        fontSize: pt(7.6),
                        lineHeight: pt(10.2),
                      }}
                    >
                      {page.header.introLines.map((l, i) => (
                        <div key={i}>{l}</div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* 2. Items Table (with repeated header on continuation pages) */}
                {page.showTableHeader || page.tableRows.length > 0 || page.summaryRows.length > 0 ? (
                  <table
                    className="w-full table-fixed border-collapse"
                    style={{
                      fontSize: pt(BODY_FONT_PT),
                      lineHeight: pt(BODY_LINE_HEIGHT_PT),
                    }}
                  >
                    <colgroup>
                      {PDF_COL_WIDTHS_PT.map((w, i) => (
                        <col key={i} style={{ width: pt(w) }} />
                      ))}
                    </colgroup>
                    {page.showTableHeader ? (
                      <thead>
                        <tr
                          style={{
                            height: pt(TABLE_HEADER_HEIGHT_PT),
                            backgroundColor: headerBgColor,
                            color: PDF_COLORS.white,
                            fontSize: pt(7.6),
                          }}
                        >
                          <th style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.no || "No"}
                          </th>
                          <th style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.item || "Item"}
                          </th>
                          <th style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.description || "Description"}
                          </th>
                          <th colSpan={2} style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.qty || "Qty"}
                          </th>
                          <th colSpan={2} style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.freq || "Freq"}
                          </th>
                          <th style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.priceUnit || "Price/Unit"}
                          </th>
                          <th style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.total || "Total"}
                          </th>
                          <th style={{ borderColor: headerBgColor }} className="border text-center font-bold">
                            {th.remarks || "Remarks"}
                          </th>
                        </tr>
                      </thead>
                    ) : null}
                    <tbody>
                      {page.tableRows.map((row) => {
                        const padStyle = {
                          paddingLeft: pt(CELL_PAD_X_PT),
                          paddingRight: pt(CELL_PAD_X_PT),
                          paddingTop: pt(CELL_PAD_Y_PT),
                          paddingBottom: pt(CELL_PAD_Y_PT),
                        };

                        if (row.kind === "empty") {
                          return (
                            <tr key={row.key} style={{ height: pt(row.heightPt) }}>
                              <td className="border border-black text-center align-middle font-bold">
                                1
                              </td>
                              <td
                                colSpan={2}
                                style={{ ...padStyle, color: PDF_COLORS.headerTitle }}
                                className="border border-black align-middle italic"
                              >
                                No items added yet
                              </td>
                              <td
                                style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                className="border border-black text-right align-middle"
                              >
                                1
                              </td>
                              <td
                                style={{ paddingLeft: pt(CELL_PAD_X_PT) }}
                                className="border border-black text-left align-middle"
                              >
                                Pckg
                              </td>
                              <td
                                style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                className="border border-black text-right align-middle"
                              >
                                1
                              </td>
                              <td
                                style={{ paddingLeft: pt(CELL_PAD_X_PT) }}
                                className="border border-black text-left align-middle"
                              >
                                Pckg
                              </td>
                              <td
                                style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                className="border border-black text-right align-middle tabular-nums"
                              >
                                Rp0
                              </td>
                              <td
                                style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                className="border border-black text-right align-middle tabular-nums"
                              >
                                Rp0
                              </td>
                              <td className="border border-black" />
                            </tr>
                          );
                        }

                        if (row.kind === "package_slice") {
                          return (
                            <tr key={row.key} style={{ height: pt(row.heightPt) }}>
                              <td className="border border-black text-center align-middle font-bold">
                                {row.itemNumber ?? ""}
                              </td>
                              <td colSpan={2} style={padStyle} className="border border-black align-top">
                                <div className="font-bold text-black">
                                  {row.titleLines.map((l, i) => (
                                    <div key={i}>{l}</div>
                                  ))}
                                </div>
                                {row.scopeIntroLine ? (
                                  <div className="mt-[1px] text-black">{row.scopeIntroLine}</div>
                                ) : null}
                                {row.scopeLines.map((sLines, si) => (
                                  <div key={si} className="mt-[1px] text-black">
                                    {sLines.map((l, li) => (
                                      <div key={li}>{l}</div>
                                    ))}
                                  </div>
                                ))}
                              </td>
                              {row.isContinuation ? (
                                <>
                                  <td className="border border-black" />
                                  <td className="border border-black" />
                                  <td className="border border-black" />
                                  <td className="border border-black" />
                                  <td
                                    style={{ fontSize: pt(6.8), color: PDF_COLORS.headerTitle }}
                                    className="border border-black text-center align-middle italic"
                                  >
                                    (cont.)
                                  </td>
                                  <td
                                    style={{ fontSize: pt(6.8), color: PDF_COLORS.headerTitle }}
                                    className="border border-black text-center align-middle italic"
                                  >
                                    (cont.)
                                  </td>
                                  <td className="border border-black" />
                                </>
                              ) : (
                                <>
                                  <td
                                    style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                    className="border border-black text-right align-middle tabular-nums"
                                  >
                                    {row.qtyText}
                                  </td>
                                  <td
                                    style={{ paddingLeft: pt(CELL_PAD_X_PT) }}
                                    className="border border-black text-left align-middle"
                                  >
                                    {row.qtyUnitLines.map((l, i) => (
                                      <div key={i}>{l}</div>
                                    ))}
                                  </td>
                                  <td
                                    style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                    className="border border-black text-right align-middle tabular-nums"
                                  >
                                    {row.freqText}
                                  </td>
                                  <td
                                    style={{ paddingLeft: pt(CELL_PAD_X_PT) }}
                                    className="border border-black text-left align-middle"
                                  >
                                    {row.freqUnitLines.map((l, i) => (
                                      <div key={i}>{l}</div>
                                    ))}
                                  </td>
                                  <td
                                    style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                    className="whitespace-nowrap border border-black text-right align-middle tabular-nums"
                                  >
                                    {row.priceText}
                                  </td>
                                  <td
                                    style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                                    className="whitespace-nowrap border border-black text-right align-middle tabular-nums"
                                  >
                                    {row.totalText}
                                  </td>
                                  <td
                                    style={{ paddingLeft: pt(CELL_PAD_X_PT), paddingRight: pt(CELL_PAD_X_PT) }}
                                    className="border border-black align-middle break-words"
                                  >
                                    {row.remarksLines.map((l, i) => (
                                      <div key={i}>{l}</div>
                                    ))}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        }

                        return (
                          <tr key={row.key} style={{ height: pt(row.heightPt) }}>
                            <td
                              style={{ paddingTop: pt(CELL_PAD_Y_PT) }}
                              className="border border-black text-center align-top font-bold"
                            >
                              {row.itemNumber}
                            </td>
                            <td style={padStyle} className="border border-black align-top font-bold">
                              {row.titleLines.map((l, i) => (
                                <div key={i}>{l}</div>
                              ))}
                            </td>
                            <td style={padStyle} className="border border-black align-top">
                              {row.descriptionLines.map((l, i) => (
                                <div key={i}>{l || "\u00a0"}</div>
                              ))}
                            </td>
                            <td
                              style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                              className="border border-black text-right align-middle tabular-nums"
                            >
                              {row.qtyText}
                            </td>
                            <td
                              style={{ paddingLeft: pt(CELL_PAD_X_PT) }}
                              className="border border-black text-left align-middle"
                            >
                              {row.qtyUnitLines.map((l, i) => (
                                <div key={i}>{l}</div>
                              ))}
                            </td>
                            <td
                              style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                              className="border border-black text-right align-middle tabular-nums"
                            >
                              {row.freqText}
                            </td>
                            <td
                              style={{ paddingLeft: pt(CELL_PAD_X_PT) }}
                              className="border border-black text-left align-middle"
                            >
                              {row.freqUnitLines.map((l, i) => (
                                <div key={i}>{l}</div>
                              ))}
                            </td>
                            <td
                              style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                              className="whitespace-nowrap border border-black text-right align-middle tabular-nums"
                            >
                              {row.priceText}
                            </td>
                            <td
                              style={{ paddingRight: pt(CELL_PAD_X_PT) }}
                              className="whitespace-nowrap border border-black text-right align-middle tabular-nums"
                            >
                              {row.totalText}
                            </td>
                            <td style={padStyle} className="border border-black align-top">
                              {row.remarksLines.map((l, i) => (
                                <div key={i}>{l}</div>
                              ))}
                            </td>
                          </tr>
                        );
                      })}

                      {/* Financial Summary Rows */}
                      {page.summaryRows.map((sr, si) => (
                        <tr key={`sum-${si}`} style={{ height: pt(sr.heightPt) }}>
                          <td colSpan={3} className="bg-white" />
                          <td
                            colSpan={5}
                            style={{
                              backgroundColor: sr.bgHex,
                              color: sr.textHex,
                              paddingRight: pt(CELL_PAD_X_PT + 2),
                            }}
                            className="border border-black text-right align-middle font-bold"
                          >
                            {sr.label}
                          </td>
                          <td
                            style={{
                              backgroundColor: sr.bgHex,
                              color: sr.textHex,
                              paddingRight: pt(CELL_PAD_X_PT),
                            }}
                            className="whitespace-nowrap border border-black text-right align-middle font-bold tabular-nums"
                          >
                            {sr.valueText}
                          </td>
                          <td
                            style={{ backgroundColor: sr.bgHex }}
                            className="border border-black"
                          />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}

                {/* 3. Term of Payment Slices */}
                {page.termsSlices.map((slice, si) => (
                  <div
                    key={`terms-${si}`}
                    style={{ marginTop: pt(slice.showHeading ? 14 : 6) }}
                  >
                    {slice.showHeading ? (
                      <div
                        style={{
                          fontSize: pt(8),
                          lineHeight: pt(12),
                          color: PDF_COLORS.primaryPurple,
                        }}
                        className="font-bold"
                      >
                        Term of Payment :
                      </div>
                    ) : null}
                    <div
                      style={{
                        fontSize: pt(6.8),
                        lineHeight: pt(9),
                        color: PDF_COLORS.headerTitle,
                      }}
                    >
                      {slice.termLines.map((tLines, ti) => (
                        <div key={ti} style={{ marginBottom: pt(1.5) }}>
                          {tLines.map((l, li) => (
                            <div key={li}>{l}</div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {/* 4. Approval Block (kept 100% together) */}
                {page.approval ? (
                  <div style={{ marginTop: pt(14) }}>
                    <div
                      style={{
                        fontSize: pt(7.2),
                        lineHeight: pt(9.6),
                        color: PDF_COLORS.headerTitle,
                        marginBottom: pt(6),
                      }}
                      className="font-bold"
                    >
                      {page.approval.introLines.map((l, i) => (
                        <div key={i}>{l}</div>
                      ))}
                    </div>

                    <div
                      className="flex"
                      style={{ gap: pt(28) }}
                    >
                      {/* Agency */}
                      <div
                        style={{
                          width: pt(halfBoxW),
                          height: pt(page.approval.boxHeightPt),
                          borderStyle: "dotted",
                          borderWidth: "1px",
                          borderColor: PDF_COLORS.mutedBorder,
                          padding: pt(8),
                        }}
                        className="flex flex-col justify-between text-center"
                      >
                        <div
                          style={{
                            fontSize: pt(7.8),
                            lineHeight: pt(10),
                            color: PDF_COLORS.headerTitle,
                          }}
                          className="font-bold"
                        >
                          {page.approval.agencyCompanyLines.map((l, i) => (
                            <div key={i}>{l || "\u00a0"}</div>
                          ))}
                        </div>
                        <div>
                          <div
                            style={{ fontSize: pt(7.8), lineHeight: pt(10) }}
                            className="font-bold text-black"
                          >
                            {page.approval.agencyRepLines.map((l, i) => (
                              <div key={i}>{l || "\u00a0"}</div>
                            ))}
                          </div>
                          <div
                            style={{
                              fontSize: pt(7),
                              lineHeight: pt(9),
                              color: PDF_COLORS.headerTitle,
                            }}
                          >
                            {page.approval.agencyPosLines.map((l, i) => (
                              <div key={i}>{l || "\u00a0"}</div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Client (+ optional Procurement) */}
                      <div
                        style={{
                          width: pt(halfBoxW),
                          height: pt(page.approval.boxHeightPt),
                          borderStyle: "dotted",
                          borderWidth: "1px",
                          borderColor: PDF_COLORS.mutedBorder,
                        }}
                        className="flex flex-col text-center"
                      >
                        <div
                          style={{
                            minHeight: pt(page.approval.clientHeaderHeightPt),
                            borderBottomStyle: "dotted",
                            borderBottomWidth: "1px",
                            borderBottomColor: PDF_COLORS.mutedBorder,
                            paddingTop: pt(5),
                            paddingLeft: pt(8),
                            paddingRight: pt(8),
                          }}
                        >
                          <div
                            style={{ fontSize: pt(7.8), lineHeight: pt(10) }}
                            className="font-bold text-black"
                          >
                            {page.approval.clientCompanyLines.map((l, i) => (
                              <div key={i}>{l || "\u00a0"}</div>
                            ))}
                          </div>
                          <div
                            style={{
                              fontSize: pt(7),
                              lineHeight: pt(9),
                              color: PDF_COLORS.headerTitle,
                            }}
                          >
                            {page.approval.clientLabelLines.map((l, i) => (
                              <div key={i}>{l}</div>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-1">
                          <div
                            style={{
                              width: page.approval.includeProcurement ? "50%" : "100%",
                              padding: pt(6),
                              borderRightStyle: page.approval.includeProcurement ? "dotted" : "none",
                              borderRightWidth: page.approval.includeProcurement ? "1px" : "0px",
                              borderRightColor: PDF_COLORS.mutedBorder,
                            }}
                            className="flex flex-col justify-end"
                          >
                            <div
                              style={{ fontSize: pt(7.8), lineHeight: pt(10) }}
                              className="font-bold text-black"
                            >
                              {page.approval.clientRepLines.map((l, i) => (
                                <div key={i}>{l || "\u00a0"}</div>
                              ))}
                            </div>
                            <div
                              style={{
                                fontSize: pt(7),
                                lineHeight: pt(9),
                                color: PDF_COLORS.headerTitle,
                              }}
                            >
                              {page.approval.clientPosLines.map((l, i) => (
                                <div key={i}>{l || "\u00a0"}</div>
                              ))}
                            </div>
                          </div>
                          {page.approval.includeProcurement ? (
                            <div
                              style={{ width: "50%", padding: pt(6) }}
                              className="flex flex-col justify-end"
                            >
                              <div
                                style={{ fontSize: pt(7.2), lineHeight: pt(9.5) }}
                                className="text-black"
                              >
                                {page.approval.procurementLabelLines.map((l, i) => (
                                  <div key={i}>{l}</div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* 5. Footer Band (final page) */}
                {page.footer ? (
                  <div
                    style={{
                      marginTop: pt(20),
                      height: pt(page.footer.heightPt),
                      backgroundColor: primaryColor,
                      color: PDF_COLORS.white,
                      fontSize: pt(9.5),
                    }}
                    className="flex items-center justify-center font-bold tracking-wide"
                  >
                    {page.footer.text}
                  </div>
                ) : null}

                {/* 6. Unobtrusive Page Number (multi-page only) */}
                {page.totalPages > 1 ? (
                  <div
                    style={{
                      bottom: pt(10),
                      right: pt(PAGE_MARGIN_RIGHT_PT),
                      fontSize: pt(7.2),
                      color: PDF_COLORS.pageNumber,
                    }}
                    className="absolute"
                  >
                    Page {page.pageNumber} of {page.totalPages}
                  </div>
                ) : null}
              </article>
            </div>
          );
        })}
      </div>
    </div>
  );
}
