# AGENTS.md — FynFlow Development Guide

## 1. Project Identity & Purpose

**FynFlow** (*sebelumnya PM Cortex*, tagline: *"Less Chaos. More Flow."*) adalah **Operational Intelligence Platform** internal untuk Project Manager, Head of Department, dan manajemen eksekutif.

FynFlow **bukan** platform manajemen tugas/sprint operasional. **Klaarin** tetap menjadi sumber operasional untuk tugas, penugasan, dan time tracking. FynFlow mengonsolidasikan timeline portofolio proyek, baseline historis Excel, override pelaporan mingguan, beban kerja tim lintas proyek, pelaporan kampanye (Push Notification & Email Marketing / Mailjet), serta integrasi eksternal dalam satu workspace terpadu.

- **Zero-AI Mandate:** FynFlow beroperasi **sepenuhnya tanpa AI, LLM, AI API keys, maupun konten yang dihasilkan otomatis**. Judul tugas, catatan timeline, pemetaan, dan laporan selalu bersumber deterministik dari data asli.
- **Mode Operasi:** Local loopback development (`WORKSPACE_DATA_DIR` / `.local/`, tanpa Supabase) dan Hosted Supabase (`default` singleton workspace + PostgreSQL + Auth + RLS + Storage).
- **Status Audit Terakhir:** `2026-12-20` pada branch `main` commit `f4605e5` (lihat [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md)).

---

## 2. Technology Stack (Aktual)

- **Framework:** Next.js `^16.5.0` (App Router, Turbopack) + React `^19.2.0`
- **Language:** TypeScript `^5.8.3` (`strict: true`, `noUncheckedIndexedAccess: true`)
- **Styling & UI:** Tailwind CSS v4 + Radix UI (`radix-ui`), shadcn/ui (`new-york`), Lucide React, Geist Sans & Geist Mono
- **State, Tables & Charts:** TanStack Query v5, TanStack Table v8, TanStack Virtual v3, Recharts v3, TipTap v3, Zod `^3.25.0`, Lenis, Lottie Web
- **Backend, Auth & Persistence:** Supabase PostgreSQL + Auth (`@supabase/ssr`) + RLS + private Storage (`workspace-snapshots`), `pg_cron` + `pg_net` + Vault
- **Integrations & Processing:** `@modelcontextprotocol/sdk` (Klaarin MCP OAuth 2.1 + PKCE), Mailjet REST API v3, `exceljs`, `saxes`, `parse5`, `dompurify`, `ipaddr.js`, `html2canvas`, `jszip`, `pptxgenjs`, Node.js `crypto` (AES-256-GCM)
- **Runtime & Testing:** Node.js `24` (`.node-version`; minimum `>=22`), `npm`, ESLint 9, Vitest `^3.2.0`

> Nama paket legacy `"pm-cortex"` di `package.json`, kunci `localStorage`, dan AAD enkripsi Mailjet sengaja dipertahankan untuk kompatibilitas mundur.

---

## 3. Mandatory Reading Order (Hemat Konteks)

Coding agent **tidak perlu** melakukan full repository scan pada setiap sesi. Baca secara bertahap:

1. `AGENTS.md` (file ini)
2. [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md) — kondisi aktual, blocker, status validasi, dan fokus berikutnya
3. [docs/INDEX.md](docs/INDEX.md) — tabel lookup dokumentasi per jenis pekerjaan
4. Dokumen fitur/integrasi terkait di `docs/features/` atau `docs/integrations/`
5. Dokumen referensi teknis relevan (`docs/DATABASE.md`, `docs/API_REFERENCE.md`, `docs/BUSINESS_RULES.md`, `docs/SECURITY.md`, dll.)
6. Source code target dan dependency/test terkait saja

Full audit ulang hanya diperlukan jika terjadi perubahan arsitektur fundamental, dokumentasi tidak sinkron, atau diminta eksplisit oleh owner.

