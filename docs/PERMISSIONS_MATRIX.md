# Permissions Matrix — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

FynFlow memiliki tiga peran otoritatif di `public.app_role` (`public.user_profiles.role`). Kolom **UI**, **Server**, dan **Database (RLS/ACL)** dipisahkan untuk mempermudah audit *defense-in-depth*.

*(Catatan: Pada mode lokal dev tanpa Supabase yang lolos `allowsLocalMailjet()`, role efektif di UI dan endpoint lokal adalah `administrator`.)*

---

## 1. Status Akun (`public.account_status`)

- `active`: Akses penuh sesuai role.
- `invited`: `src/proxy.ts` mengizinkan lewat agar `readUserContext()` (`src/lib/supabase/server.ts`) mempromosikan menjadi `active` secara otomatis saat login pertama (memerlukan `SUPABASE_SECRET_KEY`). Di DB, `is_active_user()` mengizinkan `invited` membaca tabel inti, sedangkan `current_app_role()` (dan `push_notification_reports_read`) hanya mengizinkan `active`.
- `deactivated`: Ditolak di `src/proxy.ts` (auto `signOut()` + redirect `/login?error=deactivated`), ditolak di `requireActiveUser()` (`403`), dan di-ban di Supabase Auth (`876000h`).

---

## 2. Matriks Izin Berdasarkan Fitur & Tindakan

**Legenda:** `Allow` = Diizinkan · `Deny` = Ditolak · `Partial` = Sebagian / kondisional · `N/A` = Tidak relevan / server-only

