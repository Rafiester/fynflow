# Webpushr Deployment Checklist — Vercel + Supabase

> Terakhir diperbarui: **2026-12-20** · Target: **Vercel** + **Supabase Auth / PostgreSQL / Storage** (ADR-014) · Lokal: **Local Filesystem**

Dokumen ini menjadi panduan checklist deployment produksi untuk FynFlow beserta seluruh fitur **Webpushr** (Phase 1–3.4). Jangan pernah mengisi dokumen atau repository dengan credential asli.

---

## 1. Environment Variables Checklist

### A. Existing Required Variables (Vercel Production)

| Variable Name | Purpose | Req/Opt | Build/Runtime | Visibility | Example Placeholder | How to Obtain / Generate |
|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Origin HTTPS publik untuk redirect Auth, undangan, dan reset password | Required | Build & Runtime | Public | `https://fynflow.example.com` | Domain produksi Vercel / custom domain (tanpa trailing slash) |
| `NEXT_PUBLIC_SUPABASE_URL` | URL proyek Supabase produksi | Required | Build & Runtime | Public | `https://your-project-ref.supabase.co` | Supabase Dashboard → Project Settings → Data API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key Supabase untuk klien dengan RLS | Required | Build & Runtime | Public | `sb_publishable_replace_me` | Supabase Dashboard → Project Settings → API Keys |
| `SUPABASE_SECRET_KEY` | Kunci server privileged (Admin API, Storage API, migrasi) | Required | Runtime | Secret | `sb_secret_replace_me` | Supabase Dashboard → Project Settings → API Keys *(legacy fallback: `SUPABASE_SERVICE_ROLE_KEY`)* |
| `WORKSPACE_SNAPSHOT_BACKEND` | Backend snapshot pra-impor Excel & pra-migrasi workspace | Required | Runtime | Server Config | `supabase` | Default otomatis `supabase` saat `VERCEL=1` |

### B. New Webpushr Required Variables

| Variable Name | Purpose | Req/Opt | Build/Runtime | Visibility | Example Placeholder | How to Obtain / Generate |
|---|---|---|---|---|---|---|
| `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY` | Kunci AES-256-GCM 32-byte Base64 untuk mengenkripsi kredensial Webpushr (terpisah dari Mailjet) | Required *(bila memakai Webpushr)* | Runtime | Secret | `replace_with_base64_32_byte_key` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |

### C. Optional Webpushr & Platform Variables

| Variable Name | Purpose | Req/Opt | Build/Runtime | Visibility | Example Placeholder | How to Obtain / Generate |
|---|---|---|---|---|---|---|
| `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_VERSION` | Versi kunci aktif untuk rotasi kredensial Webpushr | Optional | Runtime | Server Config | `1` | Integer `1`–`999` (default `1`) |
| `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_V2` *(`_V<N>`)* | Kunci baru 32-byte Base64 saat rotasi kunci | Optional | Runtime | Secret | `replace_with_new_base64_32_byte_key` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `WEBPUSHR_STORAGE_PROVIDER` | Default awal provider gambar campaign (`supabase` atau `filesystem`) | Optional | Runtime | Server Config | `supabase` | Default `supabase` di mode hosted; dapat diubah Admin di UI |
| `WEBPUSHR_SUPABASE_BUCKET` | Nama bucket privat Supabase Storage untuk gambar campaign | Optional | Runtime | Server Config | `webpushr-campaign-images` | Harus cocok dengan migrasi `20261220000500_webpushr_supabase_storage.sql` |
| `WEBPUSHR_ASSET_PUBLIC_BASE_URL` | Origin HTTPS publik terpercaya untuk URL `/api/webpushr/images/<token>` (Phase 4) | Optional *(wajib saat Phase 4)* | Runtime | Server Config | `https://fynflow.example.com` | Domain produksi HTTPS (menolak `http://` & `localhost`) |
| `WEBPUSHR_ASSET_MAX_STORAGE_MB` | Kuota aplikasi gambar campaign Webpushr sebelum upload ditolak (`507`) | Optional | Runtime | Server Config | `500` | Bilangan bulat MB (default `500`; bukan kapasitas disk Supabase) |
| `WEBPUSHR_ASSET_RETENTION_DAYS` | Default retensi gambar setelah *verified delivery date* | Optional | Runtime | Server Config | `30` | Default `30` hari; dapat diubah dinamis di UI Admin |
| `WEBPUSHR_DELIVERY_ENABLED` | Feature flag live scheduling (`POST /v1/notification/send/all`) | Optional *(default `false`)* | Runtime | Server Config | `false` | Set `"true"` hanya setelah kredensial, URL HTTPS gambar, dan uji coba siap |
| `WEBPUSHR_BULK_DELIVERY_ENABLED` | Feature flag independen khusus bulk scheduling queue | Optional *(default `false`)* | Runtime | Server Config | `false` | Harus bernilai `"true"` bersama `WEBPUSHR_DELIVERY_ENABLED` untuk bulk live |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY` | Kunci enkripsi Mailjet hosted (jika memakai Mailjet) | Optional | Runtime | Secret | `replace_with_base64_32_byte_key` | `openssl rand -base64 32` |
| `KLAARIN_MCP_WORKSPACE_ID` | ID workspace Klaarin MCP (jika memakai Klaarin) | Optional | Runtime | Server Config | `your-klaarin-workspace-id` | Pengaturan workspace Klaarin |
| `KLAARIN_MCP_ENCRYPTION_KEY` | Kunci enkripsi token OAuth Klaarin MCP | Optional | Runtime | Secret | `replace_with_base64_32_byte_key` | `openssl rand -base64 32` |

### D. Cron-Specific Variables

| Variable Name | Purpose | Req/Opt | Build/Runtime | Visibility | Example Placeholder | How to Obtain / Generate |
|---|---|---|---|---|---|---|
| `WEBPUSHR_CLEANUP_CRON_SECRET` | Bearer secret (`timingSafeEqual`, min 16 char) untuk `POST /api/cron/webpushr-asset-cleanup` | Optional *(wajib bila mengaktifkan cron cleanup)* | Runtime | Secret | `replace_with_long_random_secret` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` (juga simpan di Supabase Vault `webpushr_asset_cleanup_secret`) |
| `KLAARIN_CRON_SECRET` | Bearer secret untuk `POST /api/cron/klaarin-daily-sync` | Optional *(wajib bila mengaktifkan cron Klaarin)* | Runtime | Secret | `replace_with_long_random_secret` | String acak ≥16 char (juga simpan di Supabase Vault `klaarin_daily_sync_secret`) |

