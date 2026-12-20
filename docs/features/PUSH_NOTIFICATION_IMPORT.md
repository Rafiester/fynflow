# Feature: Push Notification Campaign Import (Phase 5.1)

> Terakhir diperbarui: **2026-12-21** · Status: **Implementation Complete (Phase 5.1 + 5.2) — Mock/Unit Verified (Live Supabase & Real Owner Workbook/ZIP Unverified)**
> **Batas Implementasi Phase 5.1–5.2:** Impor spreadsheet client-side (`.xlsx` via lazy-loaded ExcelJS + paste TSV Google Sheets/Excel) dan **impor arsip gambar ZIP / multi-file + WebP processing + deterministic campaign asset matching** yang **hanya menghasilkan/memperbarui campaign berstatus `draft`**. Belum termasuk: Google Sheets/Drive API/OAuth, download gambar eksternal, AI/OCR image recognition, inline spreadsheet editor penuh (Phase 5.3), maupun bulk scheduling/submission ke Webpushr (Phase 6).

---

## 1. Format Sumber & Pemrosesan Client-Side

1. **Upload Excel (`.xlsx`):**
   - Diproses sepenuhnya di browser menggunakan `exceljs` yang di-*lazy-load* (`await import("exceljs")` di [excel-reader.ts](../../src/features/webpushr/import/excel-reader.ts)) sehingga tidak menambah bundle awal halaman dan tidak mengirim workbook besar ke server Vercel.
   - Batas keamanan: maks file `10 MB`, **`250` worksheet** (dengan pre-check ZIP OOXML maks `50 MB` decompressed & `1200` entri), `500` baris data, dan `200` baris per batch impor.
   - Tidak mengeksekusi formula, macro, script, atau external link. Sel formula hanya membaca cached `result`; jika cached value kosong, baris ditandai `formulaMissingCache`.
   - Mendukung sistem tanggal Excel `1900` dan `1904` (`workbook.properties.date1904`).
   - File workbook asli tidak disimpan ke database, localStorage, maupun server.
2. **Paste Spreadsheet (TSV):**
   - Menggunakan ulang parser existing `parseTsv()` dari [paste.ts](../../src/features/push-notifications/paste.ts) yang mendukung quoted multiline fields, CRLF/LF, embedded `""`, sel kosong, dan trailing empty columns.
   - **Keterbatasan clipboard:** Hanya data yang benar-benar ada di clipboard yang dapat diproses. Baris tersembunyi (*hidden rows*) yang tidak ikut disalin dari Google Sheets/Excel tidak dapat dipulihkan.

---

## 2. Pemetaan Struktur Aktual Workbook Owner (Suzuki Preset)

Preset bawaan **`Suzuki Monthly Push Notification`** (`SUZUKI_PRESET` di [import-model.ts](../../src/features/webpushr/import/import-model.ts)) tidak dapat dihapus dan mendukung struktur aktual workbook `Suzuki - Email & Push Notif Plan 2023-2024-2025-2026` (mis. judul di baris 3, header di baris 8, data mulai baris 9):

| Kolom | Header Aktual | Mapping Field FynFlow | Catatan |
|---|---|---|---|
| A | *(Unnamed checkbox)* | `ignore` (referensi saja) | Tidak diimpor |
| B | `Tgl Push Notif` | `plannedDate` | Normalisasi EN/ID/ISO/serial Excel |
| C | `Image` | `imageReference` | Ekstraksi referensi saja (belum download/upload) |
| D | `Push Notif Title` | `notificationTitle` | Default juga mengisi `campaignName` |
| E | *(Empty)* | `ignore` | Diabaikan otomatis |
| F | `70` | `ignore` (`sourceTitleCount`) | Kolom angka counter editorial tidak dipetakan ke teks |
| G | `Push Notif Desc` | `notificationMessage` | Copywriting/emoji dipertahankan apa adanya |
| H | `90` | `ignore` (`sourceMessageCount`) | Kolom angka counter editorial tidak dipetakan ke teks |
| I | `Link to` | `targetUrl` | Validasi URL; parameter query/`utm_*` dipertahankan |
| J | `Content Plan Approval` | `approvalStatus` | Klasifikasi approval (negasi diprioritaskan) |
| K | `Remarks` | `remarks` | Catatan operasional |

