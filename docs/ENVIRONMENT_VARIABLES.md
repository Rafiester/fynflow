# Referensi Environment Variables & Enkripsi — FynFlow

Dokumen ini menginventarisasi **seluruh** environment variable yang digunakan oleh kode sumber FynFlow beserta aturan keamanan, cara pembuatan kunci enkripsi, dan prosedur rotasi kunci.

## Daftar Isi

- [1. Ringkasan Semua Environment Variables](#1-ringkasan-semua-environment-variables)
- [2. Klasifikasi Keamanan (Public vs Server-Only)](#2-klasifikasi-keamanan-public-vs-server-only)
- [3. Cara Membuat Kunci Enkripsi Mailjet](#3-cara-membuat-kunci-enkripsi-mailjet)
- [4. Arsitektur Penyimpanan Kredensial Terenkripsi](#4-arsitektur-penyimpanan-kredensial-terenkripsi)
- [5. Prosedur Rotasi Kunci Enkripsi](#5-prosedur-rotasi-kunci-enkripsi)
- [6. Dampak Kehilangan Kunci & Backup](#6-dampak-kehilangan-kunci--backup)

---

## 1. Ringkasan Semua Environment Variables

Seluruh variabel berikut diverifikasi langsung dari kode sumber (`src/` dan `.env.example`):

| Nama Variabel | Wajib / Opsional | Klasifikasi | Penggunaan | Sumber Nilai | Contoh Placeholder Aman |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | **Wajib di Produksi** | Public (`NEXT_PUBLIC_`) | Lokal & Produksi | Origin HTTPS Altare atau domain kustom untuk login, tautan undangan dan pemulihan | `https://fynflow.example.com` |
| `NEXT_PUBLIC_LOCAL_USER_NAME` | Opsional | Public (`NEXT_PUBLIC_`) | Lokal Demo saja | Nama pengguna lokal saat mode tanpa Supabase | `Nama Anda` |
| `NEXT_PUBLIC_SUPABASE_URL` | **Wajib (Mode Supabase)** | Public (`NEXT_PUBLIC_`) | Lokal (Supabase) & Produksi | Supabase Dashboard → Project Settings → Data API | `https://your-project-ref.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | **Wajib (Mode Supabase)** | Public (`NEXT_PUBLIC_`) | Lokal (Supabase) & Produksi | Supabase Dashboard → Project Settings → API Keys (Publishable / `sb_publishable_...`) | `sb_publishable_replace_me` |
| `SUPABASE_SECRET_KEY` | **Wajib (Mode Supabase)** | **Server-Only** | Lokal (Supabase) & Produksi | Supabase Dashboard → Project Settings → API Keys (Secret / `sb_secret_...`). Kode juga menerima fallback legacy `SUPABASE_SERVICE_ROLE_KEY`. | `sb_secret_replace_me` |
| `WORKSPACE_SNAPSHOT_BACKEND` | Opsional | **Server-Only** | Snapshot pra-impor Excel pada workspace Supabase | `supabase` pada Vercel dengan `VERCEL=1`, `filesystem` pada host Node lain jika variabel kosong. | `supabase` |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY` | **Wajib di Produksi (jika memakai Mailjet)** | **Server-Only** | Lokal (Supabase) & Produksi | Dibuat manual: kunci acak 32-byte dalam format base64 (`44` karakter diakhiri `=`). | `replace_with_base64_32_byte_key` |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION` | Opsional | **Server-Only** | Produksi (saat rotasi kunci) | Bilangan bulat `1`–`999` (default `"1"` jika tidak diisi). | `2` |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V2` *(atau `_V<N>`)* | Opsional | **Server-Only** | Produksi (saat rotasi kunci) | Kunci baru 32-byte base64 untuk versi aktif `<N>`. | `replace_with_new_base64_32_byte_key` |
| `MAILJET_API_KEY` | Opsional | **Server-Only** | Lokal Loopback (tanpa Supabase) | Mailjet Account → API Key Management | *(kosongkan di produksi)* |
| `MAILJET_SECRET_KEY` | Opsional | **Server-Only** | Lokal Loopback (tanpa Supabase) | Mailjet Account → API Key Management | *(kosongkan di produksi)* |
| `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY` | **Wajib di Produksi (jika memakai Webpushr)** | **Server-Only** | Hosted (Supabase) | Kunci acak 32-byte Base64 (`44` karakter diakhiri `=`), **terpisah dari Mailjet**. Buat via `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. | `replace_with_base64_32_byte_key` |
| `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_VERSION` | Opsional | **Server-Only** | Hosted (saat rotasi kunci Webpushr) | Bilangan bulat `1`–`999` (default `"1"`). | `1` |
| `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_V2` *(atau `_V<N>`)* | Opsional | **Server-Only** | Hosted (saat rotasi kunci Webpushr) | Kunci baru 32-byte Base64 untuk versi aktif `<N>`. | `replace_with_new_base64_32_byte_key` |
| `WEBPUSHR_STORAGE_PROVIDER` | Opsional | **Server-Only** | Hosted (initial default) | Default awal provider gambar Webpushr (`supabase` atau `filesystem`; default `supabase` di mode hosted, `filesystem` di lokal dev). Preferensi runtime dapat diubah Admin di UI (*ADR-014*). | `supabase` |
| `WEBPUSHR_SUPABASE_BUCKET` | Opsional | **Server-Only** | Hosted (Supabase Storage) | Nama bucket privat Supabase Storage untuk gambar campaign Webpushr. Default `webpushr-campaign-images`. | `webpushr-campaign-images` |
| `WEBPUSHR_ASSET_DIR` | Opsional (wajib hanya bila memilih provider `filesystem` di hosted) | **Server-Only** | Lokal & Hosted Altare | Direktori absolut pada volume persisten terdedikasi di luar checkout, `public/`, dan OS temp dir. Tidak diperlukan saat memakai `Supabase Storage` (ADR-014). | `/data/webpushr-assets` |
| `WEBPUSHR_ASSET_PUBLIC_BASE_URL` | Opsional (diperlukan untuk Phase 4 delivery publik) | **Server-Only** | Hosted Altare | Origin HTTPS publik terpercaya (menolak `http://` & `localhost`) untuk membangun URL `/api/webpushr/images/<publicToken>`. Jangan memakai request `Host` header. | `https://fynflow.example.com` |
| `WEBPUSHR_ASSET_MAX_STORAGE_MB` | Opsional | **Server-Only** | Lokal & Hosted | Batas kuota aplikasi (MB) untuk gambar campaign Webpushr sebelum upload ditolak (`507`). Default `500`. | `500` |
| `WEBPUSHR_ASSET_RETENTION_DAYS` | Opsional | **Server-Only** | Lokal & Hosted | Retensi default (hari) setelah *verified delivery date* (bukan tanggal upload/planned) untuk cleanup Phase 3.3. Default `30`. | `30` |
| `WEBPUSHR_CLEANUP_CRON_SECRET` | Wajib untuk scheduler cleanup otomatis | **Server-Only** | Hosted Altare & Vault `webpushr_asset_cleanup_secret` | Dedicated Bearer token (min. 16 karakter, dibandingkan via `timingSafeEqual`) untuk `POST /api/cron/webpushr-asset-cleanup` (terpisah dari `KLAARIN_CRON_SECRET`). | *(string acak panjang)* |
| `WEBPUSHR_DELIVERY_ENABLED` | Opsional (default `false` — fail-closed) | **Server-Only** | Hosted Vercel | Feature flag pengiriman live `POST https://api.webpushr.com/v1/notification/send/all`. Hanya ubah ke `"true"` setelah staging/kredensial/URL gambar terverifikasi. | `false` |
| `WEBPUSHR_BULK_DELIVERY_ENABLED` | Opsional (default `false` — fail-closed) | **Server-Only** | Hosted Vercel | Feature flag terpisah khusus bulk scheduling queue. Eksekusi live bulk memerlukan **keduanya** (`WEBPUSHR_DELIVERY_ENABLED=true` dan `WEBPUSHR_BULK_DELIVERY_ENABLED=true`). | `false` |
| `WEBPUSHR_STATUS_SYNC_ENABLED` | Opsional (default `false` — fail-closed) | **Server-Only** | Hosted Vercel | Feature flag read-only untuk sinkronisasi status & metrics campaign Webpushr (`GET /v1/notification/status/id/{campaignId}`), independen dari delivery flags. | `false` |
| `WEBPUSHR_AUTO_SYNC_ENABLED` | Opsional (default `false` — fail-closed) | **Server-Only** | Hosted Vercel | Feature flag sinkronisasi otomatis harian (`GET /api/cron/webpushr-status-sync`). Memerlukan **keduanya** (`WEBPUSHR_STATUS_SYNC_ENABLED=true` dan `WEBPUSHR_AUTO_SYNC_ENABLED=true`). | `false` |
| `WEBPUSHR_STATUS_SYNC_CRON_SECRET` | Wajib jika mengaktifkan cron status sync | **Server-Only** | Hosted Vercel & Vault `webpushr_status_sync_secret` | Dedicated Bearer token (min. 16 karakter, `timingSafeEqual`) untuk `GET /api/cron/webpushr-status-sync`. | *(string acak panjang)* |
| `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY` | **Wajib (jika memakai Object Storage)** | **Server-Only** | Lokal & Hosted | Kunci acak 32-byte Base64 untuk AES-256-GCM koneksi S3-compatible (**tidak** fallback ke Mailjet/Webpushr). | `replace_with_base64_32_byte_key` |
| `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY_VERSION` | Opsional | **Server-Only** | Lokal & Hosted (rotasi kunci) | Bilangan bulat `1`–`999` (default `"1"`; mendukung `_V2`, `_V3`, dst.). | `1` |
| `OBJECT_STORAGE_ALLOWED_ENDPOINTS` | Opsional | **Server-Only** | Hosted | Allowlist hostname dipisahkan koma untuk endpoint Custom S3 / MinIO hosted. | `s3.trusted.example` |
| `OBJECT_STORAGE_ALLOW_PRIVATE_ENDPOINTS` | Opsional (default `false`) | **Server-Only** | Dev/Private MinIO saja | Mengizinkan HTTP/IP privat **hanya** untuk preset MinIO bila disetel `"true"` eksplisit oleh operator server. | `false` |
| `KLAARIN_MCP_WORKSPACE_ID` | Wajib untuk Klaarin MCP | **Server-Only** | Hosted (Altare / Vercel) | ID workspace Klaarin yang diizinkan untuk koneksi OAuth. | *(ID dari workspace yang disetujui)* |
| `KLAARIN_MCP_ENCRYPTION_KEY` | Wajib untuk Klaarin MCP | **Server-Only** | Hosted (Altare / Vercel) | Kunci AES-256-GCM Base64 32 byte untuk token dan state OAuth (`v1`). | *(buat dengan `openssl rand -base64 32`)* |
| `KLAARIN_CRON_SECRET` | **Wajib untuk Daily Cron Klaarin** | **Server-Only** | Hosted (Altare / Vercel) & Vault `klaarin_daily_sync_secret` | Secret Bearer token (min. 16 karakter, dibandingkan via `timingSafeEqual`) untuk `POST /api/cron/klaarin-daily-sync`. | *(string acak panjang)* |
| `WORKSPACE_DATA_DIR` | Opsional (wajib di produksi jika backend bukan `supabase`) | **Server-Only** | Lokal & Altare/VPS | Direktori persisten absolut (`0700`) di luar checkout untuk snapshot & data lokal. | `/data` |
| `KLAARIN_API_BASE_URL` | *Unused / Legacy Planned* | **Server-Only** | Tidak dibaca `src/` saat ini | Rencana REST API lama; implementasi aktual memakai MCP `https://api.klaarin.com/mcp`. | — |
| `KLAARIN_API_TOKEN` | *Unused / Legacy Planned* | **Server-Only** | Tidak dibaca `src/` saat ini | Rencana REST API lama; implementasi aktual memakai OAuth 2.1 + PKCE. | — |
| `KLAARIN_SYNC_WEBHOOK_SECRET` | *Unused / Legacy Planned* | **Server-Only** | Tidak dibaca `src/` saat ini | Digantikan oleh `KLAARIN_CRON_SECRET`. | — |

> **Catatan tentang `SUPABASE_SERVICE_ROLE_KEY`:** Di `src/lib/supabase/secret.ts`, aplikasi membaca `process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY`. Gunakan `SUPABASE_SECRET_KEY` untuk konfigurasi baru mengikuti skema kunci terbaru Supabase (`sb_secret_...`).

---

## 2. Klasifikasi Keamanan (Public vs Server-Only)

- **Variabel `NEXT_PUBLIC_*`** dibundel ke dalam JavaScript browser dan dapat dilihat siapa saja melalui DevTools. Hanya isi dengan URL publik dan *Publishable Key* Supabase yang memang dirancang aman bersama RLS.
- **Variabel Server-Only** (`SUPABASE_SECRET_KEY`, `MAILJET_CREDENTIAL_ENCRYPTION_KEY*`, `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `KLAARIN_*`) **tidak boleh** diberi awalan `NEXT_PUBLIC_`.
- **Dilarang keras** menyimpan rahasia integrasi di `localStorage`, `sessionStorage`, atau kode sumber yang di-commit ke Git.

---

## 3. Cara Membuat Kunci Enkripsi Mailjet

Implementasi di `src/services/mailjet/credentials.ts` memvalidasi kunci secara ketat:
- Format harus **base64 standar** tepat **32 byte** (`256-bit`), yaitu **44 karakter** yang cocok dengan pola `/^[A-Za-z0-9+/]{43}=$/`.
- Jika panjang atau formatnya salah, server akan menganggap enkripsi belum siap (`encryptionReady: false`) dan menolak penyimpanan/pembacaan kredensial Mailjet di mode hosted.

### Perintah Pembuatan Kunci

**macOS / Linux / Git Bash (OpenSSL):**
```bash
openssl rand -base64 32
```

**Windows PowerShell atau Cross-Platform (Node.js):**
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Salin hasil keluaran satu baris (44 karakter diakhiri `=`) ke `MAILJET_CREDENTIAL_ENCRYPTION_KEY` di `.env.local` (untuk dev Supabase) dan di **penyimpanan variabel rahasia host** (untuk produksi).

---

## 4. Arsitektur Penyimpanan Kredensial Terenkripsi

FynFlow menerapkan enkripsi terautentikasi **AES-256-GCM** di sisi server (`src/services/mailjet/credentials.ts`):

- **Algoritma:** `aes-256-gcm` dengan IV acak 12 byte (`randomBytes(12)`) dan Auth Tag 16 byte.
- **Format Envelope:** `v<version>.<iv_base64url>.<authTag_base64url>.<ciphertext_base64url>`.
- **Additional Authenticated Data (AAD):** `pm-cortex:mailjet:v<version>:default:<sha256_apiKey>`.
  > **Catatan Legacy:** Prefiks `pm-cortex:mailjet:` pada AAD sengaja **dipertahankan** agar kredensial Mailjet yang sudah tersimpan sebelumnya tetap dapat didekripsi tanpa error setelah rebranding ke FynFlow.
- **Mode Produksi / Hosted (Supabase):** Envelope ciphertext disimpan di tabel `public.mailjet_connection` (kolom `credentials_ciphertext`, dengan versi pada awalan envelope). Tabel ini dilindungi RLS yang memblokir akses `anon` maupun `authenticated`; hanya server Next.js dengan `SUPABASE_SECRET_KEY` yang dapat membaca/menulisnya.
- **Mode Lokal Tanpa Supabase:** Envelope disimpan di `.local/mailjet-credentials/connection.json` dengan kunci acak terpisah di `.local/mailjet-keys/v1.key` (`chmod 600`), tidak pernah di browser.

---

## 5. Prosedur Rotasi Kunci Enkripsi

Jika Anda perlu mengganti kunci enkripsi Mailjet di produksi (misalnya rotasi berkala atau indikasi kebocoran env var) tanpa memutus akses secara tiba-tiba:

1. Buat kunci baru 32-byte:
   ```bash
   openssl rand -base64 32
   ```
2. Di penyimpanan variabel rahasia host (dan `.env.local` jika relevan):
   - **JANGAN hapus** `MAILJET_CREDENTIAL_ENCRYPTION_KEY` (versi 1) terlebih dahulu!
   - Tambahkan `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V2="<kunci_baru>"`.
   - Atur `MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION="2"`.
3. Mulai ulang aplikasi atau lakukan redeploy agar variabel baru aktif.
4. Masuk ke FynFlow sebagai **Administrator** atau **Project Manager**, buka **Integration Center → Mailjet → Update Credentials**, masukkan kembali API Key & Secret Key Mailjet, lalu klik **Save Credentials**.
   - Server akan mengenkripsi ulang kredensial menggunakan kunci versi `2` dengan awalan envelope `v2`.
5. Setelah verifikasi **Sync Now** berhasil dengan kunci versi `2`, barulah `MAILJET_CREDENTIAL_ENCRYPTION_KEY` lama (v1) aman untuk dihapus dari konfigurasi runtime.

---

## 6. Dampak Kehilangan Kunci & Backup

- **Jika `MAILJET_CREDENTIAL_ENCRYPTION_KEY` hilang atau diubah tanpa rotasi:**
  - Server akan gagal mendekripsi ciphertext yang tersimpan (`Could not decrypt the saved Mailjet credentials.`).
  - **Data kampanye dan statistik yang sudah tersinkronisasi tidak hilang** (tetap tersimpan di `public.mailjet_campaigns` & `public.mailjet_creatives`).
  - Pemulihan: tetapkan kunci enkripsi baru yang valid, lalu simpan ulang API Key & Secret Key Mailjet melalui **Integration Center → Mailjet → Update Credentials** (atau *Disconnect* lalu hubungkan kembali).
- **Praktik Backup Kunci:** Simpan salinan `MAILJET_CREDENTIAL_ENCRYPTION_KEY` dan `SUPABASE_SECRET_KEY` di Password Manager perusahaan (seperti 1Password, Bitwarden, atau Vault internal) — **jangan pernah** menyimpannya di Google Docs terbuka, chat, atau repository Git.

---

**Langkah Selanjutnya:** [docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md) → [docs/ALTARE_DEPLOYMENT.md](ALTARE_DEPLOYMENT.md)

### Waktu konfigurasi dan variabel runtime

- `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, dan `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` diperlukan saat build dan startup produksi. Tetapkan nilai identik dan buat build baru setelah perubahan. `NEXT_PUBLIC_LOCAL_USER_NAME` opsional dan hanya berguna untuk tampilan lokal.
- Rahasia Supabase, Mailjet, dan variabel direktori digunakan saat runtime. `MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION` opsional, dengan default 1. Untuk versi lebih baru gunakan `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V<n>` dan pertahankan nilai historis.
- `PORT` ditetapkan host atau shell sebelum startup, default 3000. `NODE_ENV` ditetapkan oleh `next start` menjadi `production`. `__NEXT_PRIVATE_ORIGIN` disetel internal oleh Next.js dan dipakai untuk pemeriksaan loopback pengembangan.
- `NEXT_PUBLIC_APP_NAME` dan `NEXT_PUBLIC_APP_TIMEZONE` berasal dari contoh lama. Aplikasi saat ini membaca nama dan zona waktu dari metadata/pengaturan aplikasi.

### Direktori data pada server Node

`WORKSPACE_DATA_DIR` adalah variabel server-only untuk instalasi lokal dan host Node dengan penyimpanan filesystem. Sediakan direktori absolut dengan izin 0700 pada volume persisten di luar checkout, direktori sementara, dan hasil build. Direktori ini tetap digunakan untuk migrasi workspace dari file lokal. Impor Excel dengan `WORKSPACE_SNAPSHOT_BACKEND=supabase` memakai bucket privat melalui `SUPABASE_SECRET_KEY`. Lihat [prosedur relokasi dan pemulihan](MAINTENANCE.md).
