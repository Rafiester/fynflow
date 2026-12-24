# API Reference — FynFlow

## Phase 11.11 — `/api/workspace/webpushr/campaigns/[campaignId]/schedule`

GET menambah `connectionId`, `environment`, `connectionDeliveryEnabled` dan `modes.schedule/now/test` (izin, alasan, kesiapan, masalah). POST JSON `send_now` dan `send_test` memerlukan Origin yang sama, `confirmed: true`, `operationId`, `expectedRevision`, `connectionId`, `connectionFingerprint`, `environment`. Send Now wajib `audience: "all_subscribers"`. Send Test wajib `subscriberId` string digit. Tidak menerima waktu pengiriman. Respons privat tanpa cache, 200 accepted, 202 unknown, 422 rejected. Kontrak `schedule` dan `reconcile_unknown` dipertahankan. [Izin](PERMISSIONS_MATRIX.md).

> Terakhir diverifikasi: **2026-12-21** · Total: **31 route handlers** (29 `/api/*` + 2 `/auth/*`)

> **Penting:** `src/proxy.ts` **melewatkan seluruh `/api/*`**. Setiap route handler wajib memvalidasi autentikasi, status aktif, role, dan (untuk mutasi admin Klaarin) CSRF Origin secara mandiri. Seluruh payload contoh di dokumen ini adalah **data sintetis**.

---

## Ringkasan Seluruh Endpoint

