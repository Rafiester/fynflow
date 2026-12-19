# Codebase Map — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5` · Total `src/`: **239 file**

Peta tanggung jawab seluruh folder utama dan file entry point aplikasi. Gunakan tabel ini untuk langsung menuju file yang tepat tanpa membaca ulang seluruh repository.

---

## 1. Root & Konfigurasi

| Path | Responsibility | Used By | Related Files | Change Impact |
|---|---|---|---|---|
| `package.json` / `package-lock.json` | Manifest dependency (`pm-cortex`), scripts (`dev`, `build`, `start`, `lint`, `typecheck`, `test`), Node `>=22` | npm, CI/CD, Docker | `.node-version`, `Dockerfile` | Tinggi — perubahan dependency mempengaruhi build & keamanan |
| `next.config.ts` | Konfigurasi Next.js 16 + validasi env/direktori ketat pada `PHASE_PRODUCTION_SERVER` (`next start`) | Next.js runtime | `src/lib/auth/app-origin.ts`, `src/lib/persistence/snapshot-backend.ts`, `src/services/local/data-directory.ts` | Tinggi — salah konfigurasi mencegah startup produksi |
| `tsconfig.json` | TypeScript ketat (`strict: true`, `noUncheckedIndexedAccess: true`), path alias `@/* -> ./src/*` | tsc, IDE | `eslint.config.mjs` | Sedang |
| `eslint.config.mjs` | ESLint 9 (`core-web-vitals` + `typescript`), mengabaikan `.next`, `.agents`, `.local`, `supabase` | `npm run lint` | `package.json` | Rendah |
| `components.json` | Konfigurasi shadcn/ui (`new-york`, `zinc`, `css: src/app/globals.css`, `lucide`) | UI tooling | `src/components/ui/` | Rendah |
| `Dockerfile` / `Procfile` | Image multi-stage Node 24 (`WORKSPACE_DATA_DIR=/data`, user `node`) & startup Altare App Hosting | Deployment | `.env.production.example` | Sedang |
| `.env.example` / `.env.production.example` | Template environment variable lokal & produksi (tanpa secret asli) | Developer, Ops | [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) | Sedang |
| `scripts/restore-workspace.mjs` | CLI pemulihan backup/snapshot JSON ke direktori privat baru dengan verifikasi SHA-256 & hitungan | Admin/Ops | `src/lib/persistence/workspace.ts` | Sedang — verifikasi ulang setelah perubahan format backup |

---

## 2. `src/proxy.ts` & `src/app/`

