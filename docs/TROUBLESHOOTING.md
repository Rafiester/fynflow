# Panduan Troubleshooting — FynFlow

> **Catatan Rekonsiliasi Audit Phase 0 (2026-12-20):** Referensi lama "12 migrasi", "Node v20 LTS", dan "Klaarin hanya Mock Mode" sudah usang. Kondisi aktual (`main` @ `f4605e5`): **22 migrasi**, **Node.js `>=22` (`.node-version = 24`)**, dan **Klaarin live MCP** di mode hosted. Lihat [CURRENT_STATE.md](CURRENT_STATE.md) dan [BASELINE_AUDIT.md](BASELINE_AUDIT.md).

Panduan praktis pemecahan masalah umum untuk pengembangan lokal, konfigurasi Supabase, integrasi Klaarin/Mailjet, ekspor laporan, dan deployment Vercel.

## Daftar Isi

1. [`npm install` Gagal](#1-npm-install-gagal)
2. [Server Pengembangan (`npm run dev`) Gagal Berjalan](#2-server-pengembangan-npm-run-dev-gagal-berjalan)
3. [Environment Variables Tidak Terbaca atau Kosong](#3-environment-variables-tidak-terbaca-atau-kosong)
4. [Koneksi ke Supabase Gagal](#4-koneksi-ke-supabase-gagal)
5. [Migrasi Database Gagal](#5-migrasi-database-gagal)
6. [Redirect Autentikasi / Login / Reset Password Gagal](#6-redirect-autentikasi--login--reset-password-gagal)
7. [Akses Administrator Tidak Tersedia](#7-akses-administrator-tidak-tersedia)
8. [Sinkronisasi Klaarin Gagal atau Tidak Berjalan Live](#8-sinkronisasi-klaarin-gagal-atau-tidak-berjalan-live)
9. [Koneksi Mailjet Gagal (Test Connection / Save)](#9-koneksi-mailjet-gagal-test-connection--save)
10. [Kredensial Mailjet Tidak Dapat Didekripsi](#10-kredensial-mailjet-tidak-dapat-didekripsi)
11. [Sinkronisasi Kampanye Mailjet Mengembalikan 0 Hasil](#11-sinkronisasi-kampanye-mailjet-mengembalikan-0-hasil)
12. [Progres Sinkronisasi Mailjet Tampak Macet](#12-progres-sinkronisasi-mailjet-tampak-macet)
13. [Email Creative Tidak Dapat Diambil (Unavailable)](#13-email-creative-tidak-dapat-diambil-unavailable)
14. [Ekspor PNG, ZIP, atau PowerPoint Gagal](#14-ekspor-png-zip-atau-powerpoint-gagal)
15. [Vercel Build Gagal](#15-vercel-build-gagal)
16. [Vercel Function Timeout (`504 FUNCTION_INVOCATION_TIMEOUT`)](#16-vercel-function-timeout-504-function_invocation_timeout)
17. [Berjalan di Lokal Tetapi Gagal di Produksi](#17-berjalan-di-lokal-tetapi-gagal-di-produksi)

---

## 1. `npm install` Gagal

- **Gejala:** Error `EBADENGINE`, `ERESOLVE`, atau kegagalan kompilasi saat menjalankan `npm install`.
- **Kemungkinan Penyebab:** Versi Node.js di bawah v20, cache npm rusak, atau konflik lockfile.
- **Langkah Penyelesaian:**
  1. Periksa versi Node & npm (`node -v && npm -v`) — pastikan Node v20 LTS atau v22 LTS.
  2. Bersihkan cache dan instal ulang menggunakan lockfile:
     ```bash
     npm cache clean --force
     rm -rf node_modules
     npm ci
     ```
     *(Di Windows PowerShell: `Remove-Item -Recurse -Force node_modules; npm ci`)*

---

## 2. Server Pengembangan (`npm run dev`) Gagal Berjalan

- **Gejala:** Error `Another next dev server is already running`, `EADDRINUSE`, atau gagal bind `127.0.0.1:3000`.
- **Kemungkinan Penyebab:** Masih ada instance `next dev` lama aktif di port 3000 atau file lock `.next/dev` tersisa.
- **Langkah Penyelesaian:**
  1. Hentikan proses yang menggunakan port 3000:
     - macOS: `lsof -i :3000` lalu `kill <PID>`
     - Windows PowerShell: `netstat -ano | findstr :3000` lalu `taskkill /PID <PID> /F`
  2. Jika tetap gagal, hapus cache build lokal dan jalankan ulang:
     ```bash
     rm -rf .next
     npm run dev
     ```

---

## 3. Environment Variables Tidak Terbaca atau Kosong

- **Gejala:** Aplikasi tetap masuk ke Local Demo Mode meski sudah mengisi Supabase, atau pesan *"Set the server encryption key..."* tetap muncul.
- **Kemungkinan Penyebab:** File masih bernama `.env.example` (belum disalin ke `.env.local`), typo nama variabel, nilai masih berupa placeholder (`your-project-ref.supabase.co` / `replace_with_...`), atau server belum di-restart.
- **Langkah Penyelesaian:**
  1. Pastikan file bernama `.env.local` berada di root repository.
  2. Verifikasi nama variabel persis sesuai [docs/ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md).
  3. Hentikan server (`Ctrl+C`) dan jalankan ulang `npm run dev` (di Vercel: klik **Redeploy** setelah mengubah Environment Variables).

---

## 4. Koneksi ke Supabase Gagal

- **Gejala:** Error jaringan, HTTP `401`/`403` saat membuka `/overview`, atau `Invalid API key`.
- **Kemungkinan Penyebab:** Salah menyalin `NEXT_PUBLIC_SUPABASE_URL`, menggunakan key yang salah antara Publishable (`sb_publishable_...`) dan Secret (`sb_secret_...`), atau project Supabase sedang *paused* (paket Free tidak aktif >7 hari).
- **Langkah Penyelesaian:**
  1. Buka Supabase Dashboard dan pastikan status project **Active** (klik *Restore project* jika paused).
  2. Cocokkan ulang `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, dan `SUPABASE_SECRET_KEY`.
  3. Pastikan `SUPABASE_SECRET_KEY` tidak diprefiks `NEXT_PUBLIC_`.

---

## 5. Migrasi Database Gagal

- **Gejala:** Error SQL seperti `relation "..." does not exist` atau `function app_security.is_active_user() does not exist` saat menjalankan migrasi.
- **Kemungkinan Penyebab:** File migrasi di `supabase/migrations/` dijalankan tidak berurutan, atau migrasi kedua dijalankan sebelum migrasi pertama.
- **Langkah Penyelesaian:**
  1. Periksa status migrasi dengan `npx supabase migration list`.
  2. Jalankan seluruh 12 file tepat sesuai urutan kronologis pada [docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md#3-inisialisasi-database--penerapan-12-migrasi).
  3. Jika memakai SQL Editor manual pada database baru yang rusak setengah jalan, bersihkan skema di lingkungan dev/staging lalu jalankan `npx supabase db push` dari awal.

---

## 6. Redirect Autentikasi / Login / Reset Password Gagal

- **Gejala:** Setelah klik tautan undangan email atau *Forgot Password*, pengguna diarahkan ke `localhost:3000` di produksi atau muncul error *Invalid redirect URL*.
- **Kemungkinan Penyebab:** **Site URL** atau **Redirect URLs** di Supabase Auth belum mencantumkan domain produksi, atau `NEXT_PUBLIC_APP_URL` di Vercel belum diubah dari `http://localhost:3000`.
- **Langkah Penyelesaian:**
  1. Di Supabase Dashboard → **Authentication → URL Configuration**, atur **Site URL** ke domain produksi (`https://<domain-anda>`) dan tambahkan `/auth/callback`, `/auth/confirm`, `/reset-password` ke **Redirect URLs**.
  2. Perbarui `NEXT_PUBLIC_APP_URL` di Vercel dan lakukan **Redeploy**.

---

## 7. Akses Administrator Tidak Tersedia

- **Gejala:** Login berhasil namun menu **User Management** tidak muncul, `/users` selalu redirect ke `/overview`, atau langsung dikeluarkan dengan `/login?error=deactivated`.
- **Kemungkinan Penyebab:** Akun dibuat di Supabase Auth tetapi belum dimasukkan ke tabel `public.user_profiles` dengan `role = 'administrator'` dan `status = 'active'`.
- **Langkah Penyelesaian:**
  1. Ambil UUID akun dari **Supabase Dashboard → Authentication → Users**.
  2. Jalankan query SQL bootstrap pada [docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md#5-membuat-akun-administrator-pertama-bootstrap).
  3. Logout lalu login kembali di `/login`.

---

## 8. Sinkronisasi Klaarin Gagal atau Tidak Berjalan Live

- **Gejala:** Sinkronisasi Klaarin menampilkan label *Mock Mode* atau tidak menarik tiket sungguhan dari server Klaarin.
- **Kemungkinan Penyebab:** Pada rilis saat ini, integrasi Klaarin berjalan dalam **Mock Mode**; Edge Functions live Klaarin (`klaarin-daily-sync` & `klaarin-sync-project`) adalah rencana Phase 02+.
- **Langkah Penyelesaian:**
  - Gunakan simulasi **Sync Now (Mock)**, impor Excel Master Timeline, dan entri manual untuk operasional saat ini. Lihat [docs/KLAARIN_INTEGRATION.md](KLAARIN_INTEGRATION.md) untuk detail batasan dan safeguards.

---

## 9. Koneksi Mailjet Gagal (Test Connection / Save)

- **Gejala:** Error `401 Unauthorized`, *Invalid Mailjet credentials*, atau tombol *Save Integration* nonaktif.
- **Kemungkinan Penyebab:**
  - Salah memasukkan API Key / Secret Key atau tertukar urutannya.
  - Kunci API tidak memiliki izin baca endpoint statistik Mailjet v3.
  - `MAILJET_CREDENTIAL_ENCRYPTION_KEY` belum diatur atau formatnya bukan 32-byte base64 (`44` karakter diakhiri `=`), sehingga `encryptionReady = false`.
- **Langkah Penyelesaian:**
  1. Verifikasi API Key & Secret Key langsung di **Mailjet → API Key Management**.
  2. Buat kunci enkripsi valid dengan `openssl rand -base64 32` dan pasang di `.env.local` / Vercel.
  3. Restart server / redeploy Vercel, lalu ulangi **Test Connection** → **Save Integration**.

---

## 10. Kredensial Mailjet Tidak Dapat Didekripsi

- **Gejala:** Error `Could not decrypt the saved Mailjet credentials.` atau `The local Mailjet credential store could not be opened securely.`
- **Kemungkinan Penyebab:**
  - Di produksi: `MAILJET_CREDENTIAL_ENCRYPTION_KEY` diubah atau hilang tanpa mengikuti prosedur rotasi versi (`_VERSION` / `_V2`).
  - Di lokal: file `.local/mailjet-keys/v1.key` terhapus/rusak atau izin file tidak `0600` (`chmod 600`).
- **Langkah Penyelesaian:**
  - **Produksi:** Kembalikan kunci enkripsi lama dari Password Manager, ATAU pasang kunci 32-byte baru lalu buka **Integration Center → Mailjet → Update Credentials** dan simpan ulang API Key & Secret Key Mailjet (riwayat kampanye tetap aman).
  - **Lokal:** Perbaiki izin (`chmod 700 .local/mailjet-keys .local/mailjet-credentials && chmod 600 .local/mailjet-keys/v1.key`), atau hapus folder `.local/` lalu hubungkan ulang Mailjet di UI.

---

## 11. Sinkronisasi Kampanye Mailjet Mengembalikan 0 Hasil

- **Gejala:** Toast menampilkan *"Sync completed — no campaigns found for this period."* atau daftar kampanye kosong.
- **Kemungkinan Penyebab:** Tidak ada kampanye terkirim pada bulan yang sedang dipilih, atau API Key Mailjet milik sub-account yang berbeda.
- **Langkah Penyelesaian:**
  1. Ubah pemilih bulan di **Email Marketing Report** menjadi **All Months**, lalu klik **Sync Now**.
  2. Pastikan API Key yang tersimpan adalah milik akun/sub-account Mailjet yang benar-benar mengirim kampanye tersebut.

---

## 12. Progres Sinkronisasi Mailjet Tampak Macet

- **Gejala:** Progress bar berhenti bergerak atau koneksi SSE terputus pada sinkronisasi panjang.
- **Kemungkinan Penyebab:** Gangguan jaringan sementara, pergantian instance serverless di Vercel, atau timeout fungsi.
- **Langkah Penyelesaian:**
  1. Klik **Reconnect progress** jika tombol tersedia, atau refresh halaman — status tersimpan di `public.mailjet_connection.sync_progress`.
  2. Jika durasi melewati batas timeout Vercel, sinkronkan **per bulan spesifik** alih-alih *All Months*.

---

## 13. Email Creative Tidak Dapat Diambil (Unavailable)

- **Gejala:** Panel **Email Creative** menampilkan status *unavailable* atau *Some images could not be included in this preview*.
- **Kemungkinan Penyebab:**
  - Mailjet tidak menyediakan HTML asli untuk kampanye lama/tertentu.
  - Email merujuk gambar dari domain eksternal non-`*.mjt.lu` atau gambar >1,5 MB (sengaja diblokir oleh kebijakan anti-tracking & anti-SSRF FynFlow).
- **Langkah Penyelesaian:**
  1. Klik ikon **Refresh creative** pada header panel Email Creative untuk mengambil ulang dari Mailjet.
  2. Jika tetap tidak tersedia dari Mailjet, statistik kampanye tetap lengkap dan Anda tetap bisa mengekspor **Statistics Table PNG** atau menyertakan kampanye sebagai *statistics-only* pada Batch Export.

---

## 14. Ekspor PNG, ZIP, atau PowerPoint Gagal

- **Gejala:** Error saat klik *Full Report PNG*, *Batch Export*, atau file tidak terunduh.
- **Kemungkinan Penyebab:** Popup/multiple-download diblokir browser, RAM browser terbatas saat mengekspor terlalu banyak kampanye sekaligus, atau gambar kreatif gagal di-decode.
- **Langkah Penyelesaian:**
  1. Izinkan unduhan otomatis (*Automatic downloads*) untuk domain FynFlow di pengaturan browser.
  2. Untuk batch >30 kampanye, ekspor dalam beberapa kelompok yang lebih kecil (mis. per bulan).
  3. Periksa DevTools Console untuk pesan error spesifik dari `html2canvas` atau `pptxgenjs`.

---

## 15. Vercel Build Gagal

- **Gejala:** Deployment Vercel gagal pada tahap `npm run build` / TypeScript / ESLint.
- **Kemungkinan Penyebab:** Versi Node.js di Vercel tidak sesuai, error TypeScript, atau paket belum terinstal di `package-lock.json`.
- **Langkah Penyelesaian:**
  1. Pastikan **Node.js Version** di Vercel Project Settings adalah **22.x** (atau 20.x).
  2. Jalankan verifikasi identik di lokal:
     ```bash
     npm run typecheck && npm run lint && npm run build
     ```
  3. Perbaiki error yang muncul dan push ulang ke GitHub.

---

## 16. Vercel Function Timeout (`504 FUNCTION_INVOCATION_TIMEOUT`)

- **Gejala:** `POST /api/workspace/mailjet` gagal dengan HTTP `504` setelah ~60 detik.
- **Kemungkinan Penyebab:** Paket Vercel Hobby tanpa Fluid Compute membatasi durasi fungsi menjadi 60 detik, lebih pendek dari `maxDuration = 300` yang diminta endpoint sinkronisasi Mailjet.
- **Langkah Penyelesaian:**
  1. Aktifkan **Fluid Compute** di **Vercel Project Settings → Functions** (mendukung hingga 300 detik di Hobby / 800 detik di Pro) atau upgrade ke paket **Vercel Pro**.
  2. Lakukan sinkronisasi per periode bulan (*Reporting Month*) daripada *All Months* untuk memperpendek waktu eksekusi.

---

## 17. Berjalan di Lokal Tetapi Gagal di Produksi

- **Gejala:** Fitur berfungsi di `http://localhost:3000` tetapi error di URL Vercel.
- **Kemungkinan Penyebab:**
  1. Di lokal memakai mode demo tanpa Supabase / penyimpanan `.local/`, sedangkan di produksi membutuhkan **Supabase + 12 migrasi + `MAILJET_CREDENTIAL_ENCRYPTION_KEY`**.
  2. Environment variable baru ditambahkan di `.env.local` tetapi lupa ditambahkan ke **Vercel Environment Variables** (atau lupa **Redeploy**).
  3. Domain produksi belum didaftarkan di **Supabase Auth → Redirect URLs** dan `NEXT_PUBLIC_APP_URL`.
- **Langkah Penyelesaian:** Cocokkan konfigurasi produksi baris demi baris menggunakan checklist di [docs/MAINTENANCE.md](MAINTENANCE.md#1-checklist-deployment-produksi).