| # | Path | Methods | Auth / Role | Runtime / MaxDur |
|---|---|---|---|---|
| 1 | `/api/health` | `GET` | Publik | default |
| 2 | `/auth/callback` | `GET` | Publik | default |
| 3 | `/auth/confirm` | `GET` | Publik | default |
| 4 | `/api/admin/users` | `GET`, `POST` | `administrator` | default |
| 5 | `/api/admin/users/[userId]` | `PATCH`, `DELETE` | `administrator` | default |
| 6 | `/api/overview/dashboard` | `GET` | Active user (all roles) | `nodejs` |
| 7 | `/api/workload/dashboard` | `GET` | Active user (all roles) | `nodejs` |
| 8 | `/api/workspace/dataset` | `HEAD`, `GET`, `PUT`, `POST` | Local loopback / Active (`PUT`: admin+PM; `POST`: local only) | default |
| 9 | `/api/workspace/activities` | `DELETE` | Local loopback / `administrator`, `project_manager` | default |
| 10 | `/api/workspace/excel-import` | `POST`, `PUT`, `DELETE` | `POST`/`PUT`: `administrator` (local `POST` loopback); `DELETE`: local only | default |
| 11 | `/api/workspace/backup` | `GET` | Local loopback (tanpa `?operation`) / `administrator` | default |
| 12 | `/api/workspace/migrate` | `POST` | `administrator` | default |
| 13 | `/api/workspace/push-notification-report` | `GET`, `PUT` | Local loopback / Active (`PUT`: admin+PM) | default |
| 14 | `/api/workspace/mailjet` | `GET`, `POST` | Local loopback / Active (`sync`: admin+PM; `test`/`save`/`disconnect`: admin) | `nodejs` / `300s` |
| 15 | `/api/workspace/klaarin` | `GET`, `POST` | `administrator` (+ Origin check on `POST`) | `nodejs` / `40s` |
| 16 | `/api/workspace/klaarin/callback` | `GET` | `administrator` + encrypted cookie | `nodejs` / `40s` |
| 17 | `/api/workspace/klaarin/projects` | `GET`, `POST` | `GET`: all active (non-admin ringkasan); `POST`: `administrator` (+ Origin) | `nodejs` / `40s` |
| 18 | `/api/workspace/klaarin/tasks` | `GET`, `POST` | `administrator` (+ Origin check on `POST`) | `nodejs` / `60s` |
| 19 | `/api/workspace/klaarin/workload` | `GET`, `POST` | `administrator` (+ Origin check on `POST`) | `nodejs` / `60s` |
| 20 | `/api/workspace/klaarin/schedule` | `GET`, `POST` | `administrator` (+ Origin check on `POST`) | `nodejs` / `60s` |
| 21 | `/api/cron/klaarin-daily-sync` | `POST` | Bearer `KLAARIN_CRON_SECRET` (`timingSafeEqual`) | `nodejs` / `60s` |
| 22 | `/api/workspace/webpushr` | `GET`, `POST` | Local loopback / Active (`GET`: all; `POST`: `administrator` only) | `nodejs` |
| 23 | `/api/workspace/webpushr/campaigns` | `GET`, `POST` | Local loopback / Active (`GET`: all; `POST`: `administrator` & `project_manager`; mendukung `create_draft`, `update_draft`, `duplicate_draft`, `delete_draft`, `bulk_delete_drafts`, `attach_draft_images`, `bulk_update_drafts`) | `nodejs` |
| 24 | `/api/workspace/webpushr/assets` | `GET`, `POST` | Local loopback / Active (`GET`: `administrator` storage summary; `POST`: `administrator` & `project_manager` multipart WebP `<=2MB`) | `nodejs` |
| 25 | `/api/workspace/webpushr/assets/[assetId]` | `GET`, `DELETE` | Local loopback / Active (`GET`: all roles private preview/`?meta=1`; `DELETE`: `administrator` unreferenced only) | `nodejs` |
| 26 | `/api/webpushr/images/[publicToken]` | `GET` | Publik (*hanya `visibility='published'`, non-deleted, non-expired*; `404` untuk draft/invalid) | `nodejs` |
| 27 | `/api/workspace/webpushr/assets/management` | `GET`, `PUT`, `POST` | Local loopback / `administrator` only (`GET`: overview+byProvider+byConnection+assets+settings+health+history+providers+activeMigration+migrations+retainedCopies; `PUT`: retention prefs; `POST`: `preview_cleanup`, `execute_cleanup`, `reconcile_storage`, `test_storage`, `save_provider`) | `nodejs` |
| 27b | `/api/workspace/webpushr/assets/migrations` | `GET`, `POST` | Local loopback / `administrator` only + Origin check (`GET`: list/detail batch & retained summary; `POST`: `preflight`, `start`, `step`, `pause`, `resume`, `retry_failed`, `stop`, `rollback`, `preview_source_cleanup`, `cleanup_sources`) | `nodejs` / `60s` |
| 27c | `/api/workspace/webpushr/connections` | `GET`, `POST` | Local loopback / Active (`GET`: all roles redacted summaries, `discoverySupported=false`; `POST`: `administrator` only + Origin check: `test_draft`, `create`, `update`, `test`, `replace_credentials`, `disable`, `enable`, `delete`, `assign_legacy_campaigns`) | `nodejs` |
| 28 | `/api/cron/webpushr-asset-cleanup` | `POST` | Bearer `WEBPUSHR_CLEANUP_CRON_SECRET` (`timingSafeEqual`; body `{ mode?: "dry_run"\|"execute" }`) | `nodejs` / `60s` |
| 29 | `/api/workspace/webpushr/campaigns/[campaignId]/schedule` | `GET`, `POST` | Local loopback (`GET` only; `POST` blocked) / Active (`GET`: all; `POST`: `administrator` & `project_manager` + `WEBPUSHR_DELIVERY_ENABLED=true`, Origin check, `action: "schedule"\|"reconcile_unknown"`) | `nodejs` / `40s` |
| 30 | `/api/workspace/webpushr/campaigns/import` | `POST` | Local loopback / Active (`administrator` & `project_manager`, Origin check, `Cache-Control: private, no-store`, maks `200` baris/batch, idempotent `(batchId, rowKey)`, optional `imageAssetId`, selalu `status="draft"`) | `nodejs` |
| 31 | `/api/workspace/object-storage` | `GET`, `POST` | Local loopback / Active (`GET`: all active, safe metadata only; `POST`: `administrator` only, Origin check, `test_draft`, `create`, `update`, `replace_credentials`, `test`, `disconnect`, `enable`, `delete`) | `nodejs` |
| 32 | `/api/workspace/webpushr/reports` | `GET` | Local loopback / Active (all roles; `Cache-Control: private, no-store`, query `period`, `source=manual\|webpushr\|combined`, `timezone`) | `nodejs` |
| 33 | `/api/workspace/webpushr/reports/reconciliation` | `GET`, `POST`, `DELETE` | Local loopback / Active (`GET`: all roles; `POST`/`DELETE`: `administrator` & `project_manager` + Origin check, Zod `.strict()`, `expectedRevision` `409`) | `nodejs` |
| 34 | `/api/workspace/pricing` | `GET` | Local loopback / Active (all roles; `Cache-Control: private, no-store`, returns catalog items + `lastBatch`) | `nodejs` |
| 35 | `/api/workspace/pricing/import` | `POST` | Local loopback / `administrator` only (+ Origin check; multipart `.xlsx` `<= 8 MiB`, `mode: preview\|commit`, atomic replace) | `nodejs` / `30s` |
| 36 | `/api/workspace/pricing/packages` | `GET`, `POST` | Local loopback / Active user (owner-scoped; list & create reusable custom packages, `Cache-Control: private, no-store`, atomic RPC) | `nodejs` |
| 37 | `/api/workspace/pricing/packages/[packageId]` | `GET`, `PATCH`, `DELETE` | Local loopback / Owner active user (`update`, `rename`, `duplicate`, `delete`; Origin check) | `nodejs` |
| 38 | `/api/workspace/quotation/export` | `POST` | Local loopback / Active user (+ Origin check; Zod strip unknown fields, formula-injection sanitization, returns native single-sheet `.xlsx`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`) | `nodejs` |
| 39 | `/api/workspace/quotation/export-pdf` | `POST` | Local loopback / Active user (+ Origin check; Zod strip unknown fields, zero-dep native selectable-text A4 PDF 1.4 with logo `/SMask` & deterministic pagination, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`) | `nodejs` |
| 40 | `/api/workspace/quotations` | `GET`, `POST` | Local loopback / Active user (`GET`: owner or admin list w/ search/status/date/sort/pagination; `POST`: create Draft w/ server-recalculated snapshot, Origin check) | `nodejs` |
| 41 | `/api/workspace/quotations/[quotationId]` | `GET`, `PATCH` | Local loopback / Owner or admin (`PATCH`: Draft-only w/ optimistic concurrency `expectedRevision` `409`, Origin check) | `nodejs` |
| 42 | `/api/workspace/quotations/[quotationId]/status` | `POST` | Local loopback / Owner or admin (explicit lifecycle transitions; `finalize` atomically allocates official number when automatic & rejects duplicates `409 duplicate_quote_number`; `expectedRevision` `409`, Origin check) | `nodejs` |
| 43 | `/api/workspace/quotations/settings` | `GET`, `PUT` | Local loopback / Active (`PUT`: admin in hosted mode; numbering config + next annual sequence suggestion, Origin check) | `nodejs` |
| 44 | `/api/workspace/quotations/[quotationId]/duplicate` | `POST` | Local loopback / Owner or admin (creates independent draft copy, `keepClientInfo`, resets number/status/revisions/approvals/date) | `nodejs` |
| 45 | `/api/workspace/quotations/[quotationId]/revisions` | `GET`, `POST` | Local loopback / Owner or admin (`GET`: immutable family timeline; `POST`: creates linked `R1`/`R2` revision draft from eligible finalized/sent/approved/rejected doc) | `nodejs` |
| 46 | `/api/workspace/quotations/templates` | `GET`, `POST` | Local loopback / Active (`GET`: active/all templates; `POST`: admin-only create in hosted mode, Origin check) | `nodejs` |
| 47 | `/api/workspace/quotations/templates/[templateId]` | `GET`, `PATCH` | Local loopback / Active (`PATCH`: admin-only actions `update`/`duplicate`/`set_default`/`archive`/`restore`/`reset_default`, Origin check) | `nodejs` |

