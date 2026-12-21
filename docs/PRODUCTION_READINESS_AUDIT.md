# Production Readiness & Defensive Code Audit — Phase 9.1

> Tanggal: **2026-12-21** · Branch: `main` · HEAD: `0d2e98b` (`feat(webpushr): add campaign management, import, storage, approval protection, and bulk scheduling`)
> Scope: **Phase 6.4 – 8.4** (Offline Simulation Integrity, Status Sync, Monitoring UI, Auto Sync & Retention `TD-33`, Automatic Reporting, Reconciliation, Export Polish, dan Defensive Audit)

---

## 1. Executive Summary & Readiness Verdict

| Gate Kesiapan | Status | Catatan |
|---|---|---|
| **Ready for commit (Phase 9.2)** | **YES** | `0` secret ditemukan, `0` `console.log` sisa, `0` perubahan `package.json`/lockfile, `0` file temp/`.xlsx`/`.zip` nyasar. |
| **Ready for deployment with delivery disabled (Phase 9.5)** | **YES (setelah Phase 9.3)** | Keempat feature flag `false`, cleanup disabled/dry-run, build `43/43` (`0` warning), seluruh endpoint fail-closed. |
| **Ready for live provider verification (Phase 9.4)** | **PENDING Phase 9.3** | Menunggu migrasi Supabase terverifikasi & kredensial/env var Vercel dikonfigurasi. |
| **Ready for actual delivery (Phase 9.7)** | **NO (Belum Diuji Live)** | Wajib melewati Phase 9.3 → 9.4 → 9.5 → 9.6 (*controlled live test*) terlebih dahulu. |

**Klasifikasi Temuan:** **0 P0 · 0 P1 · 3 P2 · 2 P3** *(termasuk 1 hardening fix CSRF minimal yang langsung diterapkan pada Phase 9.1)*.

---

## 2. Working Tree & Change Inventory (Read-Only)

- **Branch / HEAD:** `main` @ `0d2e98b` (sebelumnya `cb75cd7`, `98a1e00`).
- **Status Working Tree:** `71` entri (`43` modified tracked, `28` untracked files/dirs, **`0` deleted files**).
- **Diff Stat (Tracked):** `43 files changed, 4772 insertions(+), 677 deletions(-)`.
- **Dependency Changes:** **Tidak ada** (`package.json`, `package-lock.json`, `.node-version`, `next.config.ts` tidak berubah).
- **Stray / Temporary Files:** Tidak ada `.local/`, `*.xlsx`, maupun `*.zip` di root workspace.
- **Unrelated Files:** **Tidak ada** (`ALL_FILES_IN_SCOPE` — seluruh perubahan berada di `webpushr`, `push-notifications`, `reporting-tools`, `supabase/migrations/20261221*`, `docs/`, dan `.env.example`).
- **Pembagian Modul:**
  - *Database Migrations (untracked, 3 file baru):* `20261221000100`, `20261221000200`, `20261221000300`.
  - *Backend Services & API:* `status-client.ts`, `status-sync.ts`, `reporting.ts`, `reconciliation.ts`, cron `webpushr-status-sync`, API `stats`/`sync`/`reports`/`reconciliation`.
  - *UI & Exports:* `campaign-history.tsx`, `campaign-monitoring-drawer.tsx`, `automatic-report-table.tsx`, `reconciliation-dialog.tsx`, `report-view.tsx`, `performance-highlights.tsx`, `export-ranking-visuals.ts`, `report-export.ts`.
  - *Tests:* `report-export.test.ts`, `reporting.test.ts`, `reconciliation.test.ts`, `monitoring.test.ts`, `auto-sync.test.ts`, `phase7-integration.test.ts`, `status-sync*.test.ts`, `reports/**/route.test.ts`.
  - *Docs:* `CURRENT_STATE.md`, `CHANGELOG.md`, `TESTING.md`, `TECHNICAL_DEBT.md`, `DATABASE.md`, `API_REFERENCE.md`, `PERMISSIONS_MATRIX.md`, `BUSINESS_RULES.md`, `FEATURE_INVENTORY.md`, `WEBPUSHR_AUTOMATIC_REPORTING.md`, `WEBPUSHR_STATUS_SYNC.md`, `WEBPUSHR_DEPLOYMENT_CHECKLIST.md`, `CALCULATION_REFERENCE.md`.

