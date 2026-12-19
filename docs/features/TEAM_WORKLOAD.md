# Feature: Team Workload

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Memvisualisasikan beban kerja dan utilisasi kapasitas anggota tim lintas proyek di `/workload` tanpa label surveilans/penghakiman, dalam dua tab terpisah:
1. **Klaarin Operational Workload (`KlaarinWorkloadDashboard`, default hosted):** Live dari `/api/workload/dashboard` berbasis direktori tim, time logs final, workload snapshots, dan hari libur Klaarin.
2. **Historical Manual Baseline (`HistoricalManualWorkloadView`, default lokal):** Kalkulasi sisi client `computeTeamWorkload()` dari `useReportingStore()`.

## Aturan Bisnis & Formula Kunci
- Jam **estimasi** dan jam **aktual** selalu dipisahkan; timer berjalan (`is_running = true`) & durasi `null` dikeluarkan.
- Time log lintas tengah malam dibagi proporsional per hari `Asia/Jakarta` (`UTC+7`).
- Kapasitas efektif = hari kerja (dikurangi libur) × jam kerja/hari (default `7h` baseline; atau `working_hours_per_day` Klaarin).
- Target bulanan default `70%` (`monthlyTargetPct`, rentang `10–100%`, dikelola di Settings atau `/workload`), menggunakan cutoff *month-to-date* agar awal bulan tidak menimbulkan false alert.
- Filter proyek mempertahankan **kapasitas penuh anggota** sebagai penyebut dan menekan peringatan *underallocated* / *behind target pace*.
- **Rumus lengkap & 2 contoh sintetis:** [../reference/CALCULATION_REFERENCE.md](../reference/CALCULATION_REFERENCE.md).

## API, DB & Temuan
- **API:** `GET /api/workload/dashboard` (12 tabel Supabase; error `workload_migration_missing` bila tabel Phase 4A hilang).
- **UI:** `src/components/workload/workload-view.tsx`, `klaarin-workload-dashboard.tsx`, `manual-workload-baseline-view.tsx`, `member-drilldown-drawer.tsx`.
- **Temuan:** Garis penanda target `ProgressBar` hardcoded `left-[70%]` (`TD-07`); `p.url.startsWith("https://klaarin.com")` bukan `new URL()` origin check (`TD-15`); akumulasi pembulatan bucket di `computeTeamWorkload` (`TD-22`); dropdown bulan hardcoded di baseline view (`TD-30`).
- **Tests:** `src/app/api/workload/dashboard/route.test.ts`, `src/components/workload/klaarin-workload-dashboard.test.tsx`, `src/lib/calculations/klaarin-workload.test.ts`, `klaarin-workload-dashboard.test.ts`, `calculations.test.ts`.

## Where to Start Editing
- **Baca pertama:** `src/components/workload/workload-view.tsx` & `src/lib/calculations/klaarin-workload-dashboard.ts`
- **UI:** `klaarin-workload-dashboard.tsx`, `member-drilldown-drawer.tsx`, `manual-workload-baseline-view.tsx`
- **Logic:** `src/lib/calculations/klaarin-workload.ts`, `src/lib/calculations/workload.ts`
- **API / Selector:** `src/app/api/workload/dashboard/route.ts`, `src/services/klaarin/workload-selectors.ts`
- **Dampak perubahan:** KPI utilisasi di `/overview` (*Operations*) ikut membaca kalkulasi yang sama.
