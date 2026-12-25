# Component Map — FynFlow

**Webpushr** — [WebsiteConnectionModal](../../src/features/webpushr/website-connection-modal.tsx) mengatur identitas situs. [ScheduleConfirmationDialog](../../src/features/webpushr/campaigns/schedule-confirmation-dialog.tsx) digunakan [CampaignEditor](../../src/features/webpushr/campaigns/campaign-editor.tsx) dengan mode schedule, now, test dan konfirmasi baru per operasi.

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Inventaris komponen reusable UI, layout, shared, dan domain beserta keterbatasannya.

---

## 1. UI Primitives (`src/components/ui/`)

| Component(s) | Path | Key Props / Variants | Notes / Limitations |
|---|---|---|---|
| `Button` | `src/components/ui/button.tsx` | `variant`: `default`, `secondary`, `outline`, `ghost`, `destructive`, `destructive-outline`; `size`: `xs`, `sm`, `md`, `icon`, `icon-sm`; `loading` | Default `type="button"`; spinner + `aria-busy` saat `loading` |
| `Badge` | `src/components/ui/badge.tsx` | `default`, `secondary`, `success`, `warning`, `error`, `info`, `neutral`, `discovery`, `teal` | 7 palet semantik + default/secondary |
| `Avatar` | `src/components/ui/avatar.tsx` | `<span>` `size-8` rounded-full | `aria-hidden="true"` |
| `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` | `src/components/ui/card.tsx` | `rounded-panel border bg-card` | Flat (tanpa shadow) |
| `Input`, `Textarea`, `NativeSelect`, `SearchInput` | `src/components/ui/input.tsx` | Shared `fieldClassName`, `aria-invalid` danger border | `SearchInput` tidak forward `ref`; `className` menuju `<Input>` dalam |
| `Select`, `SelectTrigger`, `SelectContent`, `SelectItem` | `src/components/ui/select.tsx` | `density`: `standard` \| `compact`; `data-lenis-prevent` | Radix Select |
| `Switch`, `Tooltip*`, `DropdownMenu*`, `Popover*`, `IconButton` | `src/components/ui/controls.tsx` | `IconButton` membungkus `Button(icon-sm)` + required `label` + Tooltip | Radix primitives |
| `Dialog*`, `SheetContent` | `src/components/ui/dialog.tsx` | `DialogContent` punya close button built-in; `SheetContent` (`max-w-[560px]`) tidak | Caller wajib sediakan close button pada `SheetContent` |
| `SectionMessage`, `Skeleton`, `Toast` | `src/components/ui/feedback.tsx` | `SectionMessage` tones `info/success/warning/danger` | `Skeleton` tidak memiliki pulse animation default; `Toast` fixed bottom-right |
| `DataTable`, `TableViewport`, `SortableTableHeader` | `src/components/ui/table.tsx` | `caption` (`sr-only`), `aria-sort` | `TableViewport` focusable dengan `data-lenis-prevent-horizontal` |
| `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | `src/components/ui/tabs.tsx` | Radix Tabs | Indikator aktif bottom border (`border-link`) |

---

## 2. Layout, Auth & Shared Components

| Component(s) | Path | Dipakai Oleh | Status / Catatan |
|---|---|---|---|
| `AppShell` | `src/components/layout/app-shell.tsx` | `(dashboard)/layout.tsx` | Sidebar 3 grup, mobile drawer, topbar, dropdown akun, Change Password modal |
| `SmoothScrollProvider` | `src/components/layout/smooth-scroll-provider.tsx` | `AppShell` | Lenis container-scoped (`root={false}`), respect `prefers-reduced-motion` |
| `WorkspaceLoading` | `src/components/layout/workspace-loading.tsx` | `(dashboard)/layout.tsx` | Full-screen loader 4 tahap |
| `AuthShell`, `AuthHeading`, `PasswordVisibility` | `src/components/auth/` | `/login`, `/forgot-password`, `/reset-password` | Accessible show/hide toggle |
| `BrandLogo`, `BrandLogoMark` | `src/components/shared/brand-logo.tsx` | `AppShell`, `AuthShell`, `WorkspaceLoading` | `size: sm/md/lg`, `compact`, `subtitle` |
| `ReportPageHeader`, `ReportSectionHeader`, `ReportMetricCard`, `ReportMonthPicker`, `ReportEmptyState` | `src/components/shared/reporting-tools.tsx` | Push Report, Email Report | **Reusable untuk fitur laporan masa depan (Webpushr)** |
| `ProjectStatusBadge`, `DataSourceBadge`, `IntegrationModeBadge`, `TaskStatusBadge`, `WorkloadStatusBadge` | `src/components/shared/status-badges.tsx` | Dashboard, Timeline, Workload, Integration | Selalu pasangkan warna + label teks |
| `LottieAnimation` | `src/components/shared/lottie-animation.tsx` | — | **Orphaned** (tidak diimpor di mana pun) |
| `WelcomeIllustrationSvg` | `src/components/dashboard/dashboard-animations.tsx` | — | **Orphaned** (tidak diimpor di mana pun) |

---

## 3. Domain Feature Components

- **Dashboard:** `overview-view.tsx`, `management-overview-dashboard.tsx`, `baseline-overview-view.tsx`, `project-detail-drawer.tsx`
- **Master Timeline:** `master-timeline-view.tsx` (2.754 baris, **tidak tervirtualisasi**), `compact-cell-popover.tsx`, `rich-text-comment-dialog.tsx`, `rich-text-editor.tsx`, `activity-notes-dialog.tsx`, `activity-deletion-dialog.tsx`, `excel-import-dialog.tsx`, `timeline-dialogs.tsx`
- **Team Workload:** `workload-view.tsx`, `klaarin-workload-dashboard.tsx`, `manual-workload-baseline-view.tsx`, `member-drilldown-drawer.tsx`
- **Integration & Klaarin:** `integration-center.tsx`, `klaarin-overview-tab.tsx`, `connection-card.tsx`, `project-directory-card.tsx`, `task-card.tsx`, `team-workload-card.tsx`, `scheduled-sync-card.tsx`, `integration-view.tsx` *(mock-only; export `IntegrationView` unused)*
- **Mailjet & Email Report:** `campaign-report-view.tsx`, `creative-preview.tsx`, `campaign-export-dialog.tsx`, `integration-card.tsx`, `sync-progress.tsx`
- **Push Notification Report:** `report-view.tsx`, `report-grid.tsx`, `paste-dialog.tsx`, `performance-highlights.tsx`, `ranking-panel.tsx`
- **Users & Settings:** `user-management-view.tsx`, `settings-view.tsx`, `settings-row.tsx`, `project-alias-editor.tsx` *(export `ProjectAliasEditor` unused; hanya `EditProjectDialog` aktif)*

## Tampilan workspace

[AppShell](../../src/components/layout/app-shell.tsx) mengatur warna area kerja dan posisi aktif navigasi. [DataTable](../../src/components/ui/table.tsx), [SelectedItemsTable](../../src/features/pricing/components/selected-items-table.tsx) dan [Quotation Management](../../src/features/quotation/quotation-management.tsx) berbagi aturan `ff-table`. Lihat [pedoman visual](../DESIGN_SYSTEM.md#pola-antarmuka-workspace).

[Kontrol](../../src/components/ui/controls.tsx) mengatur batas menu dan popover. [Dialog dan drawer](../../src/components/ui/dialog.tsx) mengatur ruang judul, isi dan aksi. [Settings](../../src/components/settings/settings-view.tsx) memakai `TableViewport` untuk proyek, status dan hari libur. [Quotation builder](../../src/features/quotation/quotation-builder.tsx) memakai ID terpisah untuk label pada editor desktop dan seluler. [Inventaris dan bukti visual](../UI_REVIEW_PHASE_13_2.md).
