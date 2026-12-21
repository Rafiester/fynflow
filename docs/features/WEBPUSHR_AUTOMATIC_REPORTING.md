# Webpushr Automatic Performance Reporting Engine (Phase 8.1)

> Status: **Backend Engine, UI Integration & Duplicate Reconciliation Implemented & Offline-Verified (Phases 8.1–8.2)** · Live Provider & DB: **Unverified**

Dokumen ini menjelaskan *virtual reporting projection* yang mengintegrasikan cached Webpushr delivery statistics dengan modul Performance Report existing tanpa menduplikasi data ke tabel baru maupun mengubah aturan manual existing.

---

## 1. Data Source Architecture (`ReportSource`)

| Mode | Sumber Data | Mutabilitas | Catatan |
|---|---|---|---|
| `manual` *(default)* | `push_notification_reports` | Editable | Mempertahankan 100% behavior, paste TSV, dan optimistic concurrency existing. |
| `webpushr` | `webpushr_campaigns` + `webpushr_campaign_delivery_stats` | Read-only | Virtual projection dari snapshot tersinkronisasi; tidak pernah memanggil provider maupun menulis ke tabel manual. |
| `combined` | `manual` + `webpushr` | Hybrid | Menggabungkan kedua sumber dengan deduplikasi deterministik dan preservasi provenance; data manual asli tidak pernah ditimpa atau dihapus. |

**Zero migration & zero dependency baru:** Seluruh proyeksi dihitung dari tabel existing tanpa job cron laporan tambahan dan tanpa duplikasi gambar/snapshot harian.

---

## 2. Campaign Eligibility & Field Mapping

Hanya campaign dengan bukti **`status === "sent"`** dan valid non-`SIM-*` `provider_campaign_id` (bukan `demo-campaign-*`) yang masuk laporan Webpushr. Draft, scheduled, failed, cancelled, dan `schedule_unknown` dikecualikan.

| Output Field (`AutomaticReportRow`) | Sumber Webpushr | Catatan |
|---|---|---|
| `rowId` | `webpushr:<campaignId>` / `manual:<rowId>` | Stabil & deterministik (bukan index array). |
| `providerConnectionKey` | `conn_<16hex>` deterministik (SHA-256 `workspace + fingerprint`) | Stabil lintas periode & restart; membedakan website tanpa membocorkan hash `connectionFingerprint`. |
| `campaignName` / `notificationTitle` | Dipertahankan terpisah | Copywriting tidak diubah. |
| `reportingDate` / `reportingPeriod` | `delivered_at ?? planned_at` (`Asia/Jakarta`) | **Tidak pernah** memakai `first_observed_sent_at`. |
| `totalAttempts` .. `closed` | Snapshot `webpushr_campaign_delivery_stats` | Missing tetap `null` (bukan `0`); `0` asli tetap `0`. |
| `dataCompleteness` | `complete` \| `partial` \| `missing` | Menggambarkan kelengkapan 6 metrik. |
| `isStale` | `Boolean(lastSyncErrorCode)` | Menandai *last known good* saat sync terakhir gagal. |

---

## 3. Formula Comparison

| Metrik | Rumus Eksak | Skala | Sumber |
|---|---|---|---|
| **Notification CTR** | `clicked / delivered × 100` | Persen (`0–100`) | Baris tunggal (`null` jika kosong atau `delivered === 0`). |
| **Delivery CTR** | `SUM(clicked) / SUM(delivered) × 100` | Persen (`0–100`) | Aggregate pasangan valid (selaras monitoring Phase 7.2). |
| **Workbook CTR** | `(clicked + closed) / delivered` | Rasio (`0–1`) | **Identik** dengan `calculatePushReport()` existing (`SUM(clicked + closed) / SUM(delivered)`). |

