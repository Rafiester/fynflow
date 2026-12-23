# Feature: Push Notification Campaigns (Phase 2 Foundation)

## Phase 11.11 — Pengiriman dari editor draft

Simpan perubahan sebelum **Send Test** atau **Send Now**. Periksa nama, domain, environment, pratinjau, dan audiens di dialog terpisah. Verifikasi kredensial tidak membuktikan kepemilikan domain.

- **Send Test** mengirim teks dan URL ke satu Subscriber ID positif (maksimal 15 digit). Gambar dilewati. Draft manual dapat diuji sebelum review, tanpa mengubah persetujuan. Impor Pending/Rejected tetap diblokir.
- **Send Now** menargetkan **All Subscribers** pada situs terpilih. Gunakan **Review Draft** bila persetujuan belum berlaku. Waktu draft boleh sudah lewat.
- **Schedule** tetap memakai jadwal draft. **Edit Schedule** membuka kembali kolom tanggal. Lihat [aturan pengiriman](../BUSINESS_RULES.md).

Jika hasil tidak pasti, periksa Webpushr sebelum tindakan lanjutan. Jangan mengirim ulang untuk memeriksa status. [Kontrak API](../API_REFERENCE.md) dan [prasyarat staging](../WEBPUSHR_DEPLOYMENT_CHECKLIST.md).

> Terakhir diperbarui: **2026-12-20** · Status: **Implemented — Targeted Validation Passed (Live Supabase & Webpushr Unverified)**
> **Batas Implementasi Saat Ini (Phase 2–5.3):** Pengelolaan draft, Table/Calendar View, **impor spreadsheet `.xlsx`/TSV draft-only (maks 250 worksheet)** + **ZIP image import, WebP processing & deterministic asset matching** + **spreadsheet-style editable review grid** (lihat [PUSH_NOTIFICATION_IMPORT.md](PUSH_NOTIFICATION_IMPORT.md)), aksi **`Match Images`** dan **`Bulk Edit`** untuk draft existing, Campaign History (dengan filter status & `Scheduled By`), upload/konversi WebP 500 px ke multi-provider storage (`Supabase Storage` default hosted / `Local Filesystem` dev — ADR-014), preview gambar & notifikasi, serta **single campaign scheduling** (`POST /v1/notification/send/all`, atomic claim, rate limit terdistribusi, publikasi gambar HTTPS terkendali, konfirmasi wajib, recovery manual `schedule_unknown`) yang dilindungi flag **`WEBPUSHR_DELIVERY_ENABLED=false`**. **Belum tersedia:** Send Now/instant push, bulk scheduling / `Schedule All` (Phase 6), Google Drive auto-download, Cancel/Reschedule API, dan sync delivery status/performa otomatis.

---

## 1. Ringkasan & Navigasi Terpadu

Menu sidebar **`Push Notification`** menuju rute kanonik **`/tools/push-notification`** dengan 3 tab yang tersinkronisasi ke URL (`?tab=`):
1. **`?tab=scheduler` (default) — Campaign Scheduler:** Toolbar periode/pencarian/filter status/toggle Table vs Calendar, ringkasan 5 metrik aktual (`Total`, `Draft`, `Scheduled`, `Sent`, `Failed`), CRUD & bulk delete draft.
2. **`?tab=history` — Campaign History:** Menampilkan campaign non-draft (`scheduled`, `sent`, `failed`, `cancelled`) dari tabel yang sama; empty state **`No campaign history yet.`** (tanpa data dummy).
3. **`?tab=report` — Performance Report:** Merender komponen existing `PushNotificationReportView` dalam mode `embedded` tanpa menduplikasi page header.

Rute lama **`/tools/push-notification-report`** melakukan redirect server ke `/tools/push-notification?tab=report` dengan mempertahankan query parameter seperti `period`.

Navigasi tab menampilkan status koneksi aman dari Webpushr Phase 1 (*website name*, *domain*, badge status, dan tautan **Configure** ke `/integration#webpushr` untuk Administrator) di sisi kanan tab bar desktop (wrap pada layar kecil), tanpa menduplikasi judul/deskripsi global header. Pengguna tetap dapat membuat dan mengelola draft meskipun Webpushr belum terhubung.

