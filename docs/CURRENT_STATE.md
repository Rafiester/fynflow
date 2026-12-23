# Current State — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch: `main` · Commit: `f4605e5` · Working tree awal: bersih

Dokumen ini adalah ringkasan cepat kondisi repository saat ini. Bedakan antara **status implementasi di source code** dan **status deployment production live** (yang **tidak dapat diverifikasi** hanya dari repository lokal).

---

## 1. Snapshot Inventaris Repository

| Metrik | Jumlah Aktual |
|---|---|
| Total file dalam `src/` | **239** |
| Page routes (`page.tsx`) | **16** (12 dalam `(dashboard)/`, 3 auth, 1 root redirect, 1 `/design-system` dev-only) |
| Route handlers (`route.ts`) | **36** (34 `/api/*` + 2 `/auth/*`) |
| SQL Migrations (`supabase/migrations/`) | **38** (`202612070001` s.d. `20261221152852`) |
| Tabel Database (dari SQL migrations) | **47** di `public` + **1** di `app_security` (**48 total**) |
| Fungsi / RPC PostgreSQL | **26** (21 `public`, 5 `app_security`) |
| Trigger Database | **19** |
| Supabase Storage Bucket | **2** (`workspace-snapshots` privat JSON + `webpushr-campaign-images` privat WebP `<=2MB`, ADR-014) |
| File Automated Test (`*.test.{ts,tsx}`) | **60** *(+`batches-ui.test.ts`, `batches-routes.test.ts`, `bulk-scheduling.test.ts`, `phase61-routes.test.ts`, `approval.test.ts`, `object-storage.test.ts`, `campaigns.test.ts`, `campaigns/route.test.ts`, `image-processing.test.ts`, `assets.test.ts`, `cleanup.test.ts`, `providers.test.ts`, `scheduling.test.ts`, `import.test.ts`, `matching.test.ts`, `review.test.ts`)* |
| Real Dataset Offline Benchmark (Phase 5.4) | **16/16** extracted · **16/16** Push ZIP · **15/16** auto-matched (**93.8% coverage, 100.0% precision, 0 incorrect auto**) · **1** `needs_review` · **0** ambiguous/unmatched |
| Integrasi Aktif di Source Code | **4** (Klaarin MCP read-only, Mailjet REST API v3, Webpushr REST API v1, Object Storage S3-compatible optional — **`aws4fetch` `1.0.20` SigV4 signer terpasang**, live provider unverified) |
| Integrasi Rencana (Lanjutan) | **Webpushr Campaign Scheduler** (Phase 2+) |

---

## 2. Status Implementasi Fitur

- **Implemented (Source Code):**
  - Authentication & Authorization (Supabase Auth SSR, OAuth/OTP callback, auto-aktivasi `invited`, `src/proxy.ts`, 3-role RBAC + RLS).
  - Application Shell (collapsible sidebar, topbar, Light/Dark/System theme, Lenis smooth scroll, global store + React Query).
  - Overview Dashboard (`/overview` — tab *Operations* live Klaarin + tab *Executive Summary* baseline).
  - Master Timeline (`/timeline` — W1–W4 WIB, hierarki 3 tingkat, View/Edit mode, TipTap notes, warna sel, manual override terlindungi, reorder, bulk deletion hierarkis).
  - Team Workload (`/workload` — tab *Klaarin Operational Workload* + tab *Historical Manual Baseline*).
  - Push Notification (`/tools/push-notification` — 3 tab: *Campaign Scheduler* dengan Table/Calendar View, impor `.xlsx`/TSV draft-only 5 langkah dengan **ZIP image import, WebP processing, deterministic asset matching & editable spreadsheet review grid**, aksi **`Match Images`** dan **`Bulk Edit`** untuk draft existing, thumbnail tabel 56×36 px, CRUD draft, upload/konversi WebP 500 px ke multi-provider storage (`Supabase Storage` default hosted / `Local Filesystem` dev, ADR-014), preview gambar & notifikasi Desktop/Mobile, fondasi endpoint publik token (`published` only), single campaign scheduling terkendali flag `WEBPUSHR_DELIVERY_ENABLED=false`, *Campaign History*, serta *Performance Report* existing; rute lama `/tools/push-notification-report` redirect ke `?tab=report`).
  - Email Marketing Report (`/tools/email-marketing-report` — sinkronisasi SSE Mailjet, 10 metrik, sanitasi HTML `parse5`, proxy SSRF `*.mjt.lu`, crop CTA, ekspor PNG/ZIP/PPTX native table).
  - Integration Center (`/integration` — Klaarin hosted 5 tab MCP, Mailjet 2 bagian, Webpushr REST API v1 dengan internal tabs *Configuration* & *Image Storage* Admin-only untuk monitoring kuota, retention preferences, manual cleanup/reconciliation, dan riwayat cleanup; fallback mock Klaarin di mode lokal).
  - User Management (`/users` — list, invite, edit role/name, activate/deactivate, resend invite, reset password, permanent delete, proteksi last-admin).
  - Settings (`/settings` — 7 tab lengkap termasuk backup JSON & migrasi lokal→Supabase).
  - Excel Processing (OOXML parser aman `JSZip` + `saxes`, VML/threaded comments, merge/replace transaksional, export executive/template/workload).
