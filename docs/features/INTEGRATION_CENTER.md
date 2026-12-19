# Feature: Integration Center

> Terakhir diverifikasi: **2026-12-20** · Status: **Implemented** (Klaarin hosted: live MCP; Klaarin lokal: mock; Mailjet: hosted & lokal; Webpushr: Phase 1 foundation — hosted & lokal)

## Ringkasan & Tujuan Bisnis
Pusat konfigurasi integrasi eksternal pada `/integration` dengan ruang kerja terpisah per penyedia (**Klaarin**, **Mailjet**, dan **Webpushr**).

## Arsitektur & Navigasi
- **Entry Point:** `src/app/(dashboard)/integration/page.tsx` (meneruskan prop `localMailjet` dan `localWebpushr` dari loopback guard).
- **Shell (`src/features/integration/integration-center.tsx`):**
  - Provider order: **1. Klaarin**, **2. Mailjet**, **3. Webpushr** (`ProviderId = "klaarin" | "mailjet" | "webpushr"`), tab manual (`sm:grid-cols-2 lg:grid-cols-3`), sinkronisasi URL hash (`#mailjet`, `#webpushr`), dan unsaved-changes guard untuk Mailjet & Webpushr.
  - Seluruh workspace/tab berat dimuat dengan `next/dynamic(..., { ssr: false })`.
- **Klaarin Hosted (5 tab, `?tab=`):** `overview`, `projects`, `tasks`, `workload`, `automation`. Detail lengkap: [../integrations/KLAARIN.md](../integrations/KLAARIN.md).
- **Klaarin Lokal (`!supabaseConfigured`):** Fallback ke `KlaarinWorkspace` (`src/features/klaarin/integration-view.tsx`, mock mode).
- **Mailjet (`#mailjet`):** 2 bagian (Connection Credentials & Synchronization). Detail lengkap: [../integrations/MAILJET.md](../integrations/MAILJET.md).
- **Webpushr (`#webpushr`):** 2 bagian (Connection & Website Configuration, Delivery Defaults). Detail lengkap: [../integrations/WEBPUSHR.md](../integrations/WEBPUSHR.md).

## Akses & Extensibility
- **Peran:** Non-admin dapat melihat ringkasan tab Overview Klaarin, status aman Webpushr, & memicu *Sync Now* Mailjet (khusus PM). Pengubahan kredensial, OAuth, mapping, jadwal, preferences Webpushr, dan disconnect khusus **`administrator`**.
- **Pola untuk Provider Baru Berikutnya:** Pertimbangkan refactor ke *declarative provider registry* (`TD-24`) bila menambahkan provider ke-4 (lihat [../integrations/PROVIDER_ARCHITECTURE.md](../integrations/PROVIDER_ARCHITECTURE.md)).
- **Tests:** `src/features/integration/integration-center.test.tsx`.

## Where to Start Editing
- **Baca pertama:** `src/features/integration/integration-center.tsx`
- **Klaarin UI:** `src/features/klaarin/*.tsx`
- **Mailjet UI:** `src/features/mailjet/integration-card.tsx`, `sync-progress.tsx`
- **Cache invalidation:** `src/lib/query/cache-invalidation.ts`
- **Dampak perubahan:** `/integration`, `/overview`, `/workload`, `/tools/email-marketing-report`.
