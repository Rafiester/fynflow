# Development Guide — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Panduan praktis bagi developer dan AI coding agent agar dapat mengubah atau menambah fitur secara konsisten tanpa melakukan full repository scan berulang.

---

## 1. Alur Kerja Hemat Konteks

1. Baca [AGENTS.md](../AGENTS.md)
2. Baca [CURRENT_STATE.md](CURRENT_STATE.md)
3. Cari dokumen relevan lewat [INDEX.md](INDEX.md)
4. Baca dokumen fitur/integrasi target (bagian **Where to Start Editing**)
5. Baca dokumen teknis spesifik yang diperlukan (`DATABASE.md`, `API_REFERENCE.md`, `BUSINESS_RULES.md`, `SECURITY.md`)
6. Inspeksi source code target dan file test terkait saja

Audit penuh repository hanya diperlukan jika terjadi perubahan arsitektur fundamental, dokumentasi tidak lagi akurat, atau diminta eksplisit oleh owner.

---

## 2. Pola Implementasi Berdasarkan Jenis Tugas

| Jenis Pekerjaan | Pola / Referensi Existing yang Harus Diikuti |
|---|---|
| **Menambah fitur baru** | Ikuti struktur vertikal: `src/lib/calculations/` (rumus murni) → `src/services/<domain>/` (server I/O) → `src/app/api/<route>/route.ts` → `src/features/<domain>/` (UI & hooks) → `src/app/(dashboard)/<route>/page.tsx` (Server Component tipis). |
| **Menambah menu sidebar** | Tambahkan item ke daftar grup navigasi & `ROUTE_META` di `src/components/layout/app-shell.tsx` (`adminOnly: true` jika khusus admin). |
| **Menambah halaman baru** | Buat `src/app/(dashboard)/<path>/page.tsx` (Server Component). Bila admin-only, tambahkan guard server-side seperti `src/app/(dashboard)/users/page.tsx` dan `src/proxy.ts`. |
| **Menambah reusable UI component** | Gunakan token di `src/app/design-tokens.css` dan primitif di `src/components/ui/` (Radix + `cva` + `cn()`). Pastikan dark mode, `focus-visible`, dan `aria-label`. |
| **Menambah API endpoint** | Deklarasikan `runtime = "nodejs"` bila memakai `crypto`/`fs`/SDK server. **Wajib** panggil `requireActiveUser(roles?)` (karena `src/proxy.ts` melewatkan `/api/*`), validasi input dengan Zod, cek CSRF `origin === getAppOrigin(request)` pada mutasi, dan set `Cache-Control: private, no-store`. |
| **Menambah database migration** | Buat file SQL *forward-only* baru di `supabase/migrations/YYYYMMDDHHMMSS_<name>.sql`. Wajib `ENABLE ROW LEVEL SECURITY`, revoke hak berlebihan dari `PUBLIC`/`anon`/`authenticated`, gunakan `SET search_path = ''` pada `SECURITY DEFINER`, dan perbarui [DATABASE.md](DATABASE.md). |
| **Menambah integration provider** | Ikuti [integrations/PROVIDER_ARCHITECTURE.md](integrations/PROVIDER_ARCHITECTURE.md) (enkripsi AES-256-GCM + AAD, tabel server-only, mode lokal vs hosted, invalidasi query). |
| **Menambah report baru** | Gunakan shell bersama `src/components/shared/reporting-tools.tsx`, kalkulasi murni di `src/lib/calculations/`, export client-side (Canvas 2D / `pptxgenjs` / `jszip` / `exceljs`), dan periode `Asia/Jakarta` (`YYYY-MM`). |
| **Menambah background job** | Gunakan `pg_cron` + `pg_net` + Vault memanggil `POST /api/cron/<job>` yang memverifikasi Bearer secret via `timingSafeEqual` (contoh: `src/app/api/cron/klaarin-daily-sync/route.ts`). Catat `request_id` terpisah agar telemetri tidak bocor antar job (hindari `TD-13`). |
| **Mengubah business logic** | Edit hanya di `src/lib/calculations/`, perbarui unit test di sampingnya, serta perbarui [BUSINESS_RULES.md](BUSINESS_RULES.md) dan [reference/CALCULATION_REFERENCE.md](reference/CALCULATION_REFERENCE.md). |
| **Menambah environment variable** | Jangan pernah prefix `NEXT_PUBLIC_` untuk secret. Tambahkan ke `.env.example`, `.env.production.example` (jika produksi), dan [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md). |
| **Menambah automated test** | Letakkan `*.test.ts`/`*.test.tsx` di samping source code target. Pastikan assertion menguji nama tabel/kolom aktual dan propagasi error. |
| **Mengubah permission / role** | Perbarui `src/lib/auth/permissions.ts`, guard API route, kebijakan RLS migrasi baru, kontrol UI, dan [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md). |

---

## 3. Aturan Living Documentation

Setiap PR/pekerjaan yang mengubah perilaku, kontrak API, skema DB, atau struktur repository **wajib** memperbarui dokumentasi terdampak dalam pekerjaan yang sama:

- Gunakan **relative Markdown links** (bukan absolute path lokal).
- Satu *source of truth* per topik; gunakan cross-reference daripada menyalin paragraf.
- Cantumkan tanggal verifikasi & referensi file/function aktual untuk fakta yang mudah berubah.
- Lihat tabel pemetaan perubahan → dokumen pada [AGENTS.md](../AGENTS.md#7-living-documentation-rules).

---

## 4. Validasi Sebelum Selesai

```bash
npm run lint
npm run typecheck
npm run test
npm run build
git diff --check
```
*(Di Windows PowerShell bila `npm.ps1` diblokir ExecutionPolicy, gunakan `npm.cmd`.)*
