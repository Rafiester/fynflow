# Integrasi Klaarin (MCP Read-Only) — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`  
> *Dokumen ini menggantikan informasi lama di [../KLAARIN_INTEGRATION.md](../KLAARIN_INTEGRATION.md) sebagai source of truth terbaru.*

---

## 1. Ringkasan & Status Implementasi

- **Mode Hosted (Supabase):** **Implemented (Read-Only MCP)** via `@modelcontextprotocol/sdk` ke `https://api.klaarin.com/mcp` dengan OAuth 2.1 + PKCE + Refresh Token.
- **Mode Lokal (Non-Supabase):** **Mock Mode UI** (`src/features/klaarin/integration-view.tsx`). Ketujuh endpoint API Klaarin/cron tidak memiliki backend mock lokal.
- **Peran yang Diizinkan:** Konfigurasi, OAuth, dan sinkronisasi khusus **`administrator`** (non-admin hanya melihat ringkasan *Project Mapping* via `GET /api/workspace/klaarin/projects` dan tab Overview).
- **Zero-Write ke Klaarin & Override Protection:** Seluruh panggilan MCP bersifat read-only. Tidak ada file di `src/services/klaarin/` yang membaca/menulis `manual_overrides` atau `klaarin_tasks` legacy.

---

## 2. Protokol MCP, OAuth 2.1 + PKCE & Enkripsi

- **Transport (`src/services/klaarin/mcp.ts`):** `StreamableHTTPClientTransport`, stateless per request (ditutup di `finally`), `redirect: "error"`, `cache: "no-store"`, 1× retry pada HTTP `502`/`504`, batas streaming 2 MiB, timeout `5s`/call (`22s` default, `45s` teams, `50s` time logs).
- **OAuth 2.1 + PKCE (`src/services/klaarin/oauth.ts`):**
  - Scopes: `profile:read`, `projects:read`, `tasks:read`, `teams:read`, `dashboard:read`, `workload:read`, `time:read`, `time:reports:read`, `holidays:read` (scope di luar daftar ditolak).
  - Dynamic public client registration meminta `["authorization_code", "refresh_token"]`.
  - State pending disimpan dalam cookie `fynflow-klaarin-oauth` (`httpOnly`, `sameSite: "lax"`, path `/api/workspace/klaarin/callback`, TTL 10 menit, terenkripsi AES-256-GCM dengan AAD `oauth:${userId}:${origin}`).
- **Refresh Token & Rotasi (`src/services/klaarin/connection.ts`):**
  - Rotasi proaktif saat `expires_at - now <= 5 menit` + 1× retry pada error `authentication`.
  - Optimistic lock `.eq("grant_id", latest.grant_id)` + `refreshInFlight` `Map` (per-isolate; lihat `TD-12`).
- **Enkripsi Token:** AES-256-GCM (12B IV, 16B tag), kunci `KLAARIN_MCP_ENCRYPTION_KEY` (32B base64), AAD `JSON.stringify(["fynflow:klaarin:v1", workspaceId, scope])`.
- **Tool MCP Aktual yang Dipanggil:** `get_connection_context`, `list_projects`, `list_tasks`, `list_archived_tasks`, `list_teams`, `get_team`, `get_dashboard_team_members`, `list_time_report_entries`, `get_dashboard_workload`, `list_persisted_public_holidays`. *(Catatan: `get_time_report` dan `get_workload_report` tidak pernah dipanggil meski masih tampil di `connection-card.tsx:197-198`.)*

---

## 3. Subsistem Operasional (5 Tab Hosted)

