# Feature: Application Shell

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Production Live: Unverified)

## Ringkasan & Tujuan Bisnis
Menyediakan kerangka navigasi persisten (`AppShell`), top bar, pengelolaan tema (Light/Dark/System), smooth scroll container-scoped, loading screen, serta provider global autentikasi & state workspace untuk seluruh halaman `/(dashboard)/*`.

## Navigasi, Peran & Fitur Utama
- **Sidebar 3 Grup (`src/components/layout/app-shell.tsx`):**
  1. **Reporting:** Dashboard (`/overview`), Master Timeline (`/timeline`), Team Workload (`/workload`).
  2. **Tools:** Push Notification Report (`/tools/push-notification-report`), Email Marketing Report (`/tools/email-marketing-report`).
  3. **System:** Integration Center (`/integration`), User Management (`/users`, `adminOnly: true`), Settings (`/settings`).
- **Responsivitas & Interaksi:** Desktop collapsible (`248px` ↔ `60px`) dengan tooltip; mobile drawer via Radix Dialog.
- **Top Bar (`56px`):** Toggle sidebar, judul/deskripsi route (`ROUTE_META`), status Last Sync + tooltip jadwal 09:00 WIB + tombol `Sync Now` (disembunyikan di `/tools`, `/integration`, `/settings`), serta menu akun (profil, dialog Change Password, Sign Out).
- **Theme:** Light (default), Dark (charcoal), System. Anti-FOUC via inline `THEME_INIT_SCRIPT` di `src/app/layout.tsx` membaca `localStorage["pm-cortex-ui-prefs-v1"]`.
- **Smooth Scroll:** `SmoothScrollProvider` (Lenis, `root={false}`, container `<main>`, mati otomatis pada `prefers-reduced-motion`; container bertingkat opt-out via `data-lenis-prevent*`).
- **Global Providers:** `AuthProvider` + `ReportingStoreProvider` (React Query `staleTime: 120s`, `gcTime: 10m`, `refetchOnWindowFocus: false`). Eager load dataset hanya pada mode lokal, `/timeline*`, dan `/settings*`.
- **Feedback States:** `WorkspaceLoading` (4 stage), `WorkspaceRouteContent` (`loading`, `error`, `new-local`, `empty-shared`, `inert` saat refresh), `Toast` (`feedback.tsx`), dan banner Mock Mode dismissible.

## Edge Cases & Temuan
- `app-shell.tsx:315,342` menampilkan tanggal 2026 hardcoded sebelum hidrasi; dialog Change Password belum memakai `PasswordVisibility` dan `aria-invalid`; komponen `LottieAnimation` (`src/components/shared/lottie-animation.tsx`) berstatus **orphaned**.

## Where to Start Editing
- **Baca pertama:** `src/app/(dashboard)/layout.tsx` & `src/components/layout/app-shell.tsx`
- **Global state / theme:** `src/hooks/use-reporting-store.tsx` & `src/app/layout.tsx`
- **Scroll & loading:** `src/components/layout/smooth-scroll-provider.tsx`, `workspace-loading.tsx`
- **Tokens:** `src/app/design-tokens.css` & `src/app/globals.css`
- **Dampak perubahan:** Seluruh halaman terautentikasi.