---

## 3. Delivery Safety Verification

- **Feature Flags (semua default `false`, strict `=== "true"`):**
  - `WEBPUSHR_DELIVERY_ENABLED` (`scheduling-model.ts:95`)
  - `WEBPUSHR_BULK_DELIVERY_ENABLED` (`batch-model.ts:87-88` — wajib **keduanya** `true` bersama delivery flag)
  - `WEBPUSHR_STATUS_SYNC_ENABLED` (`status-sync-model.ts:18`)
  - `WEBPUSHR_AUTO_SYNC_ENABLED` (`status-sync-model.ts:24-28` — wajib **keduanya** `true` bersama status sync flag)
- **Strict Separation:** Endpoint Webpushr `/v1/notification/send/all` **hanya** direferensikan di `src/services/webpushr/client.ts:8`. Modul `status-client.ts` dan `status-sync.ts` hanya memanggil `GET .../status/id/{id}`.
- **No Immediate Delivery:** `buildWebpushrSendAllPayload()` (`scheduling.ts:294-325`) menolak `send_at` kosong/invalid sebelum request; past-date, approval `pending`/`rejected`, `modified_after_approval`, dan gambar belum terkonfirmasi tetap diblokir di evaluator, service, dan RPC DB `claim_webpushr_campaign_schedule()`.
- **Simulation & Demo Isolation:** Simulasi menggunakan mocked transport, tidak menyentuh draft/kredensial/DB produksi, dan demo preview dijaga `process.env.NODE_ENV !== "production"`.
- **Automatic Cleanup:** Default `cleanup_enabled = false` pada DB maupun `settings.ts:42`; cron `POST /api/cron/webpushr-asset-cleanup` menolak eksekusi terjadwal ketika `cleanupEnabled` `false`.

---

## 4. Auth, Authorization, Credentials & Hardening Fix

