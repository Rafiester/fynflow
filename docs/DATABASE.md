# Skema Database — FynFlow

## Phase 11.12 — Migrasi #41 diterapkan di FynFlow-Live

[SQL forward-only](../supabase/migrations/20261225000100_webpushr_instant_and_test_delivery.sql) setelah #40. `delivery_mode` pada attempt lama default `scheduled`. RPC `claim_webpushr_campaign_instant_v1` mengunci koneksi dan draft sebelum publikasi gambar. `finish_webpushr_instant_v1` menyimpan hasil dan ID provider secara atomik. Waktu klaim menjadi waktu rencana instan untuk hasil diterima/tidak pasti. Penolakan mempertahankan jadwal draft. Riwayat sebelumnya tidak ditulis ulang.

`claim_webpushr_test_delivery_v1` hanya menulis `webpushr_test_deliveries` (RLS, service role, SID tersamarkan, operation ID unik). Tabel ini tidak dibaca oleh laporan atau sinkronisasi. [Checklist](WEBPUSHR_DEPLOYMENT_CHECKLIST.md).

> Terakhir diverifikasi: **2026-12-21** · Direkonstruksi dari **30 migrasi SQL** di `supabase/migrations/`.
> **Catatan:** Kondisi live database produksi (migrasi yang benar-benar sudah diterapkan, isi Vault secrets, status `pg_cron`, dan default ACL Supabase live) **tidak dapat diverifikasi** dari repository saja.

---

## 1. Ringkasan Skema Efektif

- **Custom Enums (`public`):**
  - `app_role`: `'administrator'`, `'project_manager'`, `'management_viewer'`
  - `account_status`: `'invited'`, `'active'`, `'deactivated'`
- **Skema Non-Ekspos `app_security`:** 1 tabel (`deleted_timeline_activities`, *tanpa RLS*) + 7 fungsi helper/trigger.
- **Skema `public`:** **45 tabel** (semua mengaktifkan RLS):
  - **17 tabel Core & Reporting:** `user_profiles`, `workspace_settings`, `projects`, `activity_statuses` (seed: `Not Started`, `On Progress`, `Staging`, `Live`, `Pending`), `project_integrations`, `activity_groups`, `project_aliases`, `timeline_rows`, `timeline_entries`, `klaarin_tasks`, `task_mappings`, `team_members`, `time_entries`, `manual_overrides`, `import_batches`, `sync_logs`, `audit_logs`.
  - **14 tabel Push, Mailjet, Webpushr & Object Storage:** `push_notification_reports`, `mailjet_connection`, `mailjet_campaigns`, `mailjet_account_snapshots`, `mailjet_creatives`, `webpushr_connection` *(server-only)*, `webpushr_campaigns` *(select-only untuk user aktif; write/delete server-only; FK nullable `image_asset_id`; `delivered_at`, `scheduled_at`, `scheduled_by`, `connection_fingerprint`, metadata `import_*` & `image_reference_*`)*, `webpushr_campaign_assets` *(FK nullable `storage_connection_id`)*, `webpushr_asset_settings` *(FK nullable `storage_connection_id`)*, `webpushr_asset_cleanup_runs`, `webpushr_campaign_schedule_attempts` *(server-only; unique `operation_id` + active lock)*, `webpushr_api_rate_limit` *(server-only)*, `webpushr_campaign_import_batches` *(server-only)*, `object_storage_connections` *(server-only; unique `(workspace_id, name)`; kredensial AES-256-GCM)*.
  - **14 tabel Klaarin Operational (Server-Only):** `klaarin_mcp_connection`, `klaarin_task_project_links`, `klaarin_task_directory`, `klaarin_task_sync_runs`, `klaarin_teams`, `klaarin_team_members`, `klaarin_team_memberships`, `klaarin_time_entries`, `klaarin_workload_snapshots`, `klaarin_calendar_holidays`, `klaarin_workload_sync_runs`, `klaarin_scheduled_sync_runs`, `klaarin_project_directory`, `klaarin_project_sync_runs`.
