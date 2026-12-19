# FynFlow

**Less Chaos. More Flow.**

**FynFlow** *(sebelumnya PM Cortex)* adalah **Operational Intelligence Platform** internal untuk pemantauan portofolio proyek, pengelolaan beban kerja tim, analitik operasional, pelaporan kampanye, dan integrasi layanan dalam satu workspace terpadu.

> **Prinsip Zero-AI:** FynFlow beroperasi sepenuhnya tanpa AI, LLM, maupun konten yang dihasilkan otomatis. Seluruh catatan timeline, pemetaan aktivitas, metrik beban kerja, dan laporan kampanye bersumber langsung dari data asli secara deterministik.

---

## Ringkasan Modul Utama

| Modul | Rute | Deskripsi |
|---|---|---|
| **Dashboard (Overview)** | `/overview` | Dua mode terpisah: *Operations* (live Klaarin via `/api/overview/dashboard`) dan *Executive Summary* (baseline Master Timeline Excel/manual). |
| **Master Timeline** | `/timeline` | Grid mingguan (`W1`–`W4`) & bulanan berbasis `Asia/Jakarta` (WIB), hierarki Project → Activity Group → Activity, View/Edit mode, rich-text notes (TipTap), warna sel & manual override terlindungi, impor/ekspor Excel full-fidelity, dan bulk deletion hierarkis. |
| **Team Workload** | `/workload` | Dua mode terpisah: *Klaarin Operational Workload* (`/api/workload/dashboard` dengan target bulanan default `70%`) dan *Historical Manual Baseline*. |
| **Push Notification Report** | `/tools/push-notification-report` | Input manual & bulk paste TSV performa push notification per periode, auto-derivasi & validasi metrik, peringkat Top 3 & Bottom 3, serta ekspor visual PNG. |
| **Email Marketing Report** | `/tools/email-marketing-report` | Sinkronisasi manual kampanye Mailjet (SSE), statistik 10 metrik, pratinjau email terisolasi (`parse5` + `<iframe sandbox="">`), crop CTA 16:9, serta ekspor PNG, ZIP batch, dan PowerPoint (`.pptx`) dengan tabel native yang dapat diedit. *(Rute lama `/tools/email-campaign-report` melakukan `permanentRedirect` ke sini.)* |
| **Integration Center** | `/integration` | Workspace terpisah untuk **Klaarin** (live MCP read-only OAuth 2.1 + PKCE, 5 tab di mode hosted; mock fallback di mode lokal) dan **Mailjet** (REST API v3, kredensial AES-256-GCM, sinkronisasi SSE). |
| **User Management** | `/users` | Manajemen pengguna berbasis peran (`administrator`, `project_manager`, `management_viewer`), undangan, aktivasi/deaktivasi, reset password, dan penghapusan permanen dengan proteksi last-active-administrator (*khusus Administrator*). |
| **Settings** | `/settings` | 7 tab: General, Projects (alias & visibility), Statuses, Capacity (jam/hari, target %, hari libur), Timeline, Appearance (Light/Dark/System), serta Data & Backup (ekspor JSON & migrasi ke Supabase). |

*(Rute internal `/reports` melakukan redirect ke `/overview`; `/design-system` hanya aktif pada `NODE_ENV=development`.)*

---

## Tech Stack

- **Framework & UI:** Next.js 16 (App Router, Turbopack), React 19, TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Tailwind CSS v4, Radix UI / shadcn/ui, Lucide React, Geist Sans & Geist Mono
- **State, Tabel & Visualisasi:** TanStack Query v5, TanStack Table v8, TanStack Virtual v3, Recharts v3, TipTap Rich Text Editor v3, Zod v3, Lenis
- **Database, Auth & Scheduler:** Supabase PostgreSQL (**22 migrasi SQL**), Supabase Auth (`@supabase/ssr`), RLS (`app_security`), private Storage (`workspace-snapshots`), `pg_cron` + `pg_net` + Vault
- **Integrasi & Ekspor:** `@modelcontextprotocol/sdk` (Klaarin MCP OAuth 2.1 + PKCE), Mailjet REST API v3, ExcelJS, `saxes`, `parse5`, `dompurify`, `ipaddr.js`, `html2canvas`, `jszip`, `pptxgenjs`, Node.js `crypto` (AES-256-GCM)
- **Testing & Quality:** Vitest (`42` file test), ESLint 9, TypeScript Compiler (`tsc`)

---

## Persyaratan Sistem