- **Zero `NEXT_PUBLIC_` Secret Leakage:** Pencarian regex di `src/` hanya menemukan `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, dan `NEXT_PUBLIC_APP_URL`.
- **Zero Secret Patterns in Diff:** Tidak ada kunci `sb_secret_`, `sk_`, `ghp_`, atau `AKIA` pada `git diff`.
- **AES-256-GCM + Key & AAD Separation:**
  - Webpushr: `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY[_V<N>]` (`src/services/webpushr/credentials.ts`)
  - Mailjet: `MAILJET_CREDENTIAL_ENCRYPTION_KEY[_V<N>]` (`src/services/mailjet/credentials.ts`)
  - Object Storage: `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY[_V<N>]` (`src/services/object-storage/credentials.ts`)
- **Minimal Hardening Fix (Applied):** Menambahkan CSRF `Origin` check (`origin && origin !== getAppOrigin(request)`) pada hosted `POST /api/workspace/webpushr/batches/simulate` (`src/app/api/workspace/webpushr/batches/simulate/route.ts`) agar konsisten dengan seluruh endpoint mutasi Webpushr lainnya.
- **Caching & RBAC:** Seluruh endpoint Webpushr/reporting mengembalikan `Cache-Control: private, no-store` (kecuali preview aset privat `max-age=300`), menerapkan `requireActiveUser()`/`canEditTimeline()`/`canConfigureIntegrations()`, serta bearer `timingSafeEqual` pada seluruh cron endpoint.

---

## 5. Supabase Migration Readiness (13 Migrasi Webpushr)

> **Penting:** Jangan mengasumsikan semua 13 migrasi belum diterapkan di Supabase live milik owner. Bandingkan dengan tabel `supabase_migrations.schema_migrations` di environment target sebelum menjalankan migrasi.

| # | File Migrasi | RLS | Akses Client | Trigger / RPC | Status Static |
|---|---|---|---|---|---|
| 1 | `20261220000100_webpushr_connection.sql` | Enabled | Revoked (`service_role` only) | `trg_*_updated_at` | OK |
| 2 | `20261220000200_webpushr_campaigns.sql` | Enabled | `SELECT` active only | `trg_*_updated_at` | OK |
| 3 | `20261220000300_webpushr_campaign_assets.sql` | Enabled | `SELECT` active only | `trg_*_updated_at` | OK |
| 4 | `20261220000400_webpushr_asset_cleanup.sql` | Enabled | Revoked (`service_role` only) | Cron template commented | OK |
| 5 | `20261220000500_webpushr_supabase_storage.sql` | Restrictive bucket policy | Server-only bucket | — | OK |
| 6 | `20261220000600_webpushr_campaign_scheduling.sql` | Enabled | Revoked (`service_role` only) | 2× `SECURITY DEFINER`, `search_path=''` | OK |
| 7 | `20261220000700_webpushr_campaign_imports.sql` | Enabled | Revoked (`service_role` only) | Unique idempotency index | OK |
| 8 | `20261220000800_object_storage_connections.sql` | Enabled | Revoked (`service_role` only) | FK `ON DELETE RESTRICT` | OK |
| 9 | `20261220000900_webpushr_approval_protection.sql` | — | Revoked (`service_role` only) | `SECURITY DEFINER`, `search_path=''` | OK |
| 10 | `20261220001000_webpushr_schedule_batches.sql` | Enabled | Revoked (`service_role` only) | 2× `SECURITY DEFINER`, `search_path=''` | OK |
| 11 | `20261221000100_webpushr_campaign_delivery_stats.sql` | Enabled | Revoked (`service_role` only) | `trg_*_updated_at` | OK |
| 12 | `20261221000200_webpushr_auto_sync_and_retention.sql` | Enabled | Revoked (`service_role` only) | `SECURITY DEFINER`, `search_path=''`, cron commented | OK |
| 13 | `20261221000300_webpushr_report_reconciliation.sql` | Enabled | Revoked (`service_role` only) | `trg_*_updated_at` | OK |

Seluruh fungsi `SECURITY DEFINER` pada migrasi Webpushr menetapkan `SET search_path = ''` dan me-revoke `EXECUTE` dari `PUBLIC`/`anon`/`authenticated`. Kedua template `cron.schedule()` tetap dalam komentar (non-aktif).

---

## 6. Storage & Resource Efficiency Estimate

**Asumsi eksplisit:** Gambar dioptimasi WebP `<= 500px` (~`30–100 KB/gambar`; batas keras upload `2 MB/gambar`); retensi `30 hari` pasca `delivered_at ?? first_observed_sent_at`; file ZIP asli **tidak pernah** diunggah; stats disimpan 1 baris snapshot terbaru per campaign.

| Beban Kerja | Storage Aktif / Bulan | Steady-State (Retensi 30h) | Hard Worst-Case (2 MB/img) | Estimasi DB / Bulan |
|---|---|---|---|---|
| **16 campaign / bulan** | ~`0.5–1.6 MB` | ~`1.0–3.2 MB` | `32 MB` | `< 50 KB` |
| **31 campaign / bulan** | ~`0.9–3.1 MB` | ~`1.8–6.2 MB` | `62 MB` | `< 100 KB` |

*Catatan:* Shared image antar-campaign terlindungi; missing retention anchor tetap terlindungi; penghapusan gambar tidak menghapus histori, statistik, maupun data approval.

---

## 7. Deployment Compatibility

- **Runtime:** `.node-version` = `24`, `package.json` `engines.node` = `>=22`.
- **Next.js Config:** `next.config.ts` (`reactStrictMode: true`, `poweredByHeader: false`) melakukan fail-fast check saat `PHASE_PRODUCTION_SERVER` (`NODE_ENV=production`, `NEXT_PUBLIC_APP_URL` HTTPS, kredensial Supabase).
- **Serverless Limits:** Seluruh endpoint berat menetapkan `maxDuration` (`30–60 s`) dengan eksekusi terbatasi (`maxItems = 20`, `timeBudgetMs = 20–25 s`). Tidak ada `vercel.json` di repository (konfigurasi dilakukan di Vercel dashboard / `pg_cron` Supabase).
- **Local vs Hosted:** Tidak ada ketergantungan `.local/` atau volume persisten pada mode hosted Webpushr (default bucket `webpushr-campaign-images`).

---

## 8. Prioritized Technical Debt

| Level | Item | Referensi | Dampak & Rekomendasi | Status |
|---|---|---|---|---|
| **P0** | *None* | — | Tidak ditemukan blocker produksi pada source code. | — |
| **P1** | *None* | — | Seluruh gate delivery/auth/CSRF terpenuhi *(CSRF `simulate/route.ts` ditutup di Phase 9.1)*. | **Resolved** |
| **P2** | `TD-23`: `public.set_updated_at()` belum `SET search_path = ''` / revoke `PUBLIC` | `202612070001_init_pm_cortex_schema.sql:29-37` | Fungsi berstatus `INVOKER` (bukan `SECURITY DEFINER`), risiko rendah. Disarankan migrasi *forward-only* minimal pada Phase 9.3. | Open (Deferred) |
| **P2** | `TD-34`: Kapasitas auto-sync harian `15–20` item/run (`23:00 WIB`) | `status-sync-model.ts` | Cukup untuk `1 campaign/hari`; naikkan ke 2×/hari bila volume `>= 2 campaign/hari`. | Open (Tracked) |
| **P2** | `POST /api/workspace/migrate` berbasis filesystem lokal | `src/app/api/workspace/migrate/route.ts` | Temuan platform lama (non-Webpushr); gagal di serverless tanpa `WORKSPACE_DATA_DIR`. | Open (Tracked) |
| **P3** | `TD-29` / `TD-30` sisa token UI & orphan code | `TECHNICAL_DEBT.md` | Tidak memengaruhi keamanan maupun akurasi reporting (`formatCtr` sudah fixed di Phase 8.3). | Open (Optional) |
| **P3** | `TD-33` runtime DB verification `first_observed_sent_at` | `20261221000200` | Teruji offline (`phase7-integration.test.ts`); konfirmasi setelah migrasi Phase 9.3. | DB Unverified |

---

## 9. Remaining Live Verification & Rollback Plan

Lihat urutan lengkap setup & aktivasi di [WEBPUSHR_DEPLOYMENT_CHECKLIST.md](WEBPUSHR_DEPLOYMENT_CHECKLIST.md):
1. **Phase 9.2:** Git hygiene & commit terstruktur.
2. **Phase 9.3:** Backup DB, rekonsiliasi riwayat migrasi live vs 13 migrasi Webpushr, set env vars & Vault secrets.
3. **Phase 9.4:** Uji koneksi read-only Webpushr & Altare U3 / Supabase Storage.
4. **Phase 9.5:** Deploy ke produksi dengan **seluruh 4 flag `false`** & cleanup disabled.
5. **Phase 9.6:** Controlled live test (1 campaign uji coba terjadwal, sync status, verifikasi metrics & reporting).
6. **Phase 9.7:** Aktivasi bertahap (`status-sync` → `auto-sync` → `delivery` → `cleanup`).

**Rollback:** Seluruh migrasi bersifat *additive*. Kembalikan keempat feature flag ke `false` dan nonaktifkan job `pg_cron` untuk menghentikan seluruh proses otomatis tanpa kehilangan data.