- **Storage Buckets (2):**
  1. `workspace-snapshots` (`public = false`, `allowed_mime_types = ['application/json']`, server-only via restrictive RLS).
  2. `webpushr-campaign-images` (`public = false`, `allowed_mime_types = ['image/webp']`, `file_size_limit = 2097152`, server-only via restrictive RLS, ADR-014).
- **Ekstensi:** `pgcrypto`, `pg_cron` (`pg_catalog`), `pg_net` (`extensions`).

---

## 2. ERD Relasi Utama

```mermaid
erDiagram
  user_profiles ||--o{ workspace_settings : "updated_by"
  user_profiles ||--o{ audit_logs : "actor_user_id"
  projects ||--o{ activity_groups : "project_id"
  projects ||--o{ project_aliases : "project_id"
  projects ||--o| project_integrations : "project_id"
  projects ||--o{ timeline_rows : "project_id"
  activity_groups ||--o{ timeline_rows : "(project_id, group_id)"
  activity_statuses ||--o{ timeline_rows : "status_id"
  timeline_rows ||--o{ timeline_entries : "row_id"
  timeline_rows ||--o{ manual_overrides : "row_id"
  timeline_rows ||--o{ klaarin_tasks : "row_id"
  timeline_rows ||--o{ task_mappings : "target_row_id"
  team_members ||--o{ time_entries : "team_member_id"
  mailjet_connection ||--o{ mailjet_campaigns : "workspace_id"
  mailjet_connection ||--o{ mailjet_account_snapshots : "workspace_id"
  mailjet_campaigns ||--o{ mailjet_creatives : "(ws, scope, campaign_id)"
  projects ||--o| klaarin_task_project_links : "project_id"
  klaarin_task_project_links ||--o{ klaarin_task_directory : "(ws, ext_proj, proj)"
  klaarin_teams ||--o{ klaarin_team_memberships : "external_team_id"
  klaarin_team_members ||--o{ klaarin_team_memberships : "external_user_id"
  projects ||--o{ klaarin_time_entries : "project_id (SET NULL)"
```

---

## 3. Ledger Kronologis 22 Migrasi SQL