| Fitur / Tindakan | Layer | `administrator` | `project_manager` | `management_viewer` | Sumber Enforcement |
|---|---|---|---|---|---|
| **Melihat Dashboard (`/overview`), Timeline, Workload, Push & Email Report** | UI | Allow | Allow | Allow | `AppShell` |
| | Server | Allow | Allow | Allow | `requireActiveUser()` |
| | DB | Allow (16 core + push) | Allow (16 core + push) | Allow (16 core + push) | RLS `is_active_user()` / `current_app_role()`; Mailjet & Klaarin via `service_role` |
| **Edit Timeline rows/entries, notes, manual overrides** | UI | Allow | Allow | Deny | `canEditTimeline()` |
| | Server | Allow | Allow | Deny (`403`) | `PUT /api/workspace/dataset` |
| | DB | Allow | Allow | Deny | RLS `can_edit_reporting()` + RPC `save_workspace_edits()` (`protect_excel_source` tetap berlaku) |
| **Hapus hierarki Master Timeline** | UI | Allow | Allow | Deny | `canEditTimeline()` |
| | Server | Allow | Allow | Deny (`403`) | `DELETE /api/workspace/activities` |
| | DB | Allow (via RPC) | Allow (via RPC) | Deny | Direct `DELETE` di-revoke; RPC `delete_timeline_hierarchy` via `service_role` |
| **Ekspor Excel, PNG, ZIP, PPTX** | UI | Allow | Allow | Allow | `canExportExcel()` (selalu `true`) |
| | Server | N/A (client-side) | N/A (client-side) | N/A (client-side) | Browser export |
| | DB | N/A | N/A | N/A | — |
| **Impor Excel (`POST/PUT /api/workspace/excel-import`)** | UI | Allow | Deny | Deny | Cek role di `master-timeline-view` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `requireActiveUser(["administrator"])` |
| | DB | Allow (via RPC) | Deny | Deny | RPC `apply_timeline_import*` hanya `service_role` + cek admin untuk master data |
| **Unduh Pre-Import Snapshot (`GET /api/workspace/backup?operation=`)** | UI | Allow | Deny | Deny | Post-import dialog |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `requireActiveUser(["administrator"])` |
| | DB/Storage | Server-only | Deny | Deny | Restrictive RLS pada `workspace-snapshots` |
| **Edit & Simpan Push Notification Report** | UI | Allow | Allow | Deny (read-only) | `canEditTimeline()` |
| | Server | Allow | Allow | Deny (`403`) | `PUT /api/workspace/push-notification-report` |
| | DB | Allow | Allow | Deny | RLS `can_edit_reporting()` + `UPDATE (rows, revision)` |
| **Trigger Sinkronisasi Manual Mailjet (`POST action:"sync"`)** | UI | Allow | Allow | Deny | `canTriggerSync()` |
| | Server | Allow | Allow | Deny (`403`) | `canTriggerSync(role)` di `/api/workspace/mailjet` |
| | DB | Server-only | Server-only | Server-only | `service_role` via RPC `commit_mailjet_campaign_sync` |
| **Ubah Kredensial Mailjet (`test`, `save`, `disconnect`)** | UI | Allow | Deny *(bug copy UI: menyebut PM)* | Deny | `canConfigureIntegrations()` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `canConfigureIntegrations(role)` |
| | DB | Server-only | Server-only | Server-only | `mailjet_connection` (revoked `anon`/`authenticated`) |
| **Lihat Ringkasan Project Mapping Klaarin (`GET /api/workspace/klaarin/projects`)** | UI | Allow (penuh) | Partial (ringkasan) | Partial (ringkasan) | `integration-center.tsx` |
| | Server | Allow (penuh) | Partial (`items: []`, `history: []`) | Partial (`items: []`, `history: []`) | `projects/route.ts` |
| | DB | Server-only | Server-only | Server-only | `service_role` |
| **Konfigurasi, OAuth, Sync Klaarin (`GET/POST /api/workspace/klaarin*`)** | UI | Allow | Deny | Deny | `integration-center.tsx` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `requireActiveUser(["administrator"])` + Origin check |
| | DB | Server-only | Server-only | Server-only | 14 tabel `klaarin_*` (revoked `anon`/`authenticated`) |
| **Lihat Status & Metadata Website Webpushr (`GET /api/workspace/webpushr`)** | UI | Allow | Allow | Allow | `integration-center.tsx`, `webpushr-integration.tsx` |
| | Server | Allow | Allow | Allow | `requireActiveUser()` (tanpa credentials/keys) |
| | DB | Server-only | Server-only | Server-only | `webpushr_connection` (revoked `anon`/`authenticated`) |
| **Konfigurasi, Test, Replace Credentials, Update Preferences, Disconnect Webpushr (`POST /api/workspace/webpushr`)** | UI | Allow | Deny | Deny | `canConfigureIntegrations()` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `canConfigureIntegrations(role)` + Origin check |
| | DB | Server-only | Server-only | Server-only | `webpushr_connection` (`service_role` only) |
| **Trigger Cron Klaarin (`POST /api/cron/klaarin-daily-sync`)** | Server | Bearer `KLAARIN_CRON_SECRET` (`timingSafeEqual`) | Deny | Deny | Tidak memakai sesi user |
| **Akses `/users` & Admin User API (`/api/admin/users/**`)** | UI | Allow | Deny (nav tersembunyi + redirect) | Deny (nav tersembunyi + redirect) | `app-shell.tsx`, `proxy.ts`, `users/page.tsx` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `requireActiveUser(["administrator"])` |
| | DB | Server-only (`user_profiles` select own/admin) | Deny | Deny | Direct INSERT/UPDATE/DELETE pada `user_profiles` di-revoke dari client (M14) |
| **Ubah Master Data (Projects, Statuses, Capacity, Holidays, Settings)** | UI | Allow | Deny | Deny | `canEditMasterData()` |
| | Server | Allow | Deny (`403` jika ubah master) | Deny (`403`) | `workspace-service.ts` role filter |
| | DB | Allow (`INSERT`/`UPDATE`, no `DELETE`) | Deny | Deny | RLS `is_admin()` (M14 revoke `DELETE`) |
| **Ubah Appearance (Theme, Sidebar/Table Density)** | UI | Allow | Allow | Allow | `localStorage["pm-cortex-ui-prefs-v1"]` |
| **Export Backup JSON (`GET /api/workspace/backup`)** | UI | Allow | Deny | Deny | `settings-view.tsx` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `requireActiveUser(["administrator"])` |
| **Migrasi Lokal → Supabase (`POST /api/workspace/migrate`)** | UI | Allow | Deny | Deny | `settings-view.tsx` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `requireActiveUser(["administrator"])` |
| | DB | Server-only | Deny | Deny | RPC `migrate_workspace_snapshot` (`service_role`) |

---

## 3. Catatan Inkonsistensi Izin (Ditemukan Saat Audit)

- `src/features/mailjet/integration-card.tsx:326` menampilkan pesan *"Only administrators and project managers can update Mailjet credentials."* — **salah**, karena server dan `canConfigureIntegrations()` hanya mengizinkan **Administrator**.
- `PATCH /api/admin/users/[userId]` membandingkan `userId === auth.user.id` secara case-sensitive tanpa validasi UUID (bypass *self-check* dengan huruf besar, meskipun *last-admin* tetap dijaga trigger DB M15).
- `app_security.is_active_user()` mengizinkan status `'invited'`, sedangkan `current_app_role()` mensyaratkan `'active'`.