- **Partially Implemented / Ada Celah:**
  - Klaarin Rule Engine (`tag`/`category`/`timeline_id`) dan antrean *Unmapped Tasks* **hanya** ada di Mock Mode lokal (`integration-view.tsx`), belum di mode hosted Supabase.
  - `POST /api/workspace/migrate` masih menulis snapshot ke filesystem lokal (`dataDirectory()/backups/`), sehingga gagal di lingkungan serverless tanpa `WORKSPACE_DATA_DIR`.
  - Stream progres SSE Mailjet bersifat per-proses (multi-instance Vercel fallback ke `sync_progress` DB).
  - `read_klaarin_cron_status()` membaca `net._http_response` secara global tanpa filter job.
  - **Phase 6.1 Approval Protection, Phase 6.2 Bulk Scheduling Engine, Phase 6.3 Schedule All UI & Phase 6.4/6.4.1 Simulation Integrity & Runtime Verification (Implemented & Verified Offline):** Centralized eligibility evaluator (`eligibility.ts`), server-side SHA-256 content fingerprint (`content-fingerprint.ts`), immutable `source_approval_status`, `Review Changes` dialog, persistent queue (`20261220001000_webpushr_schedule_batches.sql`), `Schedule All` / `Schedule Selected (N)` UI, shared payload builder (`buildWebpushrSendAllPayload()`), dual offline simulation modes (`Validate Actual Schedule` default vs `Historical Simulation`), konsistensi `connectionFingerprint` lokal vs hosted, pembedaan 5 status thumbnail di `CampaignTable`, serta label/warna progress simulasi. Verified offline (`typecheck`, Vitest `6/6` / `52/52`, `build` `38/38`).
  - **Phase 7.2 Campaign Monitoring & Delivery Insights UI (Implemented & Offline-Verified):** Upgrade `CampaignHistory` (`/tools/push-notification?tab=history`), cached bulk read `GET /api/workspace/webpushr/campaigns/stats`, summary strip 6 metrik, `CampaignMonitoringDrawer` 4 bagian, manual chunked sync, dan dev-only opt-in **`Preview Demo Data`**.
  - **Phase 7.4 Final Offline Integration Validation & Production Build (Offline Verified):** Audit & perbaikan atomik stale-response guard, indikator truncation `> 200` campaign pada `GET .../campaigns/stats`, penghapusan warning Turbopack `filesystem.ts:45`, serta test integrasi + simulasi kapasitas 60 hari (`typecheck` `0`, Vitest `16/16 · 110/110`, ESLint `0`, `build` `41/41 · 0` warning).
  - **Phase 8.1 Automatic Performance Reporting Engine (Implemented & Offline-Verified):** Virtual reporting projection (`manual` default, `webpushr`, `combined`) tanpa migrasi DB maupun dependency baru ([reporting-model.ts](../src/features/webpushr/reporting/reporting-model.ts), [reporting-engine.ts](../src/features/webpushr/reporting/reporting-engine.ts), [reporting.ts](../src/services/webpushr/reporting.ts), `GET /api/workspace/webpushr/reports`). Strict `sent` eligibility, timezone `Asia/Jakarta` berbasis `delivered_at ?? planned_at` (tidak memakai `first_observed_sent_at`), pemisahan `Notification CTR` / `Delivery CTR` / `Workbook CTR`, deduplikasi deterministik lintas website, adapter `toLegacyReportRow()` kompatibel penuh dengan `calculatePushReport()`, dan pagination lengkap `> 200` campaign tanpa silent truncation.
  - **Phase 8.2 Performance Report UI Integration & Duplicate Reconciliation (Implemented & Offline-Verified):** Selector `Manual` | `Webpushr` | `Combined` tersinkronisasi URL (`?tab=report&period=YYYY-MM&source=...`), 5 KPI cards (`Notifications`, `Total Delivered`, `Total Clicked`, `Delivery CTR`, `Workbook CTR`), toolbar *source-aware*, `AutomaticReportTable` read-only + badge provenance (`Manual`/`Webpushr`/`Linked`) + aksi `Details` ke `CampaignMonitoringDrawer` + penanda expired image & stale metrics, `ReconciliationDialog` (`use_webpushr`, `use_manual`, `keep_both`, `link_records`) dengan persistensi minimal & optimistic concurrency (`20261221000300_webpushr_report_reconciliation.sql`, `/api/workspace/webpushr/reports/reconciliation`), perbaikan `deriveStableConnectionKey()` deterministik & bug `keep_both`, guard provisional/incomplete untuk `Copy Summary` & `Export Visuals`, serta preview demo opt-in khusus development (`Preview Demo Data` / `Exit Demo`). Validasi offline: `typecheck` `0`, Vitest **6/6 · 33/33 PASS**, `git diff --check` OK.
  - **Phase 8.3 Reporting Accuracy, Monthly Summary, Export Enhancement & UI Polish (Implemented & Offline-Verified):** Perbaikan `formatCtr()` (`report-grid.tsx`, menghapus pembulatan perantara `0.1%` sehingga `Workbook CTR = 24.74%` akurat tanpa mengubah `ctrDiffers` manual), penyelarasan vertikal 5 kartu KPI (`min-h-4`), chip `DEMO DATA` ringkas di kanan source selector, area status kontekstual tunggal (tanpa banner/icon berulang), kolom `Actions` sticky icon-only (`Undo`/`Details`), format tanggal `16 Dec 2026` + delta `+22`/`pp` pada `ReconciliationDialog`, badge `Provisional Ranking`, dropdown `Copy Summary` (`Monthly Summary`, `Performance Highlights`, `Spreadsheet Summary`), 5 opsi `Export Visuals` Canvas 2D tanpa watermark (`overview`, `top-3`, `bottom-3`, `highlights`, `full-report` `1920×1080` + modal preview), dan nama file dinamis `push-notification-YYYY-MM-*.png`. Validasi offline: `typecheck` `0`, Vitest **6/6 · 34/34 PASS**, `git diff --check` OK.
  - **Phase 9.1 Final Production Readiness Audit (Completed — Read-Only + Minimal CSRF Fix):** Audit menyeluruh working tree (`main` @ `0d2e98b`, `71` entries: `43` modified + `28` untracked, `0` deleted, `0` dependency changes), seluruh 13 migrasi Webpushr (`20261220000100`–`20261221000300`), delivery flags (keempatnya `false`), credential/AAD separation, dan estimasi resource. Menambahkan CSRF `Origin` check pada hosted `POST /api/workspace/webpushr/batches/simulate`. Laporan lengkap: [PRODUCTION_READINESS_AUDIT.md](PRODUCTION_READINESS_AUDIT.md).
  - **Phase 10.0 Website Pricing Calculator Preparation (Placeholder):** Section sidebar diubah menjadi **`Additional Tools`** (`Website Pricing Calculator`, `Webpushr Push Notification`, `Mailjet Email Marketing`) tanpa mengubah implementasi Webpushr/Mailjet. Menambahkan placeholder `/tools/website-pricing-calculator` dan tab Settings **`Master Pricing`** (`/settings?tab=pricing`) sebagai fondasi Phase 10.1 (tanpa logika kalkulator maupun tabel pricing DB).
  - **Phase 10.1 Master Pricing & Excel Import (Implemented & Offline-Verified):** Parser Excel aman `Website Package` ([parse-website-package.ts](../src/features/pricing/parse-website-package.ts), reuse `ooxml-package.ts`) untuk 6 kategori (`58` item: `9/14/18/5/5/7`; `Low` = modal, `Modal IDR` = third-party tanpa markup `+30%`, formula tanpa cache ditandai `invalid`). Dual-mode Supabase RPC atomik (`20261221000400_master_pricing.sql`, **belum dijalankan di produksi**) + local JSON lockfile ([store.ts](../src/services/pricing/store.ts)). API `/api/workspace/pricing` & `/import` (`preview`/`commit`), UI katalog + preview diff (`Added`/`Updated`/`Removed`/`Invalid`) di [master-pricing-panel.tsx](../src/components/settings/master-pricing-panel.tsx). Validasi offline lulus (`eslint`, `typecheck`, Vitest `4/4`, `build`).
  - **Phase 10.2 Website Pricing Calculator (Implemented & Offline-Verified):** Kalkulator interaktif dua kolom di `/tools/website-pricing-calculator` ([website-pricing-calculator.tsx](../src/features/pricing/website-pricing-calculator.tsx)) membaca katalog aktual `GET /api/workspace/pricing` (tanpa dummy/hardcoded pricing) dan pure engine [website-pricing.ts](../src/lib/calculations/website-pricing.ts). Validasi offline lulus (`eslint`, `typecheck`, Vitest `9/9`, `build`).
  - **Phase 10.3 Pricing Calculator Validation & UI Refinement (Real Excel Verified Offline):** Diuji end-to-end dengan workbook aktual `Copy of Floothink - Rate Catalog.xlsx` (`58/58` item valid, `0` invalid, reimport `0/0/0/58` idempoten). Menambahkan deteksi overlap/double counting (`findBasePackageOverlaps`) antara Base Package dan Development Breakdown, pemisahan tegas `One-Time Cost` vs `Recurring Costs (Monthly/Yearly)` vs `Combined Initial Estimate`, stepper `-`/`+` quantity, dan preset markup cepat (`0%`, `3%`, `10%`, `20%`, `30%`). Migrasi #36 (`20261221000400_master_pricing.sql`) lulus inspeksi statis dan siap dijalankan pada Phase deploy *(belum diterapkan di produksi)*.
  - **Phase 10.4 Visual QA & Production Readiness (Headless Chrome + Read-Only Live Audit):** Verifikasi visual headless Chromium (`1440×1020`, `768×1024`, `390×844`) dengan 58 item aktual: `0px` horizontal overflow dan `0` console error setelah perbaikan responsive grid/select, penghapusan duplikasi ikon warning pada `SectionMessage` overlap, dan proporsi lebar kolom `Package Name`. Catatan: `/settings?tab=pricing` di `.local/` bersih menampilkan gerbang global workspace kosong karena belum ada file workspace inti (normal pada dev lokal tanpa snapshot workspace; tidak diubah). Audit read-only Supabase MCP pada `FynFlow-Live` (`kwrwfwuferdjcpjusasr`) memastikan `21` migrasi remote aktif, tabel `pricing_*` dan Webpushr belum ada, dan seluruh prasyarat migrasi #36 (`user_profiles`, `set_updated_at`, `app_security.is_active_user`) tersedia — sehingga **Pricing dapat live secara independen sementara Webpushr (#23–#35) tetap HOLD**.
  - **Phase 10.5 Final Pricing QA & Release Preparation (Isolated Temp Workspace — GO):** Verifikasi end-to-end `Settings > Master Pricing` dan `Website Pricing Calculator` melalui workspace lokal sementara terisolasi (`WORKSPACE_DATA_DIR`, dihapus setelah QA tanpa menyentuh data pengguna) dan headless Chromium (`1440×1020` & `390×844`, `0px` overflow, `0` console/page error): empty state, error toast corrupt `.xlsx`, preview dialog `58/0/0/0` (`9/14/18/5/5/7`), commit `58` baris, reimport idempoten `0/0/0/0`, search `AWS` (`8` baris), filter `Website Server Hosting & 3rd Party` (`18` baris), serta verifikasi ulang calculator (single warning icon + lebar `Package Name`). Menambahkan `{readOnlyNotice}` pada tab `Master Pricing` ([settings-view.tsx](../src/components/settings/settings-view.tsx)) dan tooltip alasan disabled untuk non-Admin ([master-pricing-panel.tsx](../src/components/settings/master-pricing-panel.tsx)). Status: **GO (Pricing standalone; Webpushr HOLD)**.
  - **Phase 10.6 Pricing Production Release (Migration Applied on `FynFlow-Live`):** Migrasi #36 (`master_pricing`) telah diterapkan secara independen ke `FynFlow-Live` (`kwrwfwuferdjcpjusasr`) via Supabase MCP sebagai versi **`20261221105357`** (total `22` migrasi remote; `#22` `cell_color` dan `#23–#35` Webpushr tetap untouched). RLS, policy `pricing_catalog_items_active_select`, grant server-only `pricing_import_batches`, trigger `trg_pricing_catalog_items_updated_at`, dan RPC `replace_master_pricing_catalog()` (`SECURITY DEFINER`, `search_path=""`, `service_role` execute only) terverifikasi aktif di live.
  - **Phase 10.7 Website Pricing Calculator Complete UI/UX Redesign (Pending Owner Review — Uncommitted):** Refactor menyeluruh area konten `/tools/website-pricing-calculator` berprinsip Atlassian Design System (tetap memakai aksen merah FynFlow) menjadi 9 modul terfokus di `src/features/pricing/components/`: searchable `BasePackageSelector` + strip terpilih ringkas, `SelectedItemsTable` dinamis (`lg+` table, `< lg` list ringkas) dengan `InlineCurrencyEditor` terformat `Rp` + `QuantityStepper`, slide-over `AddItemsDrawer`, modal `CustomItemDialog` (Add/Edit), `PricingSummary` tunggal sticky (preset markup `0/3/5/10/15/20/30%`, hanya menampilkan billing period aktif tanpa blok `Rp0`, breakdown progresif + `Combined Initial Estimate` sekunder), `MobilePricingSummary` sticky bottom bar + sheet, `PricingEmptyState`, serta toast Undo.
  - **Phase 10.7.1 Visual Quality & Readability Refinement (Merged):** Menghapus border merah vertikal pada Base Package & Pricing Summary (diganti surface netral), menambah ikon `Layers` dan menghapus label `Optional baseline`, memperjelas kontras teks sekunder (`12.5–13px`), dashed underline + pencil affordance pada `Unit Price` agar jelas berbeda dari `Subtotal` (termasuk touch device), stepper `32px` lebih nyaman, menghapus duplikasi kategori & `/month` pada `AddItemsDrawer` (navigasi `248px` tanpa truncation, kolom badge & count sejajar), menyatukan terminologi Inggris (`Total Cost`, `Base Package`, `Catalog Items`, `Custom Items`), warna hijau semantik untuk markup positif, subtitle item count jelas (`1 base package + N items`), popover info `Combined Initial Estimate`, dan 7 preset markup `grid-cols-7` 1 baris. `9` screenshot final diekspor ke `~/Downloads/FynFlow-Phase-10.7.1/`.
  - **Phase 10.7.2 Per-Item Frequency & Editable Billing Type (Superseded by 10.7.3–10.7.4):** Sempat memperkenalkan kolom `Freq` independen dengan `BillingSelectBadge` & `FrequencyEditor` dan markup tunggal level proyek (`Rp204.060.184` + `3%` = `Rp210.181.990`). Digantikan oleh unified `FrequencySelector` & per-item markup pada Phase 10.7.3–10.7.4.
  - **Phase 10.7.3 & 10.7.4 Website Pricing Calculator (Unified Frequency, Individual Markup, Reusable Custom Packages & Centered Add Items Modal):** Menghapus base package Excel bawaan & global markup dari calculator (Master Pricing tetap utuh), menghadirkan 2-option `StartingScreen` (`Start from Scratch` / `Use Package`), compact workspace header (`Untitled Estimate`, `Save as Package`, `Change Package`, `New Estimate`), centered `AddItemsModal` (`820px` / `80vh`, category dropdown + 49 item individual), Unified `FrequencySelector` (tanpa ×12 untuk Yearly), per-item `MarkupPopoverEditor` (basis points), read-only `PricingSummary`, dual-mode custom package persistence (`pricing_custom_packages` + `pricing_custom_package_items` + RPC atomik `save_pricing_custom_package`, migrasi [20261221152837_pricing_custom_packages.sql](../supabase/migrations/20261221152837_pricing_custom_packages.sql)), serta Master Pricing sync (update harga tanpa override, pertahankan override/custom, tandai item hilang `Unavailable in Master Pricing`).
  - **Phase 9.3.2D Production Database Migration (`FynFlow-Live` — `38/38` Aligned):** Seluruh 14 migrasi pending (`20261211023000`–`20261221000300`) telah diterapkan ke `FynFlow-Live` (`kwrwfwuferdjcpjusasr`) via Supabase CLI `3.8.0` setelah backup logikal PG 17 diverifikasi. Total `38/38` migrasi lokal & remote kini selaras (`upToDate: true`), seluruh tabel Webpushr, Pricing, dan `object_storage_connections` aktif dengan RLS. Seluruh flag Webpushr tetap `false`.
