# Feature: User Management

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (*Khusus Administrator*; Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Mengelola daftar pengguna, undangan akun baru, peran RBAC (`administrator`, `project_manager`, `management_viewer`), aktivasi/deaktivasi, reset kata sandi, serta penghapusan akun permanen secara aman pada `/users`.

## Proteksi Akses & Aksi yang Didukung
- **Guard 3 Lapis:** Menu disembunyikan di `app-shell.tsx`; redirect non-admin di `src/proxy.ts` dan `src/app/(dashboard)/users/page.tsx`; otorisasi ulang `requireActiveUser(["administrator"])` di `/api/admin/users/**`. Mode lokal menampilkan `SectionMessage` peringatan (API mengembalikan `503`).
- **Daftar & Filter:** `GET /api/admin/users` (Admin client, urut `created_at asc`), pencarian nama/email/role, sorting kolom User, avatar inisial deterministik.
- **Invite User:** `POST /api/admin/users` (`inviteUserByEmail`, set `app_metadata.app_role`, upsert `user_profiles` status `invited`, catat `audit_logs`).
- **Edit Profile & Role:** `PATCH action: "update_profile"` (blokir ubah role sendiri & demosi admin terakhir).
- **Deactivate / Reactivate:** `PATCH action: "deactivate" | "reactivate"` (ban `876000h` / unban `"none"` di Auth + ubah `status`).
- **Resend Invite & Reset Password:** `PATCH action: "resend_invite" | "send_password_reset"`.
- **Permanent Delete:** `DELETE /api/admin/users/[userId]` dengan konfirmasi ketik ulang email eksak, rekonsiliasi idempoten bila response terputus, dan warning terpisah jika audit insert gagal.
- **Proteksi Last Active Administrator:** Dicek di level aplikasi **dan** dijamin atomik oleh trigger PostgreSQL `app_security.protect_last_active_administrator()` (`FOR SHARE`, migrasi M15).

## Temuan & Test Coverage
- **Temuan:** `TD-04` (error dari `admin.auth.admin.updateUserById()` diabaikan pada invite/update/ban/unban; invite tanpa rollback bila upsert profil gagal); `TD-17` (`PATCH` tidak memvalidasi UUID & self-check case-sensitive; tanpa `audit_logs` untuk resend/reset); `TD-30` (Invite/Edit dialog tanpa `DialogDescription` & Zod client validation).
- **Tests:** `src/app/api/admin/users/[userId]/route.test.ts` (`DELETE` saja; `GET/POST/PATCH` belum diuji langsung).

## Where to Start Editing
- **Baca pertama:** `src/components/users/user-management-view.tsx` & `src/app/api/admin/users/route.ts`
- **Mutasi per user:** `src/app/api/admin/users/[userId]/route.ts`
- **Proteksi DB:** `supabase/migrations/20261209082415_protect_last_active_administrator.sql`
- **Tests:** `src/app/api/admin/users/[userId]/route.test.ts`
- **Dampak perubahan:** Autentikasi dan hak akses seluruh sistem.
