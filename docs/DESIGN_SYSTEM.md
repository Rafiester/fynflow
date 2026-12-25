# Design System — FynFlow

**Dialog Webpushr** — [Add Website dan konfirmasi pengiriman](reference/COMPONENT_MAP.md) memakai header/footer tetap, body bergulir mandiri, batas 90dvh dan grid responsif. Gunakan NativeSelect selebar kolom dengan min-width nol untuk label zona waktu panjang.

> Terakhir diverifikasi: **2026-12-21** · Sumber kebenaran: `src/app/design-tokens.css`, `src/app/globals.css`, & `src/app/layout.tsx` · Showcase dev-only: `/design-system`

---

## 1. Identitas Visual & Konfigurasi

- **Konfigurasi:** `components.json` (`style: "new-york"`, `baseColor: "zinc"`, `rsc: true`, `iconLibrary: "lucide"`).
- **Gaya:** Padat, bersih, border 1px tegas, flat (tanpa shadow dekoratif, tanpa glassmorphism/gradien).
- **Tipografi:** **`Poppins`** (`--font-poppins`, self-hosted via `next/font/google` dengan `display: "swap"`, weight **`300` Light**, **`400` Regular**, **`500` Medium**, **`600` SemiBold**) sebagai primary font, dan `GeistMono` (`--font-geist-mono`) untuk technical values (endpoint, env var, kode, credential fields).
  - **Skala & Line-Height:** `title-large 26/36`, `title 22/31.2`, `section 19/27.2`, `subsection 15/23.2`, `body 14/22`, `table 13/21`, `support 12/18`.
  - **Hierarki Weight (`--weight-light 300`, `--weight-regular 400`, `--weight-medium 500`, `--weight-semibold 600`):** Shell title, CardTitle, DialogTitle dan KPI utama memakai 600. Header tabel, badge, tombol dan navigasi aktif memakai 500. Teks isi dan deskripsi card/dialog memakai 400. Hindari Bold `700+` secara default.
  - *Catatan `TD-30`:* Kelas `.tabular-nums-mono` (`globals.css`) saat ini merujuk `var(--font-sans)` alih-alih `var(--font-mono)`.

---

## 2. Token Warna Utama (Light & Dark Charcoal)

| Token | Light | Dark | Penggunaan |
|---|---|---|---|
| `--brand` | `#ef4444` | `#ef4444` | Identitas brand FynFlow |
| Primary Action | `#dc2626` (hover `#b91c1c`) | `#dc2626` (hover `#b91c1c`) | Tombol utama (`fg #ffffff`) |
| Destructive | `#991b1b` (hover `#b91c1c`) | `#991b1b` | Aksi permanen |
| `--background` | `#ffffff` | `#18181b` | Latar aplikasi |
| `--surface` | `#fafafa` | `#202024` | Permukaan panel/header |
| `--surface-raised` / overlay | `#ffffff` | `#27272a` | Dialog/popover/dropdown |
| `--muted` / `--secondary` | `#f4f4f5` | — | Latar sekunder |
| `--border` | `#e4e4e7` | `#3f3f46` | Border 1px |
| `--input` | `#71717a` | `#71717a` | Border kontrol form |
| `--foreground` | `#18181b` | `#fafafa` | Teks utama |
| `--text-secondary` | `#52525b` | `#d4d4d8` | Teks sekunder |
| `--muted-foreground` | **`#65656f`** (`--palette-n-450`) | `#a1a1aa` | Teks pendukung *(dikoreksi dari `#71717A` di doc lama)* |
| `--link` / `--ring` | `#1d4ed8` / `#2563eb` | `#93c5fd` / `#93c5fd` | Link & focus ring |
| `--scrim` | `rgb(9 9 11 / 44%)` | `rgb(9 9 11 / 70%)` | Backdrop modal |

### 7 Palet Semantik Status *(dikoreksi dari 6 di doc lama)*
Setiap palet di `src/app/design-tokens.css` mendefinisikan token `foreground`, `surface`, `border`, `icon`, dan `hover` untuk mode **Light** maupun **Dark**:
1. `success` · 2. `warning` · 3. `danger` · 4. `info` · 5. `neutral` · 6. `discovery` · 7. **`teal`**

---

## 3. Spacing, Radius, Layout & Motion

- **Spacing Scale:** `0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80` px (dalam `rem`).
- **Responsive `--page-gutter`:** `16px` (`<48rem`) → `24px` (`>=48rem`) → `32px` (`>=80rem`).
- **Border Radius:** `--corner-compact 4px`, `--corner-control 8px`, `--corner-panel 12px`, `--corner-dropdown 8px`, `--corner-dialog 12px`.
- **Dimensi Layout:** `--control-compact 34px`, `--control-standard 38px`, `--control-large 44px`, `--control-px 12px`, `--target-min 24px`, `--row-standard 40px`, `--shell-header 64px`, `--sidebar-width 248px`, `--sidebar-collapsed 60px`.
- **Motion:** `control 125ms`, `popover 150ms`, `dialog 180ms`, `layout 200ms`, `--ease-standard: cubic-bezier(0.22, 1, 0.36, 1)`. `prefers-reduced-motion: reduce` menonaktifkan animasi secara global.