| # | File Migrasi | Ringkasan Perubahan DDL |
|---|---|---|
| 1 | `202612070001_init_pm_cortex_schema.sql` | `pgcrypto`, enum `app_role`/`account_status`, `set_updated_at()`, 15 tabel inti, seed 5 status (`Staging`/`Live`), 10 trigger `updated_at`, 6 index |
| 2 | `202612070002_rls_and_security_policies.sql` | Skema `app_security`, 4 helper RBAC `SECURITY DEFINER`, RLS pada 15 tabel inti, 59 policy |
| 3 | `202612080001_add_timeline_row_notes.sql` | Kolom `notes`, `notes_json`, `notes_html`, `notes_updated_at`, `notes_updated_by` di `timeline_rows` |
| 4 | `202612080002_excel_timeline_import.sql` | Tabel `activity_groups`, `project_aliases` + RLS SELECT; `projects.import_order`, `timeline_rows.{excel_source,group_id}`, `timeline_entries.excel`, index unik parsial; RPC `timeline_import_revision()`, `apply_timeline_import()` |
| 5 | `202612080003_excel_timeline_replacement.sql` | RPC `apply_timeline_import_with_removals()` (validasi rentang tanggal & no `time_entries`) |
| 6 | `202612080004_timeline_activity_deletion.sql` | Tabel `app_security.deleted_timeline_activities`, trigger tombstone `reject_deleted_timeline_activity()`, RPC `delete_timeline_activities()` (*superseded*), revoke `DELETE` pada `timeline_rows` |
| 7 | `202612080005_hierarchical_timeline_deletion.sql` | RPC `delete_timeline_hierarchy()` (activities → groups → `projects.in_master_timeline = false`), revoke `DELETE` pada `activity_groups` |
| 8 | `20261208104117_push_notification_reports.sql` | Tabel `push_notification_reports` (`workspace_id = 'default'`), RLS, column-scoped `UPDATE (rows, revision)` |
| 9 | `20261208111358_mailjet_campaign_sync.sql` | Tabel server-only `mailjet_connection` (seeded `'default'`), `mailjet_campaigns`, `mailjet_account_snapshots`; RPC `commit_mailjet_campaign_sync()` |
| 10 | `20261208114946_mailjet_creative_cache.sql` | Tabel server-only `mailjet_creatives` (FK cascade ke `mailjet_campaigns`) |
| 11 | `20261208134631_mailjet_sync_status.sql` | Tambah `sync_started_at`, `sync_progress`, `last_sync_failure` di `mailjet_connection` *(tidak ada kolom `key_version`)* |
| 12 | `20261208190432_protect_workspace_migration.sql` | Trigger `protect_excel_source()`, RPC `migrate_workspace_snapshot()`, `workspace_records_revision()`, `save_workspace_edits()` |
| 13 | `20261209061624_grant_workspace_migration_privileges.sql` | Grant `service_role` pada 14 tabel inti + `user_profiles` kolom terbatas |
| 14 | `20261209073039_repair_production_database_permissions.sql` | Perluasan grant `service_role`; revoke `TRUNCATE/REFERENCES/TRIGGER` & direct writes/deletes dari client; 2 policy restrictive `audit_logs` |
| 15 | `20261209082415_protect_last_active_administrator.sql` | Trigger `app_security.protect_last_active_administrator()` (`FOR SHARE`) di `user_profiles` |
| 16 | `20261210071315_workspace_snapshot_bucket.sql` | Private bucket `workspace-snapshots` + 2 restrictive policies (`anon`, `authenticated`) |
| 17 | `20261210103410_klaarin_mcp_connection.sql` | Tabel server-only `klaarin_mcp_connection` (seeded `'default'`) |
| 18 | `20261210111915_klaarin_task_directory.sql` | Tabel server-only `klaarin_task_project_links`, `klaarin_task_directory`, `klaarin_task_sync_runs`; RPC `finish_klaarin_task_sync()`, `read_klaarin_task_directory()` |
| 19 | `20261210155909_klaarin_team_workload_data.sql` | 7 tabel server-only: `klaarin_teams`, `klaarin_team_members`, `klaarin_team_memberships`, `klaarin_time_entries`, `klaarin_workload_snapshots`, `klaarin_calendar_holidays`, `klaarin_workload_sync_runs` |
| 20 | `20261210161956_klaarin_scheduled_sync.sql` | Ekstensi `pg_cron`/`pg_net`, tabel `klaarin_scheduled_sync_runs`, `trigger_klaarin_daily_sync()`, `read_klaarin_cron_status()`, jadwal `'klaarin-daily-sync'` (`0 2 * * *` UTC) |
| 21 | `20261210163652_klaarin_project_directory.sql` | Tabel `klaarin_project_directory`, `klaarin_project_sync_runs`; RPC `approve_klaarin_project_link()`, `unlink_klaarin_project_link()`, `register_klaarin_project()` |
| 22 | `20261211023000_manual_override_cell_color.sql` | Kolom `manual_overrides.cell_color` + check constraint (`NULL`, `'none'`, atau `^#[0-9A-Fa-f]{6}$`) |
| 23 | `20261220000100_webpushr_connection.sql` | Tabel server-only `webpushr_connection` (singleton `'default'`, website metadata, `encrypted_credentials`, `encryption_key_version`, `credential_scope`, default delivery settings `Asia/Jakarta` / `11:00` / `all_subscribers`, trigger `updated_at`, RLS tanpa policy, `service_role` only) |
| 30 | `20261220000800_object_storage_connections.sql` | Tabel server-only `object_storage_connections` (multiple connections, unique `(workspace_id, name)`, RLS `service_role` only, encrypted creds), FK nullable `storage_connection_id` (`ON DELETE RESTRICT`) dan CHECK `'object_storage'` pada `webpushr_campaign_assets` & `webpushr_asset_settings` |
| 31 | `20261220000900_webpushr_approval_protection.sql` | Kolom proteksi approval (`source_provenance`, `source_approved_fingerprint`, `reviewed_content_fingerprint`, `original_title`/`message`/`target_url`/`image_asset_id`, `review_status`, `reviewed_by`, `reviewed_at`, `review_reason`, `image_review_status`) pada `webpushr_campaigns` + update RPC atomik `claim_webpushr_campaign_schedule()` (9 parameter, blokir `approval_blocked`/`review_required`/`image_review_required`). Draft legacy tidak di-auto-approve. |
| 32 | `20261220001000_webpushr_schedule_batches.sql` | Tabel server-only `webpushr_schedule_batches` & `webpushr_schedule_batch_items` (RLS `service_role` only, `operation_id` unik, partial unique index reservasi aktif `(campaign_id)` untuk `processing`/`unknown`, flag `submission_started`) + RPC atomik `recompute_webpushr_batch_counters()` & `claim_next_webpushr_batch_item()`. |
| 33 | `20261221000100_webpushr_campaign_delivery_stats.sql` | Tabel server-only `webpushr_campaign_delivery_stats` (1 snapshot terbaru per `campaign_id`, RLS `service_role` only, 6 metrik nullable tanpa koersi ke `0`, `connection_fingerprint`, `last_successful_sync_at`, `last_attempted_sync_at`, `consecutive_failures`; tanpa kredensial/raw payload). |
| 34 | `20261221000200_webpushr_auto_sync_and_retention.sql` | Kolom `first_observed_sent_at` & `image_retention_removed_at` pada `webpushr_campaigns`; tabel singleton server-only `webpushr_status_sync_lock` (RLS `service_role` only) + RPC atomik `claim_webpushr_status_sync_lock()` + template `pg_cron` non-aktif (`0 16 * * *` / `23:00 WIB`). |
| 35 | `20261221000300_webpushr_report_reconciliation.sql` | Tabel server-only `webpushr_report_reconciliation_links` (unique `(workspace_id, period, manual_row_id, campaign_id)`, resolusi `use_webpushr`/`use_manual`/`keep_both`/`link_records`, `manual_content_hash`, `campaign_content_hash`, `revision` UUID, trigger `updated_at`, RLS `service_role` only). Tanpa metrik, gambar, maupun kredensial. |
| 36 | `20261221105357_master_pricing.sql` | Tabel `pricing_catalog_items` (unique `(workspace_id, item_key)`, 6 section check, `SELECT` active users, write `service_role` only) & `pricing_import_batches` (`service_role` only) + RPC atomik `replace_master_pricing_catalog()` (`SECURITY DEFINER`, `SET search_path = ''`). **Applied di `FynFlow-Live` (`kwrwfwuferdjcpjusasr`)** (direname dari `20261221000400` pada Phase 9.3.2B agar identik dengan versi remote `20261221105357`). |
| 37 | `20261221152837_pricing_custom_packages.sql` | Tabel `pricing_custom_packages` & `pricing_custom_package_items` (owner-scoped RLS `owner_user_id = (select auth.uid())`, write `service_role` only) + RPC atomik `save_pricing_custom_package()` (`SECURITY DEFINER`, `SET search_path = ''`). **Applied di `FynFlow-Live` (`kwrwfwuferdjcpjusasr`)** (direcover verbatim dari `schema_migrations` pada Phase 9.3.2B; seluruh `38/38` migrasi selaras pada Phase 9.3.2D). |
| 38 | `20261221152852_object_storage_standalone.sql` | Tabel server-only standalone `public.object_storage_connections` **tanpa dependency ke tabel Webpushr** (RLS enabled, `REVOKE ALL` dari `PUBLIC`/`anon`/`authenticated`, `GRANT ALL` ke `service_role`, `UNIQUE (workspace_id, name)`, index `idx_object_storage_connections_workspace`, idempoten dengan `#30` `20261220000800_object_storage_connections.sql` + `COMMENT ON TABLE`). **Applied di `FynFlow-Live` (`kwrwfwuferdjcpjusasr`)** (direcover verbatim dari `schema_migrations` pada Phase 9.3.2B; seluruh `38/38` migrasi selaras pada Phase 9.3.2D). |
| 39 | `20261223000100_webpushr_storage_migrations.sql` | Kolom recovery & optimistic concurrency pada `webpushr_campaign_assets` (`storage_revision`, `active_migration_id`, `retained_source_*`); tabel server-only `webpushr_storage_migrations` (unique partial index 1 active running) & `webpushr_storage_migration_items` (checkpoint + `upload_ambiguous`); RPC atomik `claim_webpushr_storage_migration_item()` & `recompute_webpushr_storage_migration_counters()` (`SECURITY DEFINER`, `SET search_path = ''`, `service_role` only). **Applied di `FynFlow-Live` (`kwrwfwuferdjcpjusasr`)** via Supabase CLI `3.8.0` (Phase 9.3.7; `39/39` aligned, `upToDate: true`). |
| 40 | `20261224000100_webpushr_website_connections.sql` | Tabel server-only `webpushr_website_connections` (UUID PK, `environment`, `aad_version` `1`/`2`, `delivery_enabled` default `false`, `revision` CAS) & `webpushr_connection_policy` (`multi_site_enforced` default `false`); backfill non-destruktif singleton `webpushr_connection` (`aad_version=1`, tanpa mengubah/menghapus tabel lama); kolom `connection_id` (`ON DELETE RESTRICT`) pada `campaigns`, `schedule_attempts`, `schedule_batches`, `schedule_batch_items`, `delivery_stats` + `CHECK` konsistensi & unique index `(connection_id, provider_campaign_id)`; guard pada legacy RPC `claim_webpushr_campaign_schedule()` + RPC baru `claim_webpushr_campaign_schedule_v2()`. **Terpasang di FynFlow-Live, diverifikasi ulang pada Phase 11.12.** |
| 41 | `20261225000100_webpushr_instant_and_test_delivery.sql` | [Pengiriman instan dan audit tes](#phase-1112--migrasi-41-diterapkan-di-fynflow-live) |
| 24 | `20261220000200_webpushr_campaigns.sql` | Tabel `webpushr_campaigns` (UUID PK, `workspace_id = 'default'`, `planned_at timestamptz`, `timezone`, `audience = 'all_subscribers'`, `status` enum check, nullable `provider_campaign_id`, FK `created_by`/`updated_by -> user_profiles`, `revision uuid`, 2 index, trigger `updated_at`, RLS select-only bagi user aktif; write/delete `service_role` only) |
| 25 | `20261220000300_webpushr_campaign_assets.sql` | Tabel metadata `webpushr_campaign_assets` (`storage_key` unik tervalidasi, `public_token` unik, `original_filename`, `mime_type='image/webp'`, `width<=500`, `size_bytes<=2MB`, SHA-256 `checksum`, `visibility`, `published_at`, `expires_at`, `deleted_at`, trigger `updated_at`, RLS select-only user aktif) + kolom FK nullable `webpushr_campaigns.image_asset_id` (`ON DELETE SET NULL`). Zero Supabase Storage. |
| 26 | `20261220000400_webpushr_asset_cleanup.sql` | Kolom lifecycle `orphaned_at`, `deletion_state`, `deletion_error`, `deletion_started_at`, `last_reconciled_at` pada `webpushr_campaign_assets`; kolom `delivered_at` terverifikasi pada `webpushr_campaigns`; tabel server-only `webpushr_asset_settings` & `webpushr_asset_cleanup_runs` (unique partial lock `status='running'`, template `pg_cron` non-aktif). |
| 27 | `20261220000500_webpushr_supabase_storage.sql` | Bucket privat `webpushr-campaign-images` (`image/webp`, maks `2 MB`, restrictive RLS `anon`/`authenticated`); kolom `storage_provider` (default `'filesystem'` utk record lama) & `storage_bucket` pada `webpushr_campaign_assets`; kolom `storage_provider` (default `'supabase'`) & `last_storage_check_*` pada `webpushr_asset_settings` (ADR-014). |
| 28 | `20261220000600_webpushr_campaign_scheduling.sql` | Status `scheduling` & `schedule_unknown`, kolom `scheduled_at`/`scheduled_by`/`connection_fingerprint`/`last_schedule_error*` pada `webpushr_campaigns`; tabel server-only `webpushr_campaign_schedule_attempts` & `webpushr_api_rate_limit`; RPC atomik `claim_webpushr_campaign_schedule()` & `claim_webpushr_rate_slot()`. |
| 29 | `20261220000700_webpushr_campaign_imports.sql` | Metadata impor (`import_batch_id`, `import_row_key`, `source_*`, `remarks`, `image_reference_*`, `imported_at`/`imported_by`) + partial unique index idempotency `(workspace_id, import_batch_id, import_row_key)` pada `webpushr_campaigns`; tabel server-only `webpushr_campaign_import_batches` (RLS `service_role` only). |

---

## 4. Perbaikan Nama Kolom Kritis (Rekonsiliasi Dokumen Lama)

- `project_aliases`: PK adalah **`key`** (bukan `alias_key`).
- `timeline_rows`: status memakai **`status_id`** + **`historical_status`** (bukan `status`).
- `manual_overrides`: kolom jumlah override adalah **`overridden_count`** (bukan `override_count`), ditambah **`cell_color`** (M22).
- `project_integrations.klaarin_project_id` bertipe **`integer`** (bukan `bigint`).
- `mailjet_connection`: **tidak** memiliki kolom `key_version`; versi dibaca dari prefiks envelope `credentials_ciphertext` (`v<n>.`).

---

## 5. Daftar 24 Fungsi / RPC & 14 Trigger

- **Helper `app_security` (7):** `current_app_role()` (active only), `is_active_user()` (`active` + `invited`), `is_admin()`, `can_edit_reporting()`, `reject_deleted_timeline_activity()`, `protect_excel_source()`, `protect_last_active_administrator()`.
- **Public Trigger / Utility (1):** `set_updated_at()` *(catatan `TD-23`: belum `SET search_path = ''` dan belum revoke `PUBLIC`)*.
- **Public RPC (16):**
  - *Impor & Penghapusan (`service_role`):* `timeline_import_revision`, `apply_timeline_import`, `apply_timeline_import_with_removals`, `delete_timeline_activities` (*unused legacy*), `delete_timeline_hierarchy`.
  - *Workspace (`authenticated`/`service_role`):* `workspace_records_revision` (`authenticated`, `service_role`), `save_workspace_edits` (`authenticated` saja), `migrate_workspace_snapshot` (`service_role`).
  - *Mailjet (`service_role`):* `commit_mailjet_campaign_sync`.
  - *Klaarin (`service_role`):* `finish_klaarin_task_sync`, `read_klaarin_task_directory`, `trigger_klaarin_daily_sync` (`postgres` + `service_role`), `read_klaarin_cron_status`, `approve_klaarin_project_link`, `unlink_klaarin_project_link`, `register_klaarin_project`.
- **Triggers (19):** 15× `trg_<table>_updated_at` (termasuk `webpushr_connection`, `webpushr_campaigns`, `webpushr_campaign_assets`, `webpushr_asset_settings`, & `webpushr_campaign_schedule_attempts`; *`team_members` tidak punya trigger*), `reject_deleted_timeline_activity` (`timeline_rows`), 2× `protect_excel_source` (`timeline_entries`, `timeline_rows`), `protect_last_active_administrator` (`user_profiles`).

---

## 6. Isolasi Workspace, Revisi & Ringkasan ACL Efektif

- **Tiga Pola Isolasi Workspace:** (1) Singleton implisit tanpa `workspace_id` (17 tabel inti), (2) `CHECK (workspace_id = 'default')` (`workspace_settings.id`, `push_notification_reports`, `mailjet_connection`, `klaarin_mcp_connection`), (3) `workspace_id text NOT NULL` tanpa CHECK/default (13 tabel Klaarin operasional lain; Mailjet menambah `account_scope`).
- **Mekanisme Revisi & Konkurensi:** `workspace_settings.version`, `manual_overrides.version`, UUID `revision`/`grant_id`, `xmin` hash (`workspace_records_revision`, `timeline_import_revision`), serta lease + partial unique index `WHERE status = 'running'`.
- **Hak `authenticated`:**
  - `SELECT` saja: `user_profiles`, `klaarin_tasks`, `time_entries`, `team_members`, `import_batches`, `activity_groups`, `project_aliases`.
  - `SELECT, INSERT, UPDATE` (no `DELETE`): `projects`, `workspace_settings`, `activity_statuses`, `project_integrations`, `task_mappings`, `timeline_rows`, `timeline_entries`, `sync_logs`, `audit_logs` (+ restrictive policy melarang mutasi `entity_type='user'`/`action~*'^user_'`).
  - `SELECT, INSERT, UPDATE (rows, revision)`: `push_notification_reports`.
  - `SELECT, INSERT, UPDATE, DELETE`: `manual_overrides`.
  - **Zero access:** 4 tabel Mailjet, 14 tabel Klaarin operasional, bucket `workspace-snapshots`.

**Catatan Teknis:** Lihat `TD-13` (global `net._http_response` pada `read_klaarin_cron_status()`), `TD-22` (`save_workspace_edits()` hanya mengunci 6/10 tabel), dan `TD-23` (`set_updated_at`, `deleted_timeline_activities` tanpa RLS, missing trigger `team_members`, truncation guard `integer` di `projects.klaarin_project_id`, missing FKs) di [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md).

---

## 7. Quotation Management (Pending Migrations `20261225000100`, `20261225000200` & `20261225000300`)

- **Tabel `public.quotations`:** Singleton workspace (`workspace_id = 'default'`), owner-scoped + admin read access via RLS (`quotations_owner_or_admin_select`), `status` (`draft`, `finalized`, `sent`, `approved`, `rejected`, `archived`), `previous_status` (restore akurat), `revision` (optimistic concurrency lock), `revision_number` (revisi bisnis `0 = Original, 1 = R1, 2 = R2`), `root_quotation_id`, `parent_quotation_id`, `base_quote_number`, `numbering_mode`, `project_code`, `revision_reason`, `sequence_year`, `sequence_number`, `template_version` (`floothink-v1`), `template_id` (FK nullable), `template_snapshot jsonb` (immutable snapshot), unique partial indexes untuk nomor resmi & nomor revisi keluarga, total finansial server-calculated, dan `snapshot jsonb` klien independen.
- **Tabel `public.quotation_templates`:** Konfigurasi branding/logo/colors/headers/financial defaults/terms/signatories workspace-scoped, seed built-in Floothink (`00000000-0000-4000-8000-000000000001`), unique partial index 1 default aktif per workspace, RLS active select, mutasi khusus admin via server.
- **Tabel `public.quotation_numbering_settings` & `public.quotation_number_sequences`:** Pengaturan prefix/mode/starting sequence/suffix revisi serta counter tahunan atomik server-only.
- **RPC Atomik (`SECURITY DEFINER`, `SET search_path = ''`, execute hanya `service_role`):** `save_quotation(...)`, `finalize_quotation(...)`, dan `create_quotation_revision(...)` *(diperbarui Phase 12.5 untuk menyalin `template_id` dan `template_snapshot`)*.
- **Applied di `FynFlow-Live` (`kwrwfwuferdjcpjusasr`) — Phase 12.6:**
  - `20261224214952` — `quotations`
  - `20261224215959` — `quotation_number_sequences_check`
  - `20261224220007` — `quotation_numbering_and_revisions_core`
  - `20261224220016` — `quotation_templates_schema`
  - `20261224220030` — `quotation_rpcs_finalize_and_revision`
  - Constraint `quotations_revision_number_check` diperlonggar ke `CHECK ((revision_number >= 0))`. *(Catatan: timestamp lokal `20261225000100` bertabrakan dengan migrasi remote `webpushr_instant_and_test_delivery`; tidak ada konflik nama objek).*
  - *Terverifikasi live:* 4 tabel RLS aktif, 3 policy, 3 RPC `SECURITY DEFINER` (`search_path=""`, `service_role` only), built-in template `Floothink Default` terseed, baseline `pricing_catalog_items = 58` & `object_storage_connections = 1` utuh.
