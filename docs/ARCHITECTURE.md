# Arsitektur Sistem — FynFlow

Dokumen ini menjelaskan struktur direktori, pola arsitektur frontend/backend, rute API, alur autentikasi, enkripsi kredensial, sinkronisasi, dan pembuatan laporan pada **FynFlow**.

## Daftar Isi

- [1. Gambaran Arsitektur Umum](#1-gambaran-arsitektur-umum)
- [2. Struktur Direktori](#2-struktur-direktori)
- [3. Alur Autentikasi & Otorisasi](#3-alur-autentikasi--otorisasi)
- [4. Alur Sinkronisasi Mailjet & Enkripsi Kredensial](#4-alur-sinkronisasi-mailjet--enkripsi-kredensial)
- [5. Alur Sinkronisasi Klaarin (Mock Saat Ini vs Target Phase 02+)](#5-alur-sinkronisasi-klaarin-mock-saat-ini-vs-target-phase-02)
- [6. Alur Pembuatan & Ekspor Laporan](#6-alur-pembuatan--ekspor-laporan)
- [7. Daftar Rute Halaman & API Routes](#7-daftar-rute-halaman--api-routes)
- [8. Perilaku Lokal vs Produksi](#8-perilaku-lokal-vs-produksi)

---

## 1. Gambaran Arsitektur Umum

```mermaid
flowchart TB
  subgraph Client["Browser (React 19 + Next.js Client Components)"]
    UI["Pages: Dashboard, Timeline, Workload, Reports, Integration, Settings"]
    Store["ReportingStoreProvider + TanStack Query"]
    ExportEngine["Browser Export Engine (ExcelJS / html2canvas / Canvas / JSZip / PptxGenJS)"]
  end

  subgraph Server["Next.js 16 App Router (Node.js Runtime)"]
    Proxy["src/proxy.ts (Session Refresh & Route Guard)"]
    API["API Routes (/api/workspace/* & /api/admin/*)"]
    MailjetSvc["Mailjet Service (Client, AES-256-GCM, HTML Sanitizer, SSE Stream)"]
    ExcelSvc["Excel Import & Validation Boundary"]
  end

  subgraph External["Layanan Eksternal & Persistensi"]
    SupaAuth["Supabase Auth"]
    SupaDB["Supabase PostgreSQL + RLS + Transactional RPC"]
    MailjetAPI["Mailjet REST API v3 & *.mjt.lu"]
  end

  UI --> Store
  UI --> ExportEngine
  Store --> Proxy
  Proxy --> API
  Proxy --> SupaAuth
  API --> SupaAuth
  API --> SupaDB
  API --> MailjetSvc
  API --> ExcelSvc
  MailjetSvc --> MailjetAPI
  MailjetSvc --> SupaDB
```

---

## 2. Struktur Direktori

```text
src/
├── proxy.ts                       # Route guard & refresh sesi cookie SSR (Next.js 16)
├── app/
│   ├── layout.tsx                 # Root layout, Geist/Geist Mono, anti-flash theme script
│   ├── globals.css                # Token desain FynFlow (Light & Dark charcoal)
│   ├── icon.svg                   # Favicon SVG FynFlow
│   ├── login/, forgot-password/, reset-password/
│   ├── auth/callback/, auth/confirm/
│   ├── (dashboard)/               # Halaman di dalam AppShell (sidebar + header)
│   │   ├── overview/              # Dashboard
│   │   ├── timeline/              # Master Timeline
│   │   ├── workload/              # Team Workload
│   │   ├── reports/               # Reports preview
│   │   ├── tools/
│   │   │   ├── push-notification-report/
│   │   │   ├── email-marketing-report/
│   │   │   └── email-campaign-report/
│   │   ├── integration/           # Integration Center (Klaarin & Mailjet)
│   │   ├── users/                 # User Management (khusus Administrator)
│   │   └── settings/              # Settings & Backup/Migration
│   └── api/
│       ├── admin/users/           # Invite, list, update role/status pengguna
│       └── workspace/             # Dataset, activities delete, excel-import, migrate, mailjet, push-notification-report
├── components/
│   ├── ui/                        # Primitif shadcn/ui & Radix UI
│   ├── layout/                    # AppShell, SmoothScrollProvider (Lenis)
│   ├── shared/                    # BrandLogo, semantic status badges
│   ├── dashboard/                 # Widget Dashboard
│   ├── timeline/                  # Master Timeline grid, dialogs, notes editor, bulk deletion
│   ├── workload/                  # Heatmap & grafik beban kerja
│   └── settings/                  # Konfigurasi aplikasi & master data
├── features/
│   ├── integration/               # IntegrationCenter (selectable Klaarin/Mailjet cards)
│   ├── klaarin/                   # KlaarinWorkspace (tab Projects, Rules, Unmapped, History, Settings)
│   ├── mailjet/                   # Campaign list/detail, CreativePreview, CTA capture, PNG/ZIP/PPTX export
│   ├── excel/                     # Parser full-fidelity XLSX, hierarki, ekspor Excel
│   ├── timeline/                  # Logika bulk deletion hierarkis & proteksi dependensi
│   ├── push-notifications/        # Grid input, ranking Top/Bottom 3, ekspor PNG
│   └── reporting/                 # Engine pratinjau laporan
├── services/
│   ├── repositories/              # Kontrak IReportingRepository
│   ├── mock/                      # LocalStorageMockReportingRepository
│   └── mailjet/                   # API client, AES-256-GCM credentials, HTML/image sanitizer, SSE stream, workspace
├── lib/
│   ├── calculations/              # Logika domain murni (timeline, workload, project-workload, mailjet, push)
│   ├── supabase/                  # Client browser, server SSR, admin secret client
│   ├── auth/                      # Matriks izin peran & resolver profil pengguna
│   ├── utils/                     # Zona waktu Asia/Jakarta, bucket W1-W4, warna status
│   └── validation/                # Skema validasi Zod
├── hooks/                         # ReportingStoreProvider & AuthContext
├── types/                         # Tipe domain TypeScript
└── data/                          # Dataset demo untuk Local Mode
```

---

## 3. Alur Autentikasi & Otorisasi

```mermaid
sequenceDiagram
  participant U as Browser
  participant P as src/proxy.ts
  participant SA as Supabase Auth
  participant DB as public.user_profiles

  U->>P: Request halaman (mis. /timeline atau /users)
  P->>SA: supabase.auth.getUser() (validasi token di server)
  alt Belum login
    P-->>U: Redirect ke /login?next=/timeline
  else Sudah login
    P->>DB: SELECT role, status WHERE id = user.id
    alt status === "deactivated" atau profil tidak ada
      P->>SA: signOut()
      P-->>U: Redirect ke /login?error=deactivated
    else Path /users & role !== "administrator"
      P-->>U: Redirect ke /overview
    else Aktif & berwenang
      P-->>U: Lanjutkan render halaman
    end
  end
```

Seluruh API route melakukan verifikasi ulang di server melalui `requireActiveUser()` (`src/lib/supabase/server.ts`) dan helper izin di `src/lib/auth/permissions.ts` (`canEditReporting`, `canConfigureIntegrations`, `canTriggerSync`, `canManageUsers`).

---

## 4. Alur Sinkronisasi Mailjet & Enkripsi Kredensial

```mermaid
sequenceDiagram
  participant UI as Email Report / Integration UI
  participant API as POST /api/workspace/mailjet
  participant Crypto as credentials.ts (AES-256-GCM)
  participant DB as Supabase PostgreSQL
  participant MJ as Mailjet REST API v3

  UI->>API: POST { action: "save", credentials }
  API->>MJ: Verifikasi API Key & Secret Key
  API->>Crypto: Enkripsi AES-256-GCM + AAD (scope SHA-256)
  API->>DB: Simpan ciphertext ke mailjet_connection (server-only)
  API-->>UI: 200 OK (kredensial tidak pernah dikirim balik)

  UI->>API: POST { action: "sync", period } (Accept: text/event-stream)
  API->>DB: Baca & dekripsi ciphertext di server
  API->>MJ: Ambil daftar kampanye & statistik (paginated)
  loop Progres Real-Time
    API-->>UI: SSE event { type: "progress", stage, completed, total }
    API->>DB: Perbarui sync_progress & simpan kampanye
  end
  API-->>UI: SSE event { type: "complete", count }
```

---

> **Rekonsiliasi Audit Phase 0 (2026-12-20):** Dokumen arsitektur ini diperbarui agar selaras dengan implementasi aktual `main` @ `f4605e5` (live **Klaarin MCP OAuth 2.1 + PKCE** & `pg_cron`, **21 route handlers**, dan **22 migrasi SQL**). Untuk diagram alur proses lengkap lihat [DATA_FLOW.md](DATA_FLOW.md); daftar API lengkap lihat [API_REFERENCE.md](API_REFERENCE.md); peta file lengkap lihat [CODEBASE_MAP.md](CODEBASE_MAP.md).

## 5. Alur Sinkronisasi Klaarin (Hosted Live MCP vs Lokal Mock)

```mermaid
flowchart LR
  subgraph Hosted["Mode Hosted / Supabase (Live MCP Read-Only)"]
    Cron["pg_cron 'klaarin-daily-sync' (0 2 * * * UTC = 09:00 WIB)"] --> Net["pg_net HTTP POST"]
    Net --> CronAPI["POST /api/cron/klaarin-daily-sync"]
    CronAPI --> Orch["runScheduledKlaarinSync()"]
    Orch --> MCP["Klaarin MCP (https://api.klaarin.com/mcp, OAuth 2.1 + PKCE)"]
    MCP --> DB["14 tabel klaarin_* (server-only, manual_overrides terlindungi)"]
  end
  subgraph Local["Mode Lokal (Non-Supabase)"]
    KUI["KlaarinWorkspace (Mock UI)"] --> LocalStore["Dataset Lokal"]
  end
```

Lihat detail lengkap di [integrations/KLAARIN.md](integrations/KLAARIN.md).

---

## 6. Alur Pembuatan & Ekspor Laporan

```mermaid
flowchart LR
  Data["Saved Campaign Stats + Cached Sanitized HTML"] --> Capture["capture-creative.ts (Offscreen Iframe + CTA Detection + html2canvas)"]
  Capture --> Preview["Report Preview Modal (16:9 Fit-to-Viewport 1280x720)"]
  Capture --> PNG["reportPng() -> Canvas 1920x1080 PNG"]
  Capture --> PPTX["presentation() -> PptxGenJS 16:9 + Editable Table"]
  PNG --> ZIP["zipReports() -> JSZip (PNG + Full_Creatives + Report_Snapshot.txt)"]
```

- Seluruh pembuatan PNG, ZIP, dan PowerPoint berjalan **di browser pengguna**, sehingga tidak membebani memori/disk server Vercel dan tidak memerlukan Chromium headless.
- Kalkulasi domain murni dipusatkan di `src/lib/calculations/` sehingga KPI, pratinjau modal, PNG, dan PowerPoint selalu konsisten dari satu sumber data yang sama.

---

## 7. Daftar Rute Halaman & API Routes

### Rute Halaman

- **Publik / Auth:** `/login`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/auth/confirm`
- **Workspace Utama:** `/overview` (Dashboard), `/timeline` (Master Timeline), `/workload` (Team Workload), `/reports`
- **Tools:** `/tools/push-notification-report`, `/tools/email-marketing-report` (serta `/tools/email-campaign-report` yang meneruskan ke modul yang sama)
- **Sistem:** `/integration`, `/users` (*Admin only*), `/settings`

### API Routes (`src/app/api/`) — Ringkasan (Detail Lengkap: [API_REFERENCE.md](API_REFERENCE.md))

Seluruh **21 route handlers** (19 `/api/*` + 2 `/auth/*`):
- **Health & Auth:** `GET /api/health`, `GET /auth/callback`, `GET /auth/confirm`
- **Admin Users:** `GET/POST /api/admin/users`, `PATCH/DELETE /api/admin/users/[userId]`
- **Dashboards:** `GET /api/overview/dashboard`, `GET /api/workload/dashboard`
- **Workspace:** `HEAD/GET/PUT/POST /api/workspace/dataset`, `DELETE /api/workspace/activities`, `POST/PUT/DELETE /api/workspace/excel-import`, `GET /api/workspace/backup`, `POST /api/workspace/migrate`, `GET/PUT /api/workspace/push-notification-report`
- **Mailjet:** `GET/POST /api/workspace/mailjet` (`maxDuration = 300`, SSE)
- **Klaarin MCP & Cron:** `/api/workspace/klaarin`, `/callback`, `/projects`, `/tasks`, `/workload`, `/schedule`, dan `POST /api/cron/klaarin-daily-sync`

---

## 8. Perilaku Lokal vs Produksi

| Aspek | Mode Lokal Tanpa Supabase | Mode Supabase / Produksi |
|---|---|---|
| **Autentikasi** | Dilewati otomatis oleh `src/proxy.ts` | Wajib login via Supabase Auth + verifikasi `user_profiles` |
| **Penyimpanan Workspace** | Berkas JSON privat di server, revisi dan penulisan atomik | Supabase PostgreSQL + RLS + RPC transaksional |
| **Kredensial Mailjet** | `.local/mailjet-credentials/connection.json` (AES-256-GCM) atau `.env.local` (hanya loopback `NODE_ENV=development`) | `public.mailjet_connection` (AES-256-GCM dengan `MAILJET_CREDENTIAL_ENCRYPTION_KEY`) |
| **Klaarin Sync** | Mock Mode (`integration-view.tsx`) | Live MCP Read-Only OAuth 2.1 + PKCE + `pg_cron` 09:00 WIB *(2 bug P0 tercatat di [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md))* |

---

**Dokumen Terkait:** [docs/DATABASE.md](DATABASE.md) · [docs/SECURITY.md](SECURITY.md)
