# Dokumentasi Integrasi Klaarin — FynFlow

> **Catatan Rekonsiliasi Audit Phase 0 (2026-12-20):** Dokumen ini merupakan dokumen transisi historis (mencampur spesifikasi Mock Mode dan fase awal). **Sumber kebenaran terbaru** untuk implementasi live Klaarin MCP (`main` @ `f4605e5`, termasuk refresh token OAuth 2.1 + PKCE, daftar tool aktual, dan 2 temuan P0) tersedia di **[integrations/KLAARIN.md](integrations/KLAARIN.md)**.

Dokumen ini menjelaskan arsitektur, alur konfigurasi, mode koneksi, aturan pemetaan aktivitas, antrean Unmapped Tasks, jadwal sinkronisasi, serta status **Mock Mode vs Produksi** untuk integrasi **Klaarin** di **FynFlow**.

## Daftar Isi

- [1. Prinsip Integrasi & Status Implementasi](#1-prinsip-integrasi--status-implementasi)
- [2. Mode Koneksi Proyek](#2-mode-koneksi-proyek)
- [3. Mengelola Pemetaan Proyek (Tab Projects)](#3-mengelola-pemetaan-proyek-tab-projects)
- [4. Aturan Pemetaan Aktivitas (Tab Mapping Rules)](#4-aturan-pemetaan-aktivitas-tab-mapping-rules)
- [5. Antrean Unmapped Tasks (Tab Unmapped Tasks)](#5-antrean-unmapped-tasks-tab-unmapped-tasks)
- [6. Sinkronisasi, Jadwal 09:00 WIB & Riwayat](#6-sinkronisasi-jadwal-0900-wib--riwayat)
- [7. Dampak ke Master Timeline, Workload & Manual Override](#7-dampak-ke-master-timeline-workload--manual-override)
- [8. Batasan & Safeguards](#8-batasan--safeguards)
- [9. Sinkronisasi Task Produksi](#9-sinkronisasi-task-produksi)
- [10. Phase 4A: Direktori Tim, Log Waktu, Workload Asli & Hari Libur Klaarin](#10-phase-4a-direktori-tim-log-waktu-workload-asli--hari-libur-klaarin)
- [11. Phase 4B: Dashboard Team Workload, Kapasitas & Target Bulanan](#11-phase-4b-dashboard-team-workload-kapasitas--target-bulanan)
- [12. Phase 5: Sinkronisasi Otomatis Harian & Pemantauan Job](#12-phase-5-sinkronisasi-otomatis-harian--pemantauan-job)
- [13. Phase 6A: Project Health & Dashboard Manajemen](#13-phase-6a-project-health--dashboard-manajemen)
- [14. Phase 2B (Selesai): Direktori Proyek Klaarin & Pemetaan Terpadu](#14-phase-2b-selesai-direktori-proyek-klaarin--pemetaan-terpadu)

---

## 1. Prinsip Integrasi & Status Implementasi

Phase 2A menyediakan koneksi MCP baca-saja pada workspace Supabase. Administrator memverifikasi akun dan workspace, lalu dapat membuka pratinjau daftar proyek. Mock Mode tetap tersedia untuk pengembangan lokal tanpa Supabase. Koneksi live yang gagal menampilkan kegagalan di Integration Center.

### Koneksi MCP dan otorisasi

- Endpoint resmi `https://api.klaarin.com/mcp` memakai Streamable HTTP stateless dengan respons JSON dan protokol `2025-11-25`. FynFlow membuka klien SDK TypeScript per permintaan di runtime Node.js Vercel dan menutup transport setelah selesai. URL tetap berasal dari dokumentasi Klaarin. [Protokol Klaarin](https://developer.klaarin.com/protocol)
- Klaarin mendukung klien eksternal melalui OAuth 2.1, registrasi dinamis klien publik, dan PKCE S256. FynFlow memverifikasi metadata discovery, meminta `profile:read`, `projects:read`, dan mulai Phase 3 `tasks:read`, lalu memeriksa workspace yang dipilih ketika pengguna memberi persetujuan. Grant ChatGPT terpisah. [Autentikasi Klaarin](https://developer.klaarin.com/authentication)
- Saat memverifikasi koneksi atau membuka daftar proyek, server memakai `get_connection_context` dan `list_projects` setelah keduanya ditemukan lewat `tools/list`. **Test Connection** memeriksa izin proyek dengan satu item. **Preview Projects** mengambil semua halaman yang diizinkan dalam batas pratinjau, memeriksa ID workspace pada setiap halaman dan menolak cursor berulang. [Referensi tool](https://developer.klaarin.com/tools)
- FynFlow membaca `expires_in` dari Klaarin. Masa berlaku akses biasanya 3.600 detik. Phase 2A memakai grant `authorization_code`, sehingga Administrator melakukan **Reconnect to Klaarin** setelah kedaluwarsa. Klaarin menawarkan refresh token berotasi bagi klien yang mendaftarkan grant tambahan. Pengelolaan refresh lintas invokasi memerlukan penyimpanan atomik dan perlindungan terhadap pemakaian ulang token. [Siklus token Klaarin](https://developer.klaarin.com/authentication)

### Pengaturan Vercel dan persetujuan

1. Terapkan migrasi `20261210103410_klaarin_mcp_connection.sql` pada proyek Supabase yang dituju setelah persetujuan deployment. Tabel koneksi memakai RLS dan akses server melalui `service_role`. Token terenkripsi tidak masuk ke dataset pelaporan atau backup biasa.
2. Di **Vercel → Settings → Environment Variables**, atur `KLAARIN_MCP_WORKSPACE_ID` dengan ID workspace Klaarin yang memang disetujui dan `KLAARIN_MCP_ENCRYPTION_KEY` dengan kunci Base64 32 byte yang dibuat melalui `openssl rand -base64 32`. Simpan kunci sebagai rahasia server. Pertahankan nilai yang sama antar-deployment pada lingkungan yang sama. Pastikan konfigurasi Supabase server dan `NEXT_PUBLIC_APP_URL` sudah sesuai. Pisahkan lingkungan staging dari produksi.
3. Deploy kode, masuk ke FynFlow sebagai Administrator, lalu buka **Integration Center → Klaarin → Connect to Klaarin**. Pada halaman Klaarin, pilih workspace yang sesuai dan setujui scope baca. Klaarin mengembalikan pengguna ke `/api/workspace/klaarin/callback` di origin FynFlow yang didaftarkan oleh server. FynFlow menyimpan grant setelah pemeriksaan identitas dan akses proyek berhasil.
4. Klik **Test Connection** untuk melihat akun, workspace, waktu respons dan hasil terakhir. Klik **Preview Projects** untuk meninjau ID, nama, status dan tanggal proyek. Preview tidak menyimpan pemetaan.

### Troubleshooting dan Phase 2B

- Untuk **Authentication Failed**, lakukan reconnect. Untuk **Insufficient Permissions**, periksa scope yang disetujui, akses API paket workspace, dan cakupan akun. Jika workspace salah, bandingkan ID workspace yang disetujui dengan konfigurasi server. [Troubleshooting Klaarin](https://developer.klaarin.com/mcp-troubleshooting)
- Klaarin mendokumentasikan biaya dua poin per panggilan tool, kuota per jam yang dibagi per workspace, serta batas 240 permintaan per menit per grant dan 1.500 global. Periksa alokasi poin apabila koneksi dan discovery berhasil tetapi pembacaan gagal. [Kuota Klaarin](https://developer.klaarin.com/mcp-quota)
- Phase 2B sudah diimplementasikan lengkap pada kode lokal (lihat [Bagian 14](#14-phase-2b-selesai-direktori-proyek-klaarin--pemetaan-terpadu)) dan membutuhkan penerapan migrasi `20261210163652_klaarin_project_directory.sql` sebelum digunakan di `FynFlow-Live`. Jadwal otomatis harian tetap `09:00 WIB` (`0 2 * * *` UTC).

Bagian 2–8 mendokumentasikan alur Mock Mode dan rancangan pemetaan aktivitas. Prosedur sinkronisasi task pada workspace Supabase tersedia di bagian 9.

---

## 2. Mode Koneksi Proyek

Setiap proyek aktif di FynFlow beroperasi dalam salah satu dari tiga mode berikut:

| Mode Koneksi | Penjelasan |
|---|---|
| **Hybrid** | Proyek menggabungkan data historis baseline Excel/manual dengan data sinkronisasi Klaarin (mulai dari *Sync Start Date* yang dikonfigurasi). |
| **Klaarin Sync** | Proyek terhubung ke `klaarinProjectId` dan mengambil data aktivitas langsung dari sinkronisasi Klaarin. |
| **Standalone** | Proyek tidak memiliki `klaarinProjectId`; seluruh pelaporan dikelola melalui impor Excel baseline atau entri manual di FynFlow. |

---

## 3. Mengelola Pemetaan Proyek (Tab Projects)

Buka **System → Integration**, pilih kartu **Klaarin**, lalu buka tab **Projects**:

1. **Mencari & Memfilter:** Gunakan kotak pencarian (*Search projects…*) dan filter *Connection Mode* (*All modes*, *Hybrid*, *Klaarin Sync*, *Standalone*).
2. **Menambah Pemetaan Baru:** Klik **Add Project Mapping** (khusus Administrator):
   - Pilih **Existing Project** atau **Create New Project**.
   - Masukkan **Klaarin Project ID** (bilangan bulat positif), atau kosongkan untuk mode Standalone.
   - Klik **Test** untuk menjalankan pengecekan struktural (mock test).
   - Atur **Display Name in Klaarin** (opsional), **Sync Start Date**, **Default Activity Row**, dan toggle **Daily Automatic Synchronization**.
   - Klik **Save Mapping**.
3. **Aksi Per Proyek (Menu `⋯`):**
   - **Sync project now:** Memicu sinkronisasi satu proyek spesifik (tersedia untuk proyek terhubung, tanpa mengubah jadwal harian).
   - **Edit mapping / Connect to Klaarin:** Membuka dialog konfigurasi lengkap (termasuk *Sync Start Date* dan *Default Activity Row*).
   - **Disconnect:** Memutus proyek dari Klaarin (memerlukan konfirmasi). Seluruh entri timeline, baseline Excel, dan manual override **tetap dipertahankan** dalam mode Standalone.
4. **Toggle Auto Sync:** Gunakan sakelar pada kolom **Auto Sync** untuk mengikutsertakan atau mengecualikan proyek dari jadwal harian 09:00 WIB.

---

## 4. Aturan Pemetaan Aktivitas (Tab Mapping Rules)

FynFlow memetakan task Klaarin ke baris aktivitas Master Timeline secara **deterministik** (tanpa AI/fuzzy matching) berdasarkan 4 jenis aturan:

- **Tag** (`tag`) — mencocokkan label/tag task Klaarin.
- **Category** (`category`) — mencocokkan kategori task.
- **Timeline ID** (`timeline_id`) — mencocokkan ID timeline sumber.
- **Manual** (`manual`) — aturan pemetaan manual eksplisit.

Untuk menambah aturan baru, klik **Add Rule** (khusus Administrator), pilih **Project**, **Rule Type**, isi **Match Value**, pilih **Target Timeline Row**, atur status **Rule Enabled**, lalu simpan. Setiap aturan dapat diaktifkan/dinonaktifkan kapan saja menggunakan toggle **Enabled**.

---

## 5. Antrean Unmapped Tasks (Tab Unmapped Tasks)

Task yang tersinkronisasi dari Klaarin tanpa aturan pemetaan yang cocok **tidak pernah** otomatis dimasukkan ke *Additional Request* atau diklasifikasikan oleh AI. Task tersebut masuk ke antrean **Unmapped Tasks** (jumlah pending tampil langsung pada label tab).

Cara memetakan:
1. Buka tab **Unmapped Tasks**.
2. Tinjau `klaarinTaskId`, nama proyek, status task, judul, serta metadata kategori/tag.
3. Pilih baris target pada dropdown **Assign timeline row…** untuk langsung memindahkan task tersebut ke baris Master Timeline terkait.

---

## 6. Sinkronisasi, Jadwal 09:00 WIB & Riwayat

- **Jadwal Harian Target (Tab Settings):**
  - Waktu: **09:00 WIB** (`Asia/Jakarta`, UTC+7) setiap hari **termasuk akhir pekan**.
  - Ekspresi Cron UTC (Phase 02+ Supabase Cron): `0 2 * * *` (job `klaarin-daily-sync`).
  - Toggle **Daily Automatic Synchronization** dan opsi **Unmapped Task Handling** (*Queue in Unmapped Tasks* atau *Assign to project default row*) dapat diatur di tab **Settings** (khusus Administrator).
- **Sinkronisasi Manual:** Klik **Sync Now (Mock)** pada header workspace Klaarin (untuk semua proyek terhubung) atau **Sync project now** pada menu baris proyek. Saat aktif, progress bar inline muncul dan otomatis menghilang begitu sinkronisasi selesai disertai notifikasi toast.
- **Riwayat Sinkronisasi (Tab Sync History):** Menampilkan cakupan proyek, pemicu (*Scheduled* / *Manual*), hasil (*Succeeded* / *Failed*), ringkasan perubahan (*new*, *updated*, *unchanged*, *overrides kept*), dan timestamp WIB. Klik baris untuk memperluas detail pesan atau error.

---

## 7. Dampak ke Master Timeline, Workload & Manual Override

- **Master Timeline:** Task multi-minggu muncul pada setiap bucket mingguan (`W1`–`W4`) yang tumpang tindih, namun tetap dihitung sekali dalam total tiket unik Klaarin. Judul komentar timeline selalu ditampilkan *verbatim* sesuai judul sumber.
- **Team Workload:** Jam estimasi (*Estimated Hours*) untuk task multi-minggu didistribusikan proporsional berdasarkan hari kerja aktual, sementara jam aktual (*Actual Hours*) dicatat ketat pada tanggal log. Estimasi dan aktual **tidak pernah dijumlahkan** untuk task yang sama.
- **Perlindungan Manual Override:** Angka yang di-override secara manual disimpan terpisah pada `manual_overrides` per `cellKey`. Sinkronisasi Klaarin **tidak pernah** menimpa override aktif, dan override **tidak pernah** membuat task palsu maupun mengubah perhitungan Team Workload.

---

## 8. Batasan & Safeguards

- Jika sinkronisasi gagal, snapshot terakhir yang berhasil tetap dipertahankan tanpa kehilangan data.
- Duplikasi antara catatan Excel/manual dan task Klaarin dicegah melalui tautan eksplisit `linkedKlaarinTaskId` oleh pengguna.
- Aktivitas Master Timeline yang terikat dengan `klaarin_tasks`, `time_entries`, `manual_overrides`, atau entri `manual` dilindungi dari penghapusan massal (server menolak dengan HTTP `409` beserta rincian pemblokir).

---

## 9. Sinkronisasi Task Produksi

### Persiapan dan prosedur manual

1. Setelah persetujuan deployment, terapkan migrasi `20261210111915_klaarin_task_directory.sql` pada proyek Supabase yang sudah memiliki migrasi koneksi Phase 2A. Deploy versi aplikasi yang memuat Phase 3.
2. Pertahankan `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, dan kunci server `SUPABASE_SECRET_KEY` pada environment Vercel yang dituju. Atur `KLAARIN_MCP_WORKSPACE_ID` ke ID workspace yang disetujui dan `KLAARIN_MCP_ENCRYPTION_KEY` ke kunci Base64 32 byte. Buat kunci baru dengan `openssl rand -base64 32` untuk lingkungan baru. Simpan kedua variabel Klaarin di server tanpa awalan `NEXT_PUBLIC_`, dan pertahankan kunci yang sama antar-deployment.
3. Di **Integration Center → Klaarin**, hubungkan atau hubungkan ulang akun owner atau administrator Klaarin dari workspace target. Persetujuan lama yang hanya mencakup profil dan proyek masih dapat digunakan untuk pratinjau proyek. Proses task memerlukan persetujuan `tasks:read` serta hasil **Task access verified**.
4. Di **Tasks → Approved project mappings**, muat proyek Klaarin, pilih satu proyek FynFlow aktif dan satu proyek Klaarin yang telah diverifikasi, lalu klik **Approve mapping**. Gunakan identitas proyek yang telah disetujui pemilik workspace. Server memeriksa kedua ID sebelum menyimpan tautan satu-ke-satu. Sinkronisasi membaca tautan ini dan tidak membuat tautan baru.
5. Pilih satu proyek atau **All mapped projects**. Isi batas tanggal tenggat jika diperlukan. Batas awal dan akhir bersifat inklusif dalam zona waktu Asia/Jakarta. Setelah mendapat persetujuan untuk penulisan produksi pertama, klik **Sync Tasks**. Tunggu hasil setiap proyek. **Refresh directory and history** membaca status terakhir yang tersimpan, termasuk setelah halaman dimuat ulang.

### Kemampuan MCP dan perilaku sinkronisasi

- Server hanya memakai `get_connection_context`, `list_projects`, `list_tasks`, dan `list_archived_tasks` jika grant menampilkan tool tersebut. Untuk task, server meminta `projectId`, `mine: false`, `limit: 100`, batas `deadlineFrom` dan `deadlineTo` bila dipilih, serta cursor halaman sebelumnya. Server memeriksa role dan scope, ID workspace dan proyek pada setiap halaman, serta filter efektif dari `list_tasks`. Role member dan client tetap dibatasi Klaarin pada task miliknya. [Referensi tool](https://developer.klaarin.com/tools)
- API mendukung filter `status` dan `query` untuk pencarian sumber. Sinkronisasi mengambil seluruh status pada cakupan yang dipilih. Pencarian nama, proyek, status, dan assignee pada direktori bekerja terhadap data tersimpan. API tidak menyediakan filter `updatedSince`. FynFlow mengambil semua halaman tiap cakupan dan membandingkan ID, timestamp sumber, serta metadata sebelum menulis perubahan. [Penggunaan MCP](https://developer.klaarin.com/mcp-usage)
- Hasil kosong dengan halaman akhir yang valid berhasil tanpa menghapus task terdahulu. Direktori menandai task sebagai **Archived** jika task tersebut muncul di `list_archived_tasks`. Tool ini tidak mencakup proyek arsip. Ketiadaan task dari suatu respons tidak membuktikan penghapusan atau pencabutan akses. [Batasan MCP](https://developer.klaarin.com/limitations)
- Browser menjalankan proyek secara berurutan dalam satu tindakan manual. Setiap proyek memiliki satu permintaan server dan satu transaksi penyimpanan sesudah halaman akhir diverifikasi. Batas pengambilan MCP adalah 22 detik, 50 halaman dan payload penyimpanan 4 MiB per proyek. Jika batas ukuran tercapai, pilih rentang tenggat lebih sempit. Permintaan jaringan dengan HTTP 502 atau 504 dapat diulang sekali. Bila kuota habis, tunggu hingga kuota tersedia. Riwayat membedakan proses aktif, halaman yang berhasil dibaca, kegagalan, dan hasil yang telah tersimpan. Lease 90 detik membatasi dampak permintaan yang terputus.

### Penyimpanan, kepemilikan, dan privasi

- `klaarin_task_project_links` mencatat ID workspace eksternal, ID proyek eksternal dan internal, serta identitas dan waktu persetujuan. `klaarin_task_directory` menyimpan task dengan kunci `(workspace_id, external_task_id)` dan hubungan ke proyek yang disetujui. `klaarin_task_sync_runs` menyimpan cakupan, tahap, jumlah halaman dan task, waktu mulai/selesai serta kode kegagalan. Transaksi hanya mengubah task setelah mengonfirmasi pemetaan dan grant yang masih berlaku.
- Metadata mencakup judul asli, status, prioritas, ID dan nama tampilan assignee, tanggal mulai dan tenggat, estimasi hari/jam/menit, ID kategori/tipe/timeline, tautan HTTPS resmi Klaarin, serta timestamp sumber. Estimasi kosong tetap kosong dan estimasi nol tetap nol. Timestamp pada baris menunjukkan penyimpanan perubahan terakhir. Waktu pemeriksaan koneksi dan waktu sinkronisasi proyek/task dicatat terpisah dari perubahan baris.
- Direktori hanya dapat dibaca oleh Administrator FynFlow melalui API server. RLS aktif dan peran browser tidak diberi akses tabel atau RPC. Server menyimpan metadata hanya untuk task yang secara eksplisit berstatus nonprivat pada respons yang telah diverifikasi. Jika task yang pernah tersimpan muncul sebagai privat, metadata disembunyikan dalam transaksi sinkronisasi yang berhasil. Respons dengan visibilitas yang tidak dapat diverifikasi menggagalkan proyek. Direktori merupakan salinan dari sinkronisasi terakhir, sehingga perubahan visibilitas yang tidak dikirim Klaarin tidak dapat disimpulkan dari salinan ini.
- Master Timeline Excel tetap menjadi sumber pelaporan historis. Penyimpanan task tidak menulis ke tabel `klaarin_tasks` yang dipakai oleh pelaporan lama, timeline, warna, catatan, pengaturan, atau manual override. Sinkronisasi task tidak mengambil deskripsi, lampiran, komentar, atau log waktu rinci.
- Vercel menjalankan permintaan manual melalui runtime Node.js dan menyimpan status di Supabase. Tidak perlu direktori persisten lokal, worker tambahan, atau cron untuk Phase 3. Jadwal target untuk fase mendatang tetap **09:00 WIB**.
- Phase 4 masih memerlukan daftar anggota tim, kalender kerja, izin log waktu, dan aturan atribusi yang disetujui. ID assignee, tanggal, dan estimasi sumber tersedia untuk perancangan berikutnya. Estimasi tidak digunakan sebagai jam aktual atau untuk menyimpulkan kapasitas, utilisasi, dan beban kerja pada Phase 3.

---

## 10. Phase 4A: Direktori Tim, Log Waktu, Workload Asli & Hari Libur Klaarin

Phase 4A membangun fondasi data operasional **baca-saja** di sisi server untuk modul Team Workload tanpa mengubah data pelaporan historis Excel, override manual, maupun rumus Phase 01 yang masih berjalan.

### Tool MCP Terverifikasi & Scope OAuth Tambahan

Selain scope dasar (`profile:read`, `projects:read`, `tasks:read`), Phase 4A menambahkan scope OAuth **baca-saja** minimum berikut melalui alur **Upgrade Permissions / Reauthorize** (tanpa meminta izin tulis dan tanpa menimpa koneksi yang masih valid sebelum persetujuan baru selesai):

| Scope | Tool MCP Terverifikasi | Kegunaan |
|---|---|---|
| `teams:read` | `list_teams`, `get_team` | Mengambil struktur tim induk/anak serta keanggotaan per tim (`userId`, `role`, `joinedAt`, tanpa email/profil HR). |
| `dashboard:read` | `get_dashboard_team_members` | Menguraikan tim induk beserta seluruh sub-tim turunannya dan menggabungkan nama tampilan anggota aktif tanpa duplikasi. |
| `workload:read` | `get_dashboard_workload`, `get_workload_report` | Mengambil metrik beban kerja asli Klaarin, kapasitas efektif lokal, status `unavailableReason` (`leave`/`holiday`), dan flag `timeDataAvailable`. |
| `time:read` | `get_time_report`, dukungan live `get_dashboard_workload` | Diperlukan Klaarin bersama `time:reports:read` agar `timeDataAvailable` dapat menampilkan jam waktu aktual. |
| `time:reports:read` | `list_time_report_entries` | Mengambil entri waktu aktual lintas anggota terpilih (termasuk task aktif & arsip) sesuai rentang waktu Asia/Jakarta tanpa deskripsi atau komentar admin. |
| `holidays:read` | `list_persisted_public_holidays` | Membaca hari libur nasional yang sudah tersimpan di Klaarin secara murni baca-saja (tidak pernah memanggil `initialize_public_holidays`). |

### Struktur Log Waktu, Satuan Durasi & Workload Asli

- **Entri Waktu (`list_time_report_entries`):** FynFlow mengonversi batas kalender `Asia/Jakarta` (`00:00:00+07:00` – `23:59:59.999+07:00`) menjadi timestamp UTC ISO untuk filter API dan membagi rentang tanggal besar ke potongan 7 hari (atau dipecah otomatis lebih kecil jika mendekati batas 10.000 baris). Durasi dinormalisasi dalam **detik (`duration_seconds`, integer)** sesuai kontrak MCP Klaarin (`duration` / `durationSeconds`), memisahkan timer aktif yang belum selesai (`endTime === null` / `isRunning: true`) dari jam aktual final, serta menjaga `null` bila durasi tidak tersedia (tidak pernah dianggap `0`).
- **Rekonsiliasi Entri Terhapus:** Data historis di FynFlow tidak pernah dihapus hanya karena tidak muncul pada permintaan terfilter atau gagal. Rekonsiliasi tanda `removed_at` hanya dilakukan pada entri di jendela tanggal + daftar anggota yang disinkronkan secara lengkap dan tanpa filter proyek.
- **Workload Asli (`get_dashboard_workload`):** Menyimpan secara terpisah per periode (`mode`, `period_from`, `period_to`), filter tim, filter proyek, serta timestamp pengambilan: `taskCount`, `todoHours`, `inProgressHours`, `internalReviewHours`, `clientReviewHours`, `completedHours`, `activeHours`, `remainingHours`, `totalCapacity`, `utilizationPercentage`, `unavailableReason`, `workingHoursPerDay`, `workingDaysPerMonth`, `totalMonthlyHours`, dan `timeDataAvailable`. Field status jam yang tumpang tindih **tidak pernah** dijumlahkan sembarangan.

### Kepemilikan Data, Migrasi Supabase & Keamanan

- **Migrasi Versi Baru:** `supabase/migrations/20261210155909_klaarin_team_workload_data.sql` menambahkan tujuh tabel terpisah dengan RLS aktif dan akses server paling terbatas (`service_role` saja; peran `anon` dan `authenticated` dicabut penuh): `klaarin_teams`, `klaarin_team_members`, `klaarin_team_memberships`, `klaarin_time_entries`, `klaarin_workload_snapshots`, `klaarin_calendar_holidays`, dan `klaarin_workload_sync_runs`.
- **Kompatibilitas Vercel:** Seluruh sinkronisasi di `/api/workspace/klaarin/workload` bersifat **manual** oleh Administrator (tanpa cron Supabase/Vercel dan tanpa polling otomatis), dibatasi ukuran chunk dan lease run, serta kompatibel penuh dengan runtime Node.js Vercel.

### Langkah Reotorisasi & Prasyarat Phase 4B

1. Terapkan migrasi `20261210155909_klaarin_team_workload_data.sql` ke `FynFlow-Live` (`kwrwfwuferdjcpjusasr`) setelah mendapat persetujuan deployment.
2. Deploy aplikasi ke Vercel, masuk sebagai Administrator di **Integration Center → Klaarin**, lalu klik **Upgrade Permissions** pada bagian **Team & Workload Data** untuk menyetujui scope baca tambahan di atas.
3. Klik **Sync Team Directory**, pilih tim induk target (misalnya tim IT Floothink) beserta sub-tim turunannya, lalu simpan pilihan tim.
4. Setelah mendapat persetujuan sinkronisasi produksi, jalankan **Sync Time Logs**, **Sync Workload**, dan **Sync Holidays** untuk rentang tanggal `Asia/Jakarta` yang diinginkan.
5. **Prasyarat Phase 4B:** Data yang sudah siap dipakai melalui selector server (`readSyncedTeamWorkloadForPhase4B`) mencakup jam aktual harian/mingguan/bulanan (terbagi akurat lintas tengah malam WIB), jam estimasi terpisah dari task tersinkronisasi, kapasitas lokal, hari libur, serta baseline target bulanan **70%** (`MONTHLY_WORKLOAD_TARGET_PCT`).

---

## 11. Phase 4B: Dashboard Team Workload, Kapasitas & Target Bulanan

Phase 4B mengubah halaman **Team Workload** (`/workload`) menjadi dashboard manajemen berbasis data sinkronisasi Klaarin melalui endpoint server-side `/api/workload/dashboard`, sembari mempertahankan akses terpisah ke **Historical Manual Baseline** agar laporan manual historis tidak tertimpa.

### Definisi & Rumus Perhitungan Resmi

Seluruh rumus dihitung di `src/lib/calculations/klaarin-workload-dashboard.ts` dalam zona waktu `Asia/Jakarta` tanpa pembulatan antara (hanya dibulatkan saat ditampilkan):

| Metrik | Rumus | Catatan |
|---|---|---|
| **Actual Period Utilization** | `(Actual Logged Hours / Effective Period Capacity) × 100` | Boleh > 100%; menghasilkan `Not Applicable` jika kapasitas periode = `0h`. |
| **Estimated Allocation %** | `(Estimated Task Hours / Effective Period Capacity) × 100` | Estimasi task tumpang tindih dihitung sekali per periode, **tidak pernah** ditambahkan ke jam aktual. |
| **Full-Month Utilization** | `(Actual Logged Hours in Month / Effective Full-Month Capacity) × 100` | Pembanding pencapaian target bulanan penuh. |
| **Month-to-Date (MTD) Utilization** | `(Actual Logged Hours Through Cutoff / Effective Elapsed Capacity) × 100` | memakai tanggal *cutoff* yang identik antara kapasitas berjalan dan jam log aktual. |
| **Full-Month Target Hours** | `Effective Full-Month Capacity × (Monthly Target % / 100)` | Default target **70%** (dapat diubah Administrator lewat Settings → Capacity atau kontrol Target di `/workload`). |
| **Expected Progress (Elapsed)** | `Effective Elapsed Capacity × (Monthly Target % / 100)` | Menghindari peringatan palsu pada awal bulan. |
| **Remaining Hours to Target** | `max(0, Full-Month Target Hours − Actual Logged Hours in Month)` | Sisa kebutuhan jam aktual hingga target bulan tercapai. |
| **Target Attainment %** | `(Actual Logged Hours in Month / Full-Month Target Hours) × 100` | Rasio pemenuhan target bulanan saat ini. |
| **Team Utilization (Weighted)** | `(Total Eligible Actual Hours / Total Eligible Capacity) × 100` | Menggunakan rata-rata berbobot total, **bukan** rata-rata persentase individu. |

### Metrik Asli Klaarin vs Metrik FynFlow

- **Metrik Asli Klaarin (`get_dashboard_workload`):** Menampilkan `activeHours`, `remainingHours`, `todoHours`, `inProgressHours`, `internalReviewHours`, `clientReviewHours`, `completedHours`, `utilizationPercentage`, serta `timeDataAvailable` apa adanya sebagai referensi *Native Klaarin Workload Snapshot* pada drawer anggota.
- **Perbedaan Batas Minggu:** Minggu pelaporan FynFlow menggunakan bucket kalender bulanan `W1 (1–7)`, `W2 (8–14)`, `W3 (15–21)`, dan `W4 (22–akhir bulan)` dalam `Asia/Jakarta`. Saat mode **Weekly** dipilih, jam aktual dihitung langsung dari entri waktu terdeduplikasi per tanggal WIB, bukan mencampurkan snapshot bulanan/harian Klaarin.

### Aturan Kapasitas Efektif, Ketersediaan Data & Filter Proyek

- **Kapasitas Tanpa Pemotongan Ganda:** Jika snapshot `klaarin_workload_snapshots` memiliki jendela tanggal persis sama dan tanpa filter proyek, nilai `total_capacity_hours` dari Klaarin (yang sudah memotong hari libur dan cuti) dipakai langsung sebagai `effectivePeriodCapacityHours`. Untuk tampilan harian, mingguan `W1–W4`, atau rentang kustom, kapasitas dihitung dari hari kerja terjadwal dikurangi `klaarin_calendar_holidays` × `workingHoursPerDay` Klaarin. Nilai `0h` ditampilkan sebagai `Not Applicable`.
- **Keterbatasan Ketersediaan Data:** Apabila log waktu belum disinkronkan atau Klaarin melaporkan `timeDataAvailable: false` tanpa entri, UI menampilkan `Data Unavailable` (tidak pernah menampilkan `0h` palsu). `No Logged Activity` hanya muncul jika data terotorisasi lengkap mengonfirmasi nol jam selesai. Timer berjalan (`is_running = true`) dikecualikan dari jam final.
- **Semantik Filter Proyek:** Memilih satu proyek pada `/workload` membagi jam proyek tersebut dengan **total kapasitas penuh anggota** (*Project Contribution*), tidak memberi label *Behind Target Pace* atau *Underallocated*, dan mengungkap entri dari proyek belum terpetakan ke Master Timeline agar cakupan kerja tetap akurat.

### Izin Pelaporan, Kesegaran Data & Prasyarat Cron Mendatang

- **Hak Akses:** Seluruh akun aktif terautentikasi (`administrator`, `project_manager`, `management_viewer`) dapat membuka `/workload` dan drilldown anggota secara baca-saja tanpa menampilkan deskripsi log waktu, komentar admin, email, maupun isi task privat (`isPrivate = true`). Pemicu sinkronisasi manual **Sync Workload** dan pengubah Target Bulanan khusus Administrator.
- **Kesegaran Data & Prasyarat Otomatisasi:** Banner kesegaran menampilkan waktu sinkronisasi terakhir dan peringatan *stale* bila data lebih dari 24 jam. Sinkronisasi terjadwal (`09:00 WIB` / cron UTC `0 2 * * *`) tetap nonaktif di Phase 4B dan baru akan diaktifkan setelah migrasi `20261210155909_klaarin_team_workload_data.sql`, persetujuan scope `upgrade`, serta verifikasi produksi lengkap disetujui pada fase berikutnya.

---

## 12. Phase 5: Sinkronisasi Otomatis Harian & Pemantauan Job

Phase 5 mengimplementasikan penjadwalan otomatis harian **09:00 WIB (`0 2 * * *` UTC)** yang berjalan penuh di cloud tanpa memerlukan browser terbuka, pengguna login, atau komputer lokal menyala.

### Arsitektur Penjadwalan & Eksekusi

1. **Penjadwal Utama (`pg_cron` + `pg_net` di Supabase):**
   - Database `FynFlow-Live` (`kwrwfwuferdjcpjusasr`) terverifikasi menggunakan timezone **`UTC`**. Oleh karena itu, jadwal `09:00 WIB` (`Asia/Jakarta`, UTC+7) didaftarkan pada ekspresi UTC **`0 2 * * *`** dengan nama job `klaarin-daily-sync`.
   - Fungsi Postgres `public.trigger_klaarin_daily_sync()` (`SECURITY DEFINER`, tidak dapat dipanggil `anon` maupun `authenticated`) membaca `klaarin_daily_sync_url` (`https://fynflow.muffyn.web.id/api/cron/klaarin-daily-sync`) dan `klaarin_daily_sync_secret` dari **Supabase Vault** (`vault.decrypted_secrets`), lalu memanggil endpoint Vercel via `net.http_post`. Jika secret Vault belum diisi, fungsi berhenti aman tanpa error.
2. **Lapisan Eksekusi Vercel (`/api/cron/klaarin-daily-sync`):**
   - Mengautentikasi permintaan masuk memakai `Authorization: Bearer <KLAARIN_CRON_SECRET>` dengan perbandingan `timingSafeEqual` (server-only, tanpa awalan `NEXT_PUBLIC_`).
   - Memeriksa pengaturan `workspace_settings.settings.sync.dailyAutoSyncEnabled`; jika dimatikan Administrator, eksekusi cron dicatat sebagai `skipped` secara bersih.
   - Menggunakan token OAuth Klaarin tersimpan dan melakukan rotasi refresh token otomatis sebelum menjalankan urutan langkah: **Projects → Teams → Holidays → Native Workload → Time Logs (bulan berjalan WIB) → Mapped Project Tasks**.
3. **Riwayat, Retry & Pemantauan:**
   - Tabel `public.klaarin_scheduled_sync_runs` (RLS aktif, `service_role` saja) mencatat status (`running`, `succeeded`, `partial`, `failed`, `skipped`), percobaan keberapa (`attempt` / `max_attempts = 3`), detail tiap langkah, serta indeks pengunci tunggal (`status = 'running'`) agar jadwal dan pemicu manual tidak pernah tumpang tindih.
   - Error sementara (`timeout`, `provider`, `quota`) dicoba ulang otomatis di dalam langkah terkait; kegagalan sebagian menandai `partial` dan dapat dilanjutkan kembali hanya pada langkah yang gagal lewat **Retry Failed Steps** di **Integration Center → Automatic Daily Sync & Job Monitoring**.
   - Fungsi RPC server-side `public.read_klaarin_cron_status()` memantau `cron.job`, `cron.job_run_details`, `net._http_response`, serta status kesiapan Vault tanpa pernah membocorkan isi rahasia ke browser.

### Langkah Aktivasi Produksi (Setelah Persetujuan)

1. Terapkan migrasi `20261210155909_klaarin_team_workload_data.sql`, `20261210161956_klaarin_scheduled_sync.sql`, dan `20261210163652_klaarin_project_directory.sql` ke `FynFlow-Live`.
2. Tambahkan `KLAARIN_CRON_SECRET` acak minimal 32 byte (`openssl rand -base64 32`) pada **Vercel Environment Variables** (server-only) dan deploy commit terbaru.
3. Simpan dua rahasia pada **Supabase Vault** di `FynFlow-Live`:
   - `klaarin_daily_sync_url` = `https://fynflow.muffyn.web.id/api/cron/klaarin-daily-sync`
   - `klaarin_daily_sync_secret` = nilai yang sama persis dengan `KLAARIN_CRON_SECRET` di Vercel.
4. Uji coba pertama lewat **Integration Center → Run Full Sync Now**, lalu pantau eksekusi terjadwal pertama pukul **09:00 WIB**.

---

## 13. Phase 6A: Project Health & Dashboard Manajemen

Phase 6A meningkatkan halaman **Dashboard** (`/overview`) menjadi pusat kesehatan proyek dan ringkasan operasional deterministik tanpa AI/LLM melalui endpoint server-side `/api/overview/dashboard` (`readManagementOverviewDataset`), sambil tetap menjaga akses ke **Baseline Executive Summary (Excel & Manual)** secara terpisah.

### Aturan Klasifikasi Project Health & Presedensi

Evaluasi dijalankan berurutan secara deterministik di `src/lib/calculations/management-overview.ts` dengan alasan eksplisit:

1. **Completed:** Status proyek `completed`/`done`, diarsipkan, atau seluruh task eligible berstatus selesai dengan nol overdue/blocked.
2. **On Hold:** Status proyek eksplisit `on_hold`/`paused`.
3. **Data Unavailable:** Proyek belum dipetakan atau belum memiliki task eligible tersinkronisasi (proyek kosong **tidak pernah** dianggap `On Track`).
4. **At Risk:** Terdapat minimal 1 task terlambat kritis (≥8 hari), ≥3 task terlambat, ≥2 task berstatus eksplisit `blocked`, atau melewati batas deadline proyek dengan sisa task belum selesai.
5. **Needs Attention:** Terdapat 1–2 task terlambat (<8 hari), 1 task `blocked`, task review/blocked belum berubah (`≥3 hari` sejak `updatedAt`), deadline mendekat (`≤3 hari`), atau data sinkronisasi stale (`>26 jam`).
6. **On Track:** Proyek terpetakan dengan sinkronisasi aktual dan nol overdue/blocked/staleness. *(Persentase Task Completion rendah saja tidak otomatis memberi status terlambat.)*

### Definisi Metrik, Batas Waktu & Keterbatasan Sumber

- **Task Completion:** `Completed Eligible Tasks / Total Eligible Tasks × 100`. Status selesai (`completed`, `done`, `live`, `closed`) mencakup task aktif dan arsip; status batal (`cancelled`, `deleted`, `duplicate`, `wontfix`) dikecualikan dari penyebut; status tak dikenal tetap masuk penyebut sebagai belum selesai. Tanpa task eligible, nilainya `Not Available`.
- **Overdue vs Upcoming (`Asia/Jakarta`):** Task dengan deadline **hari ini** (`deadline === todayWib`) masuk kategori *Due Today / Upcoming* (belum dihitung terlambat). Task belum selesai dengan `deadline < todayWib` dibagi ke *Recently overdue* (1–2 hari), *Overdue* (3–7 hari), dan *Critically overdue* (≥8 hari). Task tanpa deadline dipisahkan pada metrik *Missing Deadlines*.
- **Review Bottleneck / Stale Activity:** Schema sinkronisasi task Klaarin saat ini hanya menyimpan `external_updated_at` (`updatedAt`) tanpa histori transisi status. Karena itu, lama hari sejak pembaruan pada status `internal_review`, `client_review`, `in_review`, atau `blocked` dilabeli tegas sebagai **Last Updated / Stale Activity** (bukan durasi resmi sejak masuk tahap review).
- **Jam Kerja per Proyek:** Mengagregasi entri `klaarin_time_entries` final yang terdeduplikasi lintas tim, menyertakan sekaligus memisahkan kelompok **Unmapped external** untuk jam kerja di luar proyek Excel yang sudah dipetakan.
- **Risiko Workload & Requires Attention:** Mengkonsumsi langsung perhitungan Phase 4B (`computeKlaarinWorkloadDashboard`) tanpa rumus ganda dan menggabungkan peringatan terdeduplikasi untuk izin kedaluwarsa, gagal sinkronisasi, proyek berisiko, alokasi berlebih, keterlambatan progres MTD, serta kesegaran data.
- **Keterbatasan Historis & Prasyarat Phase 6B:** Grafik tren hanya menampilkan log waktu historis harian aktual; snapshot historis kesehatan proyek bulan lalu tidak direkonstruksi dari snapshot task tunggal. Selector terstruktur `readManagementOverviewDataset` sudah siap dikonsumsi Phase 6B (ringkasan manajemen mingguan/eksekutif).
- **Hak Akses:** Seluruh pengguna aktif terautentikasi (`administrator`, `project_manager`, `management_viewer`) dapat melihat Dashboard secara baca-saja tanpa akses ke task privat (`isPrivate`), komentar log waktu, email, maupun kredensial OAuth.

---

## 14. Phase 2B (Selesai): Direktori Proyek Klaarin & Pemetaan Terpadu

Phase 2B menyempurnakan direktori proyek eksternal Klaarin yang persisten dan menyatukan seluruh kontrol pemetaan proyek di **Integration Center → Klaarin → Projects Directory & Mapping**, terhubung langsung dengan **Workspace Settings → Projects** tanpa duplikasi formulir.

### Skema Database & Sinkronisasi Direktori Proyek

- **Migrasi:** `supabase/migrations/20261210163652_klaarin_project_directory.sql` menambahkan tabel `public.klaarin_project_directory` dan `public.klaarin_project_sync_runs` (RLS aktif, akses khusus `service_role`), serta RPC transaksional `approve_klaarin_project_link`, `unlink_klaarin_project_link`, dan `register_klaarin_project`.
- **Sinkronisasi Independen:** `syncKlaarinProjectDirectory` mengambil seluruh halaman `list_projects` (mendukung tanggal `nullable` dan cursor pagination), memperbarui metadata eksternal, menandai proyek yang tidak lagi ditemukan di Klaarin sebagai `is_unavailable = true` tanpa menghapus proyek FynFlow atau memutus data historis, mempertahankan preferensi `is_ignored` dan pemetaan disetujui (sekaligus memperbarui nama eksternal jika berubah di Klaarin), serta menjaga timestamp sinkronisasi task (`klaarin_task_sync_runs`) tetap terpisah.
- **Tahap Sinkronisasi Otomatis:** Langkah **`projects`** dijalankan paling awal dalam orkestrator harian Phase 5 (`scheduledStepKeys`) untuk menyegarkan metadata eksternal dan mendeteksi proyek baru/diarsipkan tanpa pernah membuat proyek FynFlow atau menyetujui pemetaan secara otomatis.

### Klasifikasi Sumber, Matching Disarankan & Visibilitas Timeline

- **Klasifikasi Sumber Terpadu:** Sistem menampilkan 5 klasifikasi deterministik: `Excel`, `Manual`, `Klaarin`, `Excel + Klaarin`, dan `Manual + Klaarin`, dengan hubungan eksternal tetap terisolasi pada `klaarin_task_project_links` dan ID internal FynFlow yang stabil.
- **Prioritas Saran Pencocokan (`src/lib/calculations/klaarin-project-matching.ts`):**
  1. Pemetaan yang sudah disetujui Administrator (`klaarin_task_project_links`) — tidak pernah ditimpa meski nama proyek berubah.
  2. Kecocokan alias proyek eksplisit (`project_aliases`).
  3. Nama/kode proyek ternormalisasi yang sama persis.
  4. Kemiripan akronim/token nama (selalu ditandai memerlukan konfirmasi manual Administrator; kecocokan ganda ditandai **Needs Review / Ambiguous** dan tidak pernah disetujui otomatis).
- **Registrasi Proyek Baru:** Administrator dapat mendaftarkan proyek Klaarin menjadi proyek FynFlow baru (`primary_source = 'klaarin'`) yang secara default **tersembunyi dari Master Timeline (`in_master_timeline = false`)**, tanpa membuat grup aktivitas atau sel timeline fiktif, namun tetap aktif pada Task Directory, Team Workload, dan Dashboard Manajemen.
- **Safe Unlink & Remapping:** Memutus atau mengganti pemetaan menampilkan dialog dampak jumlah task Klaarin tersinkronisasi (`klaarin_task_directory`) yang dibersihkan agar task eksternal lama tidak tercampur, sembari menjaga seluruh entri Master Timeline, impor Excel, catatan historis, manual override, dan log waktu tetap utuh.
- **Workspace Settings → Projects:** Menampilkan kolom **Source**, **Klaarin Mapping** (status, nama proyek eksternal, dan status eksternal), **Timeline Visibility**, serta kontrol `Eye`/`EyeOff`, `Edit`, dan `Archive`/`Restore` yang sudah ada.
