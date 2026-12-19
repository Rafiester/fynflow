# Feature: Authentication & Authorization

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Mengelola siklus masuk/keluar pengguna, pemulihan kata sandi, auto-aktivasi undangan, sesi SSR Supabase Auth, proteksi route, dan mode pengembangan lokal loopback yang terisolasi.

## Peran, Rute & User Journey
- **Peran:** Semua role (`administrator`, `project_manager`, `management_viewer`) + pengguna tamu pada `/login`, `/forgot-password`, `/reset-password`.
- **Rute:** `/login`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/auth/confirm`.
- **Aksi:** Login email/password (*Remember email* di `localStorage`), Logout, Forgot Password, Reset Password, konfirmasi OTP/PKCE invite & recovery.
- **Alur Hosted vs Lokal:** Hosted memvalidasi `supabase.auth.getUser()` di `src/proxy.ts` dan `requireActiveUser()` di setiap `/api/*`, lalu membaca `role` & `status` dari `public.user_profiles` (bukan `user_metadata`). Akun `invited` dipromosikan otomatis menjadi `active` saat login pertama oleh `readUserContext()`. Mode lokal hanya bypass jika `allowsLocalMailjet()` bernilai `true` (`NODE_ENV=development` + Supabase kosong + loopback ketat `127.0.0.1`/`[::1]`).

## Arsitektur, Data & Keamanan
- **UI & Source:** `src/app/login/page.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx`, `src/components/auth/{auth-shell,password-visibility}.tsx`, `src/proxy.ts`, `src/lib/auth/{app-origin,permissions,user-profile}.ts`, `src/lib/supabase/{browser,client,secret,server}.ts`, `src/hooks/use-auth-context.tsx`, `src/services/mailjet/local-access.ts`.
- **API:** `GET /auth/callback`, `GET /auth/confirm`.
- **Database:** `auth.users`, `public.user_profiles` (`app_role`, `account_status`).
- **Keamanan:** `proxy.ts` **melewatkan `/api/*`**, sehingga setiap API route wajib memanggil `requireActiveUser()`. Akun `deactivated` otomatis `signOut()` di proxy dan di-ban di Auth. Lihat [../PERMISSIONS_MATRIX.md](../PERMISSIONS_MATRIX.md) & [../SECURITY.md](../SECURITY.md).
- **Edge Cases & Tech Debt:** `TD-26` (mismatch hidrasi `rememberMe` SSR/CSR; `sanitizeNextPath` belum menolak `/\evil.com`); `invited` diizinkan membaca tabel inti lewat `is_active_user()` di DB.
- **Tests:** `src/lib/supabase/server.test.ts`, `src/services/mailjet/local-access.test.ts`.
- **Regresi Manual:** Login aktif/nonaktif/invited, redirect `next`, lupa/reset password, logout membersihkan cache Query, guard `/users` untuk non-admin.

## Where to Start Editing
- **Baca pertama:** `src/proxy.ts` & `src/lib/supabase/server.ts`
- **Tampilan UI:** `src/app/login/page.tsx` & `src/components/auth/*`
- **Business logic / RBAC:** `src/lib/auth/permissions.ts` & `src/lib/auth/app-origin.ts`
- **Persistence:** `public.user_profiles` (`supabase/migrations/202612070001*`, `0002*`)
- **Tests:** `src/lib/supabase/server.test.ts`
- **Dampak perubahan:** Seluruh route halaman dan seluruh 21 route handler.
