# Tinjauan UI FynFlow 13.2

25 Desember 2026 · `main` pada `111a4b4` · Lokal, menunggu tinjauan owner

Pemeriksaan balik Git memastikan patch 19 file sudah terpasang. Hasil validasi setelah patch menjadi baseline. Tidak ada pemasangan ulang, staging, perubahan kontrak server, atau pengiriman kampanye.

## Keputusan dan cakupan

[Untitled UI](https://www.untitledui.com/react) menjadi acuan hierarki, [komponen Ant Design](https://ant.design/components/overview/) dan [prinsip desainnya](https://ant.design/docs/spec/introduce) menjadi acuan kontrol data, serta [Atlassian](https://atlassian.design/) menjadi acuan navigasi dan umpan balik. Implementasi memakai Poppins, Lucide, Radix dan token FynFlow yang sudah tersedia. Lihat [aturan visual](DESIGN_SYSTEM.md#pola-antarmuka-workspace) dan [peta komponen](reference/COMPONENT_MAP.md#tampilan-workspace).

- [x] 13.2.1–3 · Inventaris, baseline, token, kontrol, shell dan navigasi.
- [x] 13.2.4–9 · Penerapan per halaman dan telaah jalur sekunder.
- [x] 13.2.10–12 · Pengukuran responsif, pemeriksaan keyboard, tinjauan visual lokal, validasi dan dokumentasi.

## Bukti lokal

[Galeri 578 PNG](../artifacts/ui-review/phase-13.2/index.html) memuat 51 tampilan atau kondisi. Pilih halaman dan lebar lalu klik gambar untuk melihat ukuran asli. [Inventaris statis](../artifacts/ui-review/phase-13.2/inventory.csv) memetakan 143 file TSX non-tes, termasuk kontrol interaktif, dialog, drawer dan menu. [Pengukuran](../artifacts/ui-review/phase-13.2/verification.csv) mencatat dimensi dan tema setiap gambar. Artefak hanya tersedia di workspace lokal.

| Route | Perubahan dan kondisi yang diperiksa |
|---|---|
| `/overview` | Ringkasan demo, angka KPI, legenda dan filter. Operations dan drawer detail mendapat perubahan kode, masih perlu data hosted untuk tinjauan visual. |
| `/timeline` | Data demo, toolbar membungkus, tanggal lebih jelas, fokus sel dan pemisah kolom. Kolom nama ikut bergulir di ponsel. |
| `/workload` | Baseline berisi delapan anggota, ringkasan kapasitas dan heatmap. Mode Klaarin dan drilldown hosted belum diperiksa visual. |
| `/tools/website-pricing-calculator` | Awal, paket kosong, pemilihan tiga item, kuantitas, custom item, simpan paket dan ringkasan ponsel. Modal tetap di tengah. |
| `/tools/quotation` | Daftar contoh, status, filter, draft baru, preview dan perbandingan revisi terisolasi. ID desktop dan seluler terpisah agar label mengarah ke kontrol aktif. |
| `/tools/push-notification` | Scheduler, History, Performance Report, editor, persetujuan, jadwal, Send Test dan Send Now. Dialog pengiriman memakai target simulasi dan pengiriman nonaktif. |
| `/tools/email-marketing-report` | Kondisi terputus. Metrik, tabel dan progres diperbarui di kode. Sinkronisasi serta hasil live belum diuji. |
| `/integration` | Pemilih ringkas, konfigurasi Mailjet, Webpushr dan Object Storage, tab lokal Klaarin termasuk mapping dan riwayat. Parameter tab hosted tetap menampilkan mode lokal. |
| `/users` | Mode lokal dengan informasi pembatasan serta aksi nonaktif. Daftar administrator, undangan dan perubahan role membutuhkan sesi hosted. |
| `/settings` | General, Projects, Statuses, Capacity, Timeline, Master Pricing, Quotation Templates, Appearance dan Data & Backup. Data katalog contoh, tanpa impor atau pemulihan. |
| `/login` | Kartu autentikasi, fokus dan preferensi email. Pembacaan preferensi saat hidrasi diperbaiki, diuji dengan dan tanpa email tersimpan. |
| `/forgot-password` | Form permintaan dan tautan kembali. Tidak mengirim email. |
| `/reset-password` | Kolom sandi, konfirmasi dan hierarki tindakan. Tidak mengganti sandi. |
| `/design-system` | Showcase development dengan pemilih temanya sendiri. |
| `/`, `/reports` | Redirect ke `/overview` terverifikasi. |
| `/tools/email-campaign-report` | Redirect ke Mailjet terverifikasi. |
| `/tools/push-notification-report` | Redirect ke Webpushr dengan `?tab=report` terverifikasi. |

## Metode dan batas verifikasi

Chromium lokal diuji pada 360×800, 390×844, 768×1024, 1280×720, 1366×768, 1440×900 dan 1920×1080 dalam terang dan gelap. Pemeriksaan dimensi mencakup semua gambar. Inspeksi visual dilakukan pada sampel tiap kelompok. Sebagian modal tambahan hanya direkam pada ukuran perwakilan. Setelah perbaikan, tidak terukur overflow horizontal pada dokumen dan area utama atau dialog yang diperiksa. Tabel lebar, grid dan tab tertentu tetap memiliki scroll internal.

Browser menggunakan dataset demo, respons katalog dan quotation sintetis. Perbandingan revisi dan dialog kampanye memakai komponen aktual yang dirender terisolasi di atas aplikasi lokal. Ini memeriksa tata letak, tanpa menguji seluruh rantai aksi. Fixture awal Master Pricing kekurangan ID dan jumlah per bagian. Fixture dilengkapi dan tampilan direkam ulang tanpa error. Tidak ada error konsol atau mismatch hidrasi baru pada pengujian akhir yang diperiksa.

Tab tetap di dalam Add Items selama 15 penekanan per tema. Escape mengembalikan fokus ke pembuka navigasi seluler. Preferensi sistem mengikuti gelap → terang → gelap setelah reload. Pemeriksaan nama tombol bersifat heuristik. Belum ada audit pembaca layar, kontras menyeluruh, perangkat fisik atau sertifikasi WCAG.

Inventaris statis meliputi aksi akun, loading, validasi, dialog impor, pencocokan gambar, bulk scheduling, antrean, pemulihan error, arsip, duplikasi dan konfirmasi destruktif. Tidak semua kombinasi status, menu dan dialog dijalankan. Tidak ada halaman error atau not-found khusus di source. Alur hosted, sesi autentikasi, perubahan data tersimpan, serta unduhan akhir dari browser masih memerlukan verifikasi terpisah.

## Validasi

| Pemeriksaan | Hasil akhir dibanding baseline |
|---|---|
| TypeScript, build, Git whitespace | Lulus. Build menghasilkan 53/53 halaman statis. |
| ESLint | Tetap satu error `react-hooks/set-state-in-effect` di [schedule-all-dialog.tsx](../src/features/webpushr/batches/schedule-all-dialog.tsx#L223) dan enam peringatan variabel tidak dipakai. |
| Vitest | Tetap 526/528. Dua tes [Mailjet](../src/services/mailjet/phase5.test.ts) gagal pada pemeriksaan izin direktori Windows. Tes kalkulasi, paket, quotation, ekspor dan jalur penjadwalan terkait lulus. |
| Harga | Tiga item menghasilkan Rp17.500.000. Perubahan jumlah satu item dari satu menjadi dua mengubah harga Rp7.000.000 menjadi Rp14.000.000. |

Tidak ada dependency baru atau perubahan API, database, pengiriman, rumus, file generator ekspor, konfigurasi produksi maupun otorisasi. Tidak ada rilis.