---

## 2. Siklus Hidup Campaign & Aturan Draft

- **Status Tersedia (`webpushr_campaigns.status`):** `draft`, `scheduling`, `schedule_unknown`, `scheduled`, `sent`, `failed`, `cancelled`.
- **Pembatasan API:** CRUD draft hanya berlaku untuk `draft`. Transisi ke `scheduling` → `scheduled` / `schedule_unknown` / rollback `draft` hanya lewat `POST /api/workspace/webpushr/campaigns/[campaignId]/schedule` (`WEBPUSHR_DELIVERY_ENABLED=true`, konfirmasi eksplisit, `operationId` idempoten, buffer minimum `10 menit`). Campaign `schedule_unknown` memblokir resubmission otomatis sampai direkonsiliasi manual (*Confirm Scheduled* / *Not Created in Webpushr*).
- **Draft Completeness (Non-Blocking):** `getDraftCompletenessWarnings()` menampilkan catatan jika `notificationTitle`, `notificationMessage`, atau `targetUrl` masih kosong, atau `plannedAt` sudah lampau — **tanpa** memblokir penyimpanan draft. Editor tidak langsung menampilkan warning box field kosong saat membuat draft baru; validasi ditampilkan setelah field disentuh atau saat submit attempt, dan peringatan tanggal lampau ditampilkan kontekstual dekat Planned Date/Time.
- **Default Planned Date (`resolveDefaultPlannedDate`):** Saat membuat draft melalui tombol **New Campaign**, bulan mendatang memakai tanggal 1, bulan berjalan memakai hari ini bila default delivery time belum lewat (atau besok bila sudah lewat). Tanggal yang dipilih eksplisit lewat Calendar View (termasuk tanggal lampau) tetap dipertahankan.
- **Auto-Follow & Copywriting:** Saat membuat draft baru, `Campaign Name` mengikuti `Notification Title` sampai pengguna mengubahnya secara manual. Teks asli dipertahankan apa adanya.
- **Duplicate:** Membuat baris baru dengan UUID baru, suffix ` (Copy)` (maks 120 karakter), status `draft`, dan `providerCampaignId = null`.
- **Optimistic Concurrency:** Menggunakan UUID `revision`; update/delete dengan revisi lama mengembalikan `409 Conflict`. Bulk delete mengembalikan `{ deletedIds, skipped }` per item secara akurat.

---

## 3. Data Model, Timezone & Persistensi

- **Migration:** `supabase/migrations/20261220000200_webpushr_campaigns.sql` (*terpisah dari migrasi Phase 1*).
- **Tabel:** `public.webpushr_campaigns` (`workspace_id = 'default'`, `planned_at timestamptz` UTC, `timezone` IANA default `Asia/Jakarta`, `audience = 'all_subscribers'`, `created_by`/`updated_by` FK `user_profiles`, `revision uuid`, trigger `updated_at`, RLS select-only untuk user aktif). Tidak menyimpan binary gambar/base64.
- **Konversi Timezone (`src/features/webpushr/campaigns/calendar-utils.ts`):** Murni menggunakan `Intl.DateTimeFormat` bawaan (tanpa library eksternal) untuk konversi `localDateTimeToUtcIso`, `utcIsoToLocalParts`, batas bulan `periodBoundsInTimeZone`, dan grid kalender Senin–Minggu (`buildMonthCalendarGrid`).
- **Mode Lokal:** `<dataDirectory()>/webpushr-campaigns/v1/campaigns.json` (terpisah dari storage laporan push & kredensial Webpushr), menggunakan `withFileLock` + `writePrivateJson` (atomik, kompatibel Windows 11).

---

## 4. Arsitektur UI & Komponen