---

## 1. Health & Auth Callback Routes

### `GET /api/health`
- **Source:** `src/app/api/health/route.ts`
- **Auth:** Publik (dikecualikan di `src/proxy.ts`).
- **Response:** `200 { "status": "ok" }` (`Cache-Control: no-store`). Tidak mengakses DB atau data privat.

### `GET /auth/callback`
- **Source:** `src/app/auth/callback/route.ts`
- **Params:** `code`, `next` (disanitasi: harus diawali `/` dan bukan `//`).
- **Side Effect:** Memanggil `exchangeCodeForSession(code)`. Redirect `302` ke `${origin}${next}`, `/login?error=unconfigured`, atau `/login?error=auth_callback_failed`.

### `GET /auth/confirm`
- **Source:** `src/app/auth/confirm/route.ts`
- **Params:** `token_hash`, `type` (`EmailOtpType`), `next`.
- **Side Effect:** Memanggil `verifyOtp({ type, token_hash })`. Tipe `invite`/`recovery` diarahkan ke `/reset-password`; gagal → `/login?error=invalid_token`.

---

## 2. Admin User Management

### `GET /api/admin/users` · `POST /api/admin/users`
- **Source:** `src/app/api/admin/users/route.ts`
- **Auth/Role:** `requireActiveUser(["administrator"])`. Hosted only (`503` bila Supabase tidak dikonfigurasi).
- **`GET`:** Mengambil seluruh `user_profiles` (`created_at asc`) via Admin client → `200 { users }`. Error: `401`, `403`, `500`.
- **`POST`:** Body Zod `inviteUserSchema` `{ fullName: trim 2..120, email: trim email, role: "administrator"|"project_manager"|"management_viewer" }`.
  - Memanggil `inviteUserByEmail` (`redirectTo: ${origin}/auth/callback?next=/reset-password`), set `app_metadata.app_role`, upsert `user_profiles` (`status: "invited"`), catat `audit_logs` (`user_invited`).
  - Response: `201 { user }`. Error: `400`, `401`, `403`, `500`.

