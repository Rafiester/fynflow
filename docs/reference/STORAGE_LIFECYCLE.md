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
| `webpushr-campaigns/v1/campaigns.json` | Draft & riwayat campaign Webpushr lokal | Aktif; atomik + UUID revision |
| `webpushr-campaigns/v1/assets.json` | Metadata gambar Webpushr lokal (checksum SHA-256, `publicToken`, `visibility`, `orphanedAt`, `deletionState`) | Aktif; terpisah dari binary `.webp` |
| `webpushr-campaigns/v1/asset-settings.json` & `cleanup-runs.json` | Preferensi retensi & maks 20 riwayat eksekusi cleanup lokal | Aktif; default `cleanupEnabled: false` |
| `webpushr-assets/v1/default/YYYY/MM/<uuid>.webp` *(atau `WEBPUSHR_ASSET_DIR`)* | Binary gambar campaign **WebP teroptimasi** (maks 500 px / 2 MB, tanpa original) untuk mode lokal & opsi provider `filesystem` (ADR-014) | Privat by default; retensi default `30 hari` pasca *verified delivery date* & grace period orphan `7 hari` pasca `orphanedAt` (cron produksi belum aktif otomatis) |

---

## 3. Supabase PostgreSQL & Storage Bucket

- **PostgreSQL (`default` workspace):**
  - 17 tabel core & reporting (backup tercakup pada ekspor JSON workspace).
  - `push_notification_reports` (per periode `YYYY-MM`).
  - 4 tabel Mailjet (dipetakan per `account_scope`; kreatif cascade delete ke kampanye).
  - 14 tabel Klaarin operasional (cache proyek/tugas/tim/time log/workload/holidays/sync runs; tidak dihapus saat proyek hilang dari Klaarin — ditandai `is_unavailable`).
  - `audit_logs` & `sync_logs` (catatan `TD-05`: `mockReportingRepository` memotong array in-memory ke 100/30 entri sebelum disimpan).
- **Browser Memory (Phase 5.2 ZIP Import):** Arsip ZIP gambar asli (`.zip`, maks `100 MB`) diproses murni di browser menggunakan lazy-loaded `jszip`, diekstrak berurutan ke WebP `500 px`, lalu **hanya** gambar unik (dideduplikasi via SHA-256) yang dipakai oleh campaign terpilih yang diunggah ke provider storage aktif (`POST /api/workspace/webpushr/assets`). Arsip ZIP asli maupun workbook `.xlsx` tidak pernah diunggah ke server atau Supabase Storage; seluruh `objectURL` sementara dicabut saat clear/close.
- **Supabase Storage Bucket `webpushr-campaign-images` (privat, `image/webp`, maks `2 MB`, ADR-014):**
  - Default hosted image storage Webpushr (tidak menggunakan bucket `workspace-snapshots`).
  - Path object: `v1/default/YYYY/MM/<asset-uuid>.webp` (`upsert: false`, server-only via official Storage API).
  - Restrictive RLS memblokir seluruh akses langsung `anon`/`authenticated`; streaming privat lewat `/api/workspace/webpushr/assets/[assetId]` dan publik token (`published` only) lewat `/api/webpushr/images/[publicToken]`.
  - Saat scheduling Phase 4 dimulai, aset dipublikasikan sementara sebelum request provider; rollback ke `private` dilakukan hanya pada penolakan definitif bila tidak dipakai campaign lain. Pada status `scheduling`, `schedule_unknown`, maupun `scheduled`, aset selalu **diproteksi** dari penghapusan.
  - Setiap asset menyimpan asal `storage_provider` & `storage_bucket` sehingga pergantian provider hanya memengaruhi upload baru tanpa migrasi otomatis.
- **Object Storage S3-Compatible (Opsional — Altare U3, AWS S3, Cloudflare R2, MinIO, Custom S3; ADR-015):**
  - Konfigurasi tersimpan di `object-storage/v1/connections.json` (lokal) atau `public.object_storage_connections` (hosted, server-only, terenkripsi AES-256-GCM dengan `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY`).
  - Format object key: `<prefix>/webpushr/v1/<workspace>/<YYYY>/<MM>/<uuid>.webp`.
  - Setiap aset tetap mengikat `storage_provider` + `storage_connection_id` asal; cleanup & rekonsiliasi selalu lewat koneksi asal tanpa silent fallback. Koneksi yang masih terikat/dipakai aset dilindungi dari perubahan lokasi maupun penghapusan. Detail penuh: [../integrations/OBJECT_STORAGE.md](../integrations/OBJECT_STORAGE.md).
- **Supabase Storage Bucket `workspace-snapshots` (privat, `application/json`):**
  - Path: `v1/default/excel-import/<operation-id-sha256>.json`.
  - Immutabel (`upsert: false`), diverifikasi ulang checksum SHA-256 sebelum RPC impor.
  - **Tanpa auto-cleanup:** semua snapshot (termasuk yang gagal pasca-upload) tersimpan permanen sampai dihapus manual oleh Administrator sesuai kebijakan retensi.
  - Tidak pernah menerbitkan public URL maupun signed URL; diunduh melalui `GET /api/workspace/backup?operation=<id>`.