### Token & Primitif Form Global (`src/app/design-tokens.css` & `src/components/ui/`)
- **Token Semantik Form (Light & Dark):** `--input-bg`, `--input-border`, `--input-border-hover`, `--input-border-focus`, `--input-focus-ring`, `--input-disabled-{bg,border,text}`, `--input-readonly-{bg,border}`, `--input-placeholder`, `--label-text`, `--helper-text`, `--input-error-{border,bg,ring}`, `--input-success-{border,icon}`, `--dropdown-{bg,border,shadow,hover,selected,selected-text}`, `--checkbox-{border,hover-border,accent}`, `--switch-{track,thumb}-bg`.
- **Focus & Autofill Hygiene (`src/app/globals.css`):** Satu focus border + outer ring `3px` (`--input-focus-ring` / `--input-error-ring`) tanpa double outline browser; `-webkit-autofill` selaras tema Light/Dark; spinner bawaan `input[type="number"]` disembunyikan.
- **Shared Primitives:**
  - `src/components/ui/input.tsx`: `fieldClassName`, `Input` (sizes `compact`/`default`/`large`, leading/trailing icon, prefix/suffix, success state), `PasswordInput`, `NumericInput`, `SearchInput` (clear button, Escape clear, loading spinner), `Textarea` (opsional `showCount`), `NativeSelect` (styled `appearance-none` + chevron), `FormField`, `FormSection`.
  - `src/components/ui/select.tsx`: Radix `Select` (`SelectLabel`, `SelectSeparator`, icon & description per item) + searchable `Combobox` (keyboard navigation Arrow/Enter/Escape, grouping, `aria-controls`).
  - `src/components/ui/controls.tsx`: Radix `Checkbox` (checked + indeterminate), `RadioGroup`/`RadioGroupItem`, `Switch`, `DropdownMenu`, dan `Popover` berbasis token `--dropdown-*`.
- **Reference Implementation:** `ObjectStorageWorkspace` (`Add Storage Connection` dialog — `Connection Details`, `Access Credentials`, `Connection Verification` dengan 5 status stage: *Not tested*, *Testing…*, *Verified*, *Failed*, *Not verified* dan expandable diagnostic details).

---

## 4. Aksesibilitas & Inkonsistensi Visual Tercatat

- **Wajib:** Jangan mengandalkan warna saja (pasangkan dengan label teks/ikon seperti `M`, `+`, `P`, `H`, dan lock icon); berikan `aria-label` pada icon buttons, `focus-visible` ring, dukungan keyboard, serta dialog konfirmasi untuk aksi destruktif.
- **Inventaris Komponen Reusable:** [reference/COMPONENT_MAP.md](reference/COMPONENT_MAP.md).
- **TD-30** — Ukuran khusus pada sejumlah grid dan pratinjau ekspor tetap terpisah. Lihat [catatan teknis](TECHNICAL_DEBT.md).

## Pola antarmuka workspace

- Gunakan `text-title` untuk judul layar lebar, `text-section` untuk bagian utama, `text-subsection` untuk panel, `text-table` untuk data, `text-support` untuk penjelasan, dan `text-kpi` 26/32 px untuk angka utama. Angka yang dibandingkan memakai `tabular-nums`.
- `ff-toolbar` mengatur jarak 12 px dan membungkus kelompok kontrol. Sisakan ruang untuk fokus. Gunakan `TableViewport` pada tabel lebar. Panel samping kalkulator muncul mulai lebar kontainer 780 px. Pada layar di bawah 768 px, kolom kiri Timeline ikut bergulir agar sel tanggal bisa dijangkau.
- Pertahankan pengaturan kepadatan pengguna. Menu dan popover mengikuti ruang tersedia dari Radix, dan animasi skeleton mengikuti preferensi gerakan. Lihat [verifikasi Phase 13.2](UI_REVIEW_PHASE_13_2.md).

- **Untitled UI** menginspirasi hierarki judul dan jarak antarbagian. Gunakan `bg-workspace` pada area kerja dan `bg-card shadow-panel` pada panel utama. Kelompokkan KPI dengan garis pemisah. Sisakan warna latar status untuk risiko yang memerlukan tindakan.
- **Ant Design** menjadi acuan tabel. Gunakan `ff-table` pada tabel data biasa. Pisahkan gaya header, fokus baris, pilihan dan urutan aktif. Pertahankan tata letak khusus grid timeline. Dalam kalkulator, tampilkan tabel saat area item mencapai 740 px. Di bawahnya pakai daftar yang sudah ada.
- **Atlassian** menjadi acuan navigasi dan umpan balik. Pertahankan penanda halaman aktif, label status dan pesan kontekstual. Pastikan fokus keyboard terlihat saat berpindah dari toolbar ke tabel.
- Ketiga referensi digunakan sebagai pedoman visual. Implementasi memakai komponen lokal dan token tema yang sama di Light, Dark dan System. [Peta komponen](reference/COMPONENT_MAP.md)
