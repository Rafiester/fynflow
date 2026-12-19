# Feature: Email Marketing Report

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Menampilkan daftar kampanye email tersinkronisasi dari Mailjet, filter bulan/pencarian, rincian 10 metrik, pratinjau email asli yang terisolasi dari tracking & XSS, pratinjau laporan 16:9 berbasis crop CTA, serta ekspor PNG, ZIP batch, dan PowerPoint (`.pptx`) dengan tabel native yang dapat diedit.

## Rute & Kompatibilitas Legacy
- **Kanonik:** `/tools/email-marketing-report` (`src/app/(dashboard)/tools/email-marketing-report/page.tsx`).
- **Legacy Redirect:** `/tools/email-campaign-report` melakukan `permanentRedirect("/tools/email-marketing-report")`. `ROUTE_META` di `app-shell.tsx` masih mempertahankan judul fallback untuk path lama.

## Perilaku Utama
- **10 Metrik (`src/lib/calculations/mailjet.ts`):** Total Email Sent, Delivered (`sent/total`), Opened (`opened/delivered`), Clicked (**CTOR** `clicked/opened`), Soft Bounced, Hard Bounced, Blocked, Unsub, Spam, Retrying. Contoh perhitungan: [../reference/CALCULATION_REFERENCE.md](../reference/CALCULATION_REFERENCE.md).
- **Sinkronisasi Manual (SSE):** Trigger via tombol *Sync Now* (`administrator` & `project_manager`). Detail protokol & enkripsi: [../integrations/MAILJET.md](../integrations/MAILJET.md).
- **Pratinjau Kreatif Terisolasi (`creative-preview.tsx`):** `<iframe sandbox="" referrerPolicy="no-referrer" srcDoc={html} />` dengan CSP ketat `default-src 'none'; img-src data:; style-src 'unsafe-inline'`.
- **Deteksi CTA & Crop (`capture-creative.ts`):** Iframe offscreen (`sandbox="allow-same-origin"`) dengan injeksi CSS anti-request + `html2canvas` (`useCORS: false`, `allowTaint: false`). Prioritas crop: CTA biru → CTA solid non-biru → CTA bordered → tombol gambar → hero section / safe excerpt.
- **Ekspor Client-Side (100% di Browser, tanpa Chromium Server):**
  - **Single/Report PNG:** `1920×1080` (`statisticsOnly`: `1096×1080`) Canvas 2D.
  - **Batch ZIP (`JSZip`):** PNG laporan + `Full_Creatives/` (untuk email panjang) + `Report_Snapshot.txt`.
  - **PowerPoint (`PptxGenJS`):** `LAYOUT_WIDE` 16:9 dengan gambar kreatif + **native editable table** + speaker notes.
  - **Verifikasi Snapshot Pra-Ekspor:** `campaign-export-dialog.tsx` memverifikasi ulang `lastSyncAt` & `verifiedAt` sebelum mengunduh.

## API, DB & Temuan
- **API:** `GET / POST /api/workspace/mailjet` (`maxDuration = 300`).
- **DB:** `mailjet_connection`, `mailjet_campaigns`, `mailjet_account_snapshots`, `mailjet_creatives` (semua server-only).
- **Temuan:** `TD-08` (SSE single-process), `TD-18` (copy RBAC salah di `integration-card.tsx:326`), `TD-19` (`content-type` casing, byte budget duplikat), `TD-30` (`dark:bg-primary-pastel` di preview export putih).
- **Tests:** `src/lib/calculations/mailjet.test.ts`, `src/services/mailjet/{mailjet,phase5,creative-html,local-access}.test.ts`, `src/app/api/workspace/mailjet/route.test.ts`.

## Where to Start Editing
- **Baca pertama:** `src/features/mailjet/campaign-report-view.tsx` & `src/lib/calculations/mailjet.ts`
- **Preview & Capture:** `creative-preview.tsx`, `capture-creative.ts`, `campaign-export-dialog.tsx`
- **Ekspor PNG/ZIP/PPTX:** `campaign-report-export.ts`, `campaign-report-model.ts`
- **Backend Mailjet:** `src/app/api/workspace/mailjet/route.ts` & `src/services/mailjet/*`
- **Dampak perubahan:** `/tools/email-marketing-report` dan `/integration#mailjet`.
