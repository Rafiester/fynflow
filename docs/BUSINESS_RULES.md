# Business Rules — FynFlow

## Phase 11.11 — Eligibility

Schedule mempertahankan buffer 10 menit. Send Now melewati hanya buffer tersebut, dengan pemeriksaan fingerprint, persetujuan sumber, rotasi kredensial dan gambar. Send Test mengabaikan review internal dan gambar untuk pratinjau satu SID. Keduanya memerlukan draft milik situs yang dikonfirmasi. Status `scheduled` setelah penerimaan berarti menunggu bukti pengiriman. Jangan mengisi `delivered_at` atau `first_observed_sent_at` dari waktu klaim. Gambar tetap dilindungi saat hasil ambigu. [Alur editor](features/PUSH_NOTIFICATION_CAMPAIGNS.md).

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Aturan bisnis dan invariant yang wajib dipertahankan pada setiap perubahan kode. Untuk rumus matematis lengkap beserta contoh perhitungan sintetis, lihat [reference/CALCULATION_REFERENCE.md](reference/CALCULATION_REFERENCE.md).

---

## 1. Zona Waktu & Bucket Mingguan Tetap

- **Timezone Kanonik:** `Asia/Jakarta` (`WIB`, `UTC+7`) untuk seluruh batas tanggal, periode laporan, konversi *overnight time logs*, dan jadwal sinkronisasi.
- **Weekly Buckets (`DEFAULT_WEEK_BUCKETS` di `src/lib/utils/date.ts`):**
  - `W1`: tanggal `1–7`
  - `W2`: tanggal `8–14`
  - `W3`: tanggal `15–21`
  - `W4`: tanggal `22–akhir bulan` (dibatasi `getDaysInMonth` — sehingga bisa 7–10 hari kalender)
- **Batas Rentang Timeline:** Maksimum `MAX_TIMELINE_MONTHS = 120` bulan.
- **Jadwal Sinkronisasi Harian:** Pukul `09:00 WIB` (`02:00 UTC`, cron `0 2 * * *`, termasuk akhir pekan).

## 2. Pemisahan Sumber Data & Deduplikasi

Tiga sumber data hidup berdampingan (`"excel" | "klaarin" | "manual"`):
1. **Excel Baseline (`excel`):** Entri historis berlabel `excel_source`/`excel` **dilindungi** dari modifikasi melalui endpoint edit standar maupun trigger DB `app_security.protect_excel_source()` — user terautentikasi hanya diizinkan mengubah `linked_klaarin_task_id` (dan `updated_at`).
2. **Klaarin Operational (`klaarin`):** Disinkronisasi **read-only** ke tabel `klaarin_*` terpisah; tidak pernah menulis ke `manual_overrides` atau menghapus proyek/baseline lokal.
3. **Manual Input (`manual`):** Aktivitas standalone, catatan, dan override pelaporan.
- **Deduplikasi Eksplisit (Tanpa AI/Fuzzy):** Entri Excel/manual dengan `linkedKlaarinTaskId` yang cocok dengan `KlaarinTask` di bucket yang sama dikeluarkan dari `baseCount` timeline dan workload agar tidak terhitung ganda.
- **Unique Tasks vs Weekly Occurrences:** Task multi-minggu muncul di tiap bucket minggu yang tumpang tindih pada Master Timeline, namun hanya dihitung **sekali** pada total tiket unik Klaarin.

## 3. Perlindungan Manual Override

- Manual override disimpan di `public.manual_overrides` keyed by `${projectId}:${rowId}:${year}-${mm}-W${w}`.
- Mengubah angka pelaporan (`overriddenCount`), komentar (`manualComment`/`commentJson`/`commentHtml`), atau warna sel (`cellColor`) **tidak pernah** mengubah entri sumber, membuat task Klaarin palsu, atau memengaruhi Team Workload.
- `hasCommentOverride` merekam `commentSourceSnapshot`; jika data sumber berubah di bawahnya, UI menandai `hasNewerSourceTasks = true` tanpa menimpa komentar manual.
- Pengguna dapat melakukan pemulihan granular: *Restore Count Only*, *Restore Comment Only*, atau *Restore All to Source*.

## 4. Penghapusan Hierarkis Aman (Master Timeline)

