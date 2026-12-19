# Baseline Audit & Documentation Reconciliation — FynFlow

> **Tanggal Audit:** 2026-12-20 · **Branch:** `main` · **Commit:** `f4605e5` · **Mode:** Audit & Dokumentasi Saja (Read-Only terhadap source code, schema, dependency, dan env)

Dokumen ini menjadi catatan checkpoint progres, metrik cakupan audit aktual, serta tabel rekonsiliasi seluruh ketidaksesuaian (*discrepancy*) antara dokumentasi lama dan implementasi aktual.

---

## 1. Checkpoint & Cakupan Verifikasi

| Kategori | Ditemukan | Diverifikasi | Persentase | Catatan |
|---|---|---|---|---|
| Page routes (`page.tsx`) | 15 | 15 | 100% | Termasuk `/reports` (redirect), `/tools/email-campaign-report` (redirect), `/design-system` (dev-only) |
| Route handlers (`route.ts`) | 21 | 21 | 100% | 19 `/api/*` + 2 `/auth/*` |
| SQL migrations (`supabase/migrations/*.sql`) | 22 | 22 | 100% | Dibaca penuh secara kronologis (`202612070001` s.d. `20261211023000`) |
| Tabel database (rekonstruksi SQL) | 37 | 37 | 100% | 36 `public` + 1 `app_security` |
| Fungsi / RPC PostgreSQL | 24 | 24 | 100% | 19 `public` + 5 `app_security` |
| Trigger database | 14 | 14 | 100% | Diverifikasi dari DDL |
| Integration providers | 2 aktif (+1 planned) | 2 (+1) | 100% | Klaarin MCP, Mailjet REST v3; proposal Webpushr |
| Role pengguna (`app_role`) | 3 | 3 | 100% | `administrator`, `project_manager`, `management_viewer` |
| Dokumentasi lama (`docs/*.md`) | 14 | 14 | 100% | Seluruhnya dibaca & direkonsiliasi |
| Automated test files (`*.test.{ts,tsx}`) | 42 | 42 (dipetakan) | 100% | Dieksekusi: **0/42** (`node_modules/` tidak tersedia) |
| Live production state (Supabase / Altare / Vercel / Vault / Mailjet / Klaarin) | — | 0 | **Unverified** | Di luar batas audit lokal read-only |

---

## 2. Tabel Rekonsiliasi Dokumentasi Lama vs Implementasi Aktual

