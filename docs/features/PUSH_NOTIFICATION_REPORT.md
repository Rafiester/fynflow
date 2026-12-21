# Feature: Push Notification Report

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Modul pelaporan performa push notification bulanan (`/tools/push-notification-report`) untuk mencatat metrik pengiriman/interaksi, memvalidasi konsistensi data, menghitung **Workbook CTR** & peringkat **Top 3 / Bottom 3**, serta mengekspor visual PNG siap presentasi.

> **Navigasi Terbaru (Phase 2):** Modul ini kini berada di dalam menu **`Push Notification`** pada tab **`Performance Report`** (`/tools/push-notification?tab=report`, mode `embedded`). Rute lama `/tools/push-notification-report` otomatis mengarahkan ke sana dengan mempertahankan parameter `period`. Manajemen draft campaign tersedia di [PUSH_NOTIFICATION_CAMPAIGNS.md](PUSH_NOTIFICATION_CAMPAIGNS.md).
> **Batas Pengiriman:** Pengiriman & penjadwalan push notification Webpushr live belum tersedia (lihat [../proposals/WEBPUSHR_INTEGRATION.md](../proposals/WEBPUSHR_INTEGRATION.md)).

## Perilaku Utama
- **Periode:** `YYYY-MM` (`Asia/Jakarta`), resolved dari `?period=` → `localStorage` → SSR `initialPeriod`.
- **Input & Bulk Paste TSV (`paste.ts`, `paste-dialog.tsx`):** Mendukung input inline, undo 1 langkah, *Copy Summary* (formula-injection escaped), parser TSV ber-quote/newline, pengenalan header & 4 bentuk headerless (`8`/`9`/`10`/`11` kolom), serta dialog mapping kolom bila ambigu/duplikat.
- **Validasi Field (`source-values.ts`):** `parseCount` (US/EU/spaces/scientific; tolak format ambigu `"1,234"`), `parseSourceCtr` (`%` atau rasio `<1`), `parseSentAt` (Excel serial 1900 tanpa hari kabisat palsu `60`, ISO/slash tanpa tanggal ambigu `d/m`).
- **Auto-Derivasi & Rumus:** Identitas `attempts = sent + failed` (otomatis mengisi tepat 1 field kosong). **Workbook CTR = `(clicked + closed) / delivered`**. Detail rumus & contoh sintetis: [../reference/CALCULATION_REFERENCE.md](../reference/CALCULATION_REFERENCE.md).
- **Ranking & Highlights:** Top 3 & Bottom 3 berdasarkan `clicked` (tie-breaker: urutan baris asli). Donut chart menampilkan porsi *dalam slice* tersebut.
- **Ekspor PNG & Copy Summary (Phase 8.3):** Canvas 2D murni tanpa dependency tambahan & tanpa watermark. Menyediakan 5 opsi (`Monthly Overview`, `Top 3 Notifications`, `Bottom 3 Notifications`, `Combined Highlights`, dan `Full Monthly Report Visual` `1920×1080` dengan dialog preview & auto-revoke object URL) dengan penamaan dinamis `push-notification-YYYY-MM-{overview|top-3|bottom-3|highlights|full-report}.png`, serta 3 opsi `Copy Summary` (`Monthly Summary`, `Performance Highlights`, `Spreadsheet Summary` TSV formula-safe).
- **Perbaikan Presisi `formatCtr` (Phase 8.3):** Menghapus pembulatan perantara `0.1%` pada tampilan (`report-grid.tsx`) sehingga `Workbook CTR` tampil tepat 2 desimal (mis. `24.74%`). Validasi `ctrDiffers` legacy tetap dipertahankan.
- **Persistence & Konflik:** `use-report-draft.ts` menyimpan antrean `pending` Map, peringatan `beforeunload`, serta `PUT /api/workspace/push-notification-report` dengan UUID `revision` / `nextRevision` (`409` bila konflik; idempotent retry).

## Storage, Peran & Potensi Reusability Webpushr
- **Peran:** Semua user aktif dapat melihat/ekspor; `administrator` & `project_manager` dapat mengedit & menyimpan.
- **Storage:** Hosted `public.push_notification_reports`; Lokal `<dataDir>/push-notifications/v1/<YYYY-MM>.json` (file lock atomik).
- **Reusable untuk Webpushr:** `paste.ts`, `paste-dialog.tsx`, `source-values.ts`, `push-notification-report.ts`, `export-ranking-visuals.ts`, dan pola optimistic revision.
- **Temuan:** `PUT` route tidak memvalidasi `Content-Type` / header `no-store` (`TD-20`); belum ada route test langsung untuk API/local service (`TD-28`). *(Pembulatan `0.1%` pada `formatCtr` telah diperbaiki di Phase 8.3.)*
- **Tests:** `src/features/push-notifications/push-notifications.test.ts`, `src/services/local/workspace-integrity.test.ts` (local storage).

## Where to Start Editing
- **Baca pertama:** `src/features/push-notifications/report-view.tsx` & `src/lib/calculations/push-notification-report.ts`
- **Grid & Paste:** `report-grid.tsx`, `paste.ts`, `paste-dialog.tsx`, `source-values.ts`
- **Ranking & Export:** `ranking-panel.tsx`, `performance-highlights.tsx`, `ranking-visual-data.ts`, `export-ranking-visuals.ts`
- **Persistence & API:** `report-repository.ts`, `use-report-draft.ts`, `src/app/api/workspace/push-notification-report/route.ts`, `src/services/local/push-reports.ts`
- **Dampak perubahan:** Terisolasi pada `/tools/push-notification-report` dan ekspor backup JSON.
- **Integrasi Otomatis & Rekonsiliasi (Phases 8.1–8.2):** UI Performance Report kini mendukung mode `Manual` (default), `Webpushr` (read-only), dan `Combined` melalui `?source=`, 5 KPI cards (menambahkan `Delivery CTR`), dialog `Review Duplicates` (`use_webpushr`, `use_manual`, `keep_both`, `link_records`), proteksi ekspor saat provisional/incomplete, serta preview demo opt-in development-only. Lihat [WEBPUSHR_AUTOMATIC_REPORTING.md](WEBPUSHR_AUTOMATIC_REPORTING.md).
