# Feature: Master Timeline

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Grid pelaporan portofolio utama (`/timeline`) berhierarki 3 tingkat (**Project → Activity Group → Activity**) dengan bucket tetap `W1–W4` (`Asia/Jakarta`), mode mingguan & bulanan, catatan rich-text TipTap, pewarnaan sel independen, manual override terlindungi, impor/ekspor Excel, reorder aktivitas, dan penghapusan massal hierarkis.

## Perilaku Utama
- **Bucket & Rentang:** `W1` (1–7), `W2` (8–14), `W3` (15–21), `W4` (22–akhir bulan), hingga `120` bulan.
- **View vs Edit Mode (`timeline-cell-interaction.ts`):** Klik tunggal (timer 200ms; 0ms keyboard) membuka **View Mode** (HTML ter-sanitasi tanpa TipTap); double click / `F2` membuka **Edit Mode** (dikunci read-only untuk Viewer). Klik di mode bulanan otomatis pindah ke mingguan. `Shift+Click` membuka `CompactCellPopover` untuk edit rentang cepat.
- **Rich-Text Notes (TipTap):** Dua store terpisah — level aktivitas (`timeline_rows.notes*`) dan level sel (`manual_overrides.comment*`).
- **Warna Sel Independen (`timeline-colors.ts`):** 7 swatch lembut + `none` di `manual_overrides.cell_color` (M22) tanpa mengubah entri sumber/komentar/angka.
- **Perlindungan Manual Override:** Disimpan terpisah di `manual_overrides` keyed by `cell_key`. Sinkronisasi/impor **tidak pernah** menimpa override; jika data sumber berubah, `hasNewerSourceTasks` ditandai tanpa mengubah komentar manual. Tersedia restore granular (*Count Only*, *Comment Only*, *All*).
- **Deduplikasi:** Entri Excel/manual dengan `linkedKlaarinTaskId` yang cocok dengan task Klaarin pada bucket yang sama tidak dihitung ganda.
- **Reorder & Bulk Deletion:** Reorder drag/keyboard khusus dalam proyek & grup yang sama (`Save` eksplisit). Bulk deletion (`activity-deletion.ts`) 2-tahap dengan `TriStateCheckbox`: proyek di-soft-hide (`in_master_timeline = false`), grup/aktivitas di-hard-delete dengan *tombstone* `app_security.deleted_timeline_activities`; diblokir jika ada `klaarin_tasks`, `time_entries`/`actual_hours > 0`, entri `manual`, atau `manual_overrides`.

## API, DB, Performa & Temuan
- **API:** `GET/PUT /api/workspace/dataset`, `DELETE /api/workspace/activities`, `POST/PUT/DELETE /api/workspace/excel-import`.
- **DB:** `projects`, `activity_groups`, `project_aliases`, `timeline_rows`, `timeline_entries`, `manual_overrides`, `import_batches`, `app_security.deleted_timeline_activities`, trigger `protect_excel_source()`.
- **Performa:** `React.memo(TimelineCellButton)`, `content-visibility: auto` per project `<tbody>`, single-pass `buildTimelineIndex` (teruji parity 5.472 sel). *Belum memakai virtualisasi baris/kolom (`TD-14`).*
- **Temuan:** File `master-timeline-view.tsx` monolitik (2.754 baris, `TD-14`); fallback SSR `sanitize-html.ts` berbasis regex (`TD-03`); actor hardcoded `"Morgan Lee (PM)"` (`TD-05`).
- **Tests:** `calculations.test.ts`, `timeline-index-parity.test.ts`, `activity-deletion.test.ts`, `timeline-cell-interaction.test.ts`, `timeline-colors.test.ts`.

## Where to Start Editing
- **Baca pertama:** `src/lib/calculations/timeline.ts` & `src/components/timeline/master-timeline-view.tsx`
- **Dialog & Editor:** `compact-cell-popover.tsx`, `rich-text-comment-dialog.tsx`, `rich-text-editor.tsx`, `activity-notes-dialog.tsx`, `activity-deletion-dialog.tsx`, `excel-import-dialog.tsx`
- **Helpers:** `src/lib/utils/timeline-{cell-interaction,colors}.ts`, `src/features/timeline/activity-deletion.ts`, `src/features/excel/timeline-hierarchy.ts`
- **Persistence:** `src/hooks/use-reporting-store.tsx`, `src/services/supabase/workspace-service.ts`, `src/app/api/workspace/{dataset,activities}/route.ts`
- **Dampak perubahan:** Baseline Excel, Executive Summary Overview, dan Team Workload Baseline.
