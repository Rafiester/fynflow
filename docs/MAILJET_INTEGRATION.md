# Dokumentasi Integrasi Mailjet & Email Marketing Report — FynFlow

> **Catatan Rekonsiliasi Audit Phase 0 (2026-12-20):** Klien Mailjet aktual (`src/services/mailjet/client.ts`) menggunakan endpoint `campaignoverview` dan `statcounters` (bukan `campaign`/`campaignstatistics` untuk statistik). **Sumber kebenaran teknis terbaru** tersedia di **[integrations/MAILJET.md](integrations/MAILJET.md)** dan **[features/EMAIL_MARKETING_REPORT.md](features/EMAIL_MARKETING_REPORT.md)**.

Dokumen ini menjelaskan alur lengkap integrasi **Mailjet** di **FynFlow**, mulai dari pengambilan API Key, konfigurasi kredensial terenkripsi, sinkronisasi manual, definisi 10 metrik, pratinjau kreatif yang aman, pemotongan otomatis (*CTA crop*), hingga ekspor laporan PNG, ZIP, dan PowerPoint.

## Daftar Isi

- [1. Mendapatkan API Key & Secret Key Mailjet](#1-mendapatkan-api-key--secret-key-mailjet)
- [2. Konfigurasi di Integration Center](#2-konfigurasi-di-integration-center)
- [3. Sinkronisasi Manual & Progres](#3-sinkronisasi-manual--progres)
- [4. Daftar Kampanye, Periode Historis & Statistik (10 Metrik)](#4-daftar-kampanye-periode-historis--statistik-10-metrik)
- [5. Pengambilan Email Creative, Isolasi & Proteksi Tracking](#5-pengambilan-email-creative-isolasi--proteksi-tracking)
- [6. Pemotongan Otomatis (CTA Crop) & Report Preview 16:9](#6-pemotongan-otomatis-cta-crop--report-preview-169)
- [7. Ekspor Laporan (PNG, Batch ZIP & PowerPoint)](#7-ekspor-laporan-png-batch-zip--powerpoint)
- [8. Batasan API Mailjet & Perilaku Dinamis](#8-batasan-api-mailjet--perilaku-dinamis)

---

## 1. Mendapatkan API Key & Secret Key Mailjet

1. Masuk ke dashboard [Mailjet](https://app.mailjet.com).
2. Buka **Account Settings → API Key Management (REST API)**.
3. Salin **API Key** (Primary atau Sub-account API Key yang digunakan untuk mengirim kampanye) dan **Secret Key**.
4. Pastikan akun API memiliki akses baca ke endpoint REST v3 Mailjet (`campaign`, `campaignstatistics`, `campaigndraft`, dan konten kampanye).

---

## 2. Konfigurasi di Integration Center

Buka **System → Integration**, lalu klik kartu **Mailjet** (khusus **Administrator** untuk menyimpan/mengubah/memutus kredensial):

> **Prasyarat Produksi / Mode Supabase:** Pastikan `MAILJET_CREDENTIAL_ENCRYPTION_KEY` (32-byte base64) sudah diatur di environment server. Jika belum, FynFlow menampilkan peringatan dan menonaktifkan penyimpanan kredensial.

### Menghubungkan Pertama Kali (Status Disconnected)

1. Masukkan **API Key** dan **Secret Key** pada kartu **Connection Credentials**.
2. Klik **Test Connection** untuk memverifikasi konektivitas ke Mailjet REST API tanpa menyimpan terlebih dahulu.
3. Klik **Save Integration**. Server memverifikasi kunci lalu mengenkripsinya menggunakan **AES-256-GCM** sebelum disimpan ke `public.mailjet_connection` (atau `.local/` pada loopback lokal tanpa Supabase).
4. Setelah terhubung, FynFlow **tidak pernah** menampilkan kunci asli kembali; UI hanya menampilkan nilai masked (`••••••••`) beserta indikator enkripsi server.

### Memperbarui & Memutus Kredensial

- **Update Credentials:** Klik tombol **Update Credentials** untuk membuka dialog pembaruan kunci baru (mendukung *Test Connection* sebelum menyimpan).
- **Disconnect:** Klik **Disconnect** lalu konfirmasi pada dialog. FynFlow menghapus kredensial tersimpan, namun **seluruh statistik dan laporan yang sudah tersinkronisasi tetap dipertahankan** dan dapat diakses kembali jika akun Mailjet yang sama dihubungkan ulang.

---

## 3. Sinkronisasi Manual & Progres

- **Manual Only:** Sinkronisasi Mailjet **sepenuhnya manual** (tidak ada cron job atau sinkronisasi otomatis terjadwal).
- **Lokasi Tombol Sync Now:**
  - **Integration Center → Mailjet → Sync Now** (menyinkronkan kampanye secara menyeluruh).
  - **Tools → Email Marketing Report → Sync Now** (menyinkronkan bulan yang sedang dipilih, atau seluruh bulan jika memilih *All Months*).
- **Hak Akses:** Administrator dan Project Manager dapat menjalankan **Sync Now**.
- **Siklus Progres Real-Time (SSE):**
  1. Selama sinkronisasi berlangsung, progress bar inline muncul menampilkan tahapan aktual (*Connecting*, *Discovering campaigns*, *Retrieving campaign statistics*, *Saving*, *Finalizing*), persentase, dan jumlah kampanye yang diproses.
  2. Setelah selesai, progress bar menuntaskan ke 100% secara singkat (~750 ms) lalu **dilepas sepenuhnya dari halaman** (*unmounted*) disertai notifikasi toast (misalnya `"Synchronized N campaigns."` atau `"Campaigns are already up to date."`).
  3. Jika gagal, progress bar langsung ditutup, toast error tampil dengan panduan coba ulang, serta data lama dan timestamp *Last sync* sebelumnya tetap aman.

---

## 4. Daftar Kampanye, Periode Historis & Statistik (10 Metrik)

Di halaman **Tools → Email Marketing Report**:
- **Filter Bulan & Tahun:** Gunakan pemilih bulan (*Reporting Month Picker*, misalnya `November 2026`) untuk melihat periode tertentu, atau pilih **All Months** di dalam dropdown yang sama untuk melihat lintas periode/tahun.
- **Pencarian:** Cari berdasarkan nama kampanye, subjek email, atau Campaign ID.
- **Halaman Detail Kampanye:** Klik baris kampanye untuk melihat header detail, 4 ringkasan KPI (*Total Email Sent*, *Delivered*, *Opened*, *Clicked*), panel **Email Creative** (desktop/mobile), dan tabel **Campaign Statistics** dengan seluruh 10 metrik berikut (`src/lib/calculations/mailjet.ts`):

| No | Metrik | Pembilang | Penyebut (Rate) | Catatan |
|---|---|---|---|---|
| 1 | **Total Email Sent** | `total` | — (`—`) | Baris utama (ditekankan di laporan). |
| 2 | **Delivered** | `sent` *(MessageSentCount)* | `total` | Persentase pengiriman berhasil. |
| 3 | **Opened** | `opened` | `delivered` | Persentase email dibuka terhadap yang terkirim. |
| 4 | **Clicked** | `clicked` | `opened` | **Click-to-Open Rate (CTOR)** sesuai perhitungan terverifikasi. |
| 5 | **Soft Bounced** | `softBounced` | `total` | Gagal sementara (mis. kotak masuk penuh). |
| 6 | **Hard Bounced** | `hardBounced` | `total` | Gagal permanen (alamat tidak valid). |
| 7 | **Blocked** | `blocked` | `total` | Diblokir oleh sistem/reputasi. |
| 8 | **Unsub** | `unsubscribed` | `delivered` | Berhenti berlangganan terhadap email terkirim. |
| 9 | **Spam** | `spam` | `delivered` | Dilaporkan spam terhadap email terkirim. |
| 10 | **Retrying** | `deferred` | `total` | Pengiriman ditunda / dicoba ulang. |

> Jika pembilang tidak tersedia atau penyebut bernilai `0`, rate ditampilkan sebagai `—` (tidak pernah dipalsukan menjadi `0.00%`).

---

## 5. Pengambilan Email Creative, Isolasi & Proteksi Tracking

Saat membuka detail kampanye (atau menekan **Load Previews** di daftar kampanye):
1. Server mengambil konten HTML/teks asli kampanye dari Mailjet dan menyimpannya ke cache (`public.mailjet_creatives`).
2. Konten disanitasi dengan `parse5` (menghapus script, form, CSS `url()`), dan gambar statis `*.mjt.lu` diunduh melalui proxy server dengan verifikasi IP publik (`ipaddr.js`) lalu ditanamkan sebagai `data:image/*`.
3. **Proteksi Tracking:** Seluruh tracking pixel pembukaan email diblokir oleh allowlist domain/path dan CSP `default-src 'none'; img-src data:` di dalam `<iframe sandbox="" referrerPolicy="no-referrer">`, sehingga membuka pratinjau di FynFlow **tidak akan memicu lonjakan Open Rate palsu di Mailjet**.
4. Pada panel **Email Creative**, Anda dapat beralih tampilan **Desktop / Mobile**, scroll internal secara nyaman (tinggi panel dibatasi agar halaman tetap rapi), membuka layar penuh (**Expand preview**), atau menyegarkan cache (**Refresh creative**).

---

## 6. Pemotongan Otomatis (CTA Crop) & Report Preview 16:9

Untuk menghasilkan slide presentasi yang ringkas dan proporsional (`src/features/mailjet/capture-creative.ts`):

- **Aturan Pemotongan Laporan:**
  1. Mendeteksi **tombol CTA utama berwarna biru pertama** yang terlihat dan memotong gambar tepat setelah area tombol CTA tersebut (menyertakan header/hero image, judul utama, teks pendukung singkat, dan CTA — tanpa kartu artikel bawah maupun footer).
  2. **Fallback 1:** Jika tidak ada tombol biru, berhenti setelah tombol CTA utama pertama yang terlihat (berwarna solid, berbingkai, atau tombol gambar).
  3. **Fallback 2:** Jika tidak ada CTA yang terdeteksi, berhenti setelah bagian hero/konten utama pertama (`width × 1.15`).
  4. **Kreatif Lengkap Tetap Tersedia:** Apabila email aslinya lebih panjang dari hasil potongan CTA, FynFlow tetap menangkap gambar penuh secara terpisah (*Download Full Creative* dan folder `Full_Creatives/` di ZIP).
- **Report Preview Modal:** Menampilkan kanvas presentasi 16:9 (`1280×720` yang diskalakan otomatis melalui `ResizeObserver` agar muat satu layar desktop tanpa scrollbar) dengan sisi kiri kreatif terpusat dan sisi kanan tanggal publikasi, tabel 10 metrik, catatan disclaimer, serta timestamp `Statistics retrieved: DD Mon YYYY, HH:mm WIB`.

---

## 7. Ekspor Laporan (PNG, Batch ZIP & PowerPoint)

Seluruh ekspor dijalankan langsung di browser dengan resolusi penuh (`1920×1080` PNG dan `LAYOUT_WIDE` 16:9 PowerPoint):

- **Dari Detail Kampanye (Dropdown `Export Report`):**
  - **Full Report PNG:** Gabungan kreatif (crop CTA) + tabel statistik 1920×1080.
  - **Email Creative PNG:** Gambar kreatif penuh (jika tersedia) atau hasil capture.
  - **Statistics Table PNG:** Hanya bagian tanggal publikasi, tabel statistik, dan catatan.
  - **PowerPoint Slide (`.pptx`):** 1 slide 16:9 dengan gambar kreatif + **tabel statistik PowerPoint yang dapat diedit** + catatan pembicara (*slide notes*).
- **Dari Daftar Kampanye (Batch Selection):**
  - Centang beberapa kampanye, lalu klik **Export Selected** pada toolbar kontekstual:
  - **PNG Reports (`.zip`):** Berisi PNG laporan per kampanye, folder `Full_Creatives/` untuk email panjang, dan `Report_Snapshot.txt`.
  - **PowerPoint (`.pptx`):** Satu dek presentasi berisi 1 slide per kampanye terpilih (diurutkan dari tanggal publikasi terbaru).
  - **Download Full Creatives ZIP:** Khusus mengunduh gambar kreatif penuh bagi kampanye yang dipotong ke CTA.

---

## 8. Batasan API Mailjet & Perilaku Dinamis

- **Statistik Bersifat Dinamis:** Angka Open, Click, Unsub, dan Spam pada kampanye yang baru dikirim masih dapat berubah seiring penerima membuka email. Jalankan **Sync Now** ulang untuk memperbarui snapshot; timestamp `Statistics retrieved` mencatat waktu pasti pengambilan statistik tersebut.
- **Kreatif Historis Tidak Tersedia:** Beberapa kampanye lama atau yang dikirim melalui jalur transaksional/API tertentu tidak selalu menyimpan body HTML di endpoint konten Mailjet. Kampanye tersebut tetap dapat diekspor sebagai laporan *Statistics only* (atau dikecualikan pada batch export melalui checkbox opsi).
- **Durasi Sinkronisasi Besar:** Pada akun dengan ratusan kampanye, disarankan melakukan **Sync Now** per bulan terlebih dahulu agar berjalan cepat dan tidak terbentur batas timeout serverless Vercel.
