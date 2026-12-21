# Webpushr Bulk Scheduling Engine & Persistent Queue

> Status: **Backend Engine Implemented & Offline-Verified (Phase 6.2)** · Live Delivery: **Disabled (`WEBPUSHR_DELIVERY_ENABLED=false`, `WEBPUSHR_BULK_DELIVERY_ENABLED=false`)** · UI (`Schedule All` & Progress Modal): **Planned (Phase 6.3)**

Dokumen ini menjelaskan arsitektur backend *bulk campaign scheduling* FynFlow berbasis **Vercel serverless + Supabase PostgreSQL**.

---

## 1. Arsitektur & Model Eksekusi Serverless

- **Sumber kebenaran:** Database PostgreSQL (`public.webpushr_schedule_batches` dan `public.webpushr_schedule_batch_items`). Tidak ada queue in-memory produksi, tidak memakai `localStorage`, tidak memakai `setInterval`, dan tidak ada *fire-and-forget* setelah response HTTP selesai.
- **Model Eksekusi (`bounded_serverless_resume`):** Setiap panggilan `POST /api/workspace/webpushr/batches/[batchId]/process` memproses item secara sekuensial dalam batas waktu (`timeBudgetMs`, default `20 s`) dan batas item (`maxItems`, default `10`). Setiap hasil item langsung dipersistensi sebelum item berikutnya diklaim.
- **Keterbatasan penting:** Tidak ada *autonomous background worker* yang aktif saat ini. Ketika respons mengembalikan `hasMore: true`, caller (UI pada Phase 6.3 atau pemanggil terautentikasi) **harus** mengirim panggilan `POST .../process` berikutnya untuk melanjutkan antrean. Refresh browser atau terputusnya koneksi tidak menghilangkan progres karena seluruh checkpoint tersimpan di database.

---

## 2. Alur Eksekusi

1. **Preflight** (`POST /api/workspace/webpushr/batches/preflight`): Memuat data tersimpan dari DB, menghitung ulang SHA-256 content fingerprint server-side, memanggil `evaluateCampaignEligibility()`, mengecek duplikat dalam batch & workspace, memvalidasi konsistensi `connectionFingerprint`, dan memisahkan *content eligibility* dari status feature flag. **Tidak memublikasikan gambar dan tidak memanggil Webpushr.**
2. **Create Batch** (`POST /api/workspace/webpushr/batches`): Idempoten berdasarkan `operationId`. Menyimpan batch berstatus `pending_confirmation` dan item terurut deterministik (`planned_at ASC, id ASC`). Item yang tidak layak langsung ditandai `blocked`.
3. **Explicit Confirm** (`POST .../batches/[batchId]/confirm`): Wajib `confirmed: true`, kedua feature flag aktif (`WEBPUSHR_DELIVERY_ENABLED=true` dan `WEBPUSHR_BULK_DELIVERY_ENABLED=true`), `connectionFingerprint` konsisten, dan tidak ada reservasi aktif konflik di batch lain. Mengubah status batch menjadi `queued`.
4. **Sequential Process** (`POST .../batches/[batchId]/process`): Mengklaim satu item per waktu via RPC atomik `claim_next_webpushr_batch_item()`, merevalidasi revisi + approval + fingerprint + ketersediaan gambar, menghormati rate limiter terdistribusi `>= 1100 ms` (`claim_webpushr_rate_slot`), menandai `submission_started = true`, lalu mendelegasikan pengiriman ke `scheduleSingleCampaign()`.

---

## 3. Lifecycle Batch & Item

- **Status Batch:** `pending_confirmation` → `queued` → `running` ↔ `paused` → terminal (`completed` | `partial` | `failed` | `cancelled`).
  - `completed` berarti **seluruh permintaan scheduling diterima provider Webpushr** (bukan berarti notifikasi sudah diterima subscriber).
- **Status Item:** `pending`, `processing`, `scheduled`, `blocked`, `failed`, `unknown`, `cancelled`.
- Seluruh counter (`total_count`, `scheduled_count`, `failed_count`, `blocked_count`, `unknown_count`, `cancelled_count`) dihitung ulang secara otoritatif dari baris item aktual melalui RPC `recompute_webpushr_batch_counters()`.

---

## 4. Pencegahan Duplikasi, Rate Limiting & Lease Recovery

- **Idempotency:**
  - `operation_id` unik pada `webpushr_schedule_batches` mencegah duplikasi pembuatan batch saat double-click/retry.
  - `operation_id` unik pada `webpushr_schedule_batch_items` diteruskan ke `scheduleSingleCampaign()` sebagai `operationId` attempt.
  - Partial unique index `idx_webpushr_batch_items_one_active_campaign` mencegah satu campaign berada dalam status `processing`/`unknown` di lebih dari satu batch.
- **Rate Limiting Bersama:** Single scheduling dan bulk scheduling berbagi slot database `claim_webpushr_rate_slot(1100)` (`>= 1100 ms` per request) untuk menghormati batas Webpushr 1 req/detik.
- **Lease Recovery Aman:** Ketika lease worker (`60 s`) kedaluwarsa:
  - `submission_started = false` → otomatis dikembalikan ke `pending` (aman karena belum pernah dikirim ke provider).
  - `submission_started = true` → **dipaksa menjadi `unknown`** (dan campaign menjadi `schedule_unknown`) agar request ambigu tidak pernah dikirim ulang secara otomatis.

