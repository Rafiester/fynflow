# Panduan Deployment Produksi ke Vercel A–Z — FynFlow

Panduan ini dirancang untuk developer maupun pengguna Vercel pertama kali agar dapat men-deploy **FynFlow** ke lingkungan produksi secara aman, lengkap dengan analisis batasan runtime serverless aktual.

Impor Excel di Vercel menyimpan snapshot pra-impor ke bucket privat Supabase `workspace-snapshots`. Migrasi workspace dari file lokal memakai host Node dengan volume persisten. [Panduan Altare](ALTARE_DEPLOYMENT.md)

## Daftar Isi

- [1. Persiapan Sebelum Deployment](#1-persiapan-sebelum-deployment)
- [2. Deployment Pertama di Vercel](#2-deployment-pertama-di-vercel)
- [3. Pengaturan Environment Variables di Vercel](#3-pengaturan-environment-variables-di-vercel)
- [4. Konfigurasi Autentikasi Produksi di Supabase](#4-konfigurasi-autentikasi-produksi-di-supabase)
- [5. Domain Kustom, DNS & HTTPS](#5-domain-kustom-dns--https)
- [6. Redeployment, Migrasi Aman & Rollback](#6-redeployment-migrasi-aman--rollback)
- [7. Batasan Runtime Serverless Vercel & Kompatibilitas Fitur](#7-batasan-runtime-serverless-vercel--kompatibilitas-fitur)

---

## 1. Persiapan Sebelum Deployment

Pastikan seluruh prasyarat berikut terpenuhi sebelum mengimpor repository ke Vercel:

- [ ] Kode sumber sudah di-push ke repository **GitHub** (direkomendasikan repository **Private**).
- [ ] Project **Supabase** sudah dibuat dan seluruh migrasi SQL di `supabase/migrations/` sudah diterapkan, termasuk bucket snapshot privat ([docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md)).
- [ ] Akun **Administrator pertama** sudah dibuat di Supabase Auth dan didaftarkan di `public.user_profiles` dengan `role = 'administrator'` dan `status = 'active'`.
- [ ] Kunci enkripsi Mailjet 32-byte (`MAILJET_CREDENTIAL_ENCRYPTION_KEY`) sudah dibuat menggunakan `openssl rand -base64 32` dan disimpan di Password Manager.
- [ ] Build lokal lolos tanpa error:
  ```bash
  npm run typecheck
  npm run lint
  npm run build
  ```

---

## 2. Deployment Pertama di Vercel

1. Buka [https://vercel.com](https://vercel.com) dan buat akun (atau masuk menggunakan GitHub).
2. Di dashboard Vercel, klik **Add New… → Project**.
3. Berikan akses GitHub ke repository FynFlow (pilih *Only select repositories* untuk prinsip *least privilege*), lalu klik **Import**.
4. Konfigurasikan pengaturan project:
   - **Framework Preset:** `Next.js` (terdeteksi otomatis).
   - **Root Directory:** `./` (root repository).
   - **Build and Output Settings** *(biarkan default kecuali diubah)*:
     - **Install Command:** `npm install`
     - **Build Command:** `npm run build`
     - **Output Directory:** `.next` (default Next.js)
   - **Node.js Version:** Pastikan di **Project Settings → General → Node.js Version** terpilih **24.x**.
5. Sebelum menekan **Deploy**, buka bagian **Environment Variables** dan masukkan variabel produksi (lihat Bagian 3).
6. Klik **Deploy** dan pantau log build hingga muncul status **Ready** beserta URL deployment (`https://<project-name>.vercel.app`).

---

## 3. Pengaturan Environment Variables di Vercel

Buka **Project Settings → Environment Variables** di Vercel. Pisahkan nilai **Production**, **Preview**, dan **Development** agar data staging/preview tidak bercampur dengan database produksi.

### Variabel Wajib Produksi

| Variabel | Scope Environment | Contoh Nilai | Keterangan |
|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Production | `https://fynflow.perusahaan-anda.com` | **Wajib** diisi URL produksi sebenarnya (tanpa trailing slash). Dipakai API undangan admin & reset password. |
| `NEXT_PUBLIC_SUPABASE_URL` | Production | `https://<project-ref>.supabase.co` | URL project Supabase produksi. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production | `sb_publishable_...` | Publishable key Supabase produksi. |
| `SUPABASE_SECRET_KEY` | Production | `sb_secret_...` | **Server-only.** Jangan centang eksposur klien; tidak berawalan `NEXT_PUBLIC_`. |
| `WORKSPACE_SNAPSHOT_BACKEND` | Production dan Preview sesuai proyek Supabase | `supabase` | Server-only. Nilai default saat variabel sistem `VERCEL=1` aktif. Impor Excel dengan backend ini tidak memerlukan `WORKSPACE_DATA_DIR`. |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY` | Production | `<44-char-base64-key=>` | **Server-only.** Wajib jika memakai integrasi Mailjet di produksi. |

> **Perhatian:** Jangan mengatur `MAILJET_API_KEY` atau `MAILJET_SECRET_KEY` di Vercel Production — kredensial Mailjet di produksi harus dimasukkan melalui UI **Integration Center → Mailjet** agar terenkripsi di `public.mailjet_connection`.

Setelah menambah atau mengubah environment variable di Vercel, lakukan **Redeploy** agar perubahan terbaca oleh build dan serverless function.

---

## 4. Konfigurasi Autentikasi Produksi di Supabase

Segera setelah deployment pertama selesai dan Anda memiliki URL produksi Vercel (misalnya `https://fynflow.vercel.app`):

1. Buka **Supabase Dashboard → Authentication → URL Configuration**.
2. Ubah **Site URL** menjadi `https://fynflow.vercel.app` (atau domain kustom Anda).
3. Tambahkan ketiga URL berikut ke **Redirect URLs**:
   - `https://fynflow.vercel.app/auth/callback`
   - `https://fynflow.vercel.app/auth/confirm`
   - `https://fynflow.vercel.app/reset-password`
4. Pastikan `NEXT_PUBLIC_APP_URL` di Vercel persis sama dengan domain tersebut (`https://fynflow.vercel.app`), lalu redeploy jika baru saja diubah.
5. Uji masuk di `https://fynflow.vercel.app/login` dengan akun Administrator Anda.

---

## 5. Domain Kustom, DNS & HTTPS

Jika ingin menggunakan domain perusahaan (misalnya `fynflow.perusahaan.co.id`):

1. Di Vercel, buka **Project Settings → Domains**, masukkan domain Anda, lalu klik **Add**.
2. Vercel akan menampilkan record DNS yang perlu ditambahkan pada penyedia DNS Anda (Cloudflare, Route 53, Niagahoster, dll.):
   - Untuk subdomain (mis. `fynflow.perusahaan.co.id`): tambahkan record **CNAME** mengarah ke `cname.vercel-dns.com` (atau target spesifik yang ditampilkan Vercel).
   - Untuk apex domain (`perusahaan.co.id`): tambahkan record **A** sesuai IP yang diberikan Vercel.
3. Tunggu propagasi DNS (biasanya 5–30 menit); Vercel menerbitkan sertifikat **HTTPS / TLS (Let's Encrypt)** secara otomatis.
4. **Langkah Wajib Setelah Domain Aktif:**
   - Perbarui `NEXT_PUBLIC_APP_URL` di Vercel Environment Variables menjadi `https://fynflow.perusahaan.co.id`.
   - Perbarui **Site URL** dan **Redirect URLs** (`/auth/callback`, `/auth/confirm`, `/reset-password`) di **Supabase Auth**.
   - Lakukan **Redeploy** di Vercel.

---

## 6. Redeployment, Migrasi Aman & Rollback

### Alur Update Normal

- **Preview Deployment:** Setiap Push ke branch selain `main` atau Pull Request otomatis membuat URL Preview terisolasi di Vercel.
- **Production Deployment:** Merge/push ke branch `main` otomatis membangun dan merilis ke Production.

### Urutan Aman Saat Ada Migrasi Database Baru

1. **Terapkan migrasi SQL ke Supabase terlebih dahulu** (`npx supabase db push`) — pastikan migrasi bersifat *additive* / kompatibel mundur.
2. Verifikasi tidak ada error pada SQL & RLS.
3. Barulah merge/deploy kode aplikasi baru ke Vercel Production.

Untuk mengaktifkan impor Excel, terapkan `20261210071315_workspace_snapshot_bucket.sql` pada proyek Supabase yang dituju setelah persetujuan perubahan. Verifikasi bucket tetap privat dan akses dengan publishable key serta sesi pengguna biasa ditolak. Uji Merge dan Replace dengan workbook sintetis pada Preview yang terhubung ke Supabase staging, lalu redeploy Production. Prosedur pengambilan snapshot dan pemulihan tersedia di [panduan maintenance](MAINTENANCE.md#snapshot-impor-excel-di-supabase-storage).

### Memeriksa Log & Rollback Cepat

- **Log Runtime & Build:** Buka **Vercel Dashboard → Deployments → pilih deployment → Build Logs / Runtime Logs** untuk melacak error API route (`/api/workspace/*`, `/api/admin/*`).
- **Instant Rollback:** Jika rilis produksi bermasalah, buka **Deployments**, klik menu `⋯` pada deployment stabil sebelumnya, lalu pilih **Promote to Production** (*Instant Rollback*).

---

## 7. Batasan Runtime Serverless Vercel & Kompatibilitas Fitur

Hasil audit langsung terhadap kode sumber FynFlow menunjukkan kompatibilitas dan batasan berikut pada lingkungan serverless Vercel:

| Fitur | Lokasi Eksekusi | Kompatibel di Vercel? | Catatan & Batasan Aktual |
|---|---|---|---|
| **Master Timeline & Excel Import/Export** | API route Node.js + Browser (`exceljs`, `saxes`) | **Ya** | Administrator mengimpor melalui RPC setelah snapshot privat Supabase Storage terverifikasi. Batas upload tetap mengikuti batas request Vercel (4,5 MB termasuk multipart secara default). [Vercel Functions Limits](https://vercel.com/docs/functions/limitations#request-body-size) |
| **Push Notification Report & PNG Export** | Browser (`<canvas>`) + Supabase DB | **Ya** | Pembuatan PNG berjalan 100% di browser. |
| **Email Creative Preview & Capture (CTA Crop)** | Server sanitasi HTML (`parse5` + `ipaddr.js`) + Browser (`html2canvas`) | **Ya** | **Tidak memerlukan Puppeteer/Chromium di server Vercel.** Capture gambar dilakukan di browser pengguna, sedangkan server hanya menyaring HTML & mengambil gambar statis `*.mjt.lu` (batas 1,5 MB/gambar, 32 aset, total 4 MB). |
| **Report PNG, Batch ZIP & PowerPoint (`.pptx`)** | Browser (`<canvas>`, `jszip`, `pptxgenjs`) | **Ya** | Berjalan di browser pengguna; tidak terpengaruh batas memori/disk serverless Vercel. Ekspor batch besar (>30 kampanye) bergantung pada RAM browser pengguna. |
| **Mailjet Campaign Sync (`POST /api/workspace/mailjet`)** | Vercel Serverless Function (`runtime = "nodejs"`, `maxDuration = 300`) | **Ya, dengan catatan durasi & paket** | Lihat rincian di bawah. |
| **Penyimpanan Kredensial Mailjet** | Supabase PostgreSQL (`public.mailjet_connection`) | **Ya** | Mode penyimpanan `.local/` hanya aktif pada `NODE_ENV=development` loopback. Di Vercel, filesystem bersifat *ephemeral/read-only*, sehingga Supabase + `MAILJET_CREDENTIAL_ENCRYPTION_KEY` **wajib** aktif. |
| **Webpushr Campaign Images (Phase 3.4)** | Supabase Storage privat (`webpushr-campaign-images`) | **Ya** | Default hosted memakai Supabase Storage (ADR-014); tidak memerlukan Altare/mounted disk/`WEBPUSHR_ASSET_DIR`. Opsi `Local Filesystem` otomatis dinonaktifkan saat `VERCEL=1`. Batas WebP teroptimasi `2 MB` berada di bawah batas payload `4.5 MB` Vercel. |

### Catatan Penting Durasi Serverless (`maxDuration = 300`) & SSE pada Vercel

Endpoint `src/app/api/workspace/mailjet/route.ts` mengatur:
```ts
export const runtime = "nodejs";
export const maxDuration = 300;
```

- **Paket Vercel & Fluid Compute:**
  - Sesuai dokumentasi resmi Vercel, dengan **Fluid Compute** aktif, batas maksimum eksekusi fungsi pada paket **Hobby** mencapai **300 detik** (default 300s) dan pada paket **Pro** hingga **800 detik**. Tanpa Fluid Compute pada paket Hobby, batas maksimum hanya **60 detik** — build atau eksekusi fungsi di atas 60 detik dapat dihentikan oleh platform (`504 FUNCTION_INVOCATION_TIMEOUT`).
  - **Rekomendasi Produksi:** Pastikan **Fluid Compute** aktif di **Vercel Project Settings → Functions**, atau gunakan paket **Vercel Pro** jika rutin menyinkronkan ratusan kampanye sekaligus (*All Months*).
- **Stream Progres SSE di Lingkungan Multi-Instance:**
  - Stream SSE *in-memory* (`sync-stream.ts`) bekerja optimal dalam satu instance serverless; jika koneksi terputus atau request pindah instance, status progres tetap tersimpan secara berkala di `public.mailjet_connection.sync_progress` sehingga UI dapat menampilkan status terbaru saat refresh atau menekan *Reconnect progress*.
  - Untuk akun Mailjet dengan riwayat panjang, disarankan menyinkronkan **per bulan** terlebih dahulu daripada langsung *All Months* pada sinkronisasi perdana.

---

**Langkah Selanjutnya:** [docs/ARCHITECTURE.md](ARCHITECTURE.md) → [docs/MAINTENANCE.md](MAINTENANCE.md)
