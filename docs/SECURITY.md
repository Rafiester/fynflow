# Keamanan Sistem — FynFlow

**Phase 11.11** — [Aksi instan](API_REFERENCE.md) memeriksa Origin, role, revision, fingerprint dan kepemilikan situs. RPC service role memeriksa ulang environment, versi koneksi dan izin saat klaim. SID lengkap hanya digunakan untuk permintaan tes, tanpa dicatat pada audit. [Skema](DATABASE.md).

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5` · Audit defensif berbasis source code (bukan penetration testing terhadap produksi).

---

## 1. Boundary Autentikasi & Otorisasi

- **Page Guard (`src/proxy.ts`):** Memanggil `supabase.auth.getUser()` (authoritative Auth server check, bukan `getSession()`), menolak profil kosong/`deactivated` (`signOut()` + redirect `/login?error=deactivated`), dan membatasi `/users*` hanya untuk `administrator`.
- **API Guard:** `src/proxy.ts` **melewatkan seluruh `/api/*`**. Setiap route handler wajib memanggil `requireActiveUser(allowedRoles?)` (`src/lib/supabase/server.ts`) atau Bearer secret check (`POST /api/cron/klaarin-daily-sync` dengan `timingSafeEqual`).
- **Role Source of Truth:** Selalu `public.user_profiles.role` (bukan `user_metadata`). Invalid role jatuh ke `management_viewer`; invalid status jatuh ke `deactivated`.
- **CSRF Protection:** Seluruh endpoint mutasi `POST /api/workspace/klaarin/**` memeriksa `request.headers.get("origin") === getAppOrigin(request)`.
- **Proteksi Last Active Administrator:** Dicek di API **dan** dikunci secara atomik di trigger DB `app_security.protect_last_active_administrator()` (`FOR SHARE`, migrasi M15).
- **Local Loopback Guard (`allowsLocalMailjet`):** Mode tanpa auth hanya aktif jika `NODE_ENV === "development"`, Supabase kosong, listener eksplisit `127.0.0.1`/`[::1]`, serta header `Host`, `Origin`, dan `X-Forwarded-For` seluruhnya loopback.

---

## 2. Database RLS & Isolasi Secret

- **RLS:** Aktif pada seluruh **36 tabel `public`**; helper RBAC berada di skema non-ekspos `app_security` (`SECURITY DEFINER`).
- **Server-Only Integration Tables:** Seluruh 4 tabel Mailjet, 14 tabel Klaarin operasional, dan bucket Storage `workspace-snapshots` memblokir `anon` dan `authenticated` sepenuhnya.
- **No `NEXT_PUBLIC_` Secrets:** `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `MAILJET_CREDENTIAL_ENCRYPTION_KEY*`, `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `KLAARIN_MCP_ENCRYPTION_KEY`, dan `KLAARIN_CRON_SECRET` wajib server-only.
- **Enkripsi *at Rest* (AES-256-GCM):**
  - Mailjet: `v<n>.<iv>.<tag>.<ct>`, AAD `pm-cortex:mailjet:v<n>:default:<sha256(apiKey)>` (mendukung rotasi `v1..v999` di hosted).
  - Klaarin: `v1.<iv>.<tag>.<ct>`, AAD `["fynflow:klaarin:v1", wsId, scope]` (memisahkan cookie OAuth & stored grant).
  - Lokal: file `0o600` di folder `0o700` dengan `O_NOFOLLOW`, owner UID check, dan `lstat`.

---

## 3. Keamanan Input, Konten Eksternal & File

- **Kreatif Email Mailjet:** Sanitasi AST `parse5` (drop `script`/`iframe`/`form`/`svg`/`href`/`on*`/tracking pixels), CSP ketat `default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`, dan `<iframe sandbox="" referrerPolicy="no-referrer">`.
- **Proteksi SSRF Gambar Mailjet (`creative-images.ts`):** Hanya `https://*.mjt.lu` tanpa port/query/hash/auth, `resolve4` + `ipaddr.js` unicast check + IP pinning dengan TLS SNI, batas `1,5 MB`/aset, verifikasi magic bytes raster.
- **Keamanan Impor Excel (`ooxml-package.ts`):** `JSZip` + `saxes` menolak `doctype` (anti-XXE), `vbaProject.bin`, path traversal, relasi eksternal, dan membatasi inflate (`20 MB`/part, `50 MB` total, `500.000` XML node).
- **Privasi Data Klaarin:** Tugas privat (`isPrivate: true`) menghapus metadata (`payload: null`); deskripsi, komentar, lampiran, dan email tidak disimpan. URL eksternal di-allowlist ke `https://klaarin.com` dan `https://app.klaarin.com` *(catatan `TD-15`: `klaarin-workload-dashboard.ts:897` perlu diperketat dari `startsWith`)*.
- **CSV/TSV Formula Escape:** `tsvCell()` di Push Notification Report menambahkan prefiks `'` untuk nilai diawali `= + - @`.
- **Sanitasi Error & Logging:** `storage-diagnostics.ts` hanya mencatat metadata (`domain`, `table`, `category`, `pgCode`), bukan payload/credential. `MailjetError` memisahkan pesan aman dari internal `500`.

---

## 4. Temuan & Rekonsiliasi Keamanan (Audit Phase 0)

Berbeda dari dokumentasi lama yang mengklaim seluruh endpoint mutasi sudah seragam `415` + `no-store`, audit menemukan celah berikut (dicatat di [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md)):

- **P1 (`TD-03`):** Fallback SSR `src/lib/utils/sanitize-html.ts:34-43` memakai regex naif (client side aman via DOMPurify).
- **P1 (`TD-04`):** `admin.auth.admin.updateUserById()` diabaikan error-nya di `/api/admin/users/**`.
- **P1 (`TD-13`):** `read_klaarin_cron_status()` membaca `net._http_response` global (bukan terfilter per job).
- **P2 (`TD-15`):** `klaarin-workload-dashboard.ts:897` memakai `startsWith("https://klaarin.com")` bukan `new URL()` origin check.
- **P2 (`TD-16`):** `next.config.ts` belum memasang header keamanan HTTP global (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `HSTS`).
- **P2 (`TD-17`):** `PATCH /api/admin/users/[userId]` belum validasi UUID & self-check case-sensitive; tanpa audit log untuk `resend_invite`/`send_password_reset`.
- **P2 (`TD-19`/`TD-20`):** Validasi `Content-Type: application/json` (`415`) & header `Cache-Control: no-store` belum seragam pada `/api/admin/users/*`, `PUT /api/workspace/dataset`, dan `PUT /api/workspace/push-notification-report`; `mailjet/route.ts` belum `.trim().toLowerCase()`.
- **P2 (`TD-26`):** `sanitizeNextPath` di `/auth/callback` & `/auth/confirm` belum menolak `/\evil.com`.
- **P2 (`TD-23`):** `public.set_updated_at()` tanpa `SET search_path = ''` & `REVOKE PUBLIC`; `app_security.deleted_timeline_activities` tanpa RLS.
