# Feature: Excel Processing

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Memungkinkan impor `.xlsx` Master Timeline dengan fidelitas tinggi (merge atau scoped replace yang melindungi data manual/Klaarin) serta ekspor `.xlsx` eksekutif, template re-importable, dan heatmap beban kerja proyek.

## Kemampuan Impor (`ooxml-package.ts`, `parse-timeline.ts`, `import-plan.ts`, `import-delta.ts`)
- **Format:** `.xlsx` saja (maks `8 MiB`; batas multipart `8.25 MiB`).
- **Keamanan ZIP/OOXML (`ooxml-package.ts`):** `JSZip` + `saxes` (`xmlns: false`), single-disk ZIP, `<= 512` entri, central dir `<= 512 KiB`, inflate `<= 20 MB`/part & `<= 50 MB` total, `<= 500.000` XML node, stack depth `<= 64`. Menolak `doctype` (anti-XXE), `vbaProject.bin` (makro), path traversal, relasi eksternal, dan UTF-8 invalid.
- **Deteksi Sheet & Header:** Menolak >1 timeline sheet. Mengenali metadata tersembunyi `"FynFlow comment metadata v1"` / `"PM Cortex comment metadata v1"`, header `A1=Project`, `B1=Activity`, bulan `E1+` (merged horizontal, serial Excel 1900/1904, ISO, atau teks `Jan 2026`), dan minggu `E2+` (`W1`–`W4`). Batas: `120` bulan, `480` minggu, `5.000` baris, `500.000` sel.
- **Formula & Tipe Sel:** Membaca nilai cached `<v>` (error bila `<f>` tanpa cache; tidak mengevaluasi formula). Mendukung `s`, `inlineStr`, `str`, `d`, `n`; melempar error pada boolean (`b`) & error (`e`).
- **Merged Cells & Fill:** Mendukung merge vertikal proyek `A#:A#` dan merge horizontal bulan baris 1. Fill solid dari RGB atau theme + tint (`#FFFFFF` diabaikan).
- **Komentar (VML & Threaded) + Rich Text:** Membaca `comments` klasik dan `threadedcomment` (resolusi `personId` & `parentId`), menyingkirkan duplikat wrapper `[Threaded comment]`, serta memulihkan metadata utas dari sheet tersembunyi bila teks cocok. Rich text string diratakan menjadi plain text (formatting bold/italic tidak dipertahankan saat impor).
- **Merge vs Scoped Replace:** Pencocokan proyek: nama/kode/alias eksak → prefiks sebelum `:`, `–`, `—`, ` - `. Replace hanya menghapus entri `source === "excel"` tanpa tautan/override/`time_entries` dalam proyek & periode terpilih.
- **Snapshot & RPC:** Wajib snapshot immutabel terverifikasi SHA-256 sebelum menjalankan RPC `apply_timeline_import` / `apply_timeline_import_with_removals`, diikuti verifikasi ulang baris `import_batches`.

## Kemampuan Ekspor (Browser-Side via `exceljs`)
1. `export-master-timeline.ts`: Workbook 2 sheet (`Master Timeline` + `Activity Details`), Section A (Klaarin Task Volume) + Section B (timeline dengan `SUM` formula & `.note`).
2. `export-timeline-template.ts`: `Weekly Timeline` + hidden `Timeline comment metadata` untuk round-trip penuh (termasuk hierarki `ActivityGroup`).
3. `export-project-workload.ts`: Single-sheet heatmap `Project Workload` (`tasks` atau `hours`).
4. `timeline-comment-formatter.ts`: Konversi TipTap JSON → plain text berstruktur.

## Keterbatasan Eksplisit & Temuan (`TD-21`)
- **Baris/kolom tersembunyi (`hidden="1"`) tidak dilewati** — tetap ikut diimpor.
- `export-master-timeline.ts` meratakan `ActivityGroup` (berbeda dari `export-timeline-template.ts`).
- Typo regex di `parser-boundary.ts:61`: `/^addit(?:ional|onal) requests?$/i`.
- `PUT /api/workspace/excel-import` (edit alias) tidak mengecek konfigurasi Supabase/secret sebelum `requireActiveUser`.
- Belum ada test keamanan khusus untuk `ooxml-package.ts` (zip bomb / XXE / traversal).

## Where to Start Editing
- **Baca pertama:** `src/features/excel/parse-timeline.ts` & `src/app/api/workspace/excel-import/route.ts`
- **Keamanan OOXML:** `src/features/excel/ooxml-package.ts`
- **Planning & Delta:** `import-plan.ts`, `import-delta.ts`, `parser-boundary.ts`, `timeline-hierarchy.ts`
- **Ekspor:** `export-master-timeline.ts`, `export-timeline-template.ts`, `export-project-workload.ts`
- **Snapshot Hosted:** `src/services/supabase/excel-import-snapshot.ts`
- **Tests:** `src/features/excel/{import-timeline,export-master-timeline}.test.ts`, `src/app/api/workspace/excel-import/route.test.ts`
