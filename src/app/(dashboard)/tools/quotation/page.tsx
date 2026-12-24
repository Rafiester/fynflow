import type { Metadata } from "next";
import { Suspense } from "react";
import { QuotationWorkspace } from "@/features/quotation/quotation-workspace";

export const metadata: Metadata = {
  title: "Quotation — FynFlow",
  description:
    "Manage saved client quotations, track status lifecycles, group packages, and export Excel or PDF.",
};

export default function QuotationPage() {
  return (
    <Suspense fallback={<div className="p-6 text-table text-helper-text">Loading quotations…</div>}>
      <QuotationWorkspace />
    </Suspense>
  );
}
