# Integrasi Mailjet (REST API v3) — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`  
> *Dokumen ini menggantikan informasi lama di [../MAILJET_INTEGRATION.md](../MAILJET_INTEGRATION.md) sebagai source of truth terbaru.*

---

## 1. Ringkasan & Status Implementasi

- **Status:** **Implemented** di mode **Hosted (Supabase)** dan **Local Loopback Dev** (`.local/` atau env vars).
- **Peran:**
  - Lihat status, kampanye, & kreatif: semua user aktif (`administrator`, `project_manager`, `management_viewer`).
  - `POST action: "sync"`: `administrator` & `project_manager`.
  - `POST action: "test" | "save" | "disconnect"`: **`administrator` saja** *(catatan bug `TD-18`: copy UI di `src/features/mailjet/integration-card.tsx:326` salah menyebut PM juga boleh)*.
- **Endpoint API:** `GET / POST /api/workspace/mailjet` (`runtime = "nodejs"`, `maxDuration = 300`). Detail: [../API_REFERENCE.md](../API_REFERENCE.md).

---

## 2. Kredensial, Enkripsi & Dual Mode

- **Hosted Mode (`src/services/mailjet/credentials.ts`):**
  - Cipher: `aes-256-gcm` (12B IV, 16B tag).
  - Envelope: `v<version>.<iv_b64url>.<tag_b64url>.<ciphertext_b64url>`.
  - AAD: `pm-cortex:mailjet:v<version>:default:<sha256(apiKey)>` (*prefiks `pm-cortex:` dipertahankan demi kompatibilitas*).
  - Rotasi kunci: `MAILJET_CREDENTIAL_ENCRYPTION_KEY` (v1) & `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V<n>` (v2..999) + `MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION`.
  - Disimpan di `public.mailjet_connection` (server-only, RLS aktif, revoked `anon`/`authenticated`). Tidak ada kolom `key_version` terpisah; versi dibaca dari prefiks envelope.
- **Local Loopback Mode (`local-access.ts`, `local-credentials.ts`):**
  - Aktif hanya jika `NODE_ENV=development` + Supabase kosong + listener eksplisit `127.0.0.1`/`[::1]` + loopback `Host`/`Origin`/`X-Forwarded-For`.
  - File: `<dataDirectory()>/mailjet-credentials/connection.json` dan `<dataDirectory()>/mailjet-keys/v1.key` (`0o700`/`0o600`, `O_NOFOLLOW`, owner UID check). Tidak regenerasi `v1.key` bila koneksi masih `connected` (`503`).
  - Fallback baca env `MAILJET_API_KEY` / `MAILJET_SECRET_KEY` (`verifiedAt: null`).

---

## 3. API Client Mailjet Aktual (`src/services/mailjet/client.ts`)

Base URL: `https://api.mailjet.com/v3/REST/` (Basic Auth, `redirect: "error"`, `cache: "no-store"`). Validasi `apiKey` menolak karakter `:` untuk keamanan Basic Auth.

| Operasi | Endpoint Aktual Mailjet v3 | Catatan |
|---|---|---|
| Test Connection | `GET campaignoverview?Limit=1` | Timeout 20s |
| Daftar Kampanye | `GET campaignoverview?IDType=Campaign&All=true&Limit=100&Offset=<n>` | Filter `IDType === "Campaign"`, periode Jakarta `YYYY-MM`, dedup page keys |
| Statistik Kampanye | `GET statcounters?SourceId=<id>&CounterSource=Campaign&CounterTiming=Message&CounterResolution=Lifetime` | Batch paralel `3`, verifikasi `SourceID === campaign.id` |
| Kreatif Email | `GET campaign/<id>` → `GET campaigndraft/<draftId>` → `GET campaigndraft/<draftId>/detailcontent` | Cek `Status` 2/4, `ModifiedAt <= SendStartAt`, `Subject`, batas `750_000` byte UTF-8 |

- **Timeout & Retry:** `10s`/request, deadline global `230s` (lease hosted `280s`, route `300s`). Retry `429` hingga 3× (backoff `350 * 2^attempt + jitter` atau `Retry-After`; gagal langsung jika delay `> 8s`).

---

## 4. Streaming Progres SSE, Sanitasi HTML & Proteksi SSRF

- **SSE (`src/services/mailjet/sync-stream.ts`):** `globalThis.pmCortexMailjetStreams` in-memory `Map<scope, Run>` mencegah sync ganda (`409`), replay state terakhir pada late join (`GET ?stream=1`), keep-alive `: keep-alive\n\n` setiap `15s`. Hosted mode juga menyimpan throttled `sync_progress` (≥1200ms) ke `mailjet_connection` dan commit atomik via RPC `commit_mailjet_campaign_sync()`. *Catatan `TD-08`: SSE in-memory bersifat single-process.*
- **Sanitasi HTML AST (`creative-html.ts`):** `parse5` allowlist ketat (drop `script`, `iframe`, `form`, `input`, `svg`, `object`, `href`, `srcset`, `on*`), hapus `@import`/`url(...)` CSS, hapus tracking pixel (`0/1px`, `display:none`, `visibility:hidden`), injeksi `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`. Batas: `32` URL unik, `4_000_000` char budget (*catatan `TD-19`: over-counts gambar berulang*).
- **Proteksi SSRF Gambar (`creative-images.ts`):** Allowlist `https://<sub >.mjt.lu` tanpa port/query/hash/auth, path `/img2/...` atau `/tplimg/...(png|jpg|jpeg|gif|webp)`. `resolve4` + verifikasi seluruh A record `ipaddr.range() === "unicast"`, pin IP dengan TLS SNI (`servername`), max `1,5 MB`/aset, verifikasi magic bytes sebelum base64 `data:`.
- **Caching (`creative-cache.ts`):** Disimpan di `public.mailjet_creatives` (FK cascade). `refresh=1` tetap menjaga cache lama bila upstream gagal atau `omittedImages` meningkat.

---

## 5. Where to Start Editing

- **Baca pertama:** `src/services/mailjet/client.ts` & `src/app/api/workspace/mailjet/route.ts`
- **Tampilan UI:** `src/features/mailjet/integration-card.tsx`, `sync-progress.tsx`, `use-mailjet.ts`
- **Keamanan & enkripsi:** `src/services/mailjet/credentials.ts`, `creative-html.ts`, `creative-images.ts`, `local-access.ts`
- **Rumus metrik:** `src/lib/calculations/mailjet.ts`
- **Tests:** `src/services/mailjet/{mailjet,phase5,creative-html,local-access}.test.ts`, `src/app/api/workspace/mailjet/route.test.ts`
- **Dampak perubahan:** Memengaruhi `/integration#mailjet` dan `/tools/email-marketing-report`.
