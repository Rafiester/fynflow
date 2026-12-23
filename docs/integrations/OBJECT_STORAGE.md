# Object Storage Integration (S3-Compatible)

> **Status:** Implemented (Source Code, **`aws4fetch` `1.0.20` SigV4 Signer**, & Offline Mock Tests) · **Live Provider Verification:** Pending manual owner setup · **ADR:** [ADR-015](../DECISIONS.md)

Object Storage adalah **integration provider independen dan opsional** di FynFlow untuk mengelola satu atau banyak koneksi S3-compatible (**Altare U3**, **AWS S3**, **Cloudflare R2**, **MinIO**, dan **Custom S3 Compatible**).

- **Supabase Storage (`webpushr-campaign-images`)** tetap default untuk hosted mode.
- **Local Filesystem** tetap default untuk local loopback development.
- FynFlow tetap berjalan normal tanpa koneksi Object Storage apa pun.

---

## 1. Presets yang Didukung

### Altare U3 *(Preset Utama)*
| Location | Signing Region | Endpoint | Path-style |
|---|---|---|---|
| **Asia** *(default)* | `asia` | `https://u3-asia.altare.global` | Enabled |
| **Europe** | `eu` | `https://u3-eu.altare.global` | Enabled |
| **United States** | `us` | `https://u3-us.altare.global` | Enabled |
| **World** *(Plus/Business)* | `auto` | `https://u3.altare.global` | Enabled |

Referensi resmi: https://docs.altare.gg/u3/sdks · https://docs.altare.gg/u3/locations

> **Migrasi Standalone (`20261221000600_object_storage_standalone.sql` — Applied di `FynFlow-Live` sebagai `20261221152852`):** Pada `FynFlow-Live` (`kwrwfwuferdjcpjusasr`), migrasi `20261220000100`–`20261220000800` tetap **HOLD**. Migrasi standalone [20261221000600_object_storage_standalone.sql](../../supabase/migrations/20261221000600_object_storage_standalone.sql) telah diterapkan (`20261221152852`) untuk menyediakan tabel server-only `public.object_storage_connections` **tanpa dependency ke tabel Webpushr** dan bersifat idempoten/bebas konflik jika `20261220000800_object_storage_connections.sql` dijalankan nanti (`CREATE TABLE IF NOT EXISTS` & `CREATE INDEX IF NOT EXISTS`). Sebelumnya ketiadaan tabel membuat `GET /api/workspace/object-storage` gagal `503` dan menyembunyikan tombol `Add Connection`; kini `GET` tetap mengembalikan metadata `canConfigure`, `encryptionConfigured`, `databaseReady`, dan `setupErrorCode`.

> **Temuan Audit DNS (`2026-12-21`):** Endpoint regional `u3-asia.altare.global`, `u3-eu.altare.global`, dan `u3-us.altare.global` mengembalikan `ENOTFOUND` (NXDOMAIN) di resolver default, `1.1.1.1`, `8.8.8.8`, dan nameserver otoritatif Cloudflare (`josh.ns.cloudflare.com`), sedangkan `u3.altare.global` (World) teresolusi dan merespons XML S3. FynFlow **tidak** mengalihkan endpoint regional secara diam-diam; pastikan hostname aktif sesuai tipe bucket di console Altare.

### Provider Lainnya
- **AWS S3:** regional endpoint `https://s3.<region>.amazonaws.com`, virtual-hosted default.
- **Cloudflare R2:** account endpoint `<account-id>.r2.cloudflarestorage.com`, region default `auto`.
- **MinIO:** custom endpoint + path-style default (endpoint privat hanya jika diizinkan eksplisit oleh env server `OBJECT_STORAGE_ALLOW_PRIVATE_ENDPOINTS=true`).
- **Custom S3 Compatible:** HTTPS endpoint yang disetujui melalui `OBJECT_STORAGE_ALLOWED_ENDPOINTS`.

> Preset tidak berarti koneksi live sudah diverifikasi. Seluruh pengujian selama Phase 5.6 memakai mock client (strict offline mode).

---

## 2. Dependency Signing (`aws4fetch`)

- **Package terinstal:** **`aws4fetch` `^1.0.20`** (MIT, *zero runtime dependencies*, ~2 KB gzipped).
- **Implementasi:** `createAws4FetchSigner()` ([client.ts](../../src/services/object-storage/client.ts)) memakai **`AwsClient.sign()`** (signing-only, `retries: 0`, `service: "s3"`, region eksplisit dari preset/koneksi) dan tetap mengirim request melalui transport HTTP terkendali internal (`fetchFn` + timeout `15s` + `AbortSignal` + `redirect: "manual"` + SSRF guard).
- **Payload Integrity:** Setiap `PUT` menyertakan header `x-amz-content-sha256` (SHA-256 hex aktual payload biner) dan `x-amz-meta-sha256`, sehingga signature AWS4-HMAC-SHA256 mencakup method, URL, query string, headers, dan payload yang benar-benar dikirim.
- **No blind retry:** Mutasi (`PUT`/`DELETE`) tidak pernah di-retry otomatis; operasi read-only (`GET`/`HEAD`) dibatasi maks `2` retry untuk respons `5xx`/network error.

---

## 3. Enkripsi Kredensial & Keamanan Endpoint