- **Unverified (Live Production):**
  - Status deployment live (Altare.gg / Vercel), migrasi yang benar-benar sudah diterapkan di Supabase live, isi Vault secrets (`klaarin_daily_sync_url`, `klaarin_daily_sync_secret`), status eksekusi aktual `pg_cron`, dan ketersediaan kredensial live Mailjet/Klaarin **tidak dapat diverifikasi** dari Audit Phase 0 ini.

---

## 3. Hasil Validasi Baseline (2026-12-20)

| Pemeriksaan | Status | Catatan Aktual |
|---|---|---|
| `node -v` | OK | `v26.13.1` (note: `.node-version` = `24`, `package.json` `>=22`) |
| `npm.cmd -v` | OK | `11.20.0` (`npm.ps1` diblokir oleh PowerShell ExecutionPolicy) |
| `npm ci` | **PASS** | `769 packages` terinstal (41s); `package.json` & `package-lock.json` tidak berubah (`15 vulnerabilities` audit bawaan lockfile, tidak diubah). |
| `npm run typecheck` | **PASS** | `0` error setelah memperbaiki 4 error TS pada Phase 0.1–2. |
| Targeted Vitest | **PASS** | **9/9 file, 49/49 test PASS** (3.65s). Full test suite tidak dijalankan. |
| `npm run build` | **PASS** | Next.js 16.5.0 Turbopack — `30/30` halaman & seluruh API route terkompilasi (25s). |
| `npm run lint` | Not Run | Tidak dijalankan pada checkpoint validation ini. |
| Live Supabase / External API | **Unverified** | Migrasi `20261220000100`/`20261220000200` belum diterapkan dan API live Webpushr belum diuji. |