- `src/app/(dashboard)/tools/push-notification/page.tsx` — Entry point kanonik (SSR `initialTab`, `initialPeriod`, `localWebpushr`).
- `src/app/(dashboard)/tools/push-notification-report/page.tsx` — Redirect kompatibilitas mundur.
- `src/features/webpushr/campaigns/push-notification-workspace.tsx` — 3 tab URL-synced dengan status Webpushr compact & tautan Configure di sisi kanan tab bar.
- `src/features/webpushr/campaigns/campaign-scheduler.tsx` — Ringkasan 5 angka, toolbar compact (`h-9` seragam termasuk toggle Table/Calendar), orchestration dialogs & toast.
- `src/features/webpushr/campaigns/campaign-table.tsx` — TanStack Table v8 (checkbox, filtered select-all, sticky header, truncated cells + tooltip, row context menu, bulk delete).
- `src/features/webpushr/campaigns/campaign-calendar.tsx` — Kalender bulanan Senin–Minggu murni React langsung dimulai dari header hari tanpa navigasi bulan ganda (weekend differentiation, today indicator, tinggi sel responsif `96px`/`112px` di `lg:`, `+N more` overflow dialog, klik tanggal kosong → prefill draft). Tanpa drag-and-drop.
- `src/features/webpushr/campaigns/campaign-editor.tsx` — Right-side `<SheetContent>` drawer terbagi menjadi `Campaign Details`, `Campaign Image` (`campaign-image-field.tsx`), dan `Delivery Settings`, dengan upload-on-save (`POST /api/workspace/webpushr/assets`), preservasi gambar saat edit teks, remove eksplisit saat Save, cache anti-duplikat saat retry, counter `/100` & `/255`, validasi touched/submitted, tombol **Preview** (`notification-preview.tsx`), dialog unsaved changes, tanpa tombol Send Now / Schedule Campaign.
- `src/features/webpushr/campaigns/campaign-image-field.tsx` & `campaign-image-preview.tsx` — Dropzone drag-and-drop/browse/paste terisolasi, mendukung aset tersimpan (`Saved with this campaign draft.`) maupun pilihan baru (`Will be saved when you save this draft.`), thumbnail dengan metadata dimensi/ukuran/kompresi, dan modal preview aspek rasio asli.
- `src/features/webpushr/campaigns/notification-preview.tsx` — Simulasi reaktif Desktop & Mobile tanpa memanggil Browser `Notification` API (mendukung gambar baru maupun tersimpan).
- `src/services/webpushr/assets/{errors,validation,filesystem,access,metadata,storage}.ts` — Filesystem storage service (atomic writes, anti-path-traversal/symlink, validasi independen WebP `<= 2 MB` / `<= 500 px` / SHA-256, kuota default `500 MB`, proteksi shared asset & status `draft`/`scheduled`/`failed`, fondasi retensi `30 hari` pasca-delivery terverifikasi, audit orphan & usage).
- `supabase/migrations/20261220000300_webpushr_campaign_assets.sql` — Tabel metadata `webpushr_campaign_assets` + FK nullable `webpushr_campaigns.image_asset_id`. Zero Supabase Storage.
- `src/features/webpushr/images/{image-model,image-validation,image-processing}.ts` — Utilitas murni + native browser canvas pipeline (**WebP**, maks **500 px**, `quality: 0.85`, tanpa upscaling/crop, preservasi transparansi/orientasi, maks **10 MB** / **25 MP**, skip re-encode WebP `<=500px`, batch concurrency terbatas default `2`).
- `src/features/webpushr/campaigns/campaign-history.tsx` — Daftar campaign non-draft dengan empty state ringkas (`Scheduled, sent, failed, and cancelled campaigns will appear here.`).

---

## 5. Role Permissions & Attribution

- **Lihat scheduler, history, report:** `administrator`, `project_manager`, `management_viewer`.
- **Create, Edit, Duplicate, Delete, Bulk Delete draft:** `administrator`, `project_manager` (`403` untuk `management_viewer`).
- **Konfigurasi kredensial Webpushr:** `administrator` saja.
- **Attribution:** Mode hosted memakai `auth.user.id` untuk `created_by`/`updated_by` dan menampilkan `user_profiles.full_name`; mode lokal memakai `"Local Workspace"`.

---

## 6. Safe Extension Points (Phase 3+)

- Menambahkan action `schedule_campaign` / `send_campaign` pada `/api/workspace/webpushr/campaigns` dengan **strict delivery validation** terpisah dari draft validation.
- Menambahkan tabel aset gambar sementara & pipeline konversi WebP 500 px setelah owner menetapkan provider storage.
- Menambahkan endpoint sync status & metrik Webpushr yang mengisi `provider_campaign_id` dan memperbarui `status` (`scheduled` → `sent` / `failed`).

