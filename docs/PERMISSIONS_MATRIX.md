# Permissions Matrix — FynFlow

**Phase 11.11** — Send Test dan Send Now hanya untuk Administrator / Project Manager aktif dalam mode hosted pada Staging atau Development. Viewer dan Production ditolak. Izin server dan situs wajib aktif. [Kontrol keamanan](SECURITY.md).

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
| **Webpushr Multi-Website Connections (`GET/POST /api/workspace/webpushr/connections`)** | UI | Allow (Phase 11.4) | Read-only (Phase 11.4) | Read-only (Phase 11.4) | Redacted summaries, `delivery_enabled` default `false` |
| | Server | Allow | `GET` only (`403` `POST`) | `GET` only (`403` `POST`) | `canConfigureIntegrations(role)` + Origin check + `revision` CAS + explicit `acknowledgeWebsiteIdentity` |
| | DB | Server-only | Server-only | Server-only | `webpushr_website_connections` & `webpushr_connection_policy` (`service_role` only) |
| **Object Storage Connections — Lihat Metadata Aman (`GET /api/workspace/object-storage`)** | UI | Allow | Allow (read-only) | Allow (read-only) | `integration-center.tsx`, `object-storage-workspace.tsx` |
| | Server | Allow | Allow (tanpa secret) | Allow (tanpa secret) | `requireActiveUser()` (redacted summary) |
| **Object Storage — Add, Edit, Test, Rotate, Disconnect, Delete (`POST /api/workspace/object-storage`)** | UI | Allow | Deny | Deny | `canConfigureIntegrations()` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `canConfigureIntegrations(role)` + Origin check + dependency guard |
| | DB | Server-only | Server-only | Server-only | `object_storage_connections` (`service_role` only) |
| **Lihat Push Notification Scheduler & History (`GET /api/workspace/webpushr/campaigns`)** | UI | Allow | Allow | Allow | `push-notification-workspace.tsx` |
| | Server | Allow | Allow | Allow | `requireActiveUser()` |
| | DB | Allow (SELECT) | Allow (SELECT) | Allow (SELECT) | RLS `webpushr_campaigns_active_select` |
| **Create, Edit, Duplicate, Delete, Bulk Delete, Attach Images & Bulk Edit Draft Campaign (`POST /api/workspace/webpushr/campaigns`)** | UI | Allow | Allow | Deny | `canEditTimeline()` |
| | Server | Allow | Allow | Deny (`403`) | `canEditTimeline(role)` + Origin check + draft-only guard |
| | DB | Server-only | Server-only | Deny | Direct client write/delete revoked; mutations via `service_role` |
| **Import Draft Campaigns dari Excel/TSV (`POST /api/workspace/webpushr/campaigns/import`)** | UI | Allow | Allow | Deny | `canEditTimeline()` (`Import Campaigns` di `campaign-scheduler.tsx`) |
| | Server | Allow | Allow | Deny (`403`) | `canEditTimeline(role)` + Origin check + draft-only & maks `200` baris/batch |
| | DB | Server-only | Server-only | Deny | `webpushr_campaign_import_batches` & insert `webpushr_campaigns` via `service_role` |
| **Lihat / Preview Gambar Campaign (`GET /api/workspace/webpushr/assets/[assetId]`)** | UI | Allow | Allow | Allow | `CampaignTable` / `CampaignEditor` |
| | Server | Allow | Allow | Allow | `resolveAssetAccess()` + local loopback guard |
| **Upload Gambar Draft WebP (`POST /api/workspace/webpushr/assets`)** | UI | Allow | Allow | Deny | `CampaignEditor` |
| | Server | Allow | Allow | Deny (`403`) | `canEditTimeline(role)` + Origin check + validasi WebP `<=2MB`/`<=500px` |
| **Image Storage Management, Retention, Cleanup & Check Storage (`GET/PUT/POST /api/workspace/webpushr/assets/management`, `DELETE .../assets/[assetId]`)** | UI | Allow | Deny (tab disembunyikan) | Deny (tab disembunyikan) | `canConfigureIntegrations()` di `webpushr-integration.tsx` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `canConfigureIntegrations(role)` + Origin check + eligibility guard |
| | DB | Server-only | Server-only | Server-only | `webpushr_asset_settings` & `webpushr_asset_cleanup_runs` (`service_role` only) |
| **Storage Provider Switching, Asset Migration, Rollback & Retained Source Cleanup (`GET/POST /api/workspace/webpushr/assets/migrations`)** | UI | Allow | Deny (tab disembunyikan) | Deny (tab disembunyikan) | `storage-provider-cards.tsx`, `provider-switch-dialog.tsx`, `migration-progress-dialog.tsx` |
| | Server | Allow | Deny (`403`) | Deny (`403`) | `canConfigureIntegrations(role)` + Origin check + CAS revision & SHA-256 verification |
| | DB | Server-only | Server-only | Server-only | `webpushr_storage_migrations` & `webpushr_storage_migration_items` (`service_role` only) |
| **Trigger Cron Cleanup Gambar Webpushr (`POST /api/cron/webpushr-asset-cleanup`)** | Server | Bearer `WEBPUSHR_CLEANUP_CRON_SECRET` (`timingSafeEqual`) | Deny | Deny | Tidak memakai sesi user; fail-closed bila secret kosong |
| **Review Modified Approved Content & Confirm Image (`confirm_review`, `confirm_image` pada `POST /api/workspace/webpushr/campaigns`)** | UI | Allow (kecuali `pending`/`rejected`) | Allow (kecuali `pending`/`rejected`) | Deny | `canEditTimeline()`; tidak mengubah `source_approval_status` |
| **Ubah `source_approval_status` Asli Melalui API Edit** | Server | Deny (semua role) | Deny (semua role) | Deny (semua role) | Immutable provenance; ditolak oleh Zod `.strict()` & diabaikan oleh patch DB |
| **Schedule Single Webpushr Campaign & Manual Reconciliation (`POST /api/workspace/webpushr/campaigns/[campaignId]/schedule`)** | UI | Allow (draft siap + checkbox konfirmasi) | Allow (draft siap + checkbox konfirmasi) | Deny | `canEditTimeline()` di `campaign-editor.tsx` |
| **Bulk Scheduling Queue (`POST /api/workspace/webpushr/batches/**`, `GET .../batches`, `GET .../batches/[batchId]`)** | UI/Server | Allow (`GET` & `POST`; wajib dual flag utk eksekusi live) | Allow (`GET` & `POST`; wajib dual flag utk eksekusi live) | `GET` Allow / `POST` Deny (`403`) | `canEditTimeline()` + Origin check + `WEBPUSHR_DELIVERY_ENABLED` & `WEBPUSHR_BULK_DELIVERY_ENABLED` (hosted only) |
| **Campaign Status Sync (`GET .../campaigns/stats`, `GET .../campaigns/[campaignId]/stats`, `POST .../sync`)** | UI/Server | `GET` Allow / `POST` Allow (`WEBPUSHR_STATUS_SYNC_ENABLED=true`) | `GET` Allow / `POST` Allow (`WEBPUSHR_STATUS_SYNC_ENABLED=true`) | `GET` Allow / `POST` Deny (`403`) | `canEditTimeline()` + Origin check + `service_role` DB table `webpushr_campaign_delivery_stats` |
| **Automatic Performance Report & Reconciliation (`GET .../reports`, `GET/POST/DELETE .../reports/reconciliation`)** | UI/Server | `GET` Allow / `POST`/`DELETE` Allow | `GET` Allow / `POST`/`DELETE` Allow | `GET` Allow / `POST`/`DELETE` Deny (`403`) | `canEditTimeline()` + Origin check + `Cache-Control: private, no-store` + `webpushr_report_reconciliation_links` (`service_role` only) |
| | Server | Allow (wajib `WEBPUSHR_DELIVERY_ENABLED=true`, hosted only) | Allow (wajib `WEBPUSHR_DELIVERY_ENABLED=true`, hosted only) | Deny (`403`) | `canEditTimeline(role)` + Origin check + feature flag + atomic RPC claim |
| | DB | Server-only | Server-only | Server-only | `webpushr_campaign_schedule_attempts`, `webpushr_api_rate_limit`, RPC `claim_webpushr_campaign_schedule()` (`service_role` only) |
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
