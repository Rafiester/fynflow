# Webpushr Campaign Status Synchronization Engine (Phase 7.1)

> Status: **Backend Engine Implemented & Offline-Verified (Phase 7.1)** · Live Sync: **Disabled (`WEBPUSHR_STATUS_SYNC_ENABLED=false`)** · Monitoring UI (Phase 7.2) & Automatic Cron (Phase 7.3): **Planned**

Dokumen ini menjelaskan arsitektur sinkronisasi status campaign dan *performance metrics* read-only dari Webpushr REST API v1 ke snapshot PostgreSQL FynFlow.

---

## 1. Official Provider API Contract

- **Reference:** `https://www.webpushr.com/docs/check-push-notification-status`
- **Endpoint:**
  ```http
  GET https://api.webpushr.com/v1/notification/status/id/{campaignId}
  webpushrKey: <REST_API_KEY>
  webpushrAuthToken: <AUTHENTICATION_TOKEN>
  Content-Type: application/json
  ```
- **Response fields resmi yang dipetakan:**
  - `campaign_id`, `campaign_status`
  - `count.total_attempts` → `total_attempts`
  - `count.successfully_sent` → `successfully_sent`
  - `count.failed_to_send` → `failed_to_send`
  - `count.delivered` → `delivered`
  - `count.clicked` → `clicked`
  - `count.closed` → `closed`
- **Penanganan typo dokumentasi:** Respons yang mengandung kunci `camapign_id` atau `camapign_status` ditolak secara defensif sebagai `invalid_campaign_id` dan **tidak pernah** diterima sebagai keberhasilan.
- **Keterbatasan provider:** Endpoint tidak menyediakan timestamp pengiriman aktual (`delivered_at`), daftar lengkap seluruh enum status non-`Sent`, maupun mekanisme pembatalan/reschedule campaign.

---

## 2. Pemisahan Konsep & Status Mapping

Tiga status dipisahkan secara eksplisit pada `CampaignStatusSyncView`:
1. **Scheduling status (`webpushr_campaigns.status`):** status internal FynFlow (`draft`, `scheduling`, `schedule_unknown`, `scheduled`, `sent`, `failed`, `cancelled`).
2. **Provider campaign status (`provider_status`):** nilai teks aman dari Webpushr; pemetaan konservatif `mapProviderCampaignStatus()`:
   - exact case-insensitive `"Sent"` → `"sent"`
   - nilai lainnya → `"unknown"` (tidak mengarang status tak terdokumentasi dan tidak mengubah status campaign existing).
3. **Synchronization status (`syncStatus`):** `never_synced` | `synced` | `error` | `connection_mismatch` | `not_eligible`.

### Aturan Rekonsiliasi & Integritas Data
- **Tidak** mengubah `scheduled` → `sent` hanya karena `planned_at` sudah lewat.
- Transisi `scheduled` → `sent` hanya terjadi pada bukti valid `campaign_status: "Sent"` dari Webpushr.
- **Tidak** menganggap `successfully_sent` sama dengan `delivered`.
- **Tidak** mengubah campaign menjadi `failed` hanya karena sinkronisasi gagal.
- **Last known good metrics** tetap dipertahankan saat request berikutnya gagal (`consecutive_failures` bertambah).
- **Missing metrics** (`null` / `undefined` / `""`) tetap `null`, tidak dikonversi ke `0`.
- **Stale response guard:** Respons dengan `attemptedAtIso < last_successful_sync_at` diabaikan agar tidak menimpa data yang lebih baru.
- **Asset Retention Safety:** Status sync **tidak pernah** menciptakan `delivered_at` palsu, sehingga `evaluateAssetEligibility()` pada asset cleanup tetap melindungi gambar campaign `sent` tanpa timestamp pengiriman terverifikasi (mencegah penghapusan prematur akibat sync failure).

---

## 3. Eligibility, Rate Limiting & Retry Behavior

- **Eligible untuk sync:** Campaign dengan valid non-`SIM-*` `provider_campaign_id`, koneksi aktif dengan `connection_fingerprint` yang sesuai (termasuk `scheduled` dan `sent` agar `delivered`/`clicked` tetap dapat diperbarui).
- **Dikecualikan:** `draft`, `scheduling`, `schedule_unknown`, tanpa `provider_campaign_id`, serta seluruh simulasi **`SIM-*`**.
- **Rate Limiting Bersama:** Menggunakan RPC database existing `claim_webpushr_rate_slot(1100)` (`>= 1100 ms` per request, berbagi slot dengan single & bulk scheduling).
- **Bounded Retry (`WebpushrStatusClient`):** Hanya untuk transient read failures (`rate_limited`, `timeout`, `provider_unavailable`), maks `1` retry default, menghormati header `Retry-After` (dibatasi maks `5000 ms`). Tidak pernah me-retry `auth_failed`, `invalid_campaign_id`, `campaign_id_mismatch`, atau `invalid_response`.
- **Bulk Execution:** Sekuensial terbatas (`maxItems <= 20`, `timeBudgetMs <= 25 s`), mendukung partial success dan berhenti saat systemic error (`auth_failed`, `rate_limited`, `configuration_required`).