### `PATCH /api/admin/users/[userId]` · `DELETE /api/admin/users/[userId]`
- **Source:** `src/app/api/admin/users/[userId]/route.ts` · **Test:** `route.test.ts` (`DELETE`)
- **Auth/Role:** `requireActiveUser(["administrator"])`. Hosted only.
- **`PATCH`:** Param `userId` (non-empty; *catatan P2: belum divalidasi UUID*). Body Zod discriminatedUnion:
  - `{ action: "update_profile", fullName, role }` — cegah ubah role sendiri & demosi admin terakhir; audit `user_updated`.
  - `{ action: "deactivate" }` — cegah nonaktifkan diri & admin terakhir; ban Auth `876000h`; audit `user_deactivated`.
  - `{ action: "reactivate" }` — unban Auth `"none"`, set `status="active"`; audit `user_reactivated`.
  - `{ action: "resend_invite" }` — hanya status `"invited"` (*tanpa audit log*).
  - `{ action: "send_password_reset" }` — memicu `resetPasswordForEmail` (*tanpa audit log*).
  - Response: `200 { user, message? }`. Error: `400`, `401`, `403`, `404`, `500`.
- **`DELETE`:** Param `userId` (UUID, `!= auth.user.id`). Body `{ email }` wajib cocok dengan email target.
  - Cegah last active admin (`409`). Hard-delete via `admin.auth.admin.deleteUser(userId, false)` dengan rekonsiliasi idempoten jika response terputus. Audit `user_deleted` (warning bila insert audit gagal).
  - Response: `200 { deleted: true, warning? }`. Error: `400`, `401`, `403`, `409`, `503`.

---

## 3. Dashboards

### `GET /api/overview/dashboard`
- **Source:** `src/app/api/overview/dashboard/route.ts` · **Test:** `route.test.ts`
- **Auth:** `requireActiveUser()`. Header: `Cache-Control: private, no-store`.
- **Query (`managementOverviewQuerySchema`):** `mode` (`daily|weekly|monthly|custom`, default `monthly`), `from`, `to`, `cutoff` (`YYYY-MM-DD`), `week` (`1..4`), `teamId`, `project` (`all|local:<id>|ext:<id>`), `assigneeId`, `upcomingDays` (`0..30`, default `7`), `reviewStaleDays` (`1..60`, default `3`), `projectDetailId`.
- **DB:** 14 tabel via `readManagementOverviewDataset()`; degrade parsial (`partialData: true`, `diagnostics[]`) bila tabel task/workload/cron belum tersedia; fail-closed `503` bila `projects` gagal.
- **Response:** `200 ManagementOverviewResponse` (`period`, `filters`, `freshness`, `kpis`, `projects`, `attentionItems` ≤15, `overdueTasks`, `upcomingDeadlines`, `reviewBottlenecks`, `projectHours`, `workloadSummary`, `workloadMembers`, `dailyTrend`, `options`, `partialData?`, `diagnostics?`, `projectDetail?`). Error: `400`, `401`, `403`, `503`.

### `GET /api/workload/dashboard`
- **Source:** `src/app/api/workload/dashboard/route.ts` · **Test:** `route.test.ts`
- **Auth:** `requireActiveUser()`. Header: `Cache-Control: private, no-store`.
- **Query (`workloadDashboardQuerySchema`):** `mode`, `from`, `to`, `cutoff`, `week` (`1..4`), `teamId`, `memberId` (memicu `drilldown`), `project` (`all|ext:<id>|local:<id>`).
- **DB:** 12 tabel via `readKlaarinWorkloadDashboard()`; klasifikasi `workload_migration_missing` bila tabel Phase 4A hilang.
- **Response:** `200 WorkloadDashboardResponse`. Error: `400`, `401`, `403`, `503`.

---

## 4. Workspace Data, Excel, Backup & Migration