- Menghapus **Project** dari Master Timeline hanya menyembunyikannya (`in_master_timeline = false`) — master data proyek, alias, dan konfigurasi integrasi tetap utuh.
- Menghapus **Activity Group** atau **Activity** bersifat permanen dan menulis *tombstone* ke `app_security.deleted_timeline_activities` agar save lama (*stale*) tidak menghidupkan kembali ID tersebut.
- Penghapusan **diblokir** apabila item terpilih memiliki data terlindungi: `klaarin_tasks`, `time_entries` / `actual_hours > 0`, entri `manual`, `linked_klaarin_task_id`, atau `manual_overrides`.
- Menghapus Group/Project wajib menyertakan seluruh anak turunannya.

## 5. Aturan Kapasitas & Beban Kerja (Workload)

- **Kapasitas Aktual:** Dihitung dari hari kerja efektif (`workingDays` default Senin–Jumat dikurangi `holidays` sesuai rentang tanggal) × jam kerja per hari (default `7h` pada baseline, atau `working_hours_per_day` Klaarin). Jangan pernah mengasumsikan semua W1–W4 = 5 hari.
- **Estimasi vs Aktual Terpisah:** Jam estimasi dan jam aktual **tidak pernah dijumlahkan**. Timer berjalan (`is_running = true`) dan durasi kosong (`duration_seconds = null`) dikeluarkan dari aktual (tidak pernah diubah menjadi `0h`).
- **Missing Estimates:** Ditampilkan sebagai `Unestimated`/`null`, bukan `0h`.
- **Target Bulanan Default:** `70%` (`monthlyTargetPct`, rentang `10–100%`, dikelola di Settings atau `/workload`).
- **Filter Proyek:** Saat memfilter satu proyek pada Klaarin Workload, penyebut tetap **kapasitas penuh anggota**; flag peringatan *underallocated* / *behind target pace* / *insufficient remaining capacity* ditekan agar tidak menimbulkan false positive.
- **Overnight Split:** Time log lintas tengah malam dibagi proporsional per hari `Asia/Jakarta` (`UTC+7`).

## 6. Aturan Kesehatan Proyek (Overview Operations)

- Status yang dikecualikan dari total task: `cancelled`, `canceled`, `deleted`, `duplicate`, `wontfix`.
- Proyek dengan `0` task yang belum dipetakan atau belum pernah di-sync **wajib** berstatus `Data Unavailable`, **bukan** `On Track`.
- Proyek yang masih memiliki task overdue tidak bisa berstatus `Completed` (kecuali status native proyek sendiri sudah `completed`/`done` atau `is_archived`).
- Sinkronisasi task dianggap segar (*fresh*) jika berumur `<= 26 jam`.

## 7. Aturan Push Notification Report

- Periode berbentuk `YYYY-MM` dalam `Asia/Jakarta`.
- Identitas **Total Attempts = Successfully Sent + Failed to Send**: jika tepat satu nilai kosong dan tidak ada parse error, sistem menurunkan otomatis secara aman (non-negatif, `Number.isSafeInteger`).
- **Workbook CTR** menggunakan `(clicked + closed) / delivered` — **bukan** `clicked / delivered`. Sejak Phase 8.3, `formatCtr()` memformat langsung **2 desimal persen** tanpa pembulatan perantara `0.1%` (mis. `9857 / 39842 → 24.74%`), sementara validasi `ctrDiffers` legacy pada `calculateNotification()` tetap menggunakan `Math.round(v * 1000)` untuk kompatibilitas workbook lama.
- **Export & Copy Summary Consistency (Phase 8.3):** Seluruh opsi `Copy Summary` (`Monthly Summary`, `Performance Highlights`, `Spreadsheet Summary`) dan 5 mode PNG export (`overview`, `top-3`, `bottom-3`, `highlights`, `full-report` `1920×1080`) membaca satu `ReportExportSnapshot` yang sama dengan UI (tanpa watermark, dengan badge `DEMO DATA` saat preview demo, dan pengungkapan cakupan parsial/stale). Ekspor final diblokir bila `hasUnresolvedDuplicates` atau `!complete`.
- **Automatic Reporting Projection & Reconciliation (Phases 8.1–8.2):** Membedakan **Notification CTR** (`clicked / delivered × 100`), **Delivery CTR** (`SUM(clicked) / SUM(delivered) × 100`), dan **Workbook CTR** (`(clicked + closed) / delivered`). Periode laporan Webpushr memakai **`delivered_at ?? planned_at`** (`Asia/Jakarta`), **tidak pernah** `first_observed_sent_at`. Identitas koneksi memakai hash deterministik `conn_<16hex>` per workspace; kandidat duplikat ditandai `needs_review` tanpa silent merge dan keputusan `keep_both`/`use_manual`/`use_webpushr`/`link_records` disimpan terpisah dari metrik/record manual asli. Laporan dengan duplikat belum direkonsiliasi atau dataset incomplete berstatus **provisional** (ekspor final diblokir). Lihat [features/WEBPUSHR_AUTOMATIC_REPORTING.md](features/WEBPUSHR_AUTOMATIC_REPORTING.md).
- Ranking Top 3 & Bottom 3 hanya memasukkan baris dengan `name` tidak kosong dan `clicked !== null`; tie-breaker memakai urutan baris asli.
- Penyimpanan memakai *optimistic concurrency* UUID (`revision` / `nextRevision`); konflik mengembalikan `409` tanpa menimpa draft pengguna.

