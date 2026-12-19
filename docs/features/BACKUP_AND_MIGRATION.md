# Feature: Backup & Migration

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Catatan `TD-06`: `migrate` butuh filesystem lokal)

## Ringkasan & Tujuan Bisnis
Melindungi integritas data workspace melalui ekspor backup JSON, snapshot pra-operasi (impor Excel, hapus aktivitas, migrasi), skrip pemulihan CLI terverifikasi, serta migrasi terkontrol dari backup lokal ke Supabase.

## Format Backup JSON (`src/lib/persistence/workspace.ts`)
- `format: "reporting-workspace/v1"`, `schemaVersion: 2`, `createdAt`, `counts`, `relationships`, `dataset` (divalidasi `assertWorkspace`), `pushReports`, dan `mailjet`.
- **Di luar cakupan ekspor JSON:** preferensi tampilan browser, kredensial Mailjet/Klaarin, kunci enkripsi, cache HTML kreatif, dan akun Supabase Auth.
- Pre-import snapshot menambahkan objek `snapshot` (`workspaceId`, `operationId`, `workspaceRevision`, `importRevision`, `mode`, `scope`) dan `checksum` SHA-256.

## Alur Backup, Snapshot & Restore
1. **Export Backup (`GET /api/workspace/backup`):** Khusus `administrator` (atau local loopback bila tanpa `?operation=`). Hosted memverifikasi `sharedRevision` sebelum & sesudah pembacaan.
2. **Pre-Import Snapshot Hosted (`excel-import-snapshot.ts`):** Bucket privat `workspace-snapshots` (`v1/default/excel-import/<sha256>.json`), `upsert: false`, diverifikasi ulang via download + SHA-256. Diunduh melalui `GET /api/workspace/backup?operation=<sha256>` (tanpa public/signed URL).
3. **Pre-Import Snapshot Lokal (`private-file.ts`):** `<dataDir>/backups/` (`0o700`/`0o600`, atomic rename). Undo lokal tersedia via `DELETE /api/workspace/excel-import`.
4. **Restore CLI (`scripts/restore-workspace.mjs`):**
   ```bash
   node scripts/restore-workspace.mjs /path/backup.json /absolute/new-directory
   ```
   Menolak tujuan dalam `cwd`/`tmpdir()`/`/tmp` atau folder yang sudah ada; memverifikasi SHA-256, `format`, `schemaVersion`, dan seluruh `counts`; menulis file privat (`0o700`/`0o600`) dengan read-back verification.
5. **Local → Supabase Migration (`POST /api/workspace/migrate`):** Admin memilih backup JSON di Settings → `window.confirm` → RPC `migrate_workspace_snapshot` (`ON CONFLICT DO NOTHING` + `EXCEPT ALL` conflict detection; membatalkan seluruh transaksi bila ada benturan ID/data). **Catatan:** Tidak memigrasikan `pushReports`, `mailjet`, kredensial, atau akun Auth.

## Temuan & Keterbatasan
- **P1 (`TD-06`):** `POST /api/workspace/migrate` selalu memanggil `snapshotWorkspace()` ke filesystem lokal (`dataDirectory()/backups/`), sehingga gagal `500` di Vercel/serverless tanpa `WORKSPACE_DATA_DIR`.
- **Retensi:** Tidak ada auto-cleanup untuk snapshot di `backups/` maupun bucket `workspace-snapshots` (lihat [../reference/STORAGE_LIFECYCLE.md](../reference/STORAGE_LIFECYCLE.md)).

## Where to Start Editing
- **Baca pertama:** `src/app/api/workspace/backup/route.ts` & `src/app/api/workspace/migrate/route.ts`
- **Validasi format:** `src/lib/persistence/workspace.ts`, `src/lib/persistence/snapshot-backend.ts`
- **Storage adapter:** `src/services/local/private-file.ts`, `src/services/supabase/excel-import-snapshot.ts`
- **CLI restore:** `scripts/restore-workspace.mjs`
- **Prosedur operasional:** [../MAINTENANCE.md](../MAINTENANCE.md)
