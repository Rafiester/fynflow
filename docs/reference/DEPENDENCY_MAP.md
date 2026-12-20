# Dependency Map — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5` · Sumber: `package.json`

---

## 1. Runtime Dependencies

| Paket | Versi | Peran Utama | Digunakan Di |
|---|---|---|---|
| `next` | `^16.5.0` | App Router, Turbopack, Route Handlers, `src/proxy.ts` | Seluruh aplikasi |
| `react` / `react-dom` / `react-is` | `^19.2.0` | UI runtime | Seluruh aplikasi |
| `@supabase/ssr` | `^0.12.7` | SSR cookie session Supabase Auth | `src/proxy.ts`, `src/lib/supabase/server.ts`, `browser.ts` |
| `@supabase/supabase-js` | `^2.120.0` | PostgreSQL Data API, RPC, Storage, Admin Auth API | `src/lib/supabase/`, `src/services/supabase/`, `src/app/api/admin/` |
| `aws4fetch` | `^1.0.20` | AWS Signature Version 4 request signer (signing-only, zero deps) untuk S3-compatible Object Storage | `src/services/object-storage/client.ts` |
| `@modelcontextprotocol/sdk` | `1.32.2` | Klaarin MCP Streamable HTTP Client | `src/services/klaarin/mcp.ts` |
| `@tanstack/react-query` | `^5.90.0` | Cache & async state server | `use-reporting-store.tsx`, dashboard, workload, Klaarin, Mailjet |
| `@tanstack/react-table` | `^8.21.3` | Primitif tabel | Tabel laporan / workspace |
| `@tanstack/react-virtual` | `^3.13.0` | Virtualisasi (dideklarasikan di `package.json` / `optimizePackageImports`; belum dipakai di `master-timeline-view.tsx`) | — |
| `radix-ui` | `^1.4.3` | Primitif aksesibel (Dialog, Select, Tabs, Switch, Tooltip, DropdownMenu, Popover) | `src/components/ui/` |
| `class-variance-authority` / `clsx` / `tailwind-merge` | `^0.7.1` / `^2.1.1` / `^3.4.0` | Variasi komponen & `cn()` helper | `src/components/ui/`, `src/lib/utils/cn.ts` |
| `lucide-react` | `^0.511.0` | Ikonografi UI | Seluruh UI |
| `geist` | `^1.5.1` | Font Geist Sans & Geist Mono | `src/app/layout.tsx`, `src/app/globals.css` |
| `recharts` | `^3.7.0` | Grafik (ComposedChart, BarChart, dll.) | Dashboard, Team Workload |
| `@tiptap/react` + `starter-kit` + extensions | `^3.35.2` | Rich-text editor (`color`, `highlight`, `link`, `text-align`, `text-style`, `underline`, `pm`) | `src/components/timeline/rich-text-editor.tsx` |
| `zod` | `^3.25.0` | Validasi skema runtime (API & form) | `src/lib/validation/`, route handlers, feature models |
| `exceljs` | `^4.4.0` | Ekspor `.xlsx` (executive timeline, template, workload) | `src/features/excel/export-*.ts` |
| `jszip` | `3.10.2` | Pembacaan ZIP OOXML aman & ekspor batch ZIP Mailjet | `src/features/excel/ooxml-package.ts`, `src/features/mailjet/campaign-report-export.ts` |
| `saxes` | `5.0.1` | Streaming XML parser tanpa `doctype` (anti-XXE) | `src/features/excel/ooxml-package.ts`, `parse-timeline.ts` |
| `parse5` | `8.1.1` | AST HTML sanitizer untuk kreatif email Mailjet | `src/services/mailjet/creative-html.ts` |
| `dompurify` | `^3.5.1` | Sanitasi HTML rich-text client-side | `src/lib/utils/sanitize-html.ts` |
| `ipaddr.js` | `2.5.0` | Validasi IPv4 unicast anti-SSRF gambar Mailjet | `src/services/mailjet/creative-images.ts` |
| `html2canvas` | `1.4.1` | Rasterisasi iframe kreatif email di browser | `src/features/mailjet/capture-creative.ts` |
| `pptxgenjs` | `4.0.1` | Ekspor PowerPoint `.pptx` dengan tabel native editable | `src/features/mailjet/campaign-report-export.ts` |
| `lenis` | `^1.3.30` | Smooth scroll container-scoped | `src/components/layout/smooth-scroll-provider.tsx` |
| `lottie-web` | `^5.13.0` | Animasi Lottie (dipakai hanya oleh komponen orphaned `lottie-animation.tsx`) | `src/components/shared/lottie-animation.tsx` |

## 2. Dev Dependencies

- `typescript` (`^5.8.3`), `vitest` (`^3.2.0`), `eslint` (`^9.25.0`), `eslint-config-next` (`^16.5.0`), `tailwindcss` (`^4.1.0`), `@tailwindcss/postcss` (`^4.1.0`), `@types/{node,react,react-dom,dompurify}`.

## 3. Catatan Keamanan & Dependensi

- **Node.js Engine:** `engines.node >= 22`, `.node-version = 24`.
- **Advisori Keamanan:** [../ALTARE_DEPLOYMENT.md](../ALTARE_DEPLOYMENT.md) mencatat advisori keamanan npm tingkat tinggi pada rantai Excel/ZIP/PowerPoint/validasi. Perlu diverifikasi ulang dengan `npm audit` setelah `node_modules/` tersedia (`TD-32`).
- **Kandidat Dependensi Masa Depan (Webpushr):** `sharp` (atau browser Canvas API) untuk resize & konversi WebP 500 px — belum diinstal.