Pengguna dapat menyimpan, mengganti nama (*rename*), menghapus, dan mereset template mapping kustom di `localStorage` (`fynflow:webpushr:import-mapping-templates:v1`). Hanya *header signatures* dan pilihan mapping yang disimpan — **tanpa** isi workbook atau data campaign. Preset bawaan Suzuki tidak dapat diubah nama atau dihapus.

---

## 3. Deteksi Worksheet & Header Otomatis

- **Worksheet Recommendation (`recommendWorksheets()` di [parsers.ts](../../src/features/webpushr/import/parsers.ts)):**
  - Mencocokkan bulan/tahun aktif di Campaign Scheduler dalam bahasa Inggris & Indonesia (*December/Desember*, *Dec/Des*, dll.), case-insensitive, dan normalisasi spasi.
  - Memprioritaskan kecocokan exact month + year dan membedakan `Push Notification`/`Push Notif` dari `Email Marketing`.
  - **Tidak pernah** memilih otomatis worksheet `Email Marketing` atau berasumsi worksheet pertama adalah target.
  - Nama worksheet hanya dipakai untuk rekomendasi & audit (`source_worksheet`), tidak pernah menimpa tanggal aktual di kolom tanggal.
- **Header Detection (`detectHeaderAndMapping()`):**
  - Memindai bagian awal worksheet berbasis kemiripan header kanonik (bukan indeks baris/huruf kolom tetap).
  - Mengabaikan header numerik murni (`70`, `90`) dan kolom kosong agar tidak salah memetakan kolom counter editorial.
  - Menandai mapping duplikat atau keyakinan rendah untuk dikoreksi manual pada Langkah 2 (*Mapping*).

---

## 4. Aturan Parsing Tanggal, Approval & Referensi Gambar

- **Tanggal (`parseImportDate()`):** Mendukung objek `Date`, serial Excel `1900` dan `1904`, format ISO `YYYY-MM-DD`, nama bulan Inggris & Indonesia (`15 Desember 2026`, `15 Dec 2026`), serta `DD/MM/YYYY` dan `DD-MM-YYYY`. Zona waktu mengikuti default workspace/konfigurasi Webpushr (`Asia/Jakarta`).
- **Approval (`classifyApproval()`):** Memeriksa negasi lebih dulu sehingga `"Not Approved"` selalu diklasifikasikan sebagai **`rejected`**, bukan `approved`. Kategori: `approved`, `rejected`, `pending`, `missing`, `unknown`.
- **Referensi Gambar (`extractImageReference()`):** Mengklasifikasikan teks/hyperlink multiline menjadi `google_drive_folder`, `google_drive_file`, `direct_image_url`, `article_url`, `filename`, `plain_text`, `missing`, atau `unknown` untuk diproses di Phase 5.2.
- **Preservasi Teks:** Copywriting asli (`title`, `message`, `targetUrl`, emoji, tanda baca, `utm_*`) dipertahankan persis tanpa rewrite atau normalisasi otomatis.

---

## 5. Hidden Rows, Validasi & Deteksi Duplikat

- **Hidden Rows:** Pembacaan Excel menyertakan seluruh baris (`row.hidden === true`) dengan nomor baris 1-based asli (mis. baris 20 & 22 Des). Baris tersembunyi diberi badge **`Hidden`** di tabel review dan tetap terpilih default apabila berstatus `approved`, tidak *blocked*, dan bukan duplikat.
- **Missing Dates (`detectMissingDates()`):** Menampilkan banner informatif yang dapat ditutup apabila ada celah tanggal pada periode terpilih.
- **Editorial vs Provider Limits:**
  - Batas editorial referensi Suzuki: `title <= 70`, `message <= 90` (peringatan non-blocking).
  - Batas provider Webpushr: `title <= 100`, `message <= 255`, `targetUrl <= 255`.
- **Duplikat:** Mendeteksi duplikat eksak dan *possible duplicate* baik di dalam workbook maupun terhadap campaign FynFlow existing. Baris yang sudah `approved`, tidak terblokir, dan bukan duplikat otomatis terpilih untuk diimpor; baris lain dapat dipilih manual oleh user setelah meninjau.

---

## 6. Siklus Hidup Impor, Idempotency & Keamanan