---

## 4. Blocker & Temuan Kritis (Belum Diperbaiki di Phase 0)

Ringkasan lengkap ada di [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md):

1. **P0 — `TD-01` (`scheduled-sync.ts` / `task-directory.ts`) — *Verified by Targeted Unit/Route Tests*:** `syncTaskProject()` kini mengembalikan `Promise<TaskRun>`; regression test `task-directory.test.ts` & `klaarin-daily-sync/route.test.ts` lulus.
2. **P0 — `TD-02` (`scheduled-sync.ts`) — *Verified by Targeted Route Test*:** Referensi tabel diperbaiki ke `klaarin_project_directory`; `schedule/route.test.ts` lulus.
3. **P1 — SSR fallback sanitizer regex (`src/lib/utils/sanitize-html.ts:34-43`)**: Fallback saat `typeof window === "undefined"` rentan terhadap variasi atribut/tag.
4. **P1 — `TD-04` (`admin/users/**`) — *Implementation Fixed, Runtime Unverified*:** Seluruh 4 panggilan `updateUserById()` kini menangani `{ error }` secara eksplisit tanpa false success maupun rollback akses nonaktif.
5. **P1 — `TD-05` (`mock-reporting-repository.ts`) — *Implementation Fixed (Minimal), Runtime Unverified*:** Fallback `DEFAULT_ACTOR` diubah dari `"Morgan Lee (PM)"` menjadi `"Local Workspace"`. Penerusan nama user terautentikasi per mutasi masih opsional sebagai peningkatan berikutnya.
6. **P1 — `POST /api/workspace/migrate` memanggil filesystem lokal**: Tidak kompatibel dengan hosting serverless tanpa volume persisten.
7. **P1 — Hardcoded target bar `left-[70%]` (`src/components/workload/klaarin-workload-dashboard.tsx:66-70`)**: Tidak mengikuti `monthlyTargetPct` kustom.

---

## 5. Next Planned Development

1. **Stabilisasi P0/P1** (perlu persetujuan owner sebelum mengubah source code) — perbaiki 2 bug P0 di `scheduled-sync.ts` dan temuan P1 keamanan/integritas.
2. **Kandidat Fitur Berikutnya — Webpushr Integration** (*Planned — Not Implemented*): Lihat proposal awal di [proposals/WEBPUSHR_INTEGRATION.md](proposals/WEBPUSHR_INTEGRATION.md).
3. **Refactor Provider Registry** di `IntegrationCenter` sebelum menambah provider ketiga.

---

## 6. Dokumen Terkait

- [INDEX.md](INDEX.md) — Peta seluruh dokumentasi
- [BASELINE_AUDIT.md](BASELINE_AUDIT.md) — Laporan rekonsiliasi & cakupan audit Phase 0
- [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) — Daftar lengkap temuan P0–P3
- [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) — Urutan rekomendasi pengembangan berikutnya