---

## 5. Failure Handling, Pause, Resume, Stop & Retry

- **Accepted:** Item → `scheduled` + `provider_campaign_id`; asset gambar tetap terlindungi.
- **Definitive Rejection:** Item → `failed` + error aman; rollback gambar mengikuti aturan `scheduleSingleCampaign()`.
- **Validation Failure (saat revalidasi):** Item → `blocked`; gambar tidak dipublikasikan, provider tidak dipanggil, antrean berlanjut.
- **Unknown Outcome:** Item → `unknown`, auto-retry diblokir. Operator menggunakan rekonsiliasi manual existing (`reconcile_unknown`); hasilnya otomatis disinkronkan kembali ke item batch & counter.
- **Systemic Failure** (`auth_failed`, `configuration_required`, `storage_error`, `rate_limited`, koneksi berubah, atau flag dimatikan): Batch langsung **`paused`** agar tidak membanjiri provider.
- **Pause / Resume / Stop / Retry:**
  - `pause`: Menghentikan klaim item baru tanpa membatalkan item yang sudah diterima provider.
  - `resume`: Memverifikasi ulang izin, flag, dan `connectionFingerprint`, lalu mengembalikan batch ke `queued`.
  - `stop`: Membatalkan **hanya** item `pending` (belum disubmit); tidak mengubah item `scheduled`, `processing`, maupun `unknown`.
  - `retry`: Mengembalikan **hanya** item `failed` (definitive rejection) ke `pending` dengan `operation_id` baru dan revisi terbaru; tidak pernah mengulang `unknown`, `scheduled`, `cancelled`, atau `blocked`.

---

## 6. Permissions, Safety Flags & Simulasi Offline

- **RBAC:** `administrator` dan `project_manager` (`canEditTimeline()`) dapat membuat, mengonfirmasi, memproses, menjeda, melanjutkan, menghentikan, dan me-retry batch. `management_viewer` hanya dapat membaca detail status (`GET`).
- **Dual Feature Flag (fail-closed):**
  - `WEBPUSHR_DELIVERY_ENABLED=false` (single & bulk)
  - `WEBPUSHR_BULK_DELIVERY_ENABLED=false` (khusus bulk)
  - Pengiriman bulk live hanya berjalan bila **keduanya** bernilai `"true"`.
- **Simulasi Offline (Phase 6.4):** `simulateBulkScheduleBatch()` menggunakan `createMemoryBulkScheduleStore()`, shared production payload builder `buildWebpushrSendAllPayload()`, dan snapshot clone read-only tanpa mengubah draft asli, database produksi, maupun jaringan eksternal.
  - **`Validate Actual Schedule` (default):** Menggunakan waktu aktual (`nowMs`), mempertahankan seluruh tanggal/jam asli, menjalankan aturan eligibility & approval yang sama dengan live scheduling, serta memblokir tanggal lampau.
  - **`Historical Simulation`:** Menyuntikkan virtual clock (`simulatedNowMs`, default 24 jam sebelum campaign paling awal) khusus untuk simulasi tanpa mengubah system clock, DB, atau aturan approval. Menampilkan `Historical simulation · Simulated date: ...` secara eksplisit.
  - **Live Scheduling:** Hanya aktif bila **keduanya** `WEBPUSHR_DELIVERY_ENABLED=true` dan `WEBPUSHR_BULK_DELIVERY_ENABLED=true`, memakai kredensial terenkripsi, atomic claim RPC, rate limiter DB `1100 ms`, dan publikasi gambar HTTPS terkendali.

---

## 7. Referensi File

- **Migration:** [`supabase/migrations/20261220001000_webpushr_schedule_batches.sql`](../../supabase/migrations/20261220001000_webpushr_schedule_batches.sql)
- **Model & Schemas:** [`src/features/webpushr/batches/batch-model.ts`](../../src/features/webpushr/batches/batch-model.ts)
- **Service Engine:** [`src/services/webpushr/bulk-scheduling.ts`](../../src/services/webpushr/bulk-scheduling.ts)
- **API Routes:** `src/app/api/workspace/webpushr/batches/{preflight/route.ts,route.ts,[batchId]/route.ts,[batchId]/[action]/route.ts}`
- **Tests:** [`src/services/webpushr/bulk-scheduling.test.ts`](../../src/services/webpushr/bulk-scheduling.test.ts), [`src/app/api/workspace/webpushr/batches/batches-routes.test.ts`](../../src/app/api/workspace/webpushr/batches/batches-routes.test.ts), [`src/features/webpushr/batches/batches-ui.test.ts`](../../src/features/webpushr/batches/batches-ui.test.ts)
- **Frontend UI (Phase 6.3):** `schedule-all-dialog.tsx`, `batch-progress-dialog.tsx`, `batch-controller.ts`, `batch-history-view.tsx`, `batch-status-badge.tsx`, serta `POST /api/workspace/webpushr/batches/simulate` untuk simulasi offline terisolasi.