| Path | Responsibility | Used By | Related Files | Change Impact |
|---|---|---|---|---|
| `src/proxy.ts` | Route guard Next.js 16: refresh cookie SSR, redirect `/login`, cek `deactivated`, guard `/users`, **melewatkan `/api/*`** | Semua page route | `src/lib/supabase/client.ts`, `src/lib/auth/user-profile.ts` | Tinggi — keamanan akses halaman |
| `src/app/layout.tsx` | Root layout, font Geist Sans/Mono, inline `THEME_INIT_SCRIPT` anti-FOUC | Semua halaman | `src/app/globals.css`, `src/app/design-tokens.css` | Tinggi |
| `src/app/design-tokens.css` & `globals.css` | Token warna Light/Dark, 7 palet semantik, spacing, radius, motion, kelas `pm-*` | Seluruh UI | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Tinggi — perubahan visual global |
| `src/app/page.tsx` | Redirect root `/` ke `/overview` | Router | `(dashboard)/overview/page.tsx` | Rendah |
| `src/app/login/`, `forgot-password/`, `reset-password/` | Halaman autentikasi publik berbasis Zod + Supabase Auth | User belum login | `src/components/auth/` | Tinggi |
| `src/app/auth/{callback,confirm}/route.ts` | Pertukaran PKCE code & verifikasi OTP email (`invite`/`recovery`) | Supabase Auth redirect | `src/lib/auth/app-origin.ts` | Tinggi |
| `src/app/design-system/` | Showcase komponen & token (hanya aktif di `NODE_ENV=development`) | Developer | `src/app/design-tokens.css` | Rendah |
| `src/app/(dashboard)/layout.tsx` | Authenticated wrapper (`force-dynamic`), `<AuthProvider>`, `<ReportingStoreProvider>`, `<AppShell>` | Semua halaman dashboard | `src/hooks/` | Tinggi |
| `src/app/(dashboard)/overview/page.tsx` | Entry point Dashboard (Operations & Executive Summary) | Nav: Dashboard | `src/components/dashboard/overview-view.tsx` | Sedang |
| `src/app/(dashboard)/timeline/page.tsx` | Entry point Master Timeline | Nav: Master Timeline | `src/components/timeline/master-timeline-view.tsx` | Sedang |
| `src/app/(dashboard)/workload/page.tsx` | Entry point Team Workload | Nav: Team Workload | `src/components/workload/workload-view.tsx` | Sedang |
| `src/app/(dashboard)/reports/page.tsx` | Stub redirect server ke `/overview` | Legacy URL | — | Rendah |
| `src/app/(dashboard)/tools/push-notification-report/page.tsx` | Entry point Push Notification Report | Nav: Tools | `src/features/push-notifications/` | Sedang |
| `src/app/(dashboard)/tools/email-marketing-report/page.tsx` | Entry point Email Marketing Report (kanonik) | Nav: Tools | `src/features/mailjet/` | Sedang |
| `src/app/(dashboard)/tools/email-campaign-report/page.tsx` | Legacy `permanentRedirect` ke `/tools/email-marketing-report` | Legacy URL | `email-marketing-report/page.tsx` | Rendah |
| `src/app/(dashboard)/integration/page.tsx` | Entry point Integration Center | Nav: System | `src/features/integration/integration-center.tsx` | Sedang |
| `src/app/(dashboard)/users/page.tsx` | Entry point User Management (server guard admin-only) | Nav: System | `src/components/users/user-management-view.tsx` | Sedang |
| `src/app/(dashboard)/settings/page.tsx` | Entry point Settings (7 tab) | Nav: System | `src/components/settings/settings-view.tsx` | Sedang |
| `src/app/api/health/route.ts` | Health check publik `{ status: "ok" }` | Hosting probe | `src/proxy.ts` | Rendah |
| `src/app/api/admin/users/**` | CRUD pengguna via Supabase Admin API (`GET/POST`, `PATCH/DELETE`) | User Management | `src/lib/supabase/server.ts`, `src/lib/auth/permissions.ts` | Tinggi — privilese admin |
| `src/app/api/overview/dashboard/route.ts` | Agregasi server *Management Overview* | `ManagementOverviewDashboard` | `src/services/klaarin/overview-selectors.ts` | Sedang |
| `src/app/api/workload/dashboard/route.ts` | Agregasi server *Klaarin Team Workload* | `KlaarinWorkloadDashboard` | `src/services/klaarin/workload-selectors.ts` | Sedang |
| `src/app/api/workspace/{dataset,activities,backup,migrate,excel-import}/route.ts` | Persistensi workspace, hapus hierarki, backup/recovery, migrasi, impor Excel | Store, Timeline, Settings | `src/services/supabase/`, `src/services/local/`, `src/features/excel/` | Tinggi — integritas data |
| `src/app/api/workspace/push-notification-report/route.ts` | GET/PUT draft Push Notification per periode dengan revisi optimistik | `use-report-draft.ts` | `src/services/local/push-reports.ts` | Sedang |
| `src/app/api/workspace/mailjet/route.ts` | API terpadu Mailjet (status, kreatif, SSE sync, test/save/disconnect) | `use-mailjet.ts` | `src/services/mailjet/` | Tinggi — secret & SSE |
| `src/app/api/workspace/klaarin/**` | 6 endpoint Klaarin MCP (`route`, `callback`, `projects`, `tasks`, `workload`, `schedule`) | Integration Center | `src/services/klaarin/` | Tinggi — OAuth & sync |
| `src/app/api/cron/klaarin-daily-sync/route.ts` | Trigger cron harian Klaarin via Bearer `KLAARIN_CRON_SECRET` | `pg_cron` (`pg_net`) | `src/services/klaarin/scheduled-sync.ts` | Tinggi — jadwal produksi |

---

## 3. `src/components/`, `src/features/`, `src/services/`