### `HEAD / GET / PUT / POST /api/workspace/dataset`
- **Source:** `src/app/api/workspace/dataset/route.ts` · **Test:** `route.test.ts`
- **`HEAD`** (hosted only, any active role): `200` kosong dengan header `X-Workspace-Revision`, `X-Workspace-Account`, `Cache-Control: private, no-store`.
- **`GET`** (local loopback atau active user): Local → `200 { dataset, source: "local_file" }`; Hosted → baca paralel `sharedRevision` + 16 tabel, verifikasi ulang revisi (`409` bila berubah) → `200 { dataset, revision, accountId }` + `Server-Timing`.
- **`PUT`** (local loopback atau admin/PM): Body `{ dataset (assertWorkspace), expectedWorkspaceUpdatedAt, expectedAccountId? }`. Memanggil `protectExcelEntries()` lalu `updateLocalWorkspace()` atau RPC `save_workspace_edits()`. Response `200 { workspaceUpdatedAt }` (lokal) atau `{ revision }` (hosted). Error: `400`, `401`, `403`, `409`, `500`.
- **`POST`** (local loopback only, `403` lainnya): Body `{ initialize: true }`. Membuat workspace lokal kosong → `200 { created: true }` / `409`.

### `DELETE /api/workspace/activities`
- **Source:** `src/app/api/workspace/activities/route.ts`
- **Auth:** Local loopback atau `administrator` / `project_manager`.
- **Body (Zod):** `{ projectIds?, groupIds?, activityIds?, reviewedImpact }` atau `{ ids (min 1), reviewedImpact }` (maks 5000/list).
- **Behavior:** Hitung ulang `hierarchicalDeletionImpact`, tolak jika ada blocker atau impact berubah (`409`). Lokal: snapshot lalu hapus. Hosted: RPC `delete_timeline_hierarchy` (`40001` → `409`).
- **Response:** `200 { workspaceUpdatedAt }`.

### `POST / PUT / DELETE /api/workspace/excel-import`
- **Source:** `src/app/api/workspace/excel-import/route.ts` · **Test:** `route.test.ts`
- **`POST`** (Admin hosted / local loopback; multipart max `8.25 MiB`, `.xlsx` ≤ `8 MiB`):
  - `action="review"`: parse workbook + load workspace → `200 { book, base, revision }`.
  - `action="snapshot"`: simpan snapshot pra-impor terverifikasi → `200 { saved: true }`.
  - `action="confirm"`: butuh `revision`, `fingerprint`, `options`, `replaceConfirmed="yes"` (bila replace). Snapshot terverifikasi → cek revisi (`409`) → RPC `apply_timeline_import*` → verifikasi baris `import_batches` (`503` jika gagal) → `200 { batch, skipped, snapshotId?, workspaceUpdatedAt? }`.
- **`PUT`** (Admin): Edit alias proyek `{ projectId, aliases (<=64), previous }` → optimistic check (`409`) → RPC `apply_timeline_import` → `200 { saved: true }`.
- **`DELETE`** (local loopback only): `{ revision: ISO datetime }` → restore dari `backups/import-<ts>.json` → `200 { saved: true }` / `409`.

### `GET /api/workspace/backup`
- **Source:** `src/app/api/workspace/backup/route.ts`
- **Auth:** Admin (atau local loopback bila `?operation` tidak ada).
- **Params:** Optional `operation` (64-char hex SHA-256) untuk mengunduh pre-import snapshot terverifikasi dari bucket privat `workspace-snapshots`.
- **Response:** `200` JSON attachment (`Cache-Control: no-store`). Tanpa `operation`: berisi `dataset`, `pushReports`, `mailjet`, dan `counts`. Error: `401`, `403`, `503`.

### `POST /api/workspace/migrate`
- **Source:** `src/app/api/workspace/migrate/route.ts`
- **Auth:** `administrator`.
- **Body:** `{ dataset (assertWorkspace), confirmed: true }`.
- **Side Effect:** Menulis snapshot source & target ke `dataDirectory()/backups/` (*catatan P1: membutuhkan filesystem writable*), lalu memanggil RPC `migrate_workspace_snapshot`.
- **Response:** `200 { insertedCounts }`.

---

## 5. Push Notification & Mailjet APIs

### `GET / PUT /api/workspace/push-notification-report`
- **Source:** `src/app/api/workspace/push-notification-report/route.ts`
- **Auth:** Local loopback atau hosted (`GET`: semua active; `PUT`: `administrator` / `project_manager`).
- **Params:** `period` (`YYYY-MM`).
- **`GET`:** `200 { rows, revision }` (`Cache-Control: no-store`). Periode kosong → `{ rows: [], revision: null }`.
- **`PUT`:** Body `{ rows, revision: uuid|null, nextRevision: uuid }` (`revision !== nextRevision`, unique row UUIDs, tanpa `\0`). Optimistic lock + idempotent retry (`409` konflik). Returns `200 { revision }`.