### E. Local-Only Variables *(Jangan Set di Vercel Production)*

| Variable Name | Purpose |
|---|---|
| `NEXT_PUBLIC_LOCAL_USER_NAME` | Nama tampilan default saat mode demo lokal tanpa Supabase |
| `MAILJET_API_KEY` / `MAILJET_SECRET_KEY` | Kredensial loopback lokal tanpa Supabase (di produksi simpan lewat UI Integration Center) |

### F. Variables Not Needed on Vercel (with Supabase Storage)

| Variable Name | Alasan Tidak Diperlukan |
|---|---|
| `WORKSPACE_DATA_DIR` | Snapshot pra-impor Excel dan pra-migrasi workspace otomatis memakai bucket privat `workspace-snapshots` saat `VERCEL=1` |
| `WEBPUSHR_ASSET_DIR` | Gambar campaign Webpushr otomatis memakai bucket privat `webpushr-campaign-images` (ADR-014); opsi *Local Filesystem* otomatis dinonaktifkan di Vercel |

---

## 2. Sequential Setup Guide (Supabase → Vercel)

### Langkah 1 — Supabase Database & Storage Migrations
1. Pastikan backup database staging/produksi tersedia.
2. Terapkan migrasi Webpushr secara berurutan (setelah migrasi core 1–22):
   1. `20261220000100_webpushr_connection.sql`
   2. `20261220000200_webpushr_campaigns.sql`
   3. `20261220000300_webpushr_campaign_assets.sql`
   4. `20261220000400_webpushr_asset_cleanup.sql`
   5. `20261220000500_webpushr_supabase_storage.sql`
   6. `20261220000600_webpushr_campaign_scheduling.sql`
   7. `20261220000700_webpushr_campaign_imports.sql`
   8. `20261220000800_object_storage_connections.sql`
   9. `20261220000900_webpushr_approval_protection.sql`
   10. `20261220001000_webpushr_schedule_batches.sql`
   *(Catatan Phase 6.3: UI `Schedule All` & `Scheduling Batches` membutuhkan migrasi 1–10; keep `WEBPUSHR_DELIVERY_ENABLED=false` dan `WEBPUSHR_BULK_DELIVERY_ENABLED=false` hingga verifikasi owner selesai.)*
3. Verifikasi di Supabase Dashboard → **Storage** bahwa terdapat dua bucket **Private**:
   - `workspace-snapshots` (`application/json`)
   - `webpushr-campaign-images` (`image/webp`, max `2 MB`)
4. Verifikasi RLS aktif pada seluruh tabel `public` (`webpushr_connection`, `webpushr_campaigns`, `webpushr_campaign_assets`, `webpushr_asset_settings`, `webpushr_asset_cleanup_runs`).

### Langkah 2 — Vercel Environment & Deployment
1. Set seluruh variabel pada **Bagian A & B** (dan **C/D** sesuai kebutuhan) di **Vercel → Project Settings → Environment Variables**.
2. Pastikan Node.js Version = **24.x** dan **Fluid Compute** aktif untuk Mailjet sync (`maxDuration = 300`).
3. Deploy aplikasi ke Vercel Staging/Production.
4. Perbarui **Supabase Auth → URL Configuration** (`Site URL` & `Redirect URLs`: `/auth/callback`, `/auth/confirm`, `/reset-password`).

### Langkah 3 — Post-Deploy Verification (Manual)
1. Login sebagai **Administrator**.
2. Buka **Integration Center → Webpushr → Configuration**: masukkan Website Name, Website URL, REST API Key, dan Authentication Token → **Test Connection** → **Save Configuration**.
3. Buka **Integration Center → Webpushr → Image Storage**: pastikan **Active Provider** = `Supabase Storage` (`webpushr-campaign-images`), lalu klik **Test Storage** dan pastikan **Read access: Verified** dan **Write access: Verified**.
4. *(Opsional)* Unggah satu gambar draft di **Push Notification → Campaign Scheduler** → **Save Draft** → refresh halaman → pastikan thumbnail & preview tetap tampil.

### Langkah 4 — Aktivasi Cron Cleanup Otomatis *(Opsional, Manual)*
1. Simpan `webpushr_asset_cleanup_url` (`https://<domain>/api/cron/webpushr-asset-cleanup`) dan `webpushr_asset_cleanup_secret` (identik dengan `WEBPUSHR_CLEANUP_CRON_SECRET`) di Supabase Vault.
2. Uji `POST /api/cron/webpushr-asset-cleanup` dengan `{ "mode": "dry_run" }`.
3. Aktifkan template `cron.schedule('webpushr-asset-cleanup', '0 19 * * *', ...)` (`02:00 WIB`) dari komentar akhir `20261220000400_webpushr_asset_cleanup.sql`.
4. Aktifkan toggle **Enable Automatic Cleanup** di **Image Storage** lalu simpan preferensi.
