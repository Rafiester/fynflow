# Route Map — FynFlow

> Inventaris halaman diperbarui 2026-12-25 pada `111a4b4` dengan 18 route halaman. Daftar handler di bawah adalah referensi historis dari audit 2026-12-20.

---

## 1. Page Routes (`src/app/**/page.tsx`)

| Route URL | File Path | Shell / Layout | Auth Guard | Role | Status / Catatan |
|---|---|---|---|---|---|
| `/` | `src/app/page.tsx` | Root | Public | All | Server redirect ke `/overview` |
| `/login` | `src/app/login/page.tsx` | `AuthShell` | Public (`proxy.ts`) | Guest (auth → `/overview`) | Login email/password |
| `/forgot-password` | `src/app/forgot-password/page.tsx` | `AuthShell` | Public | Guest | Reset password request |
| `/reset-password` | `src/app/reset-password/page.tsx` | `AuthShell` | Public / Auth | All | Set new password via OTP/PKCE |
| `/overview` | `src/app/(dashboard)/overview/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active | Nav: **Dashboard** (Operations & Executive Summary) |
| `/timeline` | `src/app/(dashboard)/timeline/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active (edit: admin/PM) | Nav: **Master Timeline** |
| `/workload` | `src/app/(dashboard)/workload/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active | Nav: **Team Workload** (Klaarin & Baseline) |
| `/reports` | `src/app/(dashboard)/reports/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active | **Legacy redirect** ke `/overview` |
| `/tools/website-pricing-calculator` | `src/app/(dashboard)/tools/website-pricing-calculator/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active | Nav: **Additional Tools → Website Pricing Calculator** |
| `/tools/quotation` | `src/app/(dashboard)/tools/quotation/page.tsx` | `AppShell` | Layout | All active | Daftar, editor `?mode=new`, `?id=`, `?from=calculator` |
| `/tools/push-notification` | `src/app/(dashboard)/tools/push-notification/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active (edit: admin/PM) | Nav: **Additional Tools → Webpushr Push Notification** |
| `/tools/push-notification-report` | `src/app/(dashboard)/tools/push-notification-report/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active (edit: admin/PM) | Legacy redirect ke `/tools/push-notification?tab=report` |
| `/tools/email-marketing-report` | `src/app/(dashboard)/tools/email-marketing-report/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active (sync: admin/PM; config: admin) | Nav: **Additional Tools → Mailjet Email Marketing** |
| `/tools/email-campaign-report` | `src/app/(dashboard)/tools/email-campaign-report/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active | **Legacy `permanentRedirect`** ke `/tools/email-marketing-report` |
| `/integration` | `src/app/(dashboard)/integration/page.tsx` | `AppShell` | `proxy.ts` + Layout | All active (config: admin; MJ sync: admin/PM) | Nav: **Integration Center** (`#mailjet`, `?tab=`) |
| `/users` | `src/app/(dashboard)/users/page.tsx` | `AppShell` | `proxy.ts` + Layout + Page | **`administrator` only** | Nav: **User Management** |
| `/settings` | `src/app/(dashboard)/settings/page.tsx` | `AppShell` | `proxy.ts` + Layout | All (Appearance); Admin (workspace) | Nav: **Settings** (`?tab=`) |
| `/design-system` | `src/app/design-system/page.tsx` | Standalone | `proxy.ts` (if Supabase on) | Dev only (`notFound()` di prod) | Showcase token & UI primitives |

---

## 2. Route Handlers (`src/app/**/route.ts`)

| Endpoint | File Path | Methods |
|---|---|---|
| `/auth/callback` | `src/app/auth/callback/route.ts` | `GET` |
| `/auth/confirm` | `src/app/auth/confirm/route.ts` | `GET` |
| `/api/health` | `src/app/api/health/route.ts` | `GET` |
| `/api/admin/users` | `src/app/api/admin/users/route.ts` | `GET`, `POST` |
| `/api/admin/users/[userId]` | `src/app/api/admin/users/[userId]/route.ts` | `PATCH`, `DELETE` |
| `/api/overview/dashboard` | `src/app/api/overview/dashboard/route.ts` | `GET` |
| `/api/workload/dashboard` | `src/app/api/workload/dashboard/route.ts` | `GET` |
| `/api/workspace/dataset` | `src/app/api/workspace/dataset/route.ts` | `HEAD`, `GET`, `PUT`, `POST` |
| `/api/workspace/activities` | `src/app/api/workspace/activities/route.ts` | `DELETE` |
| `/api/workspace/excel-import` | `src/app/api/workspace/excel-import/route.ts` | `POST`, `PUT`, `DELETE` |
| `/api/workspace/backup` | `src/app/api/workspace/backup/route.ts` | `GET` |
| `/api/workspace/migrate` | `src/app/api/workspace/migrate/route.ts` | `POST` |
| `/api/workspace/push-notification-report` | `src/app/api/workspace/push-notification-report/route.ts` | `GET`, `PUT` |
| `/api/workspace/mailjet` | `src/app/api/workspace/mailjet/route.ts` | `GET`, `POST` |
| `/api/workspace/klaarin` | `src/app/api/workspace/klaarin/route.ts` | `GET`, `POST` |
| `/api/workspace/klaarin/callback` | `src/app/api/workspace/klaarin/callback/route.ts` | `GET` |
| `/api/workspace/klaarin/projects` | `src/app/api/workspace/klaarin/projects/route.ts` | `GET`, `POST` |
| `/api/workspace/klaarin/tasks` | `src/app/api/workspace/klaarin/tasks/route.ts` | `GET`, `POST` |
| `/api/workspace/klaarin/workload` | `src/app/api/workspace/klaarin/workload/route.ts` | `GET`, `POST` |
| `/api/workspace/klaarin/schedule` | `src/app/api/workspace/klaarin/schedule/route.ts` | `GET`, `POST` |
| `/api/cron/klaarin-daily-sync` | `src/app/api/cron/klaarin-daily-sync/route.ts` | `POST` |

Detail spesifikasi penuh setiap endpoint tersedia di [../API_REFERENCE.md](../API_REFERENCE.md).