### `GET / POST /api/workspace/mailjet`
- **Source:** `src/app/api/workspace/mailjet/route.ts` (`runtime = "nodejs"`, `maxDuration = 300`) · **Test:** `route.test.ts`
- **Auth:** Local loopback (role `administrator`) atau hosted active (`GET`: all; `POST sync`: admin+PM; `POST test|save|disconnect`: admin).
- **`GET ?stream=1`:** Attach ke in-memory SSE stream (`204` jika tidak aktif, `200 text/event-stream` + keep-alive 15s).
- **`GET ?creative=<id>[&refresh=1]`:** Validasi ID `/^[1-9]\d{0,29}$/`. Fetch/cache kreatif tersanitasi `parse5` + gambar `*.mjt.lu` → `200 CreativeResult`. Error: `400`, `404`, `409`, `422`, `429`, `502`, `503`, `504`.
- **`GET [?period=YYYY-MM|all]`:** `200 { status, campaigns }` (`no-store`).
- **`POST`** (`Content-Type` diawali `"application/json"` exact → else `415`):
  - `{ action: "test", credentials? }` → `200 { message }`
  - `{ action: "save", credentials: { apiKey, secretKey } }` → test + enkripsi AES-256-GCM → `200 { message }`
  - `{ action: "disconnect" }` → hapus kredensial (data kampanye dipertahankan) → `200 { message }`
  - `{ action: "sync", period?: "YYYY-MM" }` → bila `Accept: text/event-stream` stream `progress`/`complete`/`failure`, else tunggu selesai → `200 { message }`. Konflik sync berjalan → `409`.

---

### `GET / POST /api/workspace/webpushr`
- **Source:** `src/app/api/workspace/webpushr/route.ts` (`runtime = "nodejs"`) · **Test:** `route.test.ts`
- **Auth:** Local loopback (role `administrator`) atau hosted active (`GET`: all active roles; `POST`: **`administrator` only**, `403` untuk PM/Viewer, Origin check pada `POST` hosted).
- **Headers:** `Cache-Control: private, no-store`. `POST` wajib `Content-Type: application/json` (`415`).
- **`GET`:** Mengembalikan `WebpushrStatus` aman (`state`, `connected`, `credentialsConfigured`, `encryptionReady`, `storageMode`, `websiteName`, `websiteUrl`, `timezone`, `defaultDeliveryTime`, `defaultAudience`, `verifiedAt`, `updatedAt`, `permissions`). Tidak pernah mengembalikan plaintext/encrypted credentials, keys, atau header auth.
- **`POST`** (discriminated union `webpushrActionSchema`):
  - `{ action: "test", credentials? }` → verifikasi ke `POST https://api.webpushr.com/v1/authentication` tanpa mengubah konfigurasi aktif.
  - `{ action: "save", websiteName, websiteUrl, credentials, preferences? }` → verifikasi dulu di server, enkripsi AES-256-GCM, lalu simpan.
  - `{ action: "replace_credentials", websiteName?, websiteUrl?, credentials }` → verifikasi dulu di server sebelum menimpa konfigurasi aktif.
  - `{ action: "update_preferences", websiteName?, websiteUrl?, timezone, defaultDeliveryTime, defaultAudience }` → tidak memerlukan input ulang credentials.
  - `{ action: "disconnect" }` → hapus koneksi Webpushr dari FynFlow saja.
- **Errors:** `400`, `403`, `415`, `422` (invalid credentials), `429` (rate limit 1 req/s), `502`/`504` (provider unavailable/timeout), `503` (missing encryption key / storage error).

---