---

## 4. Feature Flag & Keamanan

- **`WEBPUSHR_STATUS_SYNC_ENABLED=false`** (default fail-closed, **independen** dari `WEBPUSHR_DELIVERY_ENABLED` dan `WEBPUSHR_BULK_DELIVERY_ENABLED` karena operasi bersifat read-only).
- Tabel `public.webpushr_campaign_delivery_stats` menyimpan **1 snapshot terbaru per campaign** (tanpa histori berulang), RLS aktif (`service_role` only), tanpa kredensial maupun raw payload provider.
- Tidak mengubah tabel Performance Report existing maupun mengaktifkan cron otomatis (disiapkan untuk Phase 7.3).
- Mode lokal dev: `GET .../stats` mengembalikan status kosong bersih tanpa data palsu; `POST .../sync` ditolak `403`.

---

## 5. API Endpoints & File Referensi

- `GET /api/cron/webpushr-status-sync` — automatic daily cron endpoint (Phase 7.3; target **`23:00 WIB` / `16:00 UTC` / `0 16 * * *`** via Supabase `pg_cron`, Bearer `WEBPUSHR_STATUS_SYNC_CRON_SECRET`, wajib `WEBPUSHR_STATUS_SYNC_ENABLED=true` & `WEBPUSHR_AUTO_SYNC_ENABLED=true`, kapasitas **~15–20 campaign/hari** dengan batas `20` item / `25 s` / spacing `1100 ms`; backlog dilanjutkan di run berikutnya via rotasi *least-recently-attempted*).
- **Retention Fallback (`TD-33`):** `first_observed_sent_at` diisi immutable sekali dari server clock saat provider pertama kali mengonfirmasi `"Sent"` (tidak pernah mengarang `delivered_at`). `evaluateAssetEligibility()` memakai anchor **`delivered_at ?? first_observed_sent_at`** (`delivered_at` diprioritaskan; keduanya kosong → tetap dilindungi).
- `GET /api/workspace/webpushr/campaigns/stats?period=YYYY-MM` — cached bulk snapshot per periode (Phase 7.2–7.4; menghilangkan N+1, tanpa `connectionFingerprint`, mengembalikan `totalAvailable` & `truncated` bila `> 200` baris, Viewer boleh baca).
- **Kapasitas & Simulasi 60 Hari (Phase 7.4):** `1 campaign/hari` → puncak eligible `<= 20`/run, **0 backlog kronis** (termasuk recovery setelah missed cron 2 hari). `2 campaign/hari` → melampaui `20`/run dan berotasi adil antar hari (`TD-34`).
- **Status Implementasi:** *Implemented & Offline Verified* · *Database Runtime Unverified* · *Live Provider Unverified* · *Production Activation Pending* (seluruh 4 flag `false`).
- **Reporting Integration (Phase 8.1):** Snapshot `webpushr_campaign_delivery_stats` diproyeksikan secara virtual ke [WEBPUSHR_AUTOMATIC_REPORTING.md](WEBPUSHR_AUTOMATIC_REPORTING.md) tanpa mengubah tabel report manual.
- `GET /api/workspace/webpushr/campaigns/[campaignId]/stats` — cached DB snapshot only (Viewer boleh baca).
- `POST /api/workspace/webpushr/campaigns/[campaignId]/sync` — manual single sync (Admin/PM + CSRF + flag).
- `POST /api/workspace/webpushr/campaigns/sync` — manual bounded bulk sync (Admin/PM + CSRF + flag).
- **UI Monitoring (Phase 7.2):** [`campaign-history.tsx`](../../src/features/webpushr/campaigns/campaign-history.tsx), [`campaign-monitoring-drawer.tsx`](../../src/features/webpushr/campaigns/campaign-monitoring-drawer.tsx), [`monitoring-model.ts`](../../src/features/webpushr/campaigns/monitoring-model.ts), [`monitoring-demo.ts`](../../src/features/webpushr/campaigns/monitoring-demo.ts) (dev-only opt-in preview dengan banner `DEMO DATA — No live campaigns or notifications.`).
- **Migration:** [`supabase/migrations/20261221000100_webpushr_campaign_delivery_stats.sql`](../../supabase/migrations/20261221000100_webpushr_campaign_delivery_stats.sql)
- **Model:** [`src/features/webpushr/campaigns/status-sync-model.ts`](../../src/features/webpushr/campaigns/status-sync-model.ts)
- **Client & Engine:** [`src/services/webpushr/status-client.ts`](../../src/services/webpushr/status-client.ts), [`src/services/webpushr/status-sync.ts`](../../src/services/webpushr/status-sync.ts)
- **Tests:** [`src/services/webpushr/status-sync.test.ts`](../../src/services/webpushr/status-sync.test.ts), [`src/app/api/workspace/webpushr/campaigns/status-sync-routes.test.ts`](../../src/app/api/workspace/webpushr/campaigns/status-sync-routes.test.ts)
