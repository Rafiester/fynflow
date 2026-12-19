# Feature: Overview Dashboard

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Menyajikan ringkasan eksekutif portofolio dan kesehatan operasional dalam dua mode terpisah pada `/overview`:
1. **Operations Tab (`ManagementOverviewDashboard`, default hosted):** Agregasi server live dari Klaarin MCP (`/api/overview/dashboard`).
2. **Executive Summary Tab (`BaselineOverviewView`, default lokal):** Ringkasan baseline Master Timeline Excel/manual dari `useReportingStore()`.

*(Catatan: Rute `/reports` hanya melakukan redirect server ke `/overview`.)*

## KPI, Sumber Data & Rumus
- **Operations (4 KPI Utama):** *Active Projects*, *Projects Requiring Attention* (`At Risk + Needs Attention`), *Team Utilization* (weighted `sum(actual)/sum(cap)*100`), dan *Actual Logged Hours* (finalized non-running Klaarin time logs WIB).
- **Project Health Precedence:** `Completed` → `On Hold` → `Data Unavailable` (0 task unmapped/unsynced) → `Completed` (100% tanpa overdue/blocked) → `At Risk` → `Needs Attention` → `On Track`. Detail: [../reference/CALCULATION_REFERENCE.md](../reference/CALCULATION_REFERENCE.md).
- **Attention & Queues:** *Attention Items* (maks 15 server-side, 5 tampil awal), tab antrean *Overdue*, *Due Soon*, *Stale Review* (maks 20), *Working Hours by Project* (top 8, memisahkan proyek Klaarin unmapped), `ComposedChart` tren harian vs target pace, serta `ProjectDetailDrawer` (lazy load `?projectDetailId=`).
- **Executive Summary (6 KPI Baseline):** `Total Projects`, `Total Tasks` (unik Klaarin, bukan override), `Total Activities`, `Additional Request`, `On Progress`, `Pending` + bar distribusi status + heatmap (`tasks`/`hours`, export `exportProjectWorkloadToExcel`).

## API, DB, State & Graceful Degradation
- **API:** `GET /api/overview/dashboard` (14 tabel Supabase). Fail-closed `503` jika `projects` gagal; degrade parsial (`partialData: true`, `diagnostics[]`) jika tabel task/workload/cron belum siap.
- **Filter:** Periode (`daily`/`weekly`/`monthly`/`custom`), Team, Project (`mapped`/`fynflow`/`all`), Assignee, `upcomingDays` (`0/3/7/14`), search/health/status/sort/pagination tabel proyek.
- **Caching:** TanStack Query `["overview-dashboard"]` & `["overview-dashboard-detail"]`.

## Edge Cases & Temuan
- `projectDeadline` selalu `null` (dead rule di `management-overview.ts:363,379` — `TD-22`); `YEAR_OPTIONS = [2025..2028]` hardcoded di `baseline-overview-view.tsx` (`TD-30`); `WelcomeIllustrationSvg` di `dashboard-animations.tsx` orphaned (`TD-29`).
- **Tests:** `src/app/api/overview/dashboard/route.test.ts`, `src/lib/calculations/management-overview.test.ts`, `src/components/dashboard/management-overview-dashboard.test.tsx`.

## Where to Start Editing
- **Baca pertama:** `src/components/dashboard/overview-view.tsx`
- **Tampilan UI:** `management-overview-dashboard.tsx`, `project-detail-drawer.tsx`, `baseline-overview-view.tsx`
- **Business logic:** `src/lib/calculations/management-overview.ts`, `src/lib/calculations/project-workload.ts`
- **API / Selector:** `src/app/api/overview/dashboard/route.ts`, `src/services/klaarin/overview-selectors.ts`
- **Tests:** 3 file test di atas
- **Dampak perubahan:** Seluruh KPI eksekutif dan tautan lintas modul ke `/timeline` & `/workload`.
