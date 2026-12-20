# Proposal: Webpushr Integration & Campaign Scheduler

> **Status: Phase 1 (Integration Center) & Phase 2 (Campaign Management Foundation) Implemented — Pending Runtime Verification; Phase 3+ (Delivery API, Bulk Import, WebP Image Pipeline, Sync) Planned — Not Implemented**
> Terakhir diperbarui: **2026-12-20** · Dokumentasi implementasi aktual: [../integrations/WEBPUSHR.md](../integrations/WEBPUSHR.md) dan [../features/PUSH_NOTIFICATION_CAMPAIGNS.md](../features/PUSH_NOTIFICATION_CAMPAIGNS.md).

Dokumen ini merangkum kebutuhan owner, aset existing yang dapat digunakan kembali, kandidat desain arsitektur, risiko, serta pertanyaan terbuka sebelum implementasi Webpushr dimulai.

---

## 1. Tujuan & Kebutuhan Bisnis (Owner Requirements)

1. **Webpushr Integration Center:**
   - Kartu provider **Webpushr** pada halaman `/integration`.
   - Penyimpanan **REST API Key** dan **Authentication Token** terenkripsi *at rest* (AES-256-GCM, server-only).
   - Tombol **Test Connection** untuk memvalidasi kredensial tanpa membocorkan token ke browser.
   - Konfigurasi website target (site ID / domain / ikon default jika diperlukan API).
2. **Konfigurasi Penjadwalan Default:**
   - Timezone default: **`Asia/Jakarta` (WIB)**.
   - Jam tayang default: **`11:00 WIB`**.
3. **Alur Penjadwalan Kampanye:**
   - **Single campaign scheduling** (form tunggal dengan pratinjau).
   - **Bulk campaign scheduling** melalui:
     - **Excel import (`.xlsx`)**
     - **Spreadsheet paste (TSV)**
4. **Pipeline Pemrosesan Gambar:**
   - **ZIP image processing** (ekstraksi aman tanpa path traversal / zip bomb).
   - **Konversi otomatis ke WebP** dengan target lebar **500 px**.
   - **Deterministic image matching** (tanpa AI/fuzzy matching — mis. berdasarkan slug/ID/nama file eksak).
   - **Campaign preview** sebelum penjadwalan dieksekusi.
5. **Integritas & Pencegahan Duplikat:**
   - **Duplicate prevention** berbasis kunci deterministik / idempotency key (judul + waktu tayang + URL / hash payload).
6. **Lifecycle Gambar Sementara (Jangan Mengasumsikan Webpushr Menyimpan Gambar Permanen):**
   - **Temporary image storage** untuk URL publik/accessible yang dibutuhkan Webpushr saat pengiriman.
   - **Manual image deletion** dari UI oleh role berwenang.
   - **Automatic cleanup 30 hari setelah tanggal tayang**.
   - **Perlindungan gambar campaign terjadwal:** gambar untuk kampanye berstatus *scheduled* / belum tayang tidak boleh terhapus oleh cleanup otomatis maupun penghapusan manual tanpa pembatalan jadwal.
7. **Riwayat & Pelaporan:**
   - **Campaign history** (draft, scheduled, sent, failed, cancelled).
   - **Delivery status synchronization** dari Webpushr ke FynFlow.
   - **Performance report integration** dengan modul existing **Push Notification Report** (`/tools/push-notification-report`).

---

## 2. Komponen & Pola Existing yang Dapat Digunakan Kembali

| Area | File Existing | Potensi Reusability |
|---|---|---|
| **Enkripsi Kredensial** | `src/services/mailjet/credentials.ts`, `local-credentials.ts` | Pola AES-256-GCM + AAD scoped + version rotation (`v1`/`v2`). |
| **Guard Loopback Lokal** | `src/services/mailjet/local-access.ts` | Gating mode dev lokal ketat. |
| **Tabel Server-Only + RLS** | M9 `mailjet_connection`, M17 `klaarin_mcp_connection` | RLS aktif, revoke `anon`/`authenticated`, `service_role` only. |
| **RBAC & CSRF** | `src/lib/auth/permissions.ts`, `src/lib/auth/app-origin.ts` | `canConfigureIntegrations` (admin), `canTriggerSync` (admin+PM), Origin check. |
| **SSE / Stream Progres** | `src/services/mailjet/sync-stream.ts`, `sync-progress.tsx` | Progres batch upload / sync kampanye. |
| **Excel & ZIP Security** | `src/features/excel/ooxml-package.ts` | Pembacaan ZIP aman (`JSZip`, batas ukuran, anti-traversal, single-disk check). |
| **Spreadsheet Paste & Validasi** | `src/features/push-notifications/paste.ts`, `paste-dialog.tsx`, `source-values.ts` | Parser TSV, deteksi header/kolom ambigu, validasi tanggal Excel/ISO & angka. |
| **Laporan & Visual Push** | `src/lib/calculations/push-notification-report.ts`, `export-ranking-visuals.ts` | Model periode `YYYY-MM`, kalkulasi Workbook CTR, ranking Top/Bottom 3, ekspor PNG. |
| **Reporting UI Shell** | `src/components/shared/reporting-tools.tsx` | Header, metrik card, month picker, empty state. |
| **Scheduled Jobs** | `src/app/api/cron/klaarin-daily-sync/route.ts` | Pola Bearer secret `timingSafeEqual` untuk cleanup 30 hari & sync status. |