### Task-Specific Documentation Lookup

| Kebutuhan Tugas | Dokumen Wajib |
|---|---|
| Fitur / route baru | [docs/DEVELOPMENT_GUIDE.md](docs/DEVELOPMENT_GUIDE.md), [docs/FEATURE_INVENTORY.md](docs/FEATURE_INVENTORY.md), [docs/reference/ROUTE_MAP.md](docs/reference/ROUTE_MAP.md) |
| Perubahan Master Timeline / override / Excel | [docs/features/MASTER_TIMELINE.md](docs/features/MASTER_TIMELINE.md), [docs/features/EXCEL_PROCESSING.md](docs/features/EXCEL_PROCESSING.md), [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) |
| Perubahan Team Workload / kalkulasi | [docs/features/TEAM_WORKLOAD.md](docs/features/TEAM_WORKLOAD.md), [docs/reference/CALCULATION_REFERENCE.md](docs/reference/CALCULATION_REFERENCE.md) |
| Perubahan Overview Dashboard | [docs/features/OVERVIEW.md](docs/features/OVERVIEW.md), [docs/reference/CALCULATION_REFERENCE.md](docs/reference/CALCULATION_REFERENCE.md) |
| Perubahan Push Notification / Email Marketing | [docs/features/PUSH_NOTIFICATION_REPORT.md](docs/features/PUSH_NOTIFICATION_REPORT.md), [docs/features/EMAIL_MARKETING_REPORT.md](docs/features/EMAIL_MARKETING_REPORT.md) |
| Perubahan integrasi (Klaarin / Mailjet / baru) | [docs/integrations/PROVIDER_ARCHITECTURE.md](docs/integrations/PROVIDER_ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md), [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) |
| Perubahan database / migration / RLS | [docs/DATABASE.md](docs/DATABASE.md), [docs/PERMISSIONS_MATRIX.md](docs/PERMISSIONS_MATRIX.md), [docs/SECURITY.md](docs/SECURITY.md) |
| Perubahan UI / Design System | [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md), [docs/reference/COMPONENT_MAP.md](docs/reference/COMPONENT_MAP.md) |
| Proposal Webpushr (Belum Diimplementasi) | [docs/proposals/WEBPUSHR_INTEGRATION.md](docs/proposals/WEBPUSHR_INTEGRATION.md) |

---

## 4. Design System Summary (FynFlow Aktual)

- **Default Theme:** Light mode (dukungan Light / Dark charcoal / System).
- **Palette Kunci (`src/app/design-tokens.css`):** Brand `#EF4444`, Primary Action `#DC2626` (hover `#B91C1C`), Light Background `#FFFFFF`, Surface `#FAFAFA`, Muted `#F4F4F5`, Border `#E4E4E7`, Foreground `#18181B`, Muted Text `#65656F`, Link/Ring `#1D4ED8`/`#2563EB`.
- **Semantic Status Palettes (7):** `success`, `warning`, `danger`, `info`, `neutral`, `discovery`, `teal` (selalu pasangkan warna dengan ikon/label teks untuk aksesibilitas).
- Detail lengkap token, spacing, tipografi, dan komponen: [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).

---

## 5. Folder Conventions & Key Architecture Rules

```text
src/
├── proxy.ts              # Next.js 16 route guard & SSR cookie refresh (bypasses /api/*)
├── app/                  # App Router pages ((dashboard)/, auth/, login/, api/, design-system/)
├── components/           # ui/, layout/, auth/, shared/, dashboard/, timeline/, workload/, settings/, users/
├── features/             # excel/, integration/, klaarin/, mailjet/, overview/, push-notifications/, timeline/
├── services/             # klaarin/, mailjet/, local/, supabase/, mock/, repositories/
├── lib/                  # auth/, calculations/, persistence/, query/, supabase/, utils/, validation/
├── hooks/                # use-auth-context.tsx, use-reporting-store.tsx
├── types/domain.ts       # Model domain TypeScript
└── data/mock-dataset.ts  # Dataset demo mode lokal
supabase/migrations/      # 22 migrasi SQL berurutan + README
scripts/                  # restore-workspace.mjs
```