1. **Overview (`klaarin-overview-tab.tsx`, `connection-card.tsx`):** Status koneksi, OAuth Connect/Upgrade, Test Connection, Project Discovery, dan readiness checklist.
2. **Projects (`project-directory-card.tsx`, `project-directory.ts`):** Direktori proyek terpadu dengan 5 klasifikasi sumber (`Excel`, `Manual`, `Klaarin`, `Excel + Klaarin`, `Manual + Klaarin`), saran pencocokan deterministik (`klaarin-project-matching.ts`: link disetujui → alias → nama/kode eksak → akronim/Jaccard), dan RPC transaksional (`approve_klaarin_project_link`, `unlink_klaarin_project_link`, `register_klaarin_project`). Proyek yang hilang dari Klaarin ditandai `is_unavailable = true` tanpa menghapus mapping/proyek lokal.
3. **Tasks (`task-card.tsx`, `task-directory.ts`):** Sync NDJSON (`max 50 pages`, `4 MiB`, lease `90s`) ke `klaarin_task_directory` melalui RPC `finish_klaarin_task_sync`. Tugas privat (`isPrivate: true`) menghapus `payload` (`null`); deskripsi, komentar, lampiran, dan email dibuang. URL eksternal dibatasi ke `https://klaarin.com` dan `https://app.klaarin.com`.
4. **Workload (`team-workload-card.tsx`, `team-workload.ts`):** 4 domain terpisah (`teams`, `calendar`, `workload`, `time_logs`). Pemilihan tim induk otomatis mencakup subtim turunannya (`resolveDescendantTeamIds`). Time logs di-chunk 7 hari (rekursif split bila terpotong), durasi disimpan dalam detik integer, timer berjalan dipisah (`is_running`).
5. **Automation (`scheduled-sync-card.tsx`, `scheduled-sync.ts`):** Jadwal harian **`pg_cron` `'klaarin-daily-sync'`** pukul **`0 2 * * *` UTC (`09:00 WIB`)** memanggil `trigger_klaarin_daily_sync()` → `pg_net` HTTP POST (timeout `10s`) → `POST /api/cron/klaarin-daily-sync` (Bearer `KLAARIN_CRON_SECRET`, `timingSafeEqual`). Urutan langkah: `projects → teams → calendar → workload → timeLogs → tasks` (budget 44 detik di loop tasks). Retry transien 1× (800ms) + retry lintas run hingga `max_attempts = 3`.

**Kesenjangan Fitur vs Mock Mode:** Rule engine (`tag`, `category`, `timeline_id`) dan antrean *Unmapped Tasks* **hanya ada di Mock Mode lokal** (`integration-view.tsx`).

---

## 4. Database, API & File Kunci

- **Tabel (14 server-only, M17–M21):** `klaarin_mcp_connection`, `klaarin_project_directory`, `klaarin_project_sync_runs`, `klaarin_task_project_links`, `klaarin_task_directory`, `klaarin_task_sync_runs`, `klaarin_teams`, `klaarin_team_members`, `klaarin_team_memberships`, `klaarin_time_entries`, `klaarin_workload_snapshots`, `klaarin_calendar_holidays`, `klaarin_workload_sync_runs`, `klaarin_scheduled_sync_runs`. Detail lengkap: [../DATABASE.md](../DATABASE.md).
- **API (7 endpoint):** `/api/workspace/klaarin`, `/callback`, `/projects`, `/tasks`, `/workload`, `/schedule`, dan `/api/cron/klaarin-daily-sync`. Detail lengkap: [../API_REFERENCE.md](../API_REFERENCE.md).
- **Invalidasi Query:** `invalidateKlaarinOperationalQueries()` di `src/lib/query/cache-invalidation.ts`.

---

## 5. Temuan Audit Kritis (Belum Diperbaiki di Phase 0)

- **P0 — Implementation Fixed, Pending Runtime Verification (`TD-01`):** `syncTaskProject()` kini mengembalikan `Promise<TaskRun>` dan `scheduled-sync.ts` memvalidasi `run.status === "succeeded"` agar kegagalan task sync tidak dihitung sukses dan error transien di-retry selektif.
- **P0 — Implementation Fixed, Pending Runtime Verification (`TD-02`):** Referensi tabel pada `readKlaarinAutomationOverview()` telah diperbaiki dari `"klaarin_projects_directory"` ke `"klaarin_project_directory"`.
- **P1:** `TD-09` (missing `workspace_id` filter di `mappedCountRes`), `TD-10` (remap UI 2 request non-atomik), `TD-11` (`.limit(10_000)` JS count), `TD-12` (race refresh lintas isolate & JSONB equality lock), `TD-13` (global `net._http_response`).
- **P2/P3:** `pg_net` 10s timeout vs route 60s, legacy `action: "approve"` di `tasks/route.ts`, orphaned `src/features/klaarin/provider.ts`, dan unused `readSyncedTeamWorkloadForPhase4B`.

---

## 6. Where to Start Editing

- **Baca pertama:** `src/services/klaarin/connection.ts` & `mcp.ts`
- **Tampilan UI:** `src/features/klaarin/*.tsx`
- **Business/matching logic:** `src/lib/calculations/klaarin-project-matching.ts`, `klaarin-workload.ts`, `klaarin-workload-dashboard.ts`
- **Orkestrasi cron:** `src/services/klaarin/scheduled-sync.ts` & `src/app/api/cron/klaarin-daily-sync/route.ts`
- **Tests:** `src/services/klaarin/{mcp,project-directory}.test.ts`, `src/app/api/workspace/klaarin/*/route.test.ts`, `src/app/api/cron/klaarin-daily-sync/route.test.ts`
- **Dampak perubahan:** Memengaruhi `/integration`, `/overview` (*Operations*), dan `/workload` (*Klaarin Operational Workload*).