## 8. Aturan Email Marketing Report (Mailjet)

- `Delivered` dipetakan dari `MessageSentCount` (`statcounters` lifetime). `Clicked` rate adalah **CTOR** (`clicked / opened`).
- Hanya konten HTML tersanitasi `parse5` dan gambar statis terverifikasi `https://*.mjt.lu` (unicast IPv4, max 1,5 MB/aset) yang dirender. Pixel pelacakan (`0/1px`, `display:none`, `visibility:hidden`) dihapus.
- Memutus koneksi (*Disconnect*) menghapus kredensial terenkripsi namun **mempertahankan** kampanye dan kreatif yang sudah tersinkronisasi.
- Refresh kreatif yang gagal atau meningkatkan jumlah `omittedImages` tetap mempertahankan cache kreatif sebelumnya disertai peringatan.

## 9. Aturan Integrasi Klaarin & Pemetaan Proyek

- Pemetaan proyek bersifat **eksplisit** (disetujui Administrator) — sistem **tidak pernah** menautkan proyek otomatis berdasarkan fuzzy matching.
- Tugas privat (`isPrivate: true`) menghapus seluruh metadata (`payload: null`); deskripsi, komentar, lampiran, dan email tidak pernah disimpan.
- `last_active_administrator` dilindungi oleh trigger DB PostgreSQL (`FOR SHARE`): administrator aktif terakhir tidak dapat dihapus, dinonaktifkan, atau diturunkan perannya.

---

## 7. Webpushr Approval Protection & Scheduling Eligibility (Phase 6.1)

- **Provenance Immutable:** `source_approval_status` dari spreadsheet adalah deklarasi sumber yang tidak boleh diubah oleh role mana pun melalui endpoint edit biasa.
- **Klasifikasi Approval:**
  - `approved` impor → layak dijadwalkan hanya bila `source_approved_fingerprint` cocok dengan fingerprint SHA-256 konten & target koneksi saat ini.
  - `pending` / `rejected` impor → **diblokir keras** di evaluator, `confirm_review`, `scheduleSingleCampaign()`, dan RPC DB `claim_webpushr_campaign_schedule()`.
  - `missing` / `unknown` impor, manual draft, duplicate draft, atau legacy draft tanpa baseline fingerprint → membutuhkan `confirm_review` eksplisit oleh Admin/PM sebelum dijadwalkan.
- **Perubahan Substantif vs Non-Substantif:** Mengubah `notificationTitle`, `notificationMessage`, `targetUrl`, `imageAssetId`, `audience`, atau `connectionFingerprint` menginvalidasi approval/review sebelumnya (`modified_after_approval`). Mengubah `campaignName`, `plannedDate`, `plannedTime`, `timezone`, atau `remarks` tidak menginvalidasi approval konten.
- **Proteksi Gambar:** Status `needs_review`, `ambiguous`, `unmatched`, atau file fisik hilang memblokir scheduling hingga dikonfirmasi eksplisit (`confirm_image`) atau diselesaikan menjadi `no_image`.
- **Bulk Scheduling Queue (Phase 6.2):** Memerlukan **keduanya** `WEBPUSHR_DELIVERY_ENABLED=true` dan `WEBPUSHR_BULK_DELIVERY_ENABLED=true`, pemrosesan sekuensial `>= 1100 ms` melalui `scheduleSingleCampaign()`, `bounded_serverless_resume` (bukan autonomous worker), *safe lease recovery* (hanya `submission_started=false` kembali ke `pending`; `submission_started=true` menjadi `unknown`), dan `retry` terbatas pada `failed` definitif. Lihat [features/WEBPUSHR_BULK_SCHEDULING.md](features/WEBPUSHR_BULK_SCHEDULING.md).
