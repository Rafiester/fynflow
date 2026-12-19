# Feature: Integration Center

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Klaarin hosted: live MCP; Klaarin lokal: mock; Mailjet: hosted & lokal)

## Ringkasan & Tujuan Bisnis
Pusat konfigurasi integrasi eksternal pada `/integration` dengan ruang kerja terpisah per penyedia (**Klaarin** dan **Mailjet**).

## Arsitektur & Navigasi
- **Entry Point:** `src/app/(dashboard)/integration/page.tsx` (meneruskan prop `localMailjet` dari `allowsLocalMailjet(await headers())`).
- **Shell (`src/features/integration/integration-center.tsx`):**
  - Hardcoded union `ProviderId = "klaarin" | "mailjet"`, tab manual (`sm:grid-cols-2`), sinkronisasi URL hash (`#mailjet`), dan unsaved-changes guard khusus `mailjetDirty`.
  - Seluruh workspace/tab berat dimuat dengan `next/dynamic(..., { ssr: false })`.
- **Klaarin Hosted (5 tab, `?tab=`):** `overview`, `projects`, `tasks`, `workload`, `automation`. Detail lengkap: [../integrations/KLAARIN.md](../integrations/KLAARIN.md).
- **Klaarin Lokal (`!supabaseConfigured`):** Fallback ke `KlaarinWorkspace` (`src/features/klaarin/integration-view.tsx`, mock mode).
- **Mailjet (`#mailjet`):** 2 bagian (Connection Credentials & Synchronization). Detail lengkap: [../integrations/MAILJET.md](../integrations/MAILJET.md).

## Akses & Extensibility
- **Peran:** Non-admin dapat melihat ringkasan tab Overview Klaarin & memicu *Sync Now* Mailjet (khusus PM). Pengubahan kredensial, OAuth, mapping, dan jadwal khusus **`administrator`**.
- **Pola untuk Provider Baru (Webpushr):** Refactor `ProviderId` menjadi *declarative provider registry* sebelum menambahkan provider ke-3 (lihat [../integrations/PROVIDER_ARCHITECTURE.md](../integrations/PROVIDER_ARCHITECTURE.md) & `TD-24`).
- **Tests:** `src/features/integration/integration-center.test.tsx`.

## Where to Start Editing
- **Baca pertama:** `src/features/integration/integration-center.tsx`
- **Klaarin UI:** `src/features/klaarin/*.tsx`
- **Mailjet UI:** `src/features/mailjet/integration-card.tsx`, `sync-progress.tsx`
- **Cache invalidation:** `src/lib/query/cache-invalidation.ts`
- **Dampak perubahan:** `/integration`, `/overview`, `/workload`, `/tools/email-marketing-report`.