Adapter `toLegacyReportRow()` mengubah `AutomaticReportRow` menjadi `ReportRow` existing sehingga Summary, Grid, Top/Bottom 3, Copy Summary, dan PNG export tetap kompatibel. Nilai `clicked` yang kosong diubah menjadi `""` (bukan `"0"`) agar campaign tanpa metrik tidak dianggap worst performer.

---

## 4. Reporting Period & Timezone Rules

1. Prioritas #1: `delivered_at` (jika tersedia dan valid).
2. Prioritas #2: `planned_at` asli (untuk campaign `sent`).
3. **`first_observed_sent_at` dilarang** dipakai sebagai periode laporan agar campaign `31 Des` yang baru terkonfirmasi `1 Jan` tetap berada di `2026-12`.
4. Pergantian hari `UTC` vs `WIB` (`Asia/Jakarta`, mis. `2027-01-01 00:30 WIB` = `2026-12-31T17:30:00Z`) selalu masuk periode `2027-01`.

---

## 5. Deduplication & Reconciliation Policy (Tanpa AI)

- **Strong identity:** `(providerConnectionKey, providerCampaignId)` atau tautan eksplisit `ReportReconciliationLink` (`use_webpushr`, `use_manual`, `keep_both`, `link_records`).
- **Website berbeda dengan `provider_campaign_id` sama** (mis. `"117"` pada `site-1` & `site-2`) **tidak** digabung.
- **Potential duplicate (`needs_review`):** Terdeteksi bila minimal `2` sinyal cocok (`reportingDate`, normalized `title`, exact `targetUrl` dengan query params terurut, `message`). Tidak pernah digabung diam-diam; `summary.hasUnresolvedDuplicates = true` dan `warnings` menampilkan peringatan agar operator meninjau di UI Phase 8.2.

---

## 6. Complete Monthly Data Loading & Partial Failures

`loadCompleteMonthlyReport()` membaca `webpushr_campaigns` secara terpaginasi deterministik (`planned_at ASC, id ASC`, ukuran halaman default `200`, batas maks `25` halaman = `5.000` baris/periode) dan memuat stats dalam chunk `200` ID (tanpa N+1).
- Tidak ada silent truncation: jika gagal di tengah halaman atau melewati batas, `complete: false` dan `warnings` diisi jelas.
- API endpoint: `GET /api/workspace/webpushr/reports?period=YYYY-MM&source=manual|webpushr|combined&timezone=Asia/Jakarta` (`Cache-Control: private, no-store`, diizinkan untuk semua role aktif, berfungsi di mode lokal tanpa Supabase/Webpushr).

---

## 7. Integrasi UI & Persistensi Rekonsiliasi (Phase 8.2)