---

## 7. Where to Start Editing

- **Baca pertama:** `src/features/webpushr/campaigns/model.ts` & `src/app/api/workspace/webpushr/campaigns/route.ts`
- **Timezone & Kalender:** `src/features/webpushr/campaigns/calendar-utils.ts`, `campaign-calendar.tsx`
- **Tampilan UI:** `push-notification-workspace.tsx`, `campaign-scheduler.tsx`, `campaign-table.tsx`, `campaign-editor.tsx`, `campaign-history.tsx`
- **Persistence:** `src/services/webpushr/campaigns.ts`, `src/services/webpushr/local-campaigns.ts`
- **Migration:** `supabase/migrations/20261220000200_webpushr_campaigns.sql`
- **Tests:** `src/features/webpushr/campaigns/campaigns.test.ts`, `src/app/api/workspace/webpushr/campaigns/route.test.ts`
- **Direct Image Reassignment (Phase 5.4):** `CampaignReviewGrid` kini memakai shared `ImagePickerDialog` (`src/features/webpushr/matching/image-picker-dialog.tsx`) untuk aksi **Change Image**, **Remove Image**, dan **Preview Image** langsung dari grid (dengan konfirmasi *shared reuse*, Undo/Redo, serta preservasi *manual lock*).
- **Approval Protection & Eligibility (Phase 6.1):** Evaluasi terpusat di [eligibility.ts](../../src/features/webpushr/campaigns/eligibility.ts), fingerprint SHA-256 server-side [content-fingerprint.ts](../../src/services/webpushr/content-fingerprint.ts), badge status approval (`CampaignApprovalBadge`), dialog **`Review Changes`** (`review-changes-dialog.tsx`), action `confirm_review`/`confirm_image`, serta migrasi `20261220000900_webpushr_approval_protection.sql`. Lihat [BUSINESS_RULES.md](../BUSINESS_RULES.md#7-webpushr-approval-protection--scheduling-eligibility-phase-61).
- **Schedule All UI & Batch History (Phase 6.3–6.4):** Tombol **`Schedule All`** / **`Schedule Selected (N)`** di `CampaignScheduler`, `ScheduleAllDialog` (preflight + konfirmasi + offline simulation dengan mode **`Validate Actual Schedule`** dan **`Historical Simulation`**), `BatchProgressDialog` (minimize + refresh recovery + pause/resume/stop/retry + payload preview aman & progress bar berbasis status), dan toggle **`Scheduling Batches`** di `CampaignHistory`. `CampaignTable` kini membedakan 5 status thumbnail (*attached*, *failed to load*, *asset unavailable*, *awaiting confirmation*, *no image assigned*) dengan tooltip serta menyembunyikan secondary `notificationTitle` saat identik dengan `campaignName`. Lihat [WEBPUSHR_BULK_SCHEDULING.md](WEBPUSHR_BULK_SCHEDULING.md).
- **Campaign Monitoring & Delivery Insights UI (Phase 7.2–7.3):** Sub-view `Campaigns` di `/tools/push-notification?tab=history` menampilkan KPI summary strip (Delivery CTR = `SUM(clicked)/SUM(delivered)×100` dengan tooltip cakupan parsial `(x/y)`), header tabel `uppercase` seragam, menu **Columns**, `CampaignMonitoringDrawer` (2 kolom Provider ID & Batch Reference, compact empty state *Scheduled*, bar berwarna & persentase denominator, info tooltip *non-mutually-exclusive*), placeholder khusus gambar *retention-removed* (`image_retention_removed_at`), cached bulk read `GET /api/workspace/webpushr/campaigns/stats`, manual sync, serta fondasi cron harian `GET /api/cron/webpushr-status-sync` (`23:00 WIB` / `16:00 UTC`, `WEBPUSHR_AUTO_SYNC_ENABLED=false`). Lihat [WEBPUSHR_STATUS_SYNC.md](WEBPUSHR_STATUS_SYNC.md).