### `GET / POST /api/workspace/webpushr/campaigns`
- **Source:** `src/app/api/workspace/webpushr/campaigns/route.ts` (`runtime = "nodejs"`) · **Test:** `route.test.ts`
- **Auth:** Local loopback atau hosted active (`GET`: all active roles; `POST`: `administrator` & `project_manager`, `403` untuk `management_viewer`, Origin check pada `POST` hosted).
- **Headers:** `Cache-Control: private, no-store`. `POST` wajib `Content-Type: application/json` (`415`).
- **`GET`:** `?id=<uuid>` (detail 1 campaign) atau `?period=YYYY-MM|all&scope=scheduler|history|all&timezone=<IANA>` → `{ campaigns, period, timezone, summary }`.
- **`POST`** (discriminated union `campaignActionSchema`; field `status` ditolak dari client):
  - `{ action: "create_draft", draft }` → `201 { campaign, message }` (status dipaksa `draft`, `providerCampaignId: null`).
  - `{ action: "update_draft", id, revision, draft }` → `200 { campaign, message }` (`409` bila non-draft atau revisi stale).
  - `{ action: "duplicate_draft", id }` → `201 { campaign, message }` (ID baru, ` (Copy)`, `draft`, `providerCampaignId: null`).
  - `{ action: "delete_draft", id, revision? }` → `200 { deleted: true, message }` (`409` bila non-draft atau revisi stale).
  - `{ action: "bulk_delete_drafts", items: { id, revision? }[] }` → `200 { deletedIds, skipped, message }`.
  - `{ action: "attach_draft_images", items }` → `200 { updatedIds, skipped, message }` (mengganti gambar menginvalidasi review konten sebelumnya).
  - `{ action: "bulk_update_drafts", items }` → `200 { updatedIds, conflicts, failed, message }` (perubahan substantif menginvalidasi review; perubahan tanggal/waktu/nama/remarks mempertahankan approval konten).
  - `{ action: "confirm_review", id, revision, confirmed: true, reason?, confirmImage? }` → `200 { campaign, message }` (server menghitung ulang SHA-256 `reviewed_content_fingerprint`; menolak `pending`/`rejected` dengan `400`; tidak pernah memodifikasi `source_approval_status`).
  - `{ action: "confirm_image", id, revision, resolution: "confirm_current" | "confirm_no_image" }` → `200 { campaign, message }`.
- **Errors:** `400`, `403`, `404`, `409`, `415`, `500`, `503`.

### Bulk Scheduling Queue Endpoints (`/api/workspace/webpushr/batches/**` — Phase 6.2)
Hosted Supabase only (`403` di local loopback), `Cache-Control: private, no-store`, CSRF Origin check pada `POST`. Mutasi memerlukan `administrator`/`project_manager` (`canEditTimeline()`); `confirm`, `process`, `resume`, `retry` wajib **keduanya** `WEBPUSHR_DELIVERY_ENABLED=true` dan `WEBPUSHR_BULK_DELIVERY_ENABLED=true`.
- `POST /api/workspace/webpushr/batches/preflight` — Validasi bulk server-side + ringkasan (tanpa publikasi gambar / call provider).
- `POST /api/workspace/webpushr/batches` — Membuat batch `pending_confirmation` idempoten berdasarkan `operationId`.
- `GET /api/workspace/webpushr/batches` — Daftar batch terpaginasi (`?limit=&offset=&activeOnly=true`) untuk Batch History & refresh recovery (Viewer boleh baca).
- `POST /api/workspace/webpushr/batches/simulate` — Simulasi offline terisolasi (local dev atau `WEBPUSHR_ALLOW_SIMULATION=true`; tanpa kredensial, DB produksi, maupun panggilan eksternal).
- `GET /api/workspace/webpushr/batches/[batchId]` — Status batch, items, dan `hasMore` (`executionModel: "bounded_serverless_resume"`).
- `POST /api/workspace/webpushr/batches/[batchId]/confirm` — Konfirmasi eksplisit (`confirmed: true`) → `queued`.
- `POST /api/workspace/webpushr/batches/[batchId]/process` — Bounded sequential step (`maxDuration: 60`, default `20 s` / `10` item); panggil ulang bila `hasMore: true`.
- `POST /api/workspace/webpushr/batches/[batchId]/pause` — Jeda pengambilan item baru.
- `POST /api/workspace/webpushr/batches/[batchId]/resume` — Lanjutkan batch `paused` setelah validasi ulang izin, flag, dan koneksi.
- `POST /api/workspace/webpushr/batches/[batchId]/stop` — Batalkan hanya item `pending` (belum disubmit).
- `POST /api/workspace/webpushr/batches/[batchId]/retry` — Retry eksplisit hanya item `failed` (definitive rejection).