- **Node.js:** `24` LTS (sesuai `.node-version`; minimum `>=22` di `package.json`)
- **Package Manager:** `npm` v10+ (`package-lock.json`)
- **Opsional (Produksi / Shared Workspace):** Proyek [Supabase](https://supabase.com), target hosting [Altare.gg](https://altare.gg) atau Vercel, akun Klaarin MCP, dan kredensial Mailjet

---

## Quick Start (Pengembangan Lokal)

```bash
# 1. Clone repository
git clone <URL_REPOSITORY_ANDA>
cd fynflow

# 2. Instal dependensi
npm install

# 3. Salin template environment variables
cp .env.example .env.local

# 4. Jalankan server pengembangan (default: http://127.0.0.1:3000)
npm run dev
```

Buka `http://127.0.0.1:3000`. Tanpa konfigurasi Supabase, server loopback membaca/menyimpan dataset timeline, laporan push, dan statistik Mailjet di direktori data privat lokal (`WORKSPACE_DATA_DIR` atau `.local/`). Lihat [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md).

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Server pengembangan Next.js (`next dev --hostname 127.0.0.1`). |
| `npm run build` | Build produksi Next.js (`next build`). |
| `npm run start` | Jalankan hasil build produksi (`next start`; memvalidasi env di `next.config.ts`). |
| `npm run typecheck` | Pemeriksaan tipe TypeScript (`tsc --noEmit`). |
| `npm run lint` | Pemeriksaan ESLint (`eslint .`). |
| `npm run test` | Menjalankan seluruh unit/route test Vitest (`vitest run`). |

*(Di Windows PowerShell bila `npm.ps1` diblokir ExecutionPolicy, gunakan `npm.cmd`.)*

---

## Gambaran Arsitektur

```mermaid
flowchart LR
  Browser["Browser (React 19 + TanStack Query + Canvas/PPTX/ZIP/XLSX Export)"] --> Proxy["src/proxy.ts (Session Refresh & Page Guard)"]
  Proxy --> App["Next.js 16 App Router (15 Pages, 21 Route Handlers)"]
  App --> Auth["Supabase Auth (Cookie SSR)"]
  App --> DB["Supabase PostgreSQL (36 public + 1 app_security tables, RLS, 24 functions)"]
  App --> Storage["Supabase Storage (workspace-snapshots, private)"]
  App --> KlaarinMCP["Klaarin MCP (OAuth 2.1 + PKCE, Read-Only)"]
  App --> MailjetAPI["Mailjet REST API v3 (Manual Sync + SSE)"]
  Cron["pg_cron + pg_net (0 2 * * * UTC = 09:00 WIB)"] --> App
```

Detail lengkap: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) dan [docs/DATA_FLOW.md](docs/DATA_FLOW.md).

---

## Navigasi Dokumentasi

Pusat navigasi lengkap untuk developer & coding agent tersedia di **[docs/INDEX.md](docs/INDEX.md)**.

| Dokumen Utama | Fokus Bahasan |
|---|---|
| [AGENTS.md](AGENTS.md) | Entry point coding agent, batasan produk, dan aturan maintenance dokumentasi. |
| [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md) | Status terkini repository, validasi baseline, bug P0, dan rencana berikutnya. |
| [docs/INDEX.md](docs/INDEX.md) | Indeks navigasi seluruh dokumentasi berdasarkan tugas. |
| [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md) | Konteks produk, peran pengguna, terminologi, dan batasan. |
| [docs/CODEBASE_MAP.md](docs/CODEBASE_MAP.md) | Pemetaan direktori dan file kunci beserta dampak perubahan. |
| [docs/FEATURE_INVENTORY.md](docs/FEATURE_INVENTORY.md) | Inventaris fitur hingga tingkat subfitur dengan status implementasi. |
| [docs/DATABASE.md](docs/DATABASE.md) | Rekonstruksi efektif 22 migrasi, 37 tabel, 24 fungsi/RPC, 14 trigger, dan RLS. |
| [docs/API_REFERENCE.md](docs/API_REFERENCE.md) | Spesifikasi lengkap seluruh 21 route handler (`/api/*` & `/auth/*`). |
| [docs/SECURITY.md](docs/SECURITY.md) | Batas autentikasi, RBAC, RLS, enkripsi AES-256-GCM, sanitasi HTML, dan SSRF. |
| [docs/TECHNICAL_DEBT.md](docs/TECHNICAL_DEBT.md) | Temuan audit berprioritas P0–P3 beserta bukti source code. |
| [docs/proposals/WEBPUSHR_INTEGRATION.md](docs/proposals/WEBPUSHR_INTEGRATION.md) | Proposal kandidat pengembangan berikutnya (*Planned — Not Implemented*). |

Panduan operasional & deployment: [GETTING_STARTED.md](docs/GETTING_STARTED.md) · [ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) · [SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) · [ALTARE_DEPLOYMENT.md](docs/ALTARE_DEPLOYMENT.md) · [VERCEL_DEPLOYMENT.md](docs/VERCEL_DEPLOYMENT.md) · [MAINTENANCE.md](docs/MAINTENANCE.md) · [TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) · [USER_GUIDE.md](docs/USER_GUIDE.md).

---

## Ringkasan Keamanan & Batasan Utama

- **Otorisasi Server & Database:** `src/proxy.ts` menjaga route halaman; seluruh `/api/*` memvalidasi ulang sesi melalui `requireActiveUser()` (karena `proxy.ts` melewatkan `/api/*`). RLS aktif pada seluruh 36 tabel `public`; 18 tabel integrasi Mailjet & Klaarin berstatus *server-only*.
- **Enkripsi Kredensial:** Mailjet (REST API v3) dan Klaarin (OAuth 2.1 + PKCE refresh token) menggunakan **AES-256-GCM** dengan AAD terikat scope/workspace.
- **Klaarin Mode Hosted vs Lokal:** Mode hosted menggunakan live **Klaarin MCP read-only** (`https://api.klaarin.com/mcp`) untuk direktori proyek, tugas, tim, time log, workload, dan jadwal `pg_cron` 09:00 WIB. Engine aturan mapping (`tag`/`category`/`timeline_id`) dan antrean *Unmapped Tasks* saat ini hanya tersedia di **Mock Mode lokal**.
- **Temuan Kritis Audit Baseline (Belum Diperbaiki):** Lihat [docs/TECHNICAL_DEBT.md](docs/TECHNICAL_DEBT.md) untuk 2 bug P0 di `src/services/klaarin/scheduled-sync.ts` dan temuan P1 lainnya.

---

## Lisensi

Repository ini bersifat **privat** (`"private": true` di `package.json`) tanpa file `LICENSE` publik.
