# Current State — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch: `main` · Commit: `f4605e5` · Working tree awal: bersih

Dokumen ini adalah ringkasan cepat kondisi repository saat ini. Bedakan antara **status implementasi di source code** dan **status deployment production live** (yang **tidak dapat diverifikasi** hanya dari repository lokal).

---

## 1. Snapshot Inventaris Repository

| Metrik | Jumlah Aktual |
|---|---|
| Total file dalam `src/` | **239** |
| Page routes (`page.tsx`) | **15** (11 dalam `(dashboard)/`, 3 auth, 1 root redirect, 1 `/design-system` dev-only) |
| Route handlers (`route.ts`) | **22** (20 `/api/*` + 2 `/auth/*`) |
| SQL Migrations (`supabase/migrations/`) | **23** (`202612070001` s.d. `20261220000100`) |
| Tabel Database (dari SQL migrations) | **37** di `public` + **1** di `app_security` (**38 total**) |
| Fungsi / RPC PostgreSQL | **24** (19 `public`, 5 `app_security`) |
| Trigger Database | **15** |
| Supabase Storage Bucket | **1** (`workspace-snapshots`, privat) |
| File Automated Test (`*.test.{ts,tsx}`) | **45** *(+`task-directory.test.ts`, `webpushr.test.ts`, `webpushr/route.test.ts`)* |
| Integrasi Aktif di Source Code | **3** (Klaarin MCP read-only, Mailjet REST API v3, Webpushr REST API v1 — *connection foundation*) |
| Integrasi Rencana (Lanjutan) | **Webpushr Campaign Scheduler** (Phase 2+) |

---

## 2. Status Implementasi Fitur

- **Implemented (Source Code):**
  - Authentication & Authorization (Supabase Auth SSR, OAuth/OTP callback, auto-aktivasi `invited`, `src/proxy.ts`, 3-role RBAC + RLS).
  - Application Shell (collapsible sidebar, topbar, Light/Dark/System theme, Lenis smooth scroll, global store + React Query).
  - Overview Dashboard (`/overview` — tab *Operations* live Klaarin + tab *Executive Summary* baseline).
  - Master Timeline (`/timeline` — W1–W4 WIB, hierarki 3 tingkat, View/Edit mode, TipTap notes, warna sel, manual override terlindungi, reorder, bulk deletion hierarkis).
  - Team Workload (`/workload` — tab *Klaarin Operational Workload* + tab *Historical Manual Baseline*).
  - Push Notification Report (`/tools/push-notification-report` — CRUD, paste TSV, auto-derivasi, ranking Top/Bottom 3, PNG export, optimistic revision).
  - Email Marketing Report (`/tools/email-marketing-report` — sinkronisasi SSE Mailjet, 10 metrik, sanitasi HTML `parse5`, proxy SSRF `*.mjt.lu`, crop CTA, ekspor PNG/ZIP/PPTX native table).
  - Integration Center (`/integration` — Klaarin hosted 5 tab MCP, Mailjet 2 bagian, Webpushr REST API v1 foundation; fallback mock Klaarin di mode lokal).
  - User Management (`/users` — list, invite, edit role/name, activate/deactivate, resend invite, reset password, permanent delete, proteksi last-admin).
  - Settings (`/settings` — 7 tab lengkap termasuk backup JSON & migrasi lokal→Supabase).
  - Excel Processing (OOXML parser aman `JSZip` + `saxes`, VML/threaded comments, merge/replace transaksional, export executive/template/workload).
- **Partially Implemented / Ada Celah:**
  - Klaarin Rule Engine (`tag`/`category`/`timeline_id`) dan antrean *Unmapped Tasks* **hanya** ada di Mock Mode lokal (`integration-view.tsx`), belum di mode hosted Supabase.
  - `POST /api/workspace/migrate` masih menulis snapshot ke filesystem lokal (`dataDirectory()/backups/`), sehingga gagal di lingkungan serverless tanpa `WORKSPACE_DATA_DIR`.
  - Stream progres SSE Mailjet bersifat per-proses (multi-instance Vercel fallback ke `sync_progress` DB).
  - `read_klaarin_cron_status()` membaca `net._http_response` secara global tanpa filter job.
- **Unverified (Live Production):**
  - Status deployment live (Altare.gg / Vercel), migrasi yang benar-benar sudah diterapkan di Supabase live, isi Vault secrets (`klaarin_daily_sync_url`, `klaarin_daily_sync_secret`), status eksekusi aktual `pg_cron`, dan ketersediaan kredensial live Mailjet/Klaarin **tidak dapat diverifikasi** dari Audit Phase 0 ini.

---

## 3. Hasil Validasi Baseline (2026-12-20)

| Pemeriksaan | Status | Catatan Aktual |
|---|---|---|
| `node -v` | OK | `v26.13.1` (note: `.node-version` = `24`, `package.json` `>=22`) |
| `npm.cmd -v` | OK | `11.20.0` (`npm.ps1` diblokir oleh PowerShell ExecutionPolicy) |
| `node_modules/` | **Tidak Ada** | Clean checkout belum menjalankan `npm install` (dilarang diubah di Phase 0) |
| `.env.local` | **Tidak Ada** | Tidak ada konfigurasi env lokal |
| `npm run lint` | **Blocked** | `'eslint' is not recognized` (`node_modules/` tidak tersedia) |
| `npm run typecheck` | **Blocked** | `'tsc' is not recognized` (`node_modules/` tidak tersedia) |
| `npm run test` | **Blocked** | `'vitest' is not recognized` (`node_modules/` tidak tersedia) |
| `npm run build` | **Not Run** | Tidak dijalankan karena `node_modules/` tidak tersedia |
| `git diff --check` | OK | Exit code `0` (clean working tree) |

---

## 4. Blocker & Temuan Kritis (Belum Diperbaiki di Phase 0)

Ringkasan lengkap ada di [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md):

1. **P0 — `TD-01` (`scheduled-sync.ts` / `task-directory.ts`) — *Implementation Fixed, Runtime Unverified*:** `syncTaskProject()` kini mengembalikan `Promise<TaskRun>` sehingga kegagalan task sync tidak lagi dihitung `succeeded` dan retry hanya dilakukan untuk error transien.
2. **P0 — `TD-02` (`scheduled-sync.ts`) — *Implementation Fixed, Runtime Unverified*:** Referensi tabel diperbaiki ke `klaarin_project_directory`.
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
