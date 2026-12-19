# Storage Lifecycle — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Peta seluruh lokasi penyimpanan data (browser, filesystem lokal, PostgreSQL, Supabase Storage), kepemilikan, retensi, dan risiko penghapusan.

---

## 1. Browser Storage

| Kunci / Media | Tipe | Isi | Retensi / Pembersihan |
|---|---|---|---|
| `pm-cortex-ui-prefs-v1` | `localStorage` | Tema (`light`/`dark`/`system`) & `sidebarDensity` | Permanen per browser |
| `pm-cortex-remember-email` | `localStorage` | Email login terakhir (tanpa token/password) | Permanen per browser |
| `pm-cortex:push-notifications:period:v1:<userId\|local>` | `localStorage` | Periode aktif terakhir Push Report | Permanen per browser |
| `pm-cortex:dataset:v2` | `localStorage` | Salinan legacy pra-server (tidak dipakai aktif) | Manual recovery saja |
| `pm-cortex:push-notifications:v1:<period>` | `localStorage` | Draf legacy pra-server | Manual recovery saja |
| `pm-cortex:dashboard-greeting-last-idx` | `sessionStorage` | Indeks sapaan dashboard terakhir | Sampai tab ditutup |
| `fynflow-klaarin-oauth` | HTTP-only Cookie | State PKCE terenkripsi AES-256-GCM (`/api/workspace/klaarin/callback`) | `maxAge: 600s` (10 menit), dihapus saat callback |
| Supabase SSR cookies | HTTP-only Cookies | Sesi login Supabase Auth (`secure` di produksi) | Dikelola `@supabase/ssr` |

---

## 2. Filesystem Lokal / Volume Persisten (`WORKSPACE_DATA_DIR` atau `.local/`)

Seluruh direktori dibuat dengan izin `0o700` dan berkas privat dengan `0o600` (atomic temp write + `fsync` + read-back verify + `rename`). Default dev: `.local/` bila sudah ada data lama, selain itu `~/.local/share/reporting-workspace/v1/`.

| Path Relatif | Isi | Retensi |
|---|---|---|
| `workspace/dataset.json` | Dataset timeline lokal (schema v2) | Aktif; ditimpa atomik dengan lock |
| `push-notifications/v1/<YYYY-MM>.json` | Draf Push Notification Report per periode | Aktif; ditimpa atomik dengan UUID revision |
| `backups/<reason>-<uuid>.json` / `import-<ts>.json` | Snapshot pra-impor, pra-hapus, dan pra-migrasi | **Tanpa auto-cleanup** (retensi manual) |
| `mailjet/<sha256(apiKey)>.json` | Snapshot kampanye & statistik Mailjet lokal | Aktif; dipertahankan saat disconnect |
| `mailjet/<sha256>.failure.json` | Kegagalan sinkronisasi terakhir | Ditimpa per sync |
| `mailjet/creative/<sha256>/<campaignId>/draft-<draftId>.json` | Cache kreatif HTML + gambar base64 tersanitasi | Dipertahankan kecuali refresh berhasil |
| `mailjet-credentials/connection.json` | Envelope AES-256-GCM kredensial Mailjet lokal | Dihapus saat disconnect |
| `mailjet-keys/v1.key` | Kunci acak 32-byte lokal (tidak pernah di backup JSON) | **Jangan hapus bila masih connected** |

---

## 3. Supabase PostgreSQL & Storage Bucket

- **PostgreSQL (`default` workspace):**
  - 17 tabel core & reporting (backup tercakup pada ekspor JSON workspace).
  - `push_notification_reports` (per periode `YYYY-MM`).
  - 4 tabel Mailjet (dipetakan per `account_scope`; kreatif cascade delete ke kampanye).
  - 14 tabel Klaarin operasional (cache proyek/tugas/tim/time log/workload/holidays/sync runs; tidak dihapus saat proyek hilang dari Klaarin — ditandai `is_unavailable`).
  - `audit_logs` & `sync_logs` (catatan `TD-05`: `mockReportingRepository` memotong array in-memory ke 100/30 entri sebelum disimpan).
- **Supabase Storage Bucket `workspace-snapshots` (privat, `application/json`):**
  - Path: `v1/default/excel-import/<operation-id-sha256>.json`.
  - Immutabel (`upsert: false`), diverifikasi ulang checksum SHA-256 sebelum RPC impor.
  - **Tanpa auto-cleanup:** semua snapshot (termasuk yang gagal pasca-upload) tersimpan permanen sampai dihapus manual oleh Administrator sesuai kebijakan retensi.
  - Tidak pernah menerbitkan public URL maupun signed URL; diunduh melalui `GET /api/workspace/backup?operation=<id>`.