**Pemisahan Tegas:** Modul `/tools/push-notification-report` saat ini **hanya** menangani pelaporan metrik performa. Kemampuan pengiriman/penjadwalan kampanye Webpushr belum ada sama sekali.

---

## 3. Arsitektur & Entitas Database yang Mungkin Diperlukan (Konseptual)

- **Refactor Prasyarat:** Perluas `IntegrationCenter` (`src/features/integration/integration-center.tsx`) agar berbasis **Provider Registry** (`"klaarin" | "mailjet" | "webpushr"`), perbaiki isolasi `net._http_response` (`TD-13`), dan perbaiki bug P0 Klaarin (`TD-01`, `TD-02`) terlebih dahulu.
- **Kandidat Tabel Baru (semua dengan RLS; kredensial server-only):**
  - `webpushr_connection` (`workspace_id = 'default'`, `credentials_ciphertext`, `verified_at`, default timezone/schedule, metadata site)
  - `webpushr_campaigns` (payload, `external_campaign_id`, `scheduled_at`, `status`, `idempotency_key`, `image_asset_id`, metrik pengiriman, audit creator)
  - `webpushr_assets` (path storage, URL, SHA-256 hash, dimensi/WebP size, `expires_at`, `protected_until`, status cleanup)
  - `webpushr_sync_runs` (riwayat sinkronisasi status & job cleanup)
- **Kandidat Dependensi Baru (belum ditambahkan):**
  - Pemrosesan gambar **WebP + resize 500 px**: `sharp` (Node.js native; perlu cek kompatibilitas Docker `node:24-bookworm-slim` & Vercel serverless) atau alternatif client-side Canvas API (`toBlob("image/webp")`).

---

## 4. Strategi Storage Gambar Sementara (Belum Diputuskan)

> **Catatan:** Jangan membuat keputusan final storage provider sebelum disetujui owner.

| Opsi | Kelebihan | Risiko / Batasan |
|---|---|---|
| **Supabase Storage (bucket publik khusus aset push sementara)** | Terintegrasi dengan infrastruktur existing, mudah diatur cleanup API. | Perlu memantau kuota bandwidth/storage & kebijakan URL publik (Webpushr perlu mengambil gambar tanpa auth FynFlow). |
| **Object Storage Eksternal (S3 / Cloudflare R2 / GCS)** | Egress murah/nol (R2), mendukung **lifecycle auto-expiration rule** bawaan. | Menambah provider, env var, dan kredensial baru. |
| **Filesystem Volume Persisten Altare (`/data`)** | Tidak butuh layanan cloud tambahan. | Berisiko bila pindah ke Vercel/serverless; perlu endpoint publik serving gambar dengan sanitasi ketat. |

---

## 5. Kapabilitas API Webpushr yang Wajib Diverifikasi Sebelum Implementasi

- Apakah endpoint Webpushr REST API mendukung penjadwalan berbasis timestamp/timezone (`Asia/Jakarta` / UTC)?
- Apakah API menyediakan pembatalan/edit kampanye terjadwal?
- Apakah Webpushr meng-cache gambar dari URL eksternal secara permanen atau mengambil ulang saat push dikirim ke perangkat user? (**Jangan mengasumsikan permanent caching.**)
- Batas rate limit, ukuran payload batch, ukuran maksimum gambar, dan dukungan WebP di browser/OS target (Chrome, Firefox, Edge, Safari, Android).
- Endpoint statistik / delivery status yang tersedia (apakah menyediakan `attempts`, `sent`, `failed`, `delivered`, `clicked`, `closed` yang cocok dengan model `Push Notification Report`?).
- Dukungan webhook atau harus polling terjadwal.

---

## 6. Risiko, Keterbatasan & Pertanyaan Terbuka

- **Risiko Operasional Tinggi:** Berbeda dengan Klaarin/Mailjet yang *read-only*, Webpushr adalah integrasi **write/send ke pengguna akhir nyata** — memerlukan *dry-run preview*, konfirmasi ganda, RBAC ketat (siapa yang boleh menjadwalkan vs hanya mengedit draft?), dan `idempotency_key` untuk mencegah pengiriman ganda.
- **Pertanyaan Terbuka untuk Owner:**
  1. Role mana yang boleh mengirim/menjadwalkan kampanye Webpushr (`administrator` saja, atau `administrator` + `project_manager`)?
  2. Apakah pemrosesan resize/WebP dijalankan di server (`sharp`) atau di browser sebelum upload?
  3. Provider storage gambar sementara mana yang disetujui?
  4. Apakah satu workspace hanya terhubung ke 1 website Webpushr atau banyak website?
  5. Bagaimana kebijakan fallback jika konversi/upload gambar gagal pada sebagian baris *bulk schedule*?
  6. Apakah `Push Notification Report` otomatis diisi dari hasil sync Webpushr atau tetap terpisah (rekomendasi awal: pisahkan tab/sumber agar data historis manual tidak tercampur)?