- **Source Selector:** Segmented control `Manual` | `Webpushr` | `Combined` pada `/tools/push-notification?tab=report&period=YYYY-MM&source=...` (default `manual`, back/forward, proteksi unsaved edits).
- **5 KPI Summary Cards:** `Notifications`, `Total Delivered`, `Total Clicked`, `Delivery CTR`, dan `Workbook CTR` (formula tooltip, `—` utk missing, `0` utk genuine zero, indikator cakupan parsial).
- **Source-Aware Toolbar & Table:** `Webpushr` bersifat read-only dengan `Refresh Data` (cached server-only) & drawer `Details`; `Combined` menambah/paste baris **hanya** ke repository manual, menyediakan badge `Manual`/`Webpushr`/`Linked`, tombol `Review Duplicates (N)`, dan Undo keputusan rekonsiliasi.
- **Proteksi Provisional / Incomplete:** Bila `hasUnresolvedDuplicates` atau `!complete`, UI menampilkan banner peringatan dan memblokir `Copy Summary` serta `Export Visuals`.
- **Persistensi Minimal Rekonsiliasi:** Tabel server-only `public.webpushr_report_reconciliation_links` (migrasi #35 `20261221000300`) atau local atomic JSON `webpushr-reports/v1/reconciliation-<YYYY-MM>.json` dengan `expectedRevision` (`409` Conflict). Hanya menyimpan referensi ID, aksi (`use_webpushr`, `use_manual`, `keep_both`, `link_records`), dan hash deskriptif (tanpa metrik/gambar/kredensial).
- **Dev-Only Demo Preview:** `buildDemoAutomaticReport()` menyediakan tombol opt-in `Preview Demo Data` (3 kandidat duplikat, 1 linked, stale, zero clicks, missing metrics, expired image) dengan banner `DEMO DATA — Changes are temporary.` dan `Exit Demo`. Tidak tersedia di production build.

- **Presisi, Export & UI Polish (Phase 8.3):** `formatCtr()` memformat langsung 2 desimal persen tanpa pembulatan perantara `0.1%` (`24.74%` vs `Delivery CTR 1.30%`). Chip `DEMO DATA` dipindah ke kanan source selector, status duplikat/incomplete/stale digabung menjadi 1 baris kontekstual, kolom `Actions` sticky icon-only (`Undo`/`Details`), `ReconciliationDialog` menampilkan tanggal `16 Dec 2026` + delta `+22`/`pp`, serta `Copy Summary` (3 mode) dan `Export Visuals` (5 mode PNG termasuk `1920×1080` preview) menggunakan satu `ReportExportSnapshot` identik.

- **Phase 8.3.1 & 8.4 (Export Reliability Fix & Final Polish):** Pemisahan bersih Radix `TooltipTrigger` vs `DropdownMenuTrigger`, feedback `Generating PNG...`, guard `inFlightRef`, timeout `15 s`/`10 s`/`1.5 s`, toast error + `Retry`, `URL.revokeObjectURL` tertunda `60 s`, donut `Full Monthly Report Visual` diperbesar `278px` (`1920×1080`), jarak vertikal KPI `Monthly Overview` dirapatkan, persentase share selalu tampil pada item non-zero, catatan cakupan `Delivery CTR` ditambahkan, serta penghapusan duplikasi teks `DEMO DATA` pada footer PNG. Static inspection migrasi #35 (`20261221000300`) lulus.

## 8. Referensi File

- **UI:** [`src/features/push-notifications/report-view.tsx`](../../src/features/push-notifications/report-view.tsx), [`src/features/webpushr/reporting/automatic-report-table.tsx`](../../src/features/webpushr/reporting/automatic-report-table.tsx), [`src/features/webpushr/reporting/reconciliation-dialog.tsx`](../../src/features/webpushr/reporting/reconciliation-dialog.tsx), [`src/features/webpushr/reporting/reporting-demo.ts`](../../src/features/webpushr/reporting/reporting-demo.ts)
- **Model & Engine:** [`src/features/webpushr/reporting/reporting-model.ts`](../../src/features/webpushr/reporting/reporting-model.ts), [`src/features/webpushr/reporting/reporting-engine.ts`](../../src/features/webpushr/reporting/reporting-engine.ts)
- **Services:** [`src/services/webpushr/reporting.ts`](../../src/services/webpushr/reporting.ts), [`src/services/webpushr/reconciliation.ts`](../../src/services/webpushr/reconciliation.ts)
- **API Routes:** [`src/app/api/workspace/webpushr/reports/route.ts`](../../src/app/api/workspace/webpushr/reports/route.ts), [`src/app/api/workspace/webpushr/reports/reconciliation/route.ts`](../../src/app/api/workspace/webpushr/reports/reconciliation/route.ts)
- **Tests:** [`src/features/webpushr/reporting/reporting.test.ts`](../../src/features/webpushr/reporting/reporting.test.ts), [`src/app/api/workspace/webpushr/reports/route.test.ts`](../../src/app/api/workspace/webpushr/reports/route.test.ts), [`src/services/webpushr/reconciliation.test.ts`](../../src/services/webpushr/reconciliation.test.ts), [`src/app/api/workspace/webpushr/reports/reconciliation/route.test.ts`](../../src/app/api/workspace/webpushr/reports/reconciliation/route.test.ts)
