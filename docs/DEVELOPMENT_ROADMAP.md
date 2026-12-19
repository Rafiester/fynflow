# Development Roadmap — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Dokumen ini merekomendasikan urutan pengerjaan berikutnya berdasarkan temuan Audit Phase 0. **Seluruh poin di bawah memerlukan persetujuan owner sebelum memulai perubahan source code.**

---

## Track 1 — Stabilization & Quick Wins (Prioritas Tertinggi)

1. **Verifikasi Runtime Baseline:** Instal dependency (`npm ci`) pada environment dev dengan Node 24 LTS dan jalankan `lint`, `typecheck`, `test`, serta `build` untuk memastikan status hijau/gagal aktual.
2. **Perbaiki 2 Bug P0 Klaarin Scheduled Sync:**
   - `TD-01`: Propagasi error `syncTaskProject` di `src/services/klaarin/scheduled-sync.ts:265`.
   - `TD-02`: Typo tabel `"klaarin_projects_directory"` → `"klaarin_project_directory"` (`scheduled-sync.ts:392`).
   - Tambahkan unit/route test yang gagal jika error ditelan atau nama tabel salah.
3. **Perbaiki Bug Keamanan & Integritas P1 Kritis:**
   - `TD-03`: Ganti regex SSR fallback di `src/lib/utils/sanitize-html.ts` dengan `parse5` atau escaping aman.
   - `TD-04`: Tangani error `admin.auth.admin.updateUserById()` di `src/app/api/admin/users/**`.
   - `TD-05`: Ganti hardcoded `DEFAULT_ACTOR = "Morgan Lee (PM)"` dengan user aktual pada `auditLogs`, `manualOverrides`, dan `notesUpdatedBy`.
   - `TD-06`: Selaraskan `POST /api/workspace/migrate` dengan snapshot backend `workspace-snapshots` agar jalan di serverless.
   - `TD-07`: Jadikan garis penanda target `ProgressBar` di `klaarin-workload-dashboard.tsx` dinamis (`activeTargetPct%`).

## Track 2 — Platform Hardening & Extensibility

4. **Refactor Provider Registry di Integration Center (`TD-24`):**
   - Ubah hardcoded `"klaarin" | "mailjet"` di `src/features/integration/integration-center.tsx` menjadi daftar deskriptor provider yang mendukung ≥3 kartu, hash routing generik, dan guard `dirtyProvider`.
5. **Isolasi Telemetri Cron (`TD-13`) & Perbaikan Atomicity Remap (`TD-10`, `TD-11`, `TD-12`):**
   - Filter `net._http_response` berdasarkan `request_id` per job sebelum menambah cron/webhook baru.
   - Jadikan remap proyek Klaarin memakai satu panggilan `approve_klaarin_project_link` transaksional.
6. **Hardening Keamanan P2 (`TD-15`, `TD-16`, `TD-17`, `TD-18`, `TD-20`):**
   - Origin check `new URL()` pada `klaarin-workload-dashboard.ts:897`.
   - Tambah global HTTP security headers di `next.config.ts`.
   - Validasi UUID & lowercase self-check di `PATCH /api/admin/users/[userId]`.
   - Perbaiki copy RBAC Mailjet (`integration-card.tsx:326`).
7. **Verifikasi Dependency Advisories (`TD-32`):** Jalankan `npm audit` setelah `node_modules/` tersedia.

## Track 3 — Next Major Feature Candidate: Webpushr Integration

8. **Webpushr Integration (*Planned — Not Implemented*):**
   - Verifikasi kapabilitas API Webpushr & pilih strategi storage gambar sementara dengan persetujuan owner.
   - Implementasi bertahap sesuai [proposals/WEBPUSHR_INTEGRATION.md](proposals/WEBPUSHR_INTEGRATION.md).

## Track 4 — Maintainability & Cleanup (Opsional / Bertahap)

9. Pecah `master-timeline-view.tsx` (2.754 baris) menjadi modul lebih kecil (`TD-14`).
10. Bersihkan file/export orphaned (`TD-29`) setelah konfirmasi owner dan tambahkan test untuk celah prioritas di [reference/TEST_COVERAGE_MAP.md](reference/TEST_COVERAGE_MAP.md).
11. Lengkapi Rule Engine & antrean *Unmapped Tasks* Klaarin di mode hosted bila masih dibutuhkan bisnis.