### Campaign Status Sync Endpoints (`/api/workspace/webpushr/campaigns/**` — Phase 7.1)
`Cache-Control: private, no-store`, CSRF Origin check pada `POST`. Mutasi memerlukan `administrator`/`project_manager` (`canEditTimeline()`) dan **`WEBPUSHR_STATUS_SYNC_ENABLED=true`** (independen dari delivery flags; diblokir `403` di mode lokal).
- `GET /api/workspace/webpushr/campaigns/stats?period=YYYY-MM&timezone=...` — Cached bulk stats snapshot per periode (menghilangkan N+1, membuang `connectionFingerprint`, tanpa memanggil provider; Viewer boleh baca; mode lokal mengembalikan snapshot kosong bersih).
- `GET /api/workspace/webpushr/campaigns/[campaignId]/stats` — Membaca snapshot cached DB saja (Viewer boleh baca; tidak pernah memanggil provider; mode lokal mengembalikan snapshot kosong bersih).
- `POST /api/workspace/webpushr/campaigns/[campaignId]/sync` — Manual single read-only status sync (`provider_campaign_id` diambil server-side; menolak parameter URL/kredensial bebas).
- `POST /api/workspace/webpushr/campaigns/sync` — Manual bounded sequential bulk sync (`maxItems <= 20`, `timeBudgetMs <= 25 s`, shared rate slot `1100 ms`).
- `GET /api/cron/webpushr-status-sync` — Automatic daily status sync cron endpoint (`maxDuration: 35`, Bearer `WEBPUSHR_STATUS_SYNC_CRON_SECRET`, wajib `WEBPUSHR_STATUS_SYNC_ENABLED=true` & `WEBPUSHR_AUTO_SYNC_ENABLED=true`, atomic lock `webpushr_status_sync_lock`, safe summary).
- `GET /api/workspace/webpushr/reports?period=YYYY-MM&source=manual|webpushr|combined&timezone=Asia/Jakarta` — Virtual read-only reporting projection (Phase 8.1; pagination lengkap tanpa silent truncation, `Cache-Control: private, no-store`, membuang internal `connectionFingerprint`, Viewer boleh baca, kompatibel mode lokal tanpa Supabase/Webpushr).

---

## 6. Klaarin MCP & Cron Endpoints

Semua rute Klaarin menetapkan `runtime = "nodejs"`, `Cache-Control: private, no-store`, dan (untuk `POST` admin) mengecek `origin === getAppOrigin(request)` (`403` jika tidak cocok). Tidak ada backend mock lokal pada ketujuh endpoint ini.

| Endpoint | Methods | MaxDur | Action / Query & Behavior |
|---|---|---|---|
| `/api/workspace/klaarin` | `GET`, `POST` | `40s` | Admin. `GET`: status `KlaarinConnectionSummary`. `POST` (JSON string literal): `"connect"` \| `"upgrade"` (buat URL OAuth + cookie `fynflow-klaarin-oauth`), `"test"` \| `"projects"` (uji koneksi / discover proyek via MCP). |
| `/api/workspace/klaarin/callback` | `GET` | `40s` | Admin + cookie `fynflow-klaarin-oauth`. Query `state`, `code`, `error`. Tukar PKCE code → verify MCP → simpan `klaarin_mcp_connection` → `303 /integration?klaarin=connected|<code_err>`. |
| `/api/workspace/klaarin/projects` | `GET`, `POST` | `40s` | `GET`: semua role aktif (non-admin menerima `items: []`, `history: []`). `POST` (Admin): `{ action: "sync" | "link" | "register" | "unlink" | "ignore" }`. Mapping memakai RPC `approve_klaarin_project_link`, `register_klaarin_project`, `unlink_klaarin_project_link`. |
| `/api/workspace/klaarin/tasks` | `GET`, `POST` | `60s` | Admin. `GET`: filter `projectId`, `search`, `status`, `assigneeId`, `page` (size 25) via `read_klaarin_task_directory`. `POST`: `{ action: "approve" }` (legacy) atau `{ action: "sync", projectId, scope }` (stream `application/x-ndjson` `{ run }` / `{ error }`). |
| `/api/workspace/klaarin/workload` | `GET`, `POST` | `60s` | Admin. `GET`: `periodFrom`, `periodTo`. `POST`: `{ action: "select_teams" | "sync_teams" | "sync_workload" | "sync_calendar" | "sync_time_logs" }` (`sync_time_logs` stream `application/x-ndjson`). |
| `/api/workspace/klaarin/schedule` | `GET`, `POST` | `60s` | Admin. `GET`: `KlaarinAutomationOverview`. `POST`: `{ action: "toggle_auto_sync" | "run_now" | "retry" }`. |
| `/api/cron/klaarin-daily-sync` | `POST` | `60s` | Bearer `KLAARIN_CRON_SECRET` (`>=16` char, `timingSafeEqual`). Body opsional `{ trigger?: "cron"|"retry", runId?: uuid }`. Response `200` (`500` bila `run.status === "failed"`), `401`, `409`, `503`. |
