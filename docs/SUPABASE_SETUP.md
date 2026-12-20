# Panduan Setup Supabase A–Z — FynFlow

> **Catatan Rekonsiliasi Audit Phase 0 (2026-12-20):** Beberapa bagian di bawah (hitungan "12 Migrasi", status RLS `mailjet_*`/`projects`, klaim `is_active_user()`, dan jadwal via Edge Functions) sudah tertinggal dibanding kode aktual `main` @ `f4605e5` (**22 migrasi**, tabel Mailjet & Klaarin server-only, `pg_cron` + `pg_net` ke `/api/cron/klaarin-daily-sync`). Gunakan [DATABASE.md](DATABASE.md), [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md), dan [BASELINE_AUDIT.md](BASELINE_AUDIT.md) sebagai referensi terbaru.

Panduan ini menjelaskan langkah demi langkah pembuatan project Supabase, penerapan seluruh migrasi database PostgreSQL, konfigurasi Supabase Auth, verifikasi Row Level Security (RLS), hingga arsitektur Edge Functions & Cron untuk **FynFlow**.

## Daftar Isi

- [1. Pembuatan Project Supabase](#1-pembuatan-project-supabase)
- [2. Mengambil Project URL & API Keys](#2-mengambil-project-url--api-keys)
- [3. Inisialisasi Database & Penerapan 12 Migrasi](#3-inisialisasi-database--penerapan-12-migrasi)
- [4. Konfigurasi Supabase Authentication](#4-konfigurasi-supabase-authentication)
- [5. Membuat Akun Administrator Pertama (Bootstrap)](#5-membuat-akun-administrator-pertama-bootstrap)
- [6. Row Level Security (RLS) & Verifikasi](#6-row-level-security-rls--verifikasi)
- [7. Supabase Storage](#7-supabase-storage)
- [8. Edge Functions & Scheduled Jobs (Klaarin vs Mailjet)](#8-edge-functions--scheduled-jobs-klaarin-vs-mailjet)

---

## 1. Pembuatan Project Supabase

1. Buka [https://supabase.com](https://supabase.com) dan buat akun baru (atau masuk dengan akun GitHub / organisasi Anda).
2. Klik **New Project** pada Organization yang diinginkan.
3. Isi detail project:
   - **Name:** `fynflow-prod` (atau `fynflow-staging` untuk lingkungan uji).
   - **Database Password:** Buat password kuat yang panjang (simpan di Password Manager — diperlukan jika menggunakan koneksi langsung/CLI).
   - **Region:** Pilih region terdekat dengan pengguna Indonesia, misalnya **Southeast Asia (Singapore — `ap-southeast-1`)** untuk latensi terendah dari WIB (`Asia/Jakarta`).
4. Klik **Create new project** dan tunggu 1–2 menit hingga provisioning selesai.

---

## 2. Mengambil Project URL & API Keys

Setelah project aktif, buka **Project Settings** (ikon gerigi di kiri bawah):

1. **Project URL:** Buka **Data API** (atau **API**), salin **Project URL** (`https://<project-ref>.supabase.co`) → simpan ke `NEXT_PUBLIC_SUPABASE_URL`.
2. **API Keys:** Buka **API Keys**:
   - **Publishable key (`sb_publishable_...`):** Aman digunakan di browser bersama RLS → simpan ke `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
   - **Secret key (`sb_secret_...`):** Kunci berhak istimewa (*bypass RLS*, dipakai untuk undangan pengguna admin & penyimpanan kredensial Mailjet server-side) → simpan ke `SUPABASE_SECRET_KEY`.

> **Perbedaan Kritis:** Jangan pernah menaruh `SUPABASE_SECRET_KEY` (atau legacy `service_role` key) di variabel berawalan `NEXT_PUBLIC_`. Kunci ini hanya boleh dibaca di server Next.js (`src/lib/supabase/server.ts`).

---

## 3. Inisialisasi Database & Penerapan 12 Migrasi

Jalankan migrasi SQL di direktori `supabase/migrations/` secara berurutan:

| Urutan | Nama File Migrasi | Ringkasan Perubahan |
|---|---|---|
| 1 | `202612070001_init_pm_cortex_schema.sql` | 15 tabel inti workspace, indeks, trigger `updated_at`, dan 5 status default. *(Nama file tetap menggunakan `pm_cortex` demi konsistensi riwayat migrasi.)* |
| 2 | `202612070002_rls_and_security_policies.sql` | Skema non-ekspos `app_security` + fungsi role/status + aktifkan RLS di seluruh 15 tabel inti. |
| 3 | `202612080001_add_timeline_row_notes.sql` | Menambahkan kolom `notes` pada `public.timeline_rows`. |
| 4 | `202612080002_excel_timeline_import.sql` | Tabel `activity_groups`, `project_aliases`, RLS, dan fungsi impor Excel transaksional. |
| 5 | `202612080003_excel_timeline_replacement.sql` | RPC penggantian timeline Excel secara atomik. |
| 6 | `202612080004_timeline_activity_deletion.sql` | Tabel audit `app_security.deleted_timeline_activities` & RPC penghapusan aktivitas. |
| 7 | `202612080005_hierarchical_timeline_deletion.sql` | RPC `public.delete_timeline_hierarchy` untuk bulk deletion Project, Group, dan Activity. |
| 8 | `20261208104117_push_notification_reports.sql` | Tabel `public.push_notification_reports` dan kebijakan RLS. |
| 9 | `20261208111358_mailjet_campaign_sync.sql` | Tabel `mailjet_connection` (server-only), `mailjet_campaigns`, dan `mailjet_account_snapshots`. |
| 10 | `20261208114946_mailjet_creative_cache.sql` | Tabel cache HTML kreatif `public.mailjet_creatives` beserta RLS. |
| 11 | `20261208134631_mailjet_sync_status.sql` | Kolom pelacakan progres & error sinkronisasi pada `public.mailjet_connection`. |
| 12 | `20261208190432_protect_workspace_migration.sql` | Revisi workspace, simpan atomik sesuai RLS, dan migrasi snapshot dengan pemeriksaan konflik. |
| 13 | `20261209061624_grant_workspace_migration_privileges.sql` | Hak akses server untuk migrasi workspace. |
| 14 | `20261209073039_repair_production_database_permissions.sql` | Hak akses tabel dan fungsi untuk operasi produksi. |
| 15 | `20261209082415_protect_last_active_administrator.sql` | Perlindungan terhadap penghapusan Administrator aktif terakhir. |
| 16 | `20261210071315_workspace_snapshot_bucket.sql` | Bucket snapshot impor Excel privat dan kebijakan yang membatasi akses ke server. |

### Opsi A — Menggunakan Supabase CLI (Direkomendasikan)

```bash
# 1. Instal Supabase CLI (macOS dengan Homebrew)
brew install supabase/tap/supabase
# Atau via npx tanpa instal global (macOS & Windows):
# npx supabase --version

# 2. Login ke akun Supabase
npx supabase login

# 3. Tautkan repository lokal ke project Supabase Anda
# (Ganti <project-ref> dengan ID di URL dashboard Supabase Anda)
npx supabase link --project-ref <project-ref>

# 4. Terapkan seluruh migrasi ke database remote secara berurutan
npx supabase db push

# 5. Verifikasi daftar migrasi yang sudah diterapkan
npx supabase migration list
```

### Opsi B — Menggunakan Supabase Dashboard SQL Editor (Manual)

Jika tidak menggunakan CLI, buka **SQL Editor → New Query** di Dashboard Supabase, lalu jalankan file di `supabase/migrations/` satu per satu sesuai urutan tabel.

### Data Seed Pengembangan vs Data Produksi

- Migrasi `202612070001_init_pm_cortex_schema.sql` hanya mengisi **5 status aktivitas default** (*Not Started*, *On Progress*, *Review*, *Done*, *Pending*).
- **Tidak ada file `seed.sql` demo yang otomatis masuk ke produksi.** Data proyek/tugas demo tidak dipakai saat hidrasi.
- Jika ingin memindahkan dataset timeline dari backup JSON lokal ke Supabase, gunakan tombol terkontrol **Settings → Workspace Backup & Migration → Migrate Local Data to Supabase** (hanya Administrator).

### Verifikasi Inisialisasi Database

Jalankan query berikut di **SQL Editor** untuk memastikan seluruh tabel telah terbuat dan RLS aktif:

```sql
select schemaname, tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;
```

Pastikan seluruh tabel di skema `public` menampilkan `rowsecurity = true`.

---

## 4. Konfigurasi Supabase Authentication

FynFlow menggunakan autentikasi berbasis undangan (invite-only) yang tervalidasi penuh di server (`src/proxy.ts`).

### 4.1 Nonaktifkan Pendaftaran Publik

1. Buka **Authentication → Providers → Email**.
2. Pastikan **Enable Email provider** aktif (`ON`).
3. Matikan **Allow new users to sign up** (`OFF`).
   - *Alasan:* Pengguna internal hanya boleh ditambahkan oleh Administrator melalui halaman **User Management** (`POST /api/admin/users`) agar peran (`administrator`, `project_manager`, `management_viewer`) terkontrol secara ketat.

### 4.2 Konfigurasi Site URL & Redirect URLs

Buka **Authentication → URL Configuration**:

- **Site URL:**
  - Produksi: `https://<domain-produksi-anda>` (misalnya `https://fynflow.vercel.app`)
  - Pengembangan lokal saja: `http://localhost:3000`
- **Redirect URLs** (tambahkan seluruh path callback yang dipakai FynFlow):
  ```text
  http://localhost:3000/auth/callback
  http://localhost:3000/auth/confirm
  http://localhost:3000/reset-password
  http://127.0.0.1:3000/auth/callback
  http://127.0.0.1:3000/auth/confirm
  http://127.0.0.1:3000/reset-password
  https://<domain-produksi-anda>/auth/callback
  https://<domain-produksi-anda>/auth/confirm
  https://<domain-produksi-anda>/reset-password
  ```

### 4.3 Alur Invite & Reset Password

- Tautan undangan dari **User Management** mengarahkan pengguna baru ke `/auth/callback?next=/reset-password` (atau `/auth/confirm?token_hash=...&type=invite`) agar mereka mengatur kata sandi sendiri sebelum masuk ke `/overview`.
- Tautan *Forgot Password* di `/forgot-password` juga mengarahkan ke `/auth/callback?next=/reset-password`.

---

## 5. Membuat Akun Administrator Pertama (Bootstrap)

FynFlow **tidak memiliki password default** di dalam kode sumber. Setelah migrasi selesai:

1. Di Supabase Dashboard, buka **Authentication → Users → Add user → Create new user**.
2. Masukkan email dan password Administrator pertama Anda, centang **Auto Confirm User**, lalu simpan.
3. Salin **User UID** (`id`) dari daftar pengguna tersebut.
4. Buka **SQL Editor** dan jalankan query bootstrap sekali jalan berikut:

```sql
insert into public.user_profiles (id, email, full_name, role, status)
values (
  '<AUTH_USER_UUID>',
  'admin@perusahaan-anda.com',
  'Administrator Utama',
  'administrator',
  'active'
)
on conflict (id) do update
set role = 'administrator',
    status = 'active';
```

5. Masuk ke `/login` menggunakan akun tersebut. Selanjutnya, Anda dapat mengundang **Project Manager** dan **Management Viewer** langsung dari menu **System → User Management** di FynFlow.

---

## 6. Row Level Security (RLS) & Verifikasi

> **Aturan Keras:** Jangan pernah menonaktifkan RLS pada tabel mana pun di produksi.

Ringkasan kebijakan RLS pada FynFlow (`202612070002_rls_and_security_policies.sql` dan migrasi lanjutan):

| Kelompok Tabel | `administrator` | `project_manager` | `management_viewer` | `deactivated` / `anon` |
|---|---|---|---|---|
| `user_profiles` | Baca & kelola semua | Baca profil sendiri | Baca profil sendiri | Ditolak |
| `workspace_settings`, `activity_statuses`, `project_integrations`, `task_mappings` | Baca & tulis | Baca saja | Baca saja | Ditolak |
| `projects`, `activity_groups`, `project_aliases`, `timeline_rows`, `timeline_entries`, `klaarin_tasks`, `team_members`, `time_entries`, `manual_overrides`, `push_notification_reports` | Baca & tulis | Baca & tulis | Baca saja | Ditolak |
| `mailjet_campaigns`, `mailjet_account_snapshots`, `mailjet_creatives` | Baca (tulis via server) | Baca (tulis via server) | Baca (tulis via server) | Ditolak |
| `mailjet_connection` (kredensial terenkripsi) | **Ditolak via klien** (hanya server via `SUPABASE_SECRET_KEY`) | **Ditolak via klien** | **Ditolak via klien** | Ditolak |

### Cara Memverifikasi RLS

1. Pastikan pengguna dengan role `management_viewer` bisa membuka `/overview`, `/timeline`, dan `/workload`, namun tombol edit tidak muncul dan permintaan `POST`/`DELETE` ke API mengembalikan HTTP `403`.
2. Pastikan akun dengan `status = 'deactivated'` langsung dikeluarkan saat mengakses halaman mana pun (ditangani oleh `src/proxy.ts` dan fungsi `app_security.is_active_user()`).
3. Pastikan query dari klien/anon ke `public.mailjet_connection` mengembalikan error izin atau 0 baris.

---

## 7. Supabase Storage

Migrasi `20261210071315_workspace_snapshot_bucket.sql` menyediakan bucket privat `workspace-snapshots` (`application/json`) untuk backend snapshot Excel di Vercel. Kebijakan restriktif mencegah akses bucket dan objek untuk `anon` dan `authenticated`, termasuk Administrator aplikasi yang mencoba akses langsung ke Storage. Unggah, verifikasi, dan unduh berjalan melalui server setelah pemeriksaan peran Administrator aktif. Gunakan [panduan backup dan pemulihan](MAINTENANCE.md#snapshot-impor-excel-di-supabase-storage).

Migrasi `20261220000500_webpushr_supabase_storage.sql` menyediakan bucket privat terpisah **`webpushr-campaign-images`** (`image/webp`, batas `2 MB`) sebagai **default hosted image storage Webpushr (ADR-014)**. Kebijakan restriktif memblokir akses langsung `anon` dan `authenticated`; seluruh upload/download/remove memakai official Supabase Storage API dari server (`service_role`). Gambar draft tetap privat melalui `/api/workspace/webpushr/assets/[assetId]`, sedangkan gambar `published` (Phase 4) disalurkan lewat `/api/webpushr/images/[publicToken]`. Altare U3 dan generic S3-compatible tetap ditunda sebagai opsi masa depan.

---

## 8. Edge Functions & Scheduled Jobs (Klaarin vs Mailjet)

### Status Implementasi Saat Ini

- **Klaarin (Project Management):**
  - Antarmuka konfigurasi jadwal harian (**09:00 WIB / `Asia/Jakarta`**, termasuk akhir pekan) sudah tersedia di **Integration Center → Klaarin → Settings**.
  - Saat ini sinkronisasi Klaarin di aplikasi masih berjalan dalam **Mock Mode**.
  - Implementasi **Supabase Edge Functions + Supabase Cron** (`klaarin-daily-sync` & `klaarin-sync-project`) adalah arsitektur **Phase 02+ (Planned)** dan belum berisi source code `.ts` di `supabase/functions/`.
- **Mailjet (Email Marketing):**
  - **Sepenuhnya manual** (*on-demand* via tombol **Sync Now** pada Email Marketing Report atau Integration Center).
  - **Tidak menggunakan** Supabase Cron maupun Vercel Cron.

### Spesifikasi Target Cron Klaarin (Phase 02+)

Saat Edge Functions Klaarin diimplementasikan nanti:
- **Job Name:** `klaarin-daily-sync`
- **Ekspresi Cron UTC:** `0 2 * * *` (setara **09:00 WIB / UTC+7** setiap hari termasuk akhir pekan)
- **Pengelola Jadwal:** **Supabase Cron** (`pg_cron` memanggil Edge Function), **bukan** Vercel Cron — jangan membuat jadwal ganda di kedua platform.
- **Secrets Edge Function:** `KLAARIN_API_BASE_URL`, `KLAARIN_API_TOKEN`, `KLAARIN_SYNC_WEBHOOK_SECRET` (disimpan via `npx supabase secrets set ...`).

---

**Langkah selanjutnya** [Panduan deployment Altare](ALTARE_DEPLOYMENT.md)