### Aturan Pengembangan Wajib

1. **Kalkulasi murni:** Simpan seluruh rumus domain di `src/lib/calculations/`, bukan di dalam komponen UI.
2. **Satu sumber data:** Turunkan KPI, subtotal, grafik, dan pratinjau laporan dari dataset/selector resmi tanpa duplikasi formula.
3. **Server vs Client:** Pertahankan Server Components untuk entry point halaman & metadata; batasi Client Components untuk interaksi UI.
4. **Timezone & Bucket:** Selalu gunakan `Asia/Jakarta` (WIB) dan bucket mingguan tetap `W1` (1–7), `W2` (8–14), `W3` (15–21), `W4` (22–akhir bulan).
5. **Hidrasikan dengan aman:** Lindungi pembacaan `localStorage` dan formatting timestamp dari mismatch SSR/CSR.
6. **Validasi ketat:** Validasi input form & API menggunakan Zod (`src/lib/validation/schemas.ts` atau schema fitur) + `requireActiveUser()` di setiap `/api/*` (karena `src/proxy.ts` melewatkan `/api/*`).
7. **Estimasi vs Aktual:** Pisahkan jam estimasi dan jam aktual; nilai kosong wajib tampil `Unestimated`/`null`, bukan `0h`.
8. **Manual Override Protection:** Simpan override terpisah di `manual_overrides` keyed by `cell_key`. Sinkronisasi eksternal/impor **tidak boleh** menimpa override atau menciptakan task Klaarin palsu.
9. **Keamanan & Rahasia:**
   - Jangan pernah memberi prefiks `NEXT_PUBLIC_` pada secret (`SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `MAILJET_CREDENTIAL_ENCRYPTION_KEY*`, `KLAARIN_MCP_ENCRYPTION_KEY`, `KLAARIN_CRON_SECRET`, `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`).
   - Aktifkan RLS pada seluruh tabel `public`; gunakan helper skema non-ekspos `app_security` dan `user_profiles` (jangan pernah `user_metadata`) untuk otorisasi role (`administrator`, `project_manager`, `management_viewer`).
   - Kredensial integrasi disimpan terenkripsi AES-256-GCM di tabel server-only (tanpa grant `anon`/`authenticated`).
10. **Fitur Terlarang:** Jangan menambahkan AI/LLM, pembuatan/penugasan tugas di Klaarin, Kanban/sprint, chat, surveilans/label penghakiman karyawan, monitoring GitHub/CI, switch role client-side untuk otorisasi produksi, atau tombol unduh palsu.

---

## 6. Rules for Changes, Database, Integrations & Testing

- **Mengubah fitur existing:** Baca dokumen fitur & cek bagian *Where to Start Editing*; pertahankan kompatibilitas `manual_overrides`, `pm-cortex` legacy keys, dan isolasi workspace.
- **Menambah fitur baru:** Ikuti checklist di [docs/DEVELOPMENT_GUIDE.md](docs/DEVELOPMENT_GUIDE.md). Pastikan RBAC (UI + API + DB), loading/empty/error states, dan dark mode terpenuhi.
- **Perubahan database:** Gunakan migrasi *forward-only* baru di `supabase/migrations/`; wajib `ENABLE ROW LEVEL SECURITY`, revoke hak berlebihan dari `PUBLIC`/`anon`/`authenticated`, gunakan `SET search_path = ''` pada fungsi `SECURITY DEFINER`, dan catat di [docs/DATABASE.md](docs/DATABASE.md). Jangan mengubah migrasi lama yang sudah terpakai.
- **Integrasi eksternal baru:** Ikuti pola di [docs/integrations/PROVIDER_ARCHITECTURE.md](docs/integrations/PROVIDER_ARCHITECTURE.md) (AES-256-GCM + AAD, server-only table, CSRF origin check, `Cache-Control: private, no-store`, proteksi SSRF bila mengambil URL eksternal, dan pemisahan jelas mode lokal vs hosted).
- **Validasi wajib sebelum selesai:**
  ```bash
  npm run lint
  npm run typecheck
  npm run test
  npm run build
  ```
  *(Di Windows PowerShell jika `npm.ps1` diblokir ExecutionPolicy, gunakan `npm.cmd`.)*
  Tambahkan unit/route test Vitest di samping file terkait (`*.test.ts` / `*.test.tsx`).

---

## 7. Living Documentation Rules

Setiap perubahan kode yang memengaruhi perilaku, kontrak API, skema DB, atau struktur wajib memperbarui dokumentasi terkait dalam pekerjaan yang sama menggunakan **relative Markdown links** dan satu *source of truth* per topik:

| Jenis Perubahan | Dokumentasi yang Wajib Diperbarui |
|---|---|
| Fitur baru / perubahan scope | `docs/FEATURE_INVENTORY.md`, `docs/features/*.md`, `docs/CURRENT_STATE.md` |
| API route baru / berubah | `docs/API_REFERENCE.md` |
| Database migration / RLS | `docs/DATABASE.md`, `docs/SECURITY.md`, `docs/PERMISSIONS_MATRIX.md` |
| UI component / token baru | `docs/reference/COMPONENT_MAP.md`, `docs/DESIGN_SYSTEM.md` |
| Rumus / business logic | `docs/BUSINESS_RULES.md`, `docs/reference/CALCULATION_REFERENCE.md` |
| Permission / role berubah | `docs/PERMISSIONS_MATRIX.md`, `docs/SECURITY.md` |
| Integrasi eksternal | `docs/integrations/*.md`, `docs/ENVIRONMENT_VARIABLES.md` |
| Keputusan arsitektur | `docs/DECISIONS.md` |
| Bug fix signifikan / tech debt | `docs/CHANGELOG.md`, `docs/TECHNICAL_DEBT.md` |

## Resource Efficiency & Development Constraints

Instruksi ini memiliki prioritas lebih tinggi apabila terdapat konflik dengan instruksi sebelumnya.

- Gunakan dependency dan agent skills yang sudah tersedia.
- Jangan menginstal dependency, package, MCP, atau skill tambahan.
- Jangan menjalankan npm install atau npm update.
- Hindari automated browser testing dan screenshot verification pada phase dokumentasi.
- Phase 0 cukup menggunakan static code analysis, pemeriksaan struktur repository, existing test inspection, dan `git diff --check`.
- Tidak perlu menjalankan full test suite, production build, lint, maupun typecheck pada phase dokumentasi ini.
- Dokumentasikan pengujian yang tidak dijalankan secara jujur.
- Hindari membaca file yang sama berulang kali jika konteksnya masih tersedia.
- Hindari membaca generated files, binary assets, build outputs, dan dependency internals tanpa kebutuhan spesifik.
- Gunakan targeted search untuk menemukan implementasi relevan.
- Jangan menduplikasi informasi antarfile dokumentasi. Gunakan cross-reference.
- Pertahankan audit menyeluruh terhadap seluruh fitur dengan dokumentasi yang padat dan substantif.
- Hindari progress report panjang dan berulang.
- Berikan final report yang ringkas dengan referensi menuju dokumentasi lengkap.

Tambahkan prinsip efisiensi ini ke AGENTS.md untuk development berikutnya.

Untuk development selanjutnya, prioritaskan targeted validation berdasarkan perubahan aktual. Jalankan full validation ketika terdapat perubahan fundamental, menjelang rilis, atau ketika diminta owner.

Jangan mengorbankan validasi penting terkait keamanan, integritas data, atau pengiriman campaign production.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