| Folder / File | Responsibility | Change Impact |
|---|---|---|
| `src/components/ui/` (11 file) | Primitif shadcn/Radix (`button`, `badge`, `avatar`, `card`, `input`, `select`, `controls`, `dialog`, `feedback`, `table`, `tabs`) | Tinggi — dipakai lintas semua halaman |
| `src/components/layout/` (3 file) | `AppShell` (sidebar/topbar/menu akun), `SmoothScrollProvider` (Lenis), `WorkspaceLoading` | Tinggi |
| `src/components/auth/` (2 file) | `AuthShell`, `AuthHeading`, `PasswordVisibility` | Rendah |
| `src/components/shared/` (4 file) | `brand-logo`, `reporting-tools`, `status-badges`, `lottie-animation` *(orphaned)* | Sedang |
| `src/components/dashboard/` (5 file + 1 test) | `overview-view`, `management-overview-dashboard`, `baseline-overview-view`, `project-detail-drawer`, `dashboard-animations` *(berisi export orphaned)* | Sedang |
| `src/components/timeline/` (8 file) | `master-timeline-view` (2.754 baris), `compact-cell-popover`, `rich-text-comment-dialog`, `rich-text-editor`, `activity-notes-dialog`, `activity-deletion-dialog`, `excel-import-dialog`, `timeline-dialogs` | Tinggi — inti pelaporan |
| `src/components/workload/` (4 file + 1 test) | `workload-view`, `klaarin-workload-dashboard`, `manual-workload-baseline-view`, `member-drilldown-drawer` | Sedang |
| `src/components/settings/` (3 file) | `settings-view` (7 tab), `settings-row`, `project-alias-editor` | Sedang |
| `src/components/users/` (1 file) | `user-management-view` | Sedang |
| `src/features/excel/` (10 file + 2 test) | Parser OOXML aman (`ooxml-package`, `parse-timeline`), perencanaan & delta (`import-plan`, `import-delta`, `parser-boundary`, `timeline-hierarchy`), komentar & ekspor (`timeline-comment-formatter`, `export-master-timeline`, `export-timeline-template`, `export-project-workload`) | Tinggi — round-trip data Excel |
| `src/features/integration/` (1 file + 1 test) | `IntegrationCenter` (pemilihan provider Klaarin/Mailjet) | Sedang |
| `src/features/klaarin/` (14 file + 4 test) | Hosted 5 tab (`connection-card`, `klaarin-overview-tab`, `project-directory-card`, `task-card`, `team-workload-card`, `scheduled-sync-card`) + models + legacy mock `integration-view.tsx` + orphaned `provider.ts` | Tinggi |
| `src/features/mailjet/` (11 file) | Daftar kampanye, preview terisolasi, capture CTA (`capture-creative`), export PNG/ZIP/PPTX, `integration-card`, `sync-progress`, `use-mailjet` | Tinggi |
| `src/features/push-notifications/` (13 file + 1 test) | Grid input, parser TSV (`paste`, `source-values`), highlights, ranking Top/Bottom 3, `export-ranking-visuals`, `report-repository`, `use-report-draft` | Sedang |
| `src/features/overview/` (1 file) | Zod query schema & tipe `ManagementOverviewResponse` | Sedang |
| `src/features/timeline/` (1 file + 1 test) | Evaluasi dampak & blocker penghapusan hierarkis (`activity-deletion.ts`) | Tinggi — proteksi data |
| `src/services/klaarin/` (10 file + 2 test) | Klien MCP, OAuth PKCE, enkripsi koneksi, project/task/workload sync, scheduled sync, storage diagnostics, selectors | Tinggi |
| `src/services/mailjet/` (12 file + 4 test) | Klien REST v3, enkripsi v1/v2, sanitasi HTML `parse5`, SSRF image fetcher, cache kreatif, SSE stream, hosted & local workspace | Tinggi |
| `src/services/local/` (4 file + 1 test) | `data-directory`, `private-file`, `local-workspace-dataset`, `push-reports` | Tinggi — integritas file lokal |
| `src/services/supabase/` (2 file + 1 test) | `workspace-service` (paginated load, diff RPC save, migrate), `excel-import-snapshot` (Storage bucket privat) | Tinggi — integritas DB |
| `src/services/repositories/` & `mock/` (2 file) | `IReportingRepository` dan `LocalStorageMockReportingRepository` (**masih aktif sebagai in-memory reducer lokal & hosted**) | Tinggi |

---

## 4. `src/lib/`, `src/hooks/`, `src/types/`, `src/data/`

| Path | Responsibility | Change Impact |
|---|---|---|
| `src/lib/auth/` (3 file) | `app-origin`, `permissions` (3-role matrix), `user-profile` | Tinggi |
| `src/lib/supabase/` (4 file + 1 test) | `client` (boundary check), `browser`, `secret`, `server` (`getAuthenticatedUserContext`, `requireActiveUser`, auto-activate `invited`) | Tinggi |
| `src/lib/persistence/` (2 file) | `workspace` (`WORKSPACE_SCHEMA=2`, `assertWorkspace`, `workspaceBackup`), `snapshot-backend` | Tinggi |
| `src/lib/query/` (1 file + 1 test) | `cache-invalidation` (2 helper invalidasi query Klaarin/Dashboard) | Sedang |
| `src/lib/calculations/` (8 file + 7 test) | Seluruh kalkulasi domain murni (timeline, workload, project-workload, management-overview, klaarin-workload, klaarin-workload-dashboard, klaarin-project-matching, mailjet, push-notification-report) | Tinggi — sumber tunggal metrik |
| `src/lib/utils/` (7 file + 2 test) | `cn`, `date` (WIB & W1–W4), `dashboard-greeting`, `sanitize-html`, `status-colors`, `timeline-cell-interaction`, `timeline-colors` | Sedang–Tinggi |
| `src/lib/validation/schemas.ts` | Skema validasi Zod bersama | Sedang |
| `src/hooks/use-auth-context.tsx` | Context sesi & `effectiveRole` | Tinggi |
| `src/hooks/use-reporting-store.tsx` | Global `useSyncExternalStore`, React Query client, antrean write serial, revisi background, sinkronisasi tema | Tinggi |
| `src/types/domain.ts` | Kontrak tipe TypeScript domain utama | Tinggi |
| `src/data/mock-dataset.ts` | Dataset demo untuk mode lokal (2.254 baris) | Rendah (dev/demo) |

---

## 5. `supabase/`

- `supabase/migrations/` — **22 migrasi SQL** kronologis (`202612070001` s.d. `20261211023000`). Lihat [DATABASE.md](DATABASE.md).
- `supabase/README.md`, `supabase/functions/README.md`, `supabase/migrations/README.md` — Dokumentasi pendukung (catatan: sebagian masih tertinggal di 11 migrasi / Edge Functions lama; lihat [BASELINE_AUDIT.md](BASELINE_AUDIT.md)).
