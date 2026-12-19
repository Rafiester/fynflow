# Feature: Settings

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Pusat konfigurasi workspace, master data proyek/status, kapasitas kerja, hari libur, tampilan perangkat, backup JSON, dan migrasi lokal→Supabase pada `/settings` (7 tab tersinkron `?tab=<id>`).

## 7 Tab Konfigurasi (`src/components/settings/settings-view.tsx`)
1. **General:** `appName` (`"FynFlow"`), `timezone` (`Asia/Jakarta`, `Asia/Singapore`, `UTC`), `dateFormat`, `defaultTimelineView` (`weekly` / `monthly` / `yearly`).
2. **Projects:** Search, filter (`all`/`visible`/`hidden`/`archived`), klasifikasi sumber + status mapping Klaarin (memanggil `GET /api/workspace/klaarin/projects` saat tab aktif di mode hosted), toggle visibilitas timeline, tambah proyek, `EditProjectDialog` (rename + import aliases via `PUT /api/workspace/excel-import`), serta proteksi hapus/arsip (mode hosted melarang hard delete proyek).
3. **Statuses:** Master status aktivitas, drag-and-drop / keyboard reorder, preset warna + input HEX 6 digit, archive/restore.
4. **Capacity:** `hoursPerDay` (default `7`, rentang `1–16`), `workingDays` (default `[1..5]`), `monthlyTargetPct` (default `70`, `10–100%`), CRUD hari libur nasional.
5. **Timeline:** Referensi read-only bucket `W1–W4`, toggle indikator jumlah/komentar/sumber, `defaultExpanded`, `colorScheme`.
6. **Appearance:** Dapat diubah **semua role** (disimpan di `localStorage["pm-cortex-ui-prefs-v1"]` tanpa hak admin DB): `ThemePreviewSelector` (`light`/`dark`/`system`), `sidebarDensity`, `tableDensity`.
7. **Data & Backup:** Status penyimpanan, *Export Workspace Backup (JSON)*, dan *Migrate Local Data to Supabase*. Detail di [BACKUP_AND_MIGRATION.md](BACKUP_AND_MIGRATION.md).

## Temuan
- `TD-25`: Rename proyek + edit alias bersamaan di mode lokal gagal karena write queue aktif.
- `TD-29`: Export `ProjectAliasEditor` di `project-alias-editor.tsx:361` tidak digunakan.
- `TD-30`: `window.confirm` untuk migrasi; `setTimeout` toast tanpa cleanup unmount; kelas Tailwind hardcoded.

## Where to Start Editing
- **Baca pertama:** `src/components/settings/settings-view.tsx`
- **Subkomponen:** `src/components/settings/settings-row.tsx`, `src/components/settings/project-alias-editor.tsx`
- **State / Persistence:** `src/hooks/use-reporting-store.tsx`, `src/services/supabase/workspace-service.ts`, `src/app/api/workspace/{backup,migrate,excel-import}/route.ts`
- **Dampak perubahan:** Memengaruhi `Master Timeline`, `Team Workload`, `Overview`, dan tema global.
