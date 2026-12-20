# Integration Provider Architecture — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Panduan standar arsitektur integrasi berdasarkan pola **Klaarin MCP** dan **Mailjet REST API v3** yang sudah terimplementasi, sebagai acuan penambahan provider baru (seperti [Webpushr](../proposals/WEBPUSHR_INTEGRATION.md)).

---

## 1. Kondisi Saat Ini (`IntegrationCenter`)

- **Source:** `src/features/integration/integration-center.tsx`
- Saat ini menggunakan hardcoded binary union `type ProviderId = "klaarin" | "mailjet"` dengan grid `sm:grid-cols-2`, routing hash (`#mailjet` vs pathname), dan unsaved-changes guard khusus `mailjetDirty`.
- Workspace setiap provider di-lazy-load dengan `next/dynamic(..., { ssr: false })`.
- **Status Provider Saat Ini:** Integration Center kini mendukung **4 provider**: **Klaarin**, **Mailjet**, **Webpushr**, dan **Object Storage** opsional (S3-compatible — lihat [OBJECT_STORAGE.md](OBJECT_STORAGE.md)), dengan grid responsif 4 kolom pada desktop lebar (`xl:grid-cols-4`).

---

## 2. Standar Wajib untuk Setiap Integration Provider Baru

| Lapisan | Pola Referensi Existing | Persyaratan Wajib |
|---|---|---|
| **1. Server-Only Secrets** | `src/services/mailjet/credentials.ts`, `src/services/klaarin/connection.ts` | Enkripsi `aes-256-gcm` (12B IV, 16B tag) + kunci base64 32-byte (strict regex `/^[A-Za-z0-9+/]{43}=$/`) + AAD terikat workspace/scope/versi. Jangan pernah kembalikan plaintext secret ke client. |
| **2. Database Isolation** | M9 `mailjet_connection`, M17 `klaarin_mcp_connection` | Tabel `public.<provider>_*` dengan `ENABLE ROW LEVEL SECURITY`, zero policies, `REVOKE ALL` dari `PUBLIC`/`anon`/`authenticated`, akses eksklusif `service_role`. |
| **3. API Route Guard** | `src/app/api/workspace/klaarin/**`, `src/app/api/workspace/mailjet/route.ts` | `runtime = "nodejs"`, `Cache-Control: private, no-store`, `requireActiveUser(roles?)`, validasi Zod ketat, CSRF `origin === getAppOrigin(request)` untuk mutasi. |
| **4. Dual Mode (Lokal vs Hosted)** | `src/services/mailjet/local-access.ts`, `local-credentials.ts` | Mode lokal hanya aktif bila `allowsLocalMailjet()` true (`NODE_ENV=development` + Supabase kosong + loopback ketat). File lokal wajib `0o700`/`0o600` (`O_NOFOLLOW`, owner check). |
| **5. Sync Locking & Atomicity** | `mailjet_connection.sync_token`, `klaarin_*_sync_runs` | Lease + partial unique index `WHERE status = 'running'` + RPC transaksional atomik untuk commit data. |
| **6. Streaming Progress** | SSE (`sync-stream.ts` Mailjet) / NDJSON (`tasks`, `workload` Klaarin) | Untuk serverless multi-instance, **selalu** persist progress ke DB (SSE in-memory hanya akselerasi). |
| **7. External Security** | `creative-images.ts` (Mailjet), `mcp.ts` (Klaarin) | `redirect: "error"`, timeout per request & global, batas ukuran stream, allowlist origin URL, proteksi SSRF (`ipaddr.js` unicast + DNS pinning) jika fetch URL eksternal. |
| **8. Query Invalidation** | `src/lib/query/cache-invalidation.ts` | Sediakan helper terpusat untuk invalidasi query cache pasca sinkronisasi. |
| **9. Non-Destructive Sync** | `src/services/klaarin/` | Provider eksternal tidak pernah menimpa `manual_overrides` atau menghapus master data proyek lokal tanpa konfirmasi eksplisit. |
| **10. Scheduled Job / Cron** | `src/app/api/cron/klaarin-daily-sync/route.ts` | Bearer secret (`>=16` char) dengan `timingSafeEqual`. Pastikan telemetri `pg_net` difilter per `request_id` job (hindari `TD-13`). |

---

## 3. Perbandingan Pola Provider Existing

| Aspek | Klaarin | Mailjet |
|---|---|---|
| Protokol | MCP Streamable HTTP (`@modelcontextprotocol/sdk`) | REST API v3 (HTTP Basic Auth) |
| Autentikasi | OAuth 2.1 + PKCE + Refresh Token | API Key + Secret Key |
| Rotasi Kunci Enkripsi | `v1` saja (`KLAARIN_MCP_ENCRYPTION_KEY`) | Versioned `v1..v<n>` (`MAILJET_CREDENTIAL_ENCRYPTION_KEY[_V<n>]`) |
| Streaming Progres | `application/x-ndjson` | `text/event-stream` (SSE) |
| Akses Sinkronisasi | Administrator saja | Administrator & Project Manager |
| Jadwal Otomatis | `pg_cron` 09:00 WIB harian | Manual saja |
| Local Mode Backend | Tidak ada (fallback mock UI) | Ada (`.local/` atau env loopback) |