- **AES-256-GCM provider-specific:** `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY` (32-byte Base64) dan `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY_VERSION` (`1`, mendukung rotasi `V2`, `V3`, dst.). **Tidak pernah** fallback ke kunci Mailjet atau Webpushr.
- **AAD Binding:** `fynflow:object-storage:v<ver>:<workspaceId>:<connectionId>:<scope>`.
- **SSRF & Redirect Guard** ([endpoint-security.ts](../../src/services/object-storage/endpoint-security.ts)): HTTPS wajib, blokir loopback/link-local/metadata/IP privat (`ipaddr.js`), blokir embedded credentials & path non-root, `redirect: "manual"` agar signature tidak bocor ke host tak disetujui.
- **Permission:** tidak membutuhkan `ListAllMyBuckets`; access key dengan izin khusus pada satu bucket tetap dapat digunakan.

---

## 4. Storage Binding, Lifecycle & Cleanup

- **Binding Webpushr:** `Integration Center → Webpushr → Image Storage` menambahkan pilihan **`Object Storage`** dan dropdown **`Storage Connection`** beserta link **`Manage Storage Connections`** (`/integration#object-storage`). Menambah koneksi tidak pernah otomatis mengganti default provider.
- **Format Object Key:** `<prefix>/webpushr/v1/<workspace>/<YYYY>/<MM>/<uuid>.webp`.
- **Public Delivery:** Tetap melalui endpoint privat-bucket `/api/webpushr/images/[publicToken]`. Tidak mewajibkan bucket publik.
- **Proteksi Lokasi & Hapus:** Perubahan `provider`/`endpoint`/`region`/`bucket`/`object_prefix` diblokir saat sudah ada aset terkelola (buat koneksi baru). Rotasi kredensial di lokasi yang sama tetap diperbolehkan setelah verifikasi. Koneksi tidak dapat dihapus selama masih menjadi active binding atau memiliki aset aktif/protected.
- **Cleanup:** Memakai provider & koneksi asal aset. Jika koneksi tidak tersedia, operasi gagal secara eksplisit — metadata **tidak** dihapus diam-diam dan **tidak** fallback ke provider lain.

---

## 5. Checklist Setup Manual Altare U3 (Owner)

1. Terapkan migrasi `supabase/migrations/20261220000800_object_storage_connections.sql` di Supabase.
2. Buat dan pasang `OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY` (32-byte Base64 acak) di environment server (Vercel / `.env.local`).
3. Buka **`/integration#object-storage`** → **`Add Connection`**:
   - Name: `Altare U3 - FynFlow`
   - Provider: **Altare U3** · Location: sesuai bucket (`Asia` / `Europe` / `United States`)
   - Isi **Bucket Name**, optional **Object Prefix** (mis. `fynflow`), **Access Key ID**, dan **Secret Access Key**.
4. Jalankan **Test Connection** (pastikan ke-6 stage: *Connection, Authentication, Bucket Access, Read, Write, Delete* lulus) lalu **Save Connection**.
5. Jika ingin memakai Altare U3 untuk upload Webpushr baru: buka **`/integration#webpushr` → Image Storage → Storage Provider** → pilih kartu koneksi → **Test Storage** → **Switch Storage** (*Switch Only* atau *Switch & Migrate* dengan verifikasi SHA-256 & retensi recovery 7 hari; lihat migrasi pending `20261223000100_webpushr_storage_migrations.sql`).

---

## 6. Storage Provider Switching & Bidirectional Migration (Phase 9.3.5)

- **UI Kartu Dinamis (`storage-provider-cards.tsx`):** Menampilkan **Supabase Storage**, seluruh koneksi Object Storage aktif secara dinamis (termasuk Altare U3, AWS S3, Cloudflare R2, MinIO, Custom S3), dan **Local Filesystem** (mode dev / jika masih menyimpan aset), lengkap dengan status, bucket, application quota (terpisah dari kapasitas fisik provider), usage terkelola, jumlah gambar, verifikasi terakhir, **Test Storage**, dan **Switch Storage**.
- **Mode Switch:** `Switch Only` (default upload baru saja, aset lama tetap di provider asal), `Switch & Migrate` (preflight + konfirmasi eksplisit + migrasi resumable terverifikasi SHA-256 independen tanpa recompression & tanpa mengandalkan ETag saja), atau konfirmasi ringkas bila 0 aset.
- **Integritas & URL Publik:** Migrasi mempertahankan `id`, `public_token`, `visibility`, `published_at`, kampanye, approval, dan retention anchor. URL publik `/api/webpushr/images/[publicToken]` tetap valid tanpa perubahan konten atau reapproval. Upload ambigu selalu direkonsiliasi (`exists` + SHA-256) sebelum retry; tabrakan key tak terkait ditolak.
- **Recovery 7 Hari, Rollback & Anti-Orphan:** Salinan sumber asli dipertahankan default 7 hari (`retained_source_*`), mendukung rollback terverifikasi, melindungi aset migrasi dari retention cleanup, **memblokir migrasi berulang selama salinan recovery belum dibersihkan/di-rollback**, serta mencegah disconnect/delete koneksi yang masih dipakai aset aktif, migrasi, atau salinan recovery. Cleanup sumber membutuhkan dry-run preview & konfirmasi Admin, serta re-verifikasi destinasi sebelum menghapus sumber.
- **Migrasi DB:** `supabase/migrations/20261223000100_webpushr_storage_migrations.sql` *(Applied di `FynFlow-Live` `kwrwfwuferdjcpjusasr` pada Phase 9.3.7; `39/39` aligned)*.
