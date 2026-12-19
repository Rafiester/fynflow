# Test Coverage Map — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5` · Total: **42 file test Vitest** (*belum dieksekusi di Phase 0 karena `node_modules/` tidak tersedia*)

---

## 1. Pemetaan Seluruh 42 File Test ke Fitur

| Fitur / Domain | File Test | Cakupan Utama |
|---|---|---|
| **Auth & Supabase Server** (1) | `src/lib/supabase/server.test.ts` | `requireActiveUser`, role gate, deactivated, auto-aktivasi `invited` |
| **User Management** (1) | `src/app/api/admin/users/[userId]/route.test.ts` | `DELETE` user (hard delete, `403`, email mismatch, last-admin `409`, idempotent retry, audit failure warning) |
| **Workspace Persistence & Integrity** (3) | `src/app/api/workspace/dataset/route.test.ts`, `src/services/supabase/workspace-service.test.ts`, `src/services/local/workspace-integrity.test.ts` | `HEAD`/`GET`/`PUT`, `409` revisi, pagination `readAll`, fresh/empty/corrupt workspace, Excel protection, atomic backup, push report file lock |
| **Overview Dashboard** (3) | `src/app/api/overview/dashboard/route.test.ts`, `src/components/dashboard/management-overview-dashboard.test.tsx`, `src/lib/calculations/management-overview.test.ts` | 401/400/200, graceful degradation `42P01`, fail-closed `42501`, health precedence, overdue/stale review, project drawer |
| **Master Timeline & Utils** (5) | `src/lib/calculations/calculations.test.ts`, `src/lib/calculations/timeline-index-parity.test.ts`, `src/features/timeline/activity-deletion.test.ts`, `src/lib/utils/timeline-cell-interaction.test.ts`, `src/lib/utils/timeline-colors.test.ts` | W1–W4, libur, override, dedup, parity index (5.472 sel), tri-state delete blocker, View/Edit click timer, warna sel independen |
| **Excel Processing** (3) | `src/app/api/workspace/excel-import/route.test.ts`, `src/features/excel/import-timeline.test.ts`, `src/features/excel/export-master-timeline.test.ts` | Snapshot SHA-256, `409` race, RBAC, round-trip import/export, VML/threaded comments, formulas, dual-section |
| **Team Workload** (4) | `src/app/api/workload/dashboard/route.test.ts`, `src/components/workload/klaarin-workload-dashboard.test.tsx`, `src/lib/calculations/klaarin-workload.test.ts`, `src/lib/calculations/klaarin-workload-dashboard.test.ts` | WIB bounds, BFS team hierarchy, overnight split, running timer exclusion, target baseline & MTD pace, project-filtered denom |
| **Push Notification Report** (1) | `src/features/push-notifications/push-notifications.test.ts` | Auto-derivasi, Weighted CTR + BigInt, ranking/tie-break, TSV parse/escape, `parseCount`/`SourceCtr`/`SentAt` |
| **Mailjet & Email Report** (6) | `src/lib/calculations/mailjet.test.ts`, `src/app/api/workspace/mailjet/route.test.ts`, `src/services/mailjet/mailjet.test.ts`, `src/services/mailjet/phase5.test.ts`, `src/services/mailjet/creative-html.test.ts`, `src/services/mailjet/local-access.test.ts` | 10 metrik (`delivered = sent`, zero-denom CTOR), RBAC, AES-256-GCM v1/v2 rotation, client retry 429, SSE lifecycle, `parse5` sanitizer, loopback guard |
| **Integration Center & Klaarin** (15) | `src/features/integration/integration-center.test.tsx`, `src/features/klaarin/connection-card.test.tsx`, `src/features/klaarin/project-directory-card.test.tsx`, `src/features/klaarin/project-mapping-helpers.test.ts`, `src/features/klaarin/scheduled-sync-readiness.test.tsx`, `src/lib/calculations/klaarin-project-matching.test.ts`, `src/lib/query/cache-invalidation.test.ts`, `src/services/klaarin/mcp.test.ts`, `src/services/klaarin/project-directory.test.ts`, `src/app/api/workspace/klaarin/route.test.ts`, `src/app/api/workspace/klaarin/projects/route.test.ts`, `src/app/api/workspace/klaarin/tasks/route.test.ts`, `src/app/api/workspace/klaarin/workload/route.test.ts`, `src/app/api/workspace/klaarin/schedule/route.test.ts`, `src/app/api/cron/klaarin-daily-sync/route.test.ts` | Shell 5 tab, OAuth PKCE & refresh, MCP pagination/privacy, directory sync/link/unlink/ignore, NDJSON streaming, readiness 7 state, cron skip/retry, query invalidation |

---

## 2. Daftar Lengkap Celah Pengujian (Belum Ada Test Langsung)

- **API / Backend:** `POST/GET /api/admin/users`, `PATCH /api/admin/users/[userId]`, `GET/PUT /api/workspace/push-notification-report`, `DELETE /api/workspace/activities`, `GET /api/workspace/backup`, `POST /api/workspace/migrate`, `GET /api/health`, `/auth/callback`, `/auth/confirm`.
- **Services & Security:** `src/services/local/push-reports.ts`, `src/services/mailjet/creative-images.ts` (SSRF DNS pinning & magic-byte), `src/services/mailjet/creative-cache.ts`, `src/services/klaarin/{storage-diagnostics,overview-selectors,workload-selectors,task-directory}.ts`, `src/features/excel/ooxml-package.ts` (zip bomb/XXE/traversal), `src/lib/utils/sanitize-html.ts` (SSR fallback).
- **Calculations & Export:** `src/features/mailjet/{campaign-report-model,capture-creative,campaign-report-export}.ts`, `src/features/push-notifications/{ranking-visual-data,export-ranking-visuals}.ts`.
- **UI Components:** `MasterTimelineView` (reorder/context menu), `BaselineOverviewView`, `HistoricalManualWorkloadView`, `SettingsView`, `UserManagementView`, `AppShell`, `task-card.tsx`, `team-workload-card.tsx`, `klaarin-overview-tab.tsx`, `integration-view.tsx`.
- **Blind spots teridentifikasi:** `schedule/route.test.ts` melewatkan typo tabel `klaarin_projects_directory` (`TD-02`), dan `klaarin-daily-sync/route.test.ts` mem-mock `syncTaskProject` sehingga melewatkan bug error tertelan (`TD-01`).
