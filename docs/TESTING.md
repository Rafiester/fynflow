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

## 2. Checkpoint Validation Run (2026-12-20)

| Command | Status | Output / Alasan |
|---|---|---|
| `node -v` | PASS | `v26.13.1` (note: `.node-version` = `24`, `package.json` `>=22`) |
| `npm.cmd -v` | PASS | `11.20.0` (`npm.ps1` diblokir `PSSecurityException`) |
| `npm.cmd ci` | PASS | `769 packages` terinstal dalam 41s (`package.json`/`package-lock.json` tidak berubah) |
| `npm.cmd run typecheck` | PASS | Awalnya 4 error TS (`TableViewport` missing `label` ×2, `lastTestErrorCode`, `readKlaarinTasks` callback return type) → diperbaiki → **0 error** |
| Targeted Vitest (9 files) | PASS | **49/49 test lulus** (setelah perbaikan Windows 11 `EPERM` directory `fsync()` di `src/services/local/private-file.ts`) |
| `npm.cmd run build` | PASS | Next.js 16.5.0 Turbopack — **30/30 halaman** (25s) |
| `npm run lint` / full test suite | NOT RUN | Di luar scope checkpoint validation |

> **Daftar 9 File Targeted Vitest yang Lulus:** `push-notifications.test.ts` (14), `task-directory.test.ts` (2), `webpushr.test.ts` (9), `webpushr/route.test.ts` (5), `webpushr/campaigns/route.test.ts` (5), `campaigns.test.ts` (6), `schedule/route.test.ts` (2), `integration-center.test.tsx` (1), `klaarin-daily-sync/route.test.ts` (5).
> **Catatan:** Migrasi live Supabase & pengujian API live Webpushr belum diverifikasi.

---

## 2b. Checkpoint Validation — Phase 5.4 (2026-12-21, Offline Mode)

| Check | Status | Catatan |
|---|---|---|
| Real Dataset Offline Benchmark (`.xlsx` + `.zip`) | **PASS** | `89` sheets, `16/16` rows, `16/16` Push WebP (`6` Email excluded), `15/16` auto-matched (`93.8%` coverage, `100.0%` precision, `0` incorrect auto), `1` `needs_review`, `0` ambiguous/unmatched |
| Offline E2E Workflow (`os.tmpdir()`, mocked `fetch`) | **PASS** | Parse → extract → match → edit/undo/redo → persist `16` drafts → re-import duplicate check (`16/16` flagged duplicate) · `0` network calls · `WEBPUSHR_DELIVERY_ENABLED=false` |
| Targeted Vitest (`src/features/webpushr`, `src/services/webpushr`, `src/app/api/workspace/webpushr`) | **PASS** | **12/12 file, 86/86 test PASS** |
| `npm.cmd run typecheck` | **PASS** | `0` error |
| Targeted ESLint (7 file berubah) | **PASS** | `0` error, `4` warning existing |
| `git diff --check` | **PASS** | `0` error |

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
