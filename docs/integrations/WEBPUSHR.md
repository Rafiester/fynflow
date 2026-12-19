# Integrasi Webpushr (REST API v1 — Phase 1 Foundation) — FynFlow

> Terakhir diperbarui: **2026-12-20** · Status: **Implementation Complete (Pending Runtime Verification)**  
> **Batas Phase 1:** Hanya koneksi, enkripsi kredensial, metadata website, dan default delivery settings. Fitur campaign scheduling, pengiriman instan, bulk import, konversi WebP, storage gambar, campaign history, dan sync performa **belum diimplementasikan** (lihat [../proposals/WEBPUSHR_INTEGRATION.md](../proposals/WEBPUSHR_INTEGRATION.md)).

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
- **Keterbatasan Saat Ini:** Runtime tests belum dieksekusi (`node_modules/` tidak tersedia), single active website per workspace, audience hanya `All Subscribers`.

---

## 8. Where to Start Editing

- **Baca pertama:** `src/features/webpushr/model.ts` & `src/app/api/workspace/webpushr/route.ts`
- **Tampilan UI:** `src/features/webpushr/webpushr-integration.tsx`, `use-webpushr.ts`, `src/features/integration/integration-center.tsx`
- **API Client & Encryption:** `src/services/webpushr/{client,credentials,errors}.ts`
- **Persistence:** `src/services/webpushr/{workspace,local-workspace,local-credentials,local-access}.ts`
- **Migration:** `supabase/migrations/20261220000100_webpushr_connection.sql`
- **Tests:** `src/services/webpushr/webpushr.test.ts`, `src/app/api/workspace/webpushr/route.test.ts`
- **Dampak perubahan:** Terisolasi pada tab Webpushr (`/integration#webpushr`); tidak memengaruhi Klaarin, Mailjet, atau Push Notification Report.
