# Documentation Index — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Pusat navigasi dokumentasi teknis dan produk FynFlow. Untuk urutan baca hemat konteks bagi coding agent, lihat [AGENTS.md](../AGENTS.md#3-mandatory-reading-order-hemat-konteks).

---

## 1. Lookup Berdasarkan Kebutuhan Developer

| Tugas | Dokumen Wajib | Source Code Utama |
|---|---|---|
| Memahami kondisi terbaru & prioritas | [CURRENT_STATE.md](CURRENT_STATE.md), [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md), [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) | — |
| Menambahkan fitur / halaman / menu baru | [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md), [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md), [reference/ROUTE_MAP.md](reference/ROUTE_MAP.md) | `src/app/(dashboard)/`, `src/components/layout/app-shell.tsx` |
| Menambahkan / mengubah integration provider | [integrations/PROVIDER_ARCHITECTURE.md](integrations/PROVIDER_ARCHITECTURE.md), [SECURITY.md](SECURITY.md), [API_REFERENCE.md](API_REFERENCE.md), [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) | `src/features/integration/`, `src/services/klaarin/`, `src/services/mailjet/` |
| Mengubah integrasi Klaarin / cron sync | [integrations/KLAARIN.md](integrations/KLAARIN.md), [features/INTEGRATION_CENTER.md](features/INTEGRATION_CENTER.md), [DATABASE.md](DATABASE.md) | `src/services/klaarin/`, `src/features/klaarin/`, `src/app/api/workspace/klaarin/`, `src/app/api/cron/klaarin-daily-sync/` |
| Mengubah integrasi Mailjet / Email Report | [integrations/MAILJET.md](integrations/MAILJET.md), [features/EMAIL_MARKETING_REPORT.md](features/EMAIL_MARKETING_REPORT.md), [SECURITY.md](SECURITY.md) | `src/services/mailjet/`, `src/features/mailjet/`, `src/lib/calculations/mailjet.ts` |
| Mengubah Master Timeline / notes / override | [features/MASTER_TIMELINE.md](features/MASTER_TIMELINE.md), [BUSINESS_RULES.md](BUSINESS_RULES.md), [reference/STATE_MANAGEMENT.md](reference/STATE_MANAGEMENT.md) | `src/components/timeline/`, `src/lib/calculations/timeline.ts`, `src/lib/utils/timeline-*.ts` |
| Mengubah Excel import / export | [features/EXCEL_PROCESSING.md](features/EXCEL_PROCESSING.md), [features/BACKUP_AND_MIGRATION.md](features/BACKUP_AND_MIGRATION.md), [SECURITY.md](SECURITY.md) | `src/features/excel/`, `src/app/api/workspace/excel-import/`, `src/services/supabase/excel-import-snapshot.ts` |
| Mengubah Team Workload / kapasitas / target | [features/TEAM_WORKLOAD.md](features/TEAM_WORKLOAD.md), [reference/CALCULATION_REFERENCE.md](reference/CALCULATION_REFERENCE.md), [BUSINESS_RULES.md](BUSINESS_RULES.md) | `src/components/workload/`, `src/lib/calculations/klaarin-workload*.ts`, `src/lib/calculations/workload.ts` |
| Mengubah Overview Dashboard | [features/OVERVIEW.md](features/OVERVIEW.md), [reference/CALCULATION_REFERENCE.md](reference/CALCULATION_REFERENCE.md) | `src/components/dashboard/`, `src/lib/calculations/management-overview.ts`, `src/app/api/overview/dashboard/` |
| Mengubah Push Notification Report | [features/PUSH_NOTIFICATION_REPORT.md](features/PUSH_NOTIFICATION_REPORT.md), [reference/CALCULATION_REFERENCE.md](reference/CALCULATION_REFERENCE.md) | `src/features/push-notifications/`, `src/lib/calculations/push-notification-report.ts`, `src/app/api/workspace/push-notification-report/` |
| Mengubah Autentikasi / User Management / RBAC | [features/AUTHENTICATION.md](features/AUTHENTICATION.md), [features/USER_MANAGEMENT.md](features/USER_MANAGEMENT.md), [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md), [SECURITY.md](SECURITY.md) | `src/proxy.ts`, `src/lib/auth/`, `src/lib/supabase/server.ts`, `src/app/api/admin/users/` |
| Mengubah Settings / Backup / Migrasi lokal→Supabase | [features/SETTINGS.md](features/SETTINGS.md), [features/BACKUP_AND_MIGRATION.md](features/BACKUP_AND_MIGRATION.md), [reference/STORAGE_LIFECYCLE.md](reference/STORAGE_LIFECYCLE.md) | `src/components/settings/`, `src/services/local/`, `scripts/restore-workspace.mjs`, `src/app/api/workspace/{backup,migrate}/` |
| Mengubah Database / migration / RLS | [DATABASE.md](DATABASE.md), [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md), [SECURITY.md](SECURITY.md) | `supabase/migrations/` |
| Mengubah UI / styling / komponen reusable | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md), [reference/COMPONENT_MAP.md](reference/COMPONENT_MAP.md), [features/APPLICATION_SHELL.md](features/APPLICATION_SHELL.md) | `src/app/design-tokens.css`, `src/app/globals.css`, `src/components/ui/`, `src/components/shared/` |
| Menambah / memeriksa automated test | [TESTING.md](TESTING.md), [reference/TEST_COVERAGE_MAP.md](reference/TEST_COVERAGE_MAP.md) | `src/**/*.test.{ts,tsx}` |
| Merencanakan integrasi Webpushr | [proposals/WEBPUSHR_INTEGRATION.md](proposals/WEBPUSHR_INTEGRATION.md), [integrations/PROVIDER_ARCHITECTURE.md](integrations/PROVIDER_ARCHITECTURE.md) | Belum diimplementasikan |
| Menjalankan deployment / operasional | [ALTARE_DEPLOYMENT.md](ALTARE_DEPLOYMENT.md), [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md), [SUPABASE_SETUP.md](SUPABASE_SETUP.md), [MAINTENANCE.md](MAINTENANCE.md), [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | `Dockerfile`, `Procfile`, `next.config.ts` |

---

## 2. Daftar Lengkap Dokumen

### Core Documentation (`docs/`)
- [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) — Identitas, tujuan, peran, batasan, dan terminologi produk
- [CURRENT_STATE.md](CURRENT_STATE.md) — Ringkasan kondisi terbaru, validasi baseline, blocker, dan langkah berikutnya
- [CODEBASE_MAP.md](CODEBASE_MAP.md) — Peta direktori/file utama beserta tanggung jawab dan dampak perubahan
- [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md) — Inventaris seluruh fitur dan subfitur
- [ARCHITECTURE.md](ARCHITECTURE.md) — Arsitektur sistem, boundary server/client, dan diagram tingkat tinggi
- [DATA_FLOW.md](DATA_FLOW.md) — Diagram Mermaid alur data lintas proses
- [DATABASE.md](DATABASE.md) — Skema efektif 22 migrasi, 37 tabel, 24 fungsi/RPC, 14 trigger, RLS, dan ERD
- [API_REFERENCE.md](API_REFERENCE.md) — Spesifikasi seluruh 21 route handler
- [BUSINESS_RULES.md](BUSINESS_RULES.md) — Aturan bisnis inti dan invariants
- [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md) — Matriks izin 3 role pada UI, Server, dan Database
- [SECURITY.md](SECURITY.md) — Audit dan standar keamanan defensif
- [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) — Token visual, tipografi, warna, dark mode, dan aksesibilitas
- [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) — Referensi seluruh environment variable & enkripsi
- [TESTING.md](TESTING.md) — Strategi pengujian dan hasil baseline
- [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md) — Panduan kontribusi, pola implementasi, dan aturan living docs
- [DECISIONS.md](DECISIONS.md) — Architecture Decision Records (ADR)
- [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) — Temuan audit P0–P3
- [BASELINE_AUDIT.md](BASELINE_AUDIT.md) — Checkpoint audit, rekonsiliasi discrepancy dokumentasi lama, dan metrik cakupan
- [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) — Usulan urutan development berikutnya
- [CHANGELOG.md](CHANGELOG.md) — Ringkasan riwayat perubahan dari Git log

### Feature Documentation (`docs/features/`)
- [AUTHENTICATION.md](features/AUTHENTICATION.md)
- [APPLICATION_SHELL.md](features/APPLICATION_SHELL.md)
- [OVERVIEW.md](features/OVERVIEW.md)
- [MASTER_TIMELINE.md](features/MASTER_TIMELINE.md)
- [TEAM_WORKLOAD.md](features/TEAM_WORKLOAD.md)
- [PUSH_NOTIFICATION_REPORT.md](features/PUSH_NOTIFICATION_REPORT.md)
- [EMAIL_MARKETING_REPORT.md](features/EMAIL_MARKETING_REPORT.md)
- [INTEGRATION_CENTER.md](features/INTEGRATION_CENTER.md)
- [USER_MANAGEMENT.md](features/USER_MANAGEMENT.md)
- [SETTINGS.md](features/SETTINGS.md)
- [EXCEL_PROCESSING.md](features/EXCEL_PROCESSING.md)
- [BACKUP_AND_MIGRATION.md](features/BACKUP_AND_MIGRATION.md)

### Integration Documentation (`docs/integrations/`)
- [PROVIDER_ARCHITECTURE.md](integrations/PROVIDER_ARCHITECTURE.md)
- [KLAARIN.md](integrations/KLAARIN.md)
- [MAILJET.md](integrations/MAILJET.md)

### Technical Reference (`docs/reference/`)
- [ROUTE_MAP.md](reference/ROUTE_MAP.md)
- [COMPONENT_MAP.md](reference/COMPONENT_MAP.md)
- [STATE_MANAGEMENT.md](reference/STATE_MANAGEMENT.md)
- [DEPENDENCY_MAP.md](reference/DEPENDENCY_MAP.md)
- [STORAGE_LIFECYCLE.md](reference/STORAGE_LIFECYCLE.md)
- [CALCULATION_REFERENCE.md](reference/CALCULATION_REFERENCE.md)
- [TEST_COVERAGE_MAP.md](reference/TEST_COVERAGE_MAP.md)

### Proposals (`docs/proposals/`)
- [WEBPUSHR_INTEGRATION.md](proposals/WEBPUSHR_INTEGRATION.md) — *Planned — Not Implemented*

### Operational & Deployment Guides (Existing)
- [GETTING_STARTED.md](GETTING_STARTED.md)
- [SUPABASE_SETUP.md](SUPABASE_SETUP.md)
- [ALTARE_DEPLOYMENT.md](ALTARE_DEPLOYMENT.md)
- [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md)
- [MAINTENANCE.md](MAINTENANCE.md)
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md)
- [USER_GUIDE.md](USER_GUIDE.md)
- [KLAARIN_INTEGRATION.md](KLAARIN_INTEGRATION.md) *(dokumen transisi historis — sumber utama terbaru: [integrations/KLAARIN.md](integrations/KLAARIN.md))*
- [MAILJET_INTEGRATION.md](MAILJET_INTEGRATION.md) *(dokumen transisi historis — sumber utama terbaru: [integrations/MAILJET.md](integrations/MAILJET.md))*
