"use client";

import { useSearchParams } from "next/navigation";
import { QuotationBuilder } from "./quotation-builder";
import { QuotationManagement } from "./quotation-management";

/**
 * Entry switcher for `/tools/quotation`:
 * - Default: persistent Quotation Management Workspace table.
 * - `?id=<uuid>` | `?mode=new` | `?from=calculator`: interactive Quotation Editor.
 */
export function QuotationWorkspace() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id");
  const mode = searchParams.get("mode");
  const from = searchParams.get("from");

  if (id || mode === "new" || from === "calculator") {
    return <QuotationBuilder />;
  }
  return <QuotationManagement />;
}