| Document | Previous Information | Actual Implementation | Evidence | Resolution |
|---|---|---|---|---|
| `AGENTS.md` | Menyebut proyek **PM Cortex**, palet `#18181B` / `#FAFAFA` / `#16A34A`, Supabase & Klaarin sebagai "Phase 02+ future boundary" | Brand **FynFlow** (`#EF4444` / `#DC2626` / `#FFFFFF`), Supabase Auth+DB+RLS+Storage sudah aktif, Klaarin MCP live sudah ada di hosted mode | `src/app/design-tokens.css`, `src/services/klaarin/`, `supabase/migrations/` | `AGENTS.md` diperbarui penuh dengan tetap mempertahankan Zero-AI Mandate & blok Next.js |
| `README.md` | Klaarin disebut "Mock Mode saat ini / Planned Edge Functions" | Hosted mode memakai live **Klaarin MCP (OAuth 2.1 + PKCE)** dan `pg_cron` (`0 2 * * *` UTC); mock UI hanya saat `!supabaseConfigured` | `src/services/klaarin/`, M17–M21 SQL | `README.md` diperbarui & diarahkan ke `docs/INDEX.md` |
| `docs/DATABASE.md` | Judul "12 Migrasi", daftar 14 migrasi; salah nama kolom (`alias_key`, `status`, `override_count`, `key_version`, `bigint`); status seed `Review`/`Done` | **22 migrasi**, 36 tabel `public` + 1 `app_security`; kolom aktual `key`, `status_id`/`historical_status`, `overridden_count`, tidak ada `key_version`, `integer`; status seed `Staging`/`Live` | `supabase/migrations/202612070001` s.d. `20261211023000` | `docs/DATABASE.md` ditulis ulang berdasarkan rekonstruksi kronologis 22 migrasi |
| `docs/SUPABASE_SETUP.md` | Judul "12 Migrasi", daftar 16; klaim `mailjet_*` terbaca RLS client; klaim `projects`/`timeline`/dll. read-write PM; klaim `is_active_user()` hanya `'active'`; daily sync via Edge Functions | **22 migrasi**; seluruh `mailjet_*` & `klaarin_*` server-only (revoked); `projects` admin-only & 5 tabel lain SELECT-only; `is_active_user()` mengizinkan `'invited'`; daily sync via `pg_cron` + `pg_net` ke route Next.js | M2, M9, M14, M17–M21 SQL | Ditambahkan catatan rekonsiliasi & dirujuk ke `docs/DATABASE.md` serta `docs/PERMISSIONS_MATRIX.md` |
| `supabase/migrations/README.md` | Hanya mencatat 11 migrasi (berhenti di `20261208134631`) | Terdapat 22 migrasi hingga `20261211023000` | `supabase/migrations/` | Dicatat sebagai referensi historis; `docs/DATABASE.md` menjadi sumber utama |
| `supabase/functions/README.md` | Menjelaskan rencana Edge Functions `klaarin-daily-sync` / `klaarin-sync-project` | Belum ada file Edge Function; jadwal aktual memanggil `/api/cron/klaarin-daily-sync` via `pg_cron` + `pg_net` | M20 SQL, `src/app/api/cron/klaarin-daily-sync/route.ts` | Dicatat di `docs/integrations/KLAARIN.md` dan `docs/DECISIONS.md` (ADR-007) |
| `docs/KLAARIN_INTEGRATION.md` | Menyatakan OAuth `authorization_code` saja tanpa refresh token; rule engine & unmapped queue digambarkan sebagai fitur inti; menyebut `get_workload_report`/`get_time_report` dipakai; approve via tab Tasks | OAuth mendukung `refresh_token` + rotasi proaktif; rule engine & unmapped queue **hanya ada di Mock Mode lokal**; `mcp.ts` tidak memanggil `get_workload_report`/`get_time_report`; mapping dipusatkan di tab Projects | `src/services/klaarin/oauth.ts`, `mcp.ts`, `project-directory.ts`, `integration-view.tsx` | Sumber utama terbaru dipindahkan ke `docs/integrations/KLAARIN.md` |
| `docs/MAILJET_INTEGRATION.md` | Menyebut endpoint `campaign` dan `campaignstatistics` untuk daftar & metrik | Klien aktual memanggil `campaignoverview` dan `statcounters` (`campaign`/`campaigndraft` hanya untuk kreatif) | `src/services/mailjet/client.ts` | Sumber utama terbaru dipindahkan ke `docs/integrations/MAILJET.md` |
| `docs/DESIGN_SYSTEM.md` | Mencatat 6 palet semantik; Light `--muted-foreground` = `#71717A` | **7** palet semantik (termasuk `teal`); Light `--muted-foreground` = `#65656F` (`--palette-n-450`) | `src/app/design-tokens.css` | `docs/DESIGN_SYSTEM.md` diperbarui sesuai token aktual |
| `docs/SECURITY.md` | Menyatakan semua mutasi memvalidasi `Content-Type: application/json` (`415`) & `Cache-Control: no-store` | `/api/admin/users/*`, `PUT /api/workspace/dataset`, dan `PUT /api/workspace/push-notification-report` belum menerapkan `415` / `no-store` secara seragam | File route masing-masing | `docs/SECURITY.md` diperbarui dengan temuan aktual |
| `docs/ENVIRONMENT_VARIABLES.md` | Tidak mencantumkan `KLAARIN_CRON_SECRET`; mencantumkan `KLAARIN_API_BASE_URL`/`KLAARIN_API_TOKEN`/`KLAARIN_SYNC_WEBHOOK_SECRET` sebagai planned | `.env.example` & kode aktual memakai `KLAARIN_CRON_SECRET`; ketiga variabel REST legacy belum dipakai di `src/` | `.env.example`, `src/app/api/cron/klaarin-daily-sync/route.ts` | `docs/ENVIRONMENT_VARIABLES.md` diperbarui |
| `docs/ARCHITECTURE.md` | Mencantumkan Klaarin masih Mock Mode; tidak mencantumkan rute `/api/overview/dashboard`, `/api/workload/dashboard`, `/api/workspace/klaarin/*`, `/api/cron/klaarin-daily-sync`, `/api/health` | Seluruh endpoint tersebut sudah ada dan aktif | `src/app/api/` | `docs/ARCHITECTURE.md` diperbarui |
| `docs/TROUBLESHOOTING.md` | Menyebut "12 migrasi", "Node v20 LTS", dan Klaarin hanya Mock Mode | 22 migrasi, `engines.node >= 22` (`.node-version = 24`), Klaarin live MCP di hosted | `package.json`, `.node-version`, `supabase/migrations/` | Catatan rekonsiliasi ditambahkan |
| `docs/GETTING_STARTED.md` | Contoh `.env.local` mencantumkan `NEXT_PUBLIC_APP_NAME` & `NEXT_PUBLIC_APP_TIMEZONE` | Kedua variabel tersebut tidak lagi dibaca aplikasi | `src/` | Dicatat pada `docs/ENVIRONMENT_VARIABLES.md` |
| `docs/ALTARE_DEPLOYMENT.md` | Menyatakan Klaarin masih simulasi & `KLAARIN_*` dicadangkan | Klaarin MCP live sudah terimplementasi pada hosted mode | `src/services/klaarin/` | Dicatat di `docs/BASELINE_AUDIT.md` & `docs/CURRENT_STATE.md` |

---

## 3. Baseline Validation Summary

- **Environment:** Windows, Node.js `v26.13.1` (`.node-version` = `24`), `npm.cmd 11.20.0` (`npm.ps1` diblokir ExecutionPolicy).
- **Status Checkout:** Clean checkout tanpa `node_modules/` dan tanpa `.env.local`.
- **Hasil:** `git diff --check` lulus (`exit 0`). `lint`, `typecheck`, `test`, dan `build` berstatus **Blocked** karena `node_modules/` tidak terinstal (tidak diinstal untuk mematuhi larangan perubahan dependency/workspace di Phase 0).
- **Integritas Working Tree:** Tidak ada file `src/`, `supabase/`, `package.json`, `package-lock.json`, atau env yang dimodifikasi.
