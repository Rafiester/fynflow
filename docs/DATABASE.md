# Skema Database — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Direkonstruksi dari **23 migrasi SQL** di `supabase/migrations/`.
> **Catatan:** Kondisi live database produksi (migrasi yang benar-benar sudah diterapkan, isi Vault secrets, status `pg_cron`, dan default ACL Supabase live) **tidak dapat diverifikasi** dari repository saja.

---

## 1. Ringkasan Skema Efektif

- **Custom Enums (`public`):**
  - `app_role`: `'administrator'`, `'project_manager'`, `'management_viewer'`
  - `account_status`: `'invited'`, `'active'`, `'deactivated'`
- **Skema Non-Ekspos `app_security`:** 1 tabel (`deleted_timeline_activities`, *tanpa RLS*) + 7 fungsi helper/trigger.
- **Skema `public`:** **37 tabel** (semua mengaktifkan RLS):
  - **17 tabel Core & Reporting:** `user_profiles`, `workspace_settings`, `projects`, `activity_statuses` (seed: `Not Started`, `On Progress`, `Staging`, `Live`, `Pending`), `project_integrations`, `activity_groups`, `project_aliases`, `timeline_rows`, `timeline_entries`, `klaarin_tasks`, `task_mappings`, `team_members`, `time_entries`, `manual_overrides`, `import_batches`, `sync_logs`, `audit_logs`.
  - **6 tabel Push, Mailjet & Webpushr:** `push_notification_reports`, `mailjet_connection`, `mailjet_campaigns`, `mailjet_account_snapshots`, `mailjet_creatives`, `webpushr_connection` *(server-only)*.
  - **14 tabel Klaarin Operational (Server-Only):** `klaarin_mcp_connection`, `klaarin_task_project_links`, `klaarin_task_directory`, `klaarin_task_sync_runs`, `klaarin_teams`, `klaarin_team_members`, `klaarin_team_memberships`, `klaarin_time_entries`, `klaarin_workload_snapshots`, `klaarin_calendar_holidays`, `klaarin_workload_sync_runs`, `klaarin_scheduled_sync_runs`, `klaarin_project_directory`, `klaarin_project_sync_runs`.
- **Storage Bucket:** `workspace-snapshots` (`public = false`, `allowed_mime_types = ['application/json']`, server-only via restrictive RLS pada `storage.objects` & `storage.buckets`).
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
- **Triggers (15):** 11× `trg_<table>_updated_at` (termasuk `webpushr_connection`; *`team_members` tidak punya trigger*), `reject_deleted_timeline_activity` (`timeline_rows`), 2× `protect_excel_source` (`timeline_entries`, `timeline_rows`), `protect_last_active_administrator` (`user_profiles`).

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