- **Endpoint:** `POST /api/workspace/webpushr/campaigns/import` ([route.ts](../../src/app/api/workspace/webpushr/campaigns/import/route.ts))
  - **RBAC:** `administrator` & `project_manager` (`canEditTimeline`); `management_viewer` → `403`.
  - **Perlindungan:** CSRF Origin check, `Cache-Control: private, no-store`, validasi Zod maks `200` baris per batch, **selalu** memaksa `status = "draft"`, dan tidak pernah memanggil endpoint Webpushr.
  - **Idempotency:** Menggunakan pasangan `(import_batch_id, import_row_key)` dengan partial unique index di PostgreSQL dan pencocokan ulang di mode lokal, sehingga tombol **`Retry Failed Rows`** tidak membuat draft ganda.
  - **Approval Baseline (Phase 6.1):** Payload impor meneruskan `originalContent` & `imageMatchStatus`. Server menghitung SHA-256 `source_approved_fingerprint` dari konten spreadsheet asli dan mendeteksi perubahan pra-simpan (`review_status = 'needs_review'` bila konten berubah sebelum simpan pertama). `source_approval_status` tetap immutable sebagai provenance.
  - **Dual Mode:** Mendukung JSON lokal (`local-campaigns.ts`) dan hosted Supabase (`webpushr_campaigns` + tabel server-only `webpushr_campaign_import_batches`).
- **Migrasi SQL:** [`supabase/migrations/20261220000700_webpushr_campaign_imports.sql`](../../supabase/migrations/20261220000700_webpushr_campaign_imports.sql) (menambah metadata impor, partial unique index idempotency, dan tabel batch server-only dengan RLS `service_role` only).

---

## 7. ZIP Image Import, Pemrosesan & Deterministic Matching (Phase 5.2)

### 7.1 Arsip & Batas Pemrosesan Client-Side
- **Entry Points:** Langkah opsional **`3. Images (Optional)`** pada dialog 5 langkah **`Import Campaigns`** (`Source` → `Mapping` → `Images` → `Review` → `Import Results`), serta tombol **`Match Images`** pada `CampaignScheduler` untuk mencocokkan gambar ke draft existing tanpa mengubah copywriting maupun tanggal.
- **Format Didukung:** Arsip `.zip` (lazy-loaded `jszip` di browser) serta multi-file `JPG`, `JPEG`, `PNG`, `WebP`. Arsip `.zip` asli **tidak pernah** diunggah ke server atau Supabase Storage.
- **Batas Keamanan:**

| Batas | Nilai |
|---|---|
| Ukuran file ZIP | Maks `100 MB` |
| Total entri arsip | Maks `500` entri |
| Total bytes ekstraksi | Maks `250 MB` (divalidasi dari bytes aktual) |
| Jumlah gambar didukung | Maks `200` gambar |
| Ukuran per gambar | Maks `10 MB` (hasil optimasi WebP maks `2 MB`) |
| Konkurensi pemrosesan | `2` worker (mendukung Cancel/`AbortSignal`) |

