# Changelog — FynFlow

Ringkasan perubahan berdasarkan riwayat Git (`main` hingga `f4605e5`, diverifikasi `2026-12-20`).

---

## [Webpushr Integration Center — Phase 1] — 2026-12-20 *(Implementation Complete — Pending Runtime Verification)*
- Menambahkan provider ketiga **Webpushr** (*Push Notification*) pada Integration Center (`/integration#webpushr`) tanpa mengubah perilaku Klaarin maupun Mailjet.
- Mengimplementasikan klien resmi `POST https://api.webpushr.com/v1/authentication` (`src/services/webpushr/client.ts`) dengan rate-limit guard 1 req/detik, timeout 10s, dan safe error mapping (tanpa memanggil endpoint pengiriman).
- Menambahkan enkripsi kredensial AES-256-GCM berversi khusus Webpushr (`WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY*`, tanpa fallback ke Mailjet), store lokal terenkripsi kompatibel Windows 11, migrasi `supabase/migrations/20261220000100_webpushr_connection.sql`, API `GET/POST /api/workspace/webpushr`, serta UI konfigurasi website, kredensial masked, dan default delivery settings (`Asia/Jakarta`, `11:00`, `All Subscribers`).
- Menambahkan regression test pada `src/services/webpushr/webpushr.test.ts` dan `src/app/api/workspace/webpushr/route.test.ts`, serta memperbarui `src/features/integration/integration-center.test.tsx`. *(Runtime test belum dieksekusi karena `node_modules/` tidak tersedia.)*

## [Phase 0.2 — TD-04, TD-05 & TD-09] — 2026-12-20 *(Implementation Fixed — Runtime Unverified)*
- **TD-04:** Menangani `{ error }` secara eksplisit pada seluruh 4 pemanggilan `admin.auth.admin.updateUserById()` di `src/app/api/admin/users/route.ts` dan `[userId]/route.ts` tanpa mengekspos raw provider error, mempertahankan proteksi akses nonaktif, dan mencatat hasil parsial pada `audit_logs`.
- **TD-05:** Mengganti `DEFAULT_ACTOR = "Morgan Lee (PM)"` pada `src/services/mock/mock-reporting-repository.ts` menjadi `"Local Workspace"`. Fixture demo di `src/data/mock-dataset.ts` tidak diubah.
- **TD-09:** Menambahkan `.eq("workspace_id", workspaceId)` pada query `mappedCountRes` (`klaarin_task_project_links`) di `readKlaarinAutomationOverview()` serta regression assertion pada `src/app/api/workspace/klaarin/schedule/route.test.ts`.

## [TD-01 & TD-02 Fix] — 2026-12-20 *(Implementation Fixed — Runtime Unverified)*
- **TD-01:** `syncTaskProject()` (`src/services/klaarin/task-directory.ts`) kini mengembalikan `Promise<TaskRun>` otoritatif tanpa mengubah perilaku callback `onProgress` / streaming NDJSON maupun perlindungan lost-RPC-response. `runScheduledKlaarinSync()` (`src/services/klaarin/scheduled-sync.ts`) memvalidasi `run.status === "succeeded"` dan melempar `KlaarinFailure(run.error ?? "task_storage")` agar error transien di-retry secara selektif dan project gagal tidak dihitung sebagai sukses.
- **TD-02:** Memperbaiki referensi tabel `klaarin_projects_directory` → `klaarin_project_directory` di `readKlaarinAutomationOverview()` (`src/services/klaarin/scheduled-sync.ts`).
- Menambahkan/memperbarui regression test pada `src/services/klaarin/task-directory.test.ts`, `src/app/api/cron/klaarin-daily-sync/route.test.ts`, dan `src/app/api/workspace/klaarin/schedule/route.test.ts`. *(Runtime test belum dijalankan karena `node_modules/` tidak tersedia.)*

