# State Management & Caching — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

---

## 1. Lapisan State Global

| Lapisan | Sumber | Kepemilikan Data | Persistence / Lifetime |
|---|---|---|---|
| **Auth Session Context** | `src/hooks/use-auth-context.tsx` | `session` (`authenticated`, `supabaseConfigured`, `user`, `effectiveRole`) | Per request SSR + sync `onAuthStateChange` |
| **Reporting Store (`useSyncExternalStore`)** | `src/hooks/use-reporting-store.tsx` | `dataset` (workspace timeline, projects, groups, rows, entries, overrides, settings, holidays, logs), `savedDataset`, `revision`, `writable`, `pendingWrites` | Eager load hanya di lokal / `/timeline` / `/settings`; write queue serial `PUT /api/workspace/dataset` |
| **TanStack Query v5** | `QueryClient` di `use-reporting-store.tsx` | Server-derived dashboards, Klaarin directories, Mailjet status/campaigns/SSE toast | `staleTime: 120s`, `gcTime: 10m`, `refetchOnWindowFocus: false` |
| **Push Report Draft Store** | `src/features/push-notifications/use-report-draft.ts` + `report-repository.ts` | Draft baris per `userId:period`, `pending` Map module-level, `revision` UUID | Serialized `PUT` + `beforeunload` guard + `409` halt |
| **Browser `localStorage`** | Berbagai komponen | Theme & sidebar density (`pm-cortex-ui-prefs-v1`), remembered email (`pm-cortex-remember-email`), push active period (`pm-cortex:push-notifications:period:v1:<user>`) | Per browser origin |
| **Browser `sessionStorage`** | `src/lib/utils/dashboard-greeting.ts` | Indeks sapaan terakhir (`pm-cortex:dashboard-greeting-last-idx`) | Per tab session |
| **URL State** | Hash & query params | `/integration#mailjet`, `?tab=`, `?period=YYYY-MM`, `/overview` & `/workload` filters | Shareable / bookmarkable |

---

## 2. React Query Keys & Cache Invalidation

**Helper terpusat:** `src/lib/query/cache-invalidation.ts`

- **`invalidateWorkspaceDependentQueries(queryClient)`** (dipakai oleh `use-reporting-store`, `klaarin-workload-dashboard`, `project-directory-card`):
  - `["overview-dashboard"]`
  - `["overview-dashboard-detail"]`
  - `["workload-dashboard"]`
  - `["workload-dashboard-drilldown"]`
  - `["klaarin-project-directory"]`
- **`invalidateKlaarinOperationalQueries(queryClient)`** (dipakai oleh `project-directory-card`, `task-card`, `team-workload-card`, `scheduled-sync-card`):
  - Seluruh 5 key di atas **ditambah**:
  - `["klaarin-tasks"]`
  - `["klaarin-workload-overview"]`
  - `["klaarin-automation-overview"]`
- **Key terkelola langsung:**
  - `["klaarin-connection", accountId]` — diperbarui via `queryClient.setQueryData` di `useKlaarinConnection`.
  - `["mailjet", identity]` — di-invalidate saat SSE sync selesai (`use-mailjet.ts`).
  - `["mailjet-sync", identity]` & `["mailjet-sync-toast", identity]` — menyimpan state stream SSE & toast global di cache Query.

---

## 3. Strategi Konkurensi & Pemulihan Konflik

- **Reporting Store:** Antrean write serial (`store.writes`) mengirim `expectedWorkspaceUpdatedAt` & `expectedAccountId`. `visibilitychange` memicu `HEAD /api/workspace/dataset` (cooldown 30s) untuk reload jika revisi berubah saat idle. Error `401/403/409` melakukan rollback ke `savedDataset` dan menonaktifkan `writable`.
- **Auth Sign-Out Guard:** Listener `onAuthStateChange` pada `SIGNED_OUT`, hilangnya `INITIAL_SESSION`, atau pergantian `user.id` langsung membersihkan store & React Query cache serta mengarahkan ke `/login`.
- **LocalStorage Legacy Keys:** `pm-cortex:dataset:v2` dipertahankan hanya sebagai referensi pemulihan manual (bukan penyimpanan aktif).
