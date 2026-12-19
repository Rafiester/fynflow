# Testing Strategy & Baseline — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Pemetaan lengkap seluruh 42 file test dan celah cakupan tersedia di [reference/TEST_COVERAGE_MAP.md](reference/TEST_COVERAGE_MAP.md).

---

## 1. Test Stack & Perintah

- **Framework:** Vitest `^3.2.0` (`npm run test` → `vitest run`)
- **Static Checks:** ESLint 9 (`npm run lint` → `eslint .`), TypeScript 5.8 (`npm run typecheck` → `tsc --noEmit`)
- **Build Verification:** Next.js 16 Turbopack (`npm run build` → `next build`)

*(Pada Windows PowerShell jika `npm.ps1` diblokir ExecutionPolicy, jalankan `npm.cmd run <script>`.)*

---

## 2. Baseline Validation Run (2026-12-20)

| Command | Status | Output / Alasan |
|---|---|---|
| `node -v` | PASS | `v26.13.1` (note: `.node-version` = `24`, `package.json` `>=22`) |
| `npm.cmd -v` | PASS | `11.20.0` (`npm.ps1` diblokir `PSSecurityException`) |
| `npm run lint` | **BLOCKED** | `'eslint' is not recognized` (`node_modules/` belum terinstal) |
| `npm run typecheck` | **BLOCKED** | `'tsc' is not recognized` (`node_modules/` belum terinstal) |
| `npm run test` | **BLOCKED** | `'vitest' is not recognized` (`node_modules/` belum terinstal) |
| `npm run build` | **NOT RUN** | Menunggu `npm ci` di sesi pengembangan berikutnya |
| `git diff --check` | PASS | Exit code `0` |

> **Status Pre-existing Failures:** Tidak dapat ditentukan di Phase 0 karena test suite belum dapat dieksekusi tanpa `node_modules/`. **Jangan** mengklaim test lulus sampai benar-benar dijalankan pada environment dengan dependency terinstal.

---

## 3. Konvensi Menulis Test Baru

- Letakkan file test di samping source code target (`<name>.test.ts` / `<name>.test.tsx`).
- Prioritaskan unit test untuk fungsi murni di `src/lib/calculations/`, validasi Zod, dan boundary keamanan (SSRF, sanitasi HTML, RBAC, optimistic lock `409`).
- Untuk route handler yang memanggil service Supabase, hindari mocking yang menelan skema nama tabel aktual (lihat pelajaran dari bug `TD-02` `klaarin_projects_directory` di [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md)).
- Untuk orkestrator seperti `scheduled-sync.ts`, uji skenario **error propagation** secara end-to-end dengan service nyata dan mock klien MCP (lihat `TD-01`).
- Tidak ada test E2E (Playwright/Cypress) di repository saat ini.

---

## 4. Celah Pengujian Prioritas

1. `src/services/klaarin/scheduled-sync.ts` — error propagation task sync & nama tabel `klaarin_project_directory`.
2. `src/app/api/workspace/push-notification-report/route.ts` & `src/services/local/push-reports.ts` — RLS, `409` konflik revisi, idempotent retry, file lock.
3. `src/app/api/admin/users/route.ts` (`GET`/`POST`) & `[userId]/route.ts` (`PATCH`) — error handling `updateUserById` & case-insensitive self-check.
4. `src/services/mailjet/creative-images.ts` & `creative-cache.ts` — DNS pinning, private IP rejection, magic-byte check, cache fallback saat `omittedImages` naik.
5. `src/features/excel/ooxml-package.ts` — security limits (zip bomb, `doctype`, path traversal, `vbaProject.bin`).
6. `src/lib/utils/sanitize-html.ts` — SSR fallback sanitization.