- **Penolakan & Pengabaian:** Menolak arsip terenkripsi (bit flag 0), korup, path tidak aman (`../`, `/`, `\`, drive letter), serta nested archive (`.zip`, `.rar`, `.7z`, `.tar`, `.gz`, `.xlsx`, dll.). Mengabaikan `__MACOSX`, `.DS_Store`, `Thumbs.db`, `desktop.ini`, file temporer (`~$*`, `._*`, `*.tmp`), dan file non-gambar.
- **Keterbatasan Browser JSZip:** JSZip memuat central directory ke memori dan men-decode setiap entri sebagai `Uint8Array` di browser alih-alih streaming chunk-by-chunk. Untuk mitigasi, ekstraksi dijalankan **sekuensial satu entri** dengan pengecekan ukuran aktual sebelum melanjutkan ke pipeline konversi WebP `500 px` (`quality: 0.85`).

### 7.2 Deteksi Folder & Deduplikasi
- Klasifikasi folder *case-insensitive*: memprioritaskan **`Push Notification` / `Push Notifications` / `Push Notif` / `Push` / `Webpushr` / `Web Push`**, mengecualikan **`Email Marketing` / `Email` / `EDM` / `Newsletter`** dari pilihan default, dan mendukung gambar di root arsip.
- Setiap gambar WebP teroptimasi dihitung digest **SHA-256** (`crypto.subtle.digest`) sehingga file identik hanya diunggah **sekali** dan dapat berbagi referensi `image_asset_id`.

### 7.3 Prioritas & Kategori Kepercayaan Matching
Pure TypeScript di [matcher.ts](../../src/features/webpushr/matching/matcher.ts) (tanpa AI/LLM/network request), terpisah dari kamus alias Suzuki ([suzuki-aliases.ts](../../src/features/webpushr/matching/suzuki-aliases.ts)):
1. Exact referenced filename (`100`)
2. Exact product label (`92`, dengan guard varian model)
3. Exact normalized product/subject phrase & alias (`86–90`, memisahkan *Ertiga* vs *Ertiga Hybrid*, *XL7* vs *XL7 Hybrid*, *Jimny 3 Door* vs *5 Door*)
4. Article URL slug similarity (*pathname* saja; query string diabaikan)
5. Campaign title keyword similarity
6. Campaign description keyword similarity
7. Konteks folder *Push Notification* (`+4`)
8. Tanggal filename sebagai *tie-breaker* lemah (`+3`; ketidakcocokan tanggal tidak menggugurkan kecocokan produk eksak)

- **Threshold Awal:** `Matched` (`>= 85`, unik, margin `>= 15`), `Needs Review` (`60–84`), `Ambiguous` (beberapa kandidat kompetitif / konflik *shared image*), `Unmatched` (`< 60` atau hanya kata generik seperti `suzuki`/`mobil`/`tips`/`promo`), `Manual` (dipilih/dikonfirmasi user, tidak ditimpa saat rematch), `No Image` (dilewati eksplisit).
- **Partial Failure Recovery & Proteksi:** Hanya gambar unik berstatus `matched`/`manual` pada baris terpilih yang diunggah saat menekan `Import Selected Drafts` / `Apply Images`. Cache `checksum → assetId` mencegah upload ulang saat retry. Bila upload gambar yang dipilih gagal, baris tersebut **gagal** dan **tidak** membuat draft tanpa gambar secara diam-diam. Untuk draft existing (`attach_draft_images`), penggantian gambar yang sudah ada memerlukan konfirmasi eksplisit serta validasi revisi & status `draft`.

---

## 8. Bulk Campaign Review & Editable Spreadsheet Grid (Phase 5.3)

- **Entry Points (Shared Component):**
  1. **`Import Campaigns` → Langkah `4. Review` (`96vw × 92vh`):** Seluruh perubahan berada di memori sementara hingga user menekan **`Import Selected Drafts (N)`**. Berpindah `Review ↔ Images` mempertahankan hasil edit.
  2. **`Campaign Scheduler` → `Bulk Edit (N)` (`bulk-edit-drafts-dialog.tsx`):** Muncul saat `>= 1` draft dipilih; hanya menyimpan baris yang berubah lewat `POST /api/workspace/webpushr/campaigns` (`action: "bulk_update_drafts"`).
- **Inline Editing & Keyboard Shortcuts:** Klik tunggal memilih sel, klik ganda/`Enter` masuk mode edit, `Escape` batal, `Tab`/`Shift+Tab` dan `Arrow` berpindah sel saat tidak sedang mengetik. Shortcut saat grid terfokus: `Ctrl/Cmd+Z` (Undo), `Ctrl/Cmd+Shift+Z` / `Ctrl+Y` (Redo), `Ctrl/Cmd+C` (Copy sel), `Ctrl/Cmd+V` (Paste multi-baris quoted TSV mulai sel aktif dengan konfirmasi bila `>1` baris & 1-step Undo), `Ctrl/Cmd+A` (Select eligible).
- **Bulk Operations:** `Set Date`, `Set Time` (default preferensi Webpushr), `Shift Dates` (aritmetika kalender UTC lintas batas bulan/tahun), `Distribute Daily` (preview sebelum apply, opsi akhir pekan & tanggal kecualian), `Remove Images`, `Reset Selected`, `Exclude` (mode impor), `Reset All` (dengan konfirmasi).
- **Undo/Redo Patch-Based:** Maks `50` entri ringan (hanya scalar diff & ID gambar, **tanpa** duplikasi binary); satu operasi bulk/paste = satu langkah Undo.
- **Approval Protection & Validasi Real-Time:** Status approval sumber bersifat read-only. Perubahan substantif (`notificationTitle`, `notificationMessage`, `targetUrl`, atau penggantian gambar yang sudah direview) pada baris `approved` ditandai **`Modified After Approval`** tanpa menghapus nilai approval asli. Perubahan teks pada auto-match gambar ditandai *stale* untuk direview. Missing image **bukan** hard error.
- **Conflict Handling (Existing Draft Mode):** Optimistic `revision` check per baris; baris non-draft atau berkonflik ditolak dan ditampilkan tanpa *silent overwrite* sehingga user dapat meninjau atau retry baris yang gagal.
- **Preview Navigasi:** `ReviewPreviewDialog` menampilkan Desktop/Mobile preview live dengan tombol **Previous / Next** mengikuti urutan filter aktif.

---

## 9. Where to Start Editing

- **Model & Preset:** [import-model.ts](../../src/features/webpushr/import/import-model.ts), [mapping-templates.ts](../../src/features/webpushr/import/mapping-templates.ts)
- **Parser & Validasi:** [parsers.ts](../../src/features/webpushr/import/parsers.ts), [validation.ts](../../src/features/webpushr/import/validation.ts), [excel-reader.ts](../../src/features/webpushr/import/excel-reader.ts)
- **ZIP & Matching (Phase 5.2):** [zip-reader.ts](../../src/features/webpushr/images/zip-reader.ts), [bulk-images.ts](../../src/features/webpushr/images/bulk-images.ts), [matching-model.ts](../../src/features/webpushr/matching/matching-model.ts), [suzuki-aliases.ts](../../src/features/webpushr/matching/suzuki-aliases.ts), [matcher.ts](../../src/features/webpushr/matching/matcher.ts), [upload-helper.ts](../../src/features/webpushr/matching/upload-helper.ts)
- **UI Dialogs:** [import-campaigns-dialog.tsx](../../src/features/webpushr/import/import-campaigns-dialog.tsx), [image-source-panel.tsx](../../src/features/webpushr/matching/image-source-panel.tsx), [image-matching-review.tsx](../../src/features/webpushr/matching/image-matching-review.tsx), [match-images-dialog.tsx](../../src/features/webpushr/matching/match-images-dialog.tsx) (dipasang di [campaign-scheduler.tsx](../../src/features/webpushr/campaigns/campaign-scheduler.tsx))
- **API & Migrasi:** [import/route.ts](../../src/app/api/workspace/webpushr/campaigns/import/route.ts), [campaigns/route.ts](../../src/app/api/workspace/webpushr/campaigns/route.ts), [20261220000700_webpushr_campaign_imports.sql](../../supabase/migrations/20261220000700_webpushr_campaign_imports.sql)
- **Tests:** [import.test.ts](../../src/features/webpushr/import/import.test.ts), [matching.test.ts](../../src/features/webpushr/matching/matching.test.ts)

---

## 10. Real Dataset Offline Calibration Summary (Phase 5.4)

Validasi offline terhadap dataset bulanan aktual (`89` worksheet, `16` baris `Push Notification`, `16` WebP Push + `6` WebP Email; tanpa menyimpan copywriting rahasia di repository):
- **Ekstraksi & Folder:** `16/16` baris terdeteksi (`header row 8`, confidence **`high`** setelah perbaikan sel *horizontal merge*), `0` baris Email ikut masuk, `16/16` gambar folder *Push Notification* dipilih otomatis (`6` Email dikecualikan).
- **Root Cause Fix:** ekstraksi `{ richText }` pada sel `hyperlink` (`excel-reader.ts`), deduplikasi `imgTokens` untuk kata ulang Indonesia & pencocokan frasa subjek multi-kata (`matcher.ts`), serta alias trim hybrid & `lup` (`suzuki-aliases.ts`).
- **Metrik Aggregate (Before → After):** Coverage `75.0%` (`12/16`) → **`93.8%` (`15/16`)**, Precision **`100.0%` (`0` incorrect auto)**, Ambiguous `2` → **`0`**, Unmatched `2` → **`0`**, Needs Review `0` → **`1`** (kandidat benar di peringkat #1).
- **Celah Lanjutan (Phase 6):** Penegakan `sourceApprovalStatus === "approved"` / `modifiedAfterApproval` saat ini berada di UI review grid, belum divalidasi server-side di `POST /api/workspace/webpushr/campaigns/[campaignId]/schedule`.