## [Phase 0 Audit & Documentation] — 2026-12-20
- Menyusun fondasi dokumentasi lengkap (`docs/INDEX.md`, `CURRENT_STATE.md`, `PROJECT_CONTEXT.md`, `CODEBASE_MAP.md`, `FEATURE_INVENTORY.md`, `API_REFERENCE.md`, `BUSINESS_RULES.md`, `PERMISSIONS_MATRIX.md`, `DATA_FLOW.md`, `TESTING.md`, `DEVELOPMENT_GUIDE.md`, `DECISIONS.md`, `TECHNICAL_DEBT.md`, `BASELINE_AUDIT.md`, `DEVELOPMENT_ROADMAP.md`, 12 doc `docs/features/`, 3 doc `docs/integrations/`, 7 doc `docs/reference/`, dan proposal `docs/proposals/WEBPUSHR_INTEGRATION.md`).
- Merekonsiliasi dokumentasi lama (`AGENTS.md`, `README.md`, `DATABASE.md`, `ARCHITECTURE.md`, `DESIGN_SYSTEM.md`, `SECURITY.md`, `ENVIRONMENT_VARIABLES.md`, dll.) terhadap implementasi aktual.
- Tidak ada perubahan pada source code aplikasi, schema DB, dependency, atau konfigurasi environment.

## Riwayat Pengembangan Terbaru (dari Git Log)
- `f4605e5` *(2026-12-11)* — Menyelaraskan warna semantik visual FynFlow terinspirasi Master Timeline pada dashboard, workload, user management, dan integration center.
- `e117abc` *(2026-12-11)* — Menyempurnakan aksi pemetaan proyek Klaarin, layout dialog, dan helper klasifikasi status mapping.
- `79e2012` *(2026-12-11)* — Mendesain ulang hierarki dan presentasi visual Management Overview Dashboard.
- `638a78f` *(2026-12-11)* — Memperkenalkan View vs Edit mode sel Master Timeline dan menyempurnakan dialog komentar rich-text.
- `0c3381a` *(2026-12-11)* — Menambahkan `CompactCellPopover`, pewarnaan sel independen (`manual_overrides.cell_color`, migrasi M22), dan pembaruan toolbar timeline.
- `009c0f6` — Merampingkan Integration Center dan memperbaiki status kesiapan sinkronisasi.
- `5b3d17e` — Mengoptimalkan loading workspace, data fetching, dan performa rendering timeline.
- `d0fa0e3` — Memperbaiki error integrasi produksi pada management dashboard dan Klaarin workload.
- `db9a65f` — Menyelesaikan direktori proyek Klaarin dan pemetaan proyek terpadu (migrasi M21).
- `d9cb92d` — Mengimplementasikan Management Overview & Project Health Dashboard.
- `894301e` — Mengimplementasikan automatic daily Klaarin sync (`pg_cron` + `pg_net`, migrasi M20) dan monitoring job.
- `92d3c8a` — Mengimplementasikan Team Workload & utilization dashboard bertenaga Klaarin.
- `bc7de32` — Mengintegrasikan direktori tim Klaarin dan data workload aktual (migrasi M19).
- `dac94b8` — Memperbaiki discovery proyek live Klaarin MCP dan status koneksi.
- `fe67bb8` — Mengimplementasikan sinkronisasi read-only tugas Klaarin (migrasi M18).
- `96d3ea0` — Membangun koneksi aman read-only Klaarin MCP OAuth 2.1 + PKCE (migrasi M17).
- `22da87d` & `7ef16b2` — Mendukung penyimpanan snapshot impor Excel di bucket privat Supabase Storage (`workspace-snapshots`, migrasi M16).
- `880e870` & `32457e5` — Memperbaiki scrollbar timeline & warna latar sel terisi.
- `4190d51` — Mencocokkan activity group Excel berdasarkan proyek.
- `d8b1c02` — Membangun design system FynFlow (Atlassian-inspired).
- `4b9d33c` — Mengoptimalkan hidrasi workspace dengan progress loading.
- `43091c6` — Menambahkan penghapusan pengguna permanen yang aman + proteksi last active administrator (migrasi M15).
- `18d1d61` & `062f30a` — Memperbaiki permission database produksi & grant migrasi workspace (migrasi M13–M14).
- `49cb8da` & `5c19fef` — Mempersiapkan deployment self-hosted Altare.gg dan mengeraskan penyimpanan persisten + `restore-workspace.mjs`.
