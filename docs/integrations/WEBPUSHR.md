# Integrasi Webpushr (REST API v1 — Phase 1 Foundation) — FynFlow

## Phase 11.11 — Kontrak pengiriman langsung

[Send to All](https://www.webpushr.com/docs/send-push-to-all-subscribers) menggunakan POST `/v1/notification/send/all` dengan `name`, `title`, `message`, `target_url` dan opsional `image` HTTPS. Hanya Schedule menyertakan `send_at`. [Send to Subscriber ID](https://www.webpushr.com/docs/send-push-to-a-subscriber-id) menggunakan POST `/v1/notification/send/sid` dengan `sid` numerik, judul, pesan dan URL, tanpa gambar atau fallback.

[Orkestrator](../../src/services/webpushr/instant.ts) memerlukan respons sukses dengan ID positif untuk Send Now. Respons sukses SID tidak wajib menyertakan ID. Timeout, respons ambigu atau kegagalan persistensi menghasilkan status tidak pasti tanpa retry pengiriman. Lihat [migrasi](../DATABASE.md).

> Terakhir diperbarui: **2026-12-20** · Status: **Implementation Complete — Targeted Validation Passed (Live Supabase & Webpushr Unverified)**
> **Batas Implementasi Saat Ini:** Phase 1 (koneksi & enkripsi), Phase 2 (draft campaign, Table/Calendar View, Campaign History), Phase 3.1 (WebP 500 px + preview Desktop/Mobile), Phase 3.2 (filesystem storage & metadata), Phase 3.3 (Image Storage tab, retensi, cleanup & reconciliation), Phase 3.4 (**ADR-014**: Supabase Storage privat `webpushr-campaign-images` + adapter multi-provider), dan **Phase 4 (single campaign scheduling API `POST /v1/notification/send/all`, atomic claim RPC, distributed rate limit 1 req/s, publikasi gambar HTTPS terkendali, konfirmasi eksplisit, `schedule_unknown` recovery, dilindungi feature flag `WEBPUSHR_DELIVERY_ENABLED=false`)** sudah diimplementasikan (lihat [../features/PUSH_NOTIFICATION_CAMPAIGNS.md](../features/PUSH_NOTIFICATION_CAMPAIGNS.md)). Live scheduling **belum diaktifkan** dan **belum diuji ke production**; Send Now, bulk scheduling, Excel/ZIP import, serta sync performa/delivery status otomatis (Phase 5+) **belum diimplementasikan**.

---

## 1. Referensi API Resmi yang Digunakan

- **Introduction:** `https://www.webpushr.com/docs/introduction-to-rest-api`
- **Authentication:** `https://www.webpushr.com/docs/authenticating-api-calls`
- **Rate Limit:** `https://www.webpushr.com/docs/api-rate-limit` (**1 request per detik**)
- **Endpoint yang Dipanggil Phase 1:**
  ```http
  POST https://api.webpushr.com/v1/authentication
  webpushrKey: <REST_API_KEY>
  webpushrAuthToken: <AUTHENTICATION_TOKEN>
  Content-Type: application/json
  ```
- **Catatan Penting:** FynFlow **tidak pernah** memanggil endpoint pengiriman notifikasi pada Phase 1. Endpoint autentikasi Webpushr tidak mengembalikan domain website sehingga administrator wajib memastikan Website Name dan Website URL sesuai dengan kredensial site-specific tersebut.

---

## 2. Arsitektur Provider & Alur Autentikasi

- **Klien HTTP (`src/services/webpushr/client.ts`):** Native `fetch`, URL resmi tetap, `redirect: "error"`, `cache: "no-store"`, timeout `10s`, guard rate limit in-process (`1 req/sec`), tanpa retry otomatis berlebihan. Menangani HTTP `401`, `403`, `429`, `status: "failure"`, timeout, error jaringan, dan JSON malformed dengan pesan error aman (tidak mengekspos raw provider response).
- **Save & Replace Credentials:** Selalu memvalidasi kredensial ke `POST /v1/authentication` di server **sebelum** menulis/menimpa konfigurasi aktif. Jika validasi gagal saat *Replace Credentials*, konfigurasi lama tetap utuh.
- **Test Connection:** Hanya memverifikasi kredensial kandidat atau tersimpan tanpa mengubah konfigurasi aktif.
- **Disconnect:** Menghapus koneksi Webpushr dari FynFlow saja (tidak me-revoke akun eksternal dan tidak memengaruhi Push Notification Report).

---

## 3. Enkripsi Kredensial (AES-256-GCM Versioned)

- **Source:** `src/services/webpushr/credentials.ts`
- **Algoritma:** `aes-256-gcm` (12B random IV, 16B auth tag).
- **Envelope:** `v<version>.<iv_b64url>.<tag_b64url>.<ciphertext_b64url>`.
- **AAD:** `fynflow:webpushr:v<version>:<workspaceId>:<credentialScope>`, dengan `credentialScope = sha256(workspaceId + "\0" + apiKey + "\0" + authToken)`.
- **Environment Variables (terpisah dari Mailjet — tanpa fallback silang):**
  - `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY` (wajib 32-byte Base64 untuk versi `1`)
  - `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_VERSION` (default `1`)
  - `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY_V<N>` (untuk rotasi kunci)
- **Cara Membuat Kunci (Node.js crypto tanpa dependency tambahan):**
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
- Jika kunci belum tersedia di mode hosted, UI menampilkan **Configuration Required** dan menonaktifkan penyimpanan tanpa mengganggu FynFlow, Klaarin, atau Mailjet.

---

## 4. Database Migration (Hosted Supabase)

- **File:** `supabase/migrations/20261220000100_webpushr_connection.sql` *(belum dijalankan ke database live)*
- **Tabel:** `public.webpushr_connection` (singleton `workspace_id = 'default'`).
- **Keamanan:** `ENABLE ROW LEVEL SECURITY`, zero policy, `REVOKE ALL` dari `PUBLIC`/`anon`/`authenticated`, `GRANT SELECT, UPDATE` hanya ke `service_role`. Tidak menyimpan plaintext credentials maupun raw provider response.

---

## 5. Local Workspace Setup (Kompatibel Windows 11)

- **Guard:** `allowsLocalWebpushr()` (`src/services/webpushr/local-access.ts`) menggunakan ulang guard loopback ketat `allowsLocalMailjet()`.
- **Penyimpanan:** `<dataDirectory()>/webpushr-credentials/connection.json` dan `<dataDirectory()>/webpushr-keys/v1.key` dengan penulisan atomik (temp file + `rename`), non-symlink check, dan kompatibilitas NTFS Windows 11 (pengecekan bit POSIX `0o077` diterapkan hanya pada non-`win32`).
- Tidak dimasukkan ke backup JSON workspace maupun `localStorage`.

---

## 6. Role Permissions

| Tindakan | `administrator` | `project_manager` | `management_viewer` |
|---|---|---|---|
| Lihat status koneksi & metadata website aman (`GET`) | Yes | Yes | Yes |
| Configure, Test, Replace Credentials, Update Preferences, Disconnect (`POST`) | Yes | No (`403`) | No (`403`) |

---

## 7. API Endpoint & Troubleshooting

- **Endpoint:** `GET / POST /api/workspace/webpushr` (detail penuh di [../API_REFERENCE.md](../API_REFERENCE.md)).
- **Configuration Required:** Pastikan `WEBPUSHR_CREDENTIAL_ENCRYPTION_KEY` tepat 44 karakter Base64 (32 byte) dan migrasi `20261220000100_webpushr_connection.sql` sudah diterapkan di Supabase.
- **Verification Failed (422):** Pastikan REST API Key dan Authentication Token dari *Webpushr → Integration → API Keys* valid dan tidak ada spasi tambahan.
- **Rate Limited (429):** Tunggu ≥1 detik sebelum mengulang Test Connection.
- **Keterbatasan Saat Ini (Update Phase 11.7):** Dukungan multi-website telah diimplementasikan (uncommitted) pada migrasi `#40` (`20261224000100_webpushr_website_connections.sql`, **Applied di `FynFlow-Live` — `40/40` aligned, `multi_site_enforced=false`**), API `/api/workspace/webpushr/connections`, `website-isolation.ts`, `WebsiteConnectionsManager`, dan `ActiveWebsiteSelector`. Seluruh jalur operasional memakai `resolveOperationalWebpushrConnection` (tanpa implicit selection) dan `claim_webpushr_campaign_schedule_v2`; tabel legacy `webpushr_connection` kini hanya dipertahankan di `workspace.ts` / `GET /api/workspace/webpushr` untuk kompatibilitas & recovery read-only. Shared global rate limiter (1 req/s) dan shared Image Storage (proteksi aset lintas website) tetap aktif. Audience tetap `All Subscribers`, dan seluruh flag eksekusi Webpushr tetap `false`.

---

## 8. Where to Start Editing

- **Baca pertama:** `src/features/webpushr/model.ts` & `src/app/api/workspace/webpushr/route.ts`
- **Tampilan UI:** `src/features/webpushr/webpushr-integration.tsx`, `use-webpushr.ts`, `src/features/integration/integration-center.tsx`
- **API Client & Encryption:** `src/services/webpushr/{client,credentials,errors}.ts`
- **Persistence:** `src/services/webpushr/{workspace,local-workspace,local-credentials,local-access}.ts`
- **Migration:** `supabase/migrations/20261220000100_webpushr_connection.sql`
- **Tests:** `src/services/webpushr/webpushr.test.ts`, `src/app/api/workspace/webpushr/route.test.ts`
- **Dampak perubahan:** Terisolasi pada tab Webpushr (`/integration#webpushr`); tidak memengaruhi Klaarin, Mailjet, atau Push Notification Report.
- **Object Storage Binding (Phase 5.6):** Tab *Image Storage* mendukung opsi ke-3 **`Object Storage`** beserta dropdown **`Storage Connection`** (default tetap `Supabase Storage` di hosted dan `Local Filesystem` di dev; lihat [OBJECT_STORAGE.md](OBJECT_STORAGE.md)).
- **Scheduling Eligibility Gate (Phase 6.1):** `readCampaignSchedulingReadiness()` dan `scheduleSingleCampaign()` wajib menghitung ulang SHA-256 content fingerprint server-side serta menolak campaign `pending`, `rejected`, `modified_after_approval`, unconfirmed image, maupun legacy tanpa baseline **sebelum** rate-limit claim, atomic claim, image publication, atau pemanggilan Webpushr API.
- **Bulk Scheduling Queue (Phase 6.2):** Engine antrean persisten PostgreSQL (`bulk-scheduling.ts`, migrasi `20261220001000_webpushr_schedule_batches.sql`) menggunakan ulang `scheduleSingleCampaign()` secara sekuensial dengan dual flag (`WEBPUSHR_DELIVERY_ENABLED=false`, `WEBPUSHR_BULK_DELIVERY_ENABLED=false`). Lihat [../features/WEBPUSHR_BULK_SCHEDULING.md](../features/WEBPUSHR_BULK_SCHEDULING.md).
- **Status Synchronization Engine (Phase 7.1):** Client & engine read-only (`status-client.ts`, `status-sync.ts`, migrasi `20261221000100_webpushr_campaign_delivery_stats.sql`) untuk `GET /v1/notification/status/id/{campaignId}` dengan flag independen `WEBPUSHR_STATUS_SYNC_ENABLED=false`, shared rate limiter `1100 ms`, dan preservasi *last known good metrics*. Lihat [../features/WEBPUSHR_STATUS_SYNC.md](../features/WEBPUSHR_STATUS_SYNC.md).
- **Multi-Website Connection Foundation (Phase 11.2):** Migrasi forward-only `#40` (`20261224000100_webpushr_website_connections.sql`, *pending*), `connections-model.ts`, `connections-store.ts`, dan `v2` AAD terikat `connectionId` di `credentials.ts` (menjaga kompatibilitas `v1` untuk baris legacy). `delivery_enabled` per-koneksi default `false` & subordinat terhadap env flags global. Website name/URL tetap input manual karena `POST /v1/authentication` tidak mengembalikan identitas situs.
