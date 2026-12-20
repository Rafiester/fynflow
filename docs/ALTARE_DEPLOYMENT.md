# Menjalankan FynFlow di Altare.gg

Altare.gg adalah target utama untuk server Next.js. Supabase tetap menangani PostgreSQL, Auth, peran dan RLS. FynFlow memakai satu workspace organisasi per proyek Supabase. Dokumen ini menjelaskan langkah untuk rilis yang sudah disetujui.

## 1. Pilih jenis layanan

| Layanan | Kesesuaian dan persistensi |
|---|---|
| **App Hosting (Node.js)** | Jalur paling sederhana jika Altare mengonfirmasi direktori data privat yang dapat ditulis, berada di luar direktori rilis dan tetap tersedia setelah redeploy. Mendukung build dari GitHub, `Procfile`, `PORT`, pemeriksaan kesehatan, HTTPS, dan rollback. Dokumentasi saat ini belum menjamin direktori persisten untuk layanan ini. Uji direktori dan mekanisme pengambilan backup di staging sebelum memilihnya. |
| **Docker Apps** | Jalur terkelola yang direkomendasikan bila persistensi App Hosting belum dikonfirmasi. Tetapkan **Data folder** ke `/data`. Altare mempertahankan direktori tersebut saat mengganti image. Berkas di luar direktori data mengikuti image baru. Siapkan image `linux/amd64` di registry privat. |
| **Sandbox persisten** | Jalankan Node.js langsung lewat SSH. Simpan direktori data privat di bawah direktori home akun layanan dan di luar checkout. Berkas bertahan saat restart. Reinstall mempertahankan `/root` dan `/home`. Pembuatan instance baru memerlukan salinan atau snapshot yang dipulihkan. SSH memakai port utama dan aplikasi membutuhkan port web tambahan serta pengaturan HTTPS dari halaman Network. Mulai kembali proses setelah Sandbox restart. Sandbox tidak menyediakan systemd atau Docker. |
| **Workstation VM** | VM Linux penuh dengan disk yang bertahan ketika dihentikan. Ketersediaan dan kuota Workstation mengikuti program beta atau paket tim yang terpisah. Gunakan hanya bila tim sudah memiliki akses dan jalur HTTPS yang didukung. |

Perlakukan penghapusan instance, pembuatan ulang, dan rollback snapshot sebagai peristiwa pemulihan. Simpan salinan privat di luar instance. Snapshot mengembalikan kondisi pada waktu pengambilan. Uji pemulihan dan cakupan direktori data pada layanan pilihan sebelum staging dipromosikan. [App Hosting](https://docs.altare.gg/apps) · [Docker Apps](https://docs.altare.gg/apps/docker) · [Sandboxes](https://docs.altare.gg/sandboxes) · [Workstations](https://docs.altare.gg/workstations)

Mulai dengan **satu slot, 4 GB RAM, 100% CPU dan 5 GB disk**. Beri ruang untuk dua rilis atau dua image, direktori snapshot, dan log. Sesuaikan berdasarkan metrik staging, terutama bila build dan runtime berjalan bersamaan. Always Free menyediakan kolam bersama 6 GB RAM, 150% CPU, 10 GB disk, dan empat slot. Bila build menekan kuota, buat image Linux di mesin build terpisah lalu gunakan Docker Apps. [Sumber daya Altare](https://docs.altare.gg/platform/resources)

## 2. Siapkan rilis dan Supabase

1. Gunakan Node.js **24 LTS** dengan npm bawaannya. Paket terkunci Supabase memerlukan setidaknya Node.js 22. Build perlu akses unduhan paket npm dan font Geist dari Google. Gunakan commit rilis yang sudah diperiksa. Simpan workbook, data, backup, dan berkas rahasia di luar checkout.
2. Siapkan proyek Supabase staging terpisah. Tinjau migrasi di `supabase/migrations/` sesuai urutan dan uji di staging sebelum meminta persetujuan penerapan di proyek tujuan. Verifikasi grant Data API, RLS, RPC revisi, peran yang dibaca dari `user_profiles`, serta akun Administrator aktif. Matikan pendaftaran publik. Lihat [Panduan Supabase](SUPABASE_SETUP.md) dan [perubahan grant Data API Supabase](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically).
3. Pilih satu origin HTTPS publik, misalnya `https://fynflow.example.com`. Gunakan nilai yang sama untuk **Site URL** di Supabase dan `NEXT_PUBLIC_APP_URL`. Tambahkan URL aktual ke **Redirect URLs**, termasuk `/auth/callback`, `/auth/callback?next=/reset-password`, `/auth/confirm`, dan `/reset-password` sesuai alur email. Verifikasi template email yang dipakai proyek, termasuk tautan `token_hash` bila memakai `/auth/confirm`. Uji masuk, undangan baru dan reset kata sandi pada domain pilihan. [Redirect URLs Supabase](https://supabase.com/docs/guides/auth/redirect-urls)
4. Siapkan direktori privat dengan izin `0700` untuk proses aplikasi. Direktori harus absolut, sudah ada, dapat ditulis, serta berada di luar checkout dan penyimpanan sementara. **WORKSPACE_DATA_DIR** menyimpan snapshot pra-impor dan pra-migrasi. PostgreSQL menyimpan data produksi. Mengganti atau kehilangan disk server dapat menghilangkan snapshot lokal.
5. Masukkan variabel publik sebelum build. Masukkan nilai yang sama saat startup dan atur rahasia hanya pada runtime. [Contoh konfigurasi produksi](../.env.production.example) · [Inventaris variabel](ENVIRONMENT_VARIABLES.md)

### Variabel produksi

| Variabel | Waktu dan klasifikasi | Kegunaan |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Build dan runtime, publik, wajib | Origin HTTPS untuk pengalihan Auth dan tautan email |
| `NEXT_PUBLIC_SUPABASE_URL` | Build dan runtime, publik, wajib | URL HTTPS proyek Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Build dan runtime, publik, wajib | Kunci publik untuk klien dengan RLS |
| `SUPABASE_SECRET_KEY` | Runtime, rahasia, wajib | Kunci server untuk operasi administratif. `SUPABASE_SERVICE_ROLE_KEY` adalah fallback lama |
| `WORKSPACE_DATA_DIR` | Runtime, server, wajib | Direktori persisten untuk snapshot, misalnya `/data` pada Docker Apps |
| `WEBPUSHR_ASSET_DIR` | Runtime, server, wajib untuk gambar Webpushr | Dedicated persistent volume (mis. `/data/webpushr-assets`), di luar checkout, `public/`, dan `/tmp`, writable oleh user `node` (**Zero Supabase Storage**, ADR-013) |
| `WEBPUSHR_ASSET_PUBLIC_BASE_URL` | Runtime, server, wajib saat Phase 4 delivery | Origin HTTPS publik terpercaya (bukan `localhost`) untuk URL `/api/webpushr/images/<token>` |
| `WEBPUSHR_ASSET_MAX_STORAGE_MB` | Runtime, server, opsional | Kuota aplikasi gambar campaign Webpushr (default `500` MB; bukan klaim kapasitas disk Altare) |
| `WEBPUSHR_ASSET_RETENTION_DAYS` | Runtime, server, opsional | Target retensi default setelah *verified delivery date* (default `30` hari; override dinamis di UI Admin *Image Storage*) |
| `WEBPUSHR_CLEANUP_CRON_SECRET` | Runtime, server, wajib untuk cron cleanup | Dedicated Bearer secret (min. 16 karakter) untuk `POST /api/cron/webpushr-asset-cleanup` (terpisah dari Klaarin cron) |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY` | Runtime, rahasia, wajib ketika memakai Mailjet dengan kunci v1 | Kunci base64 32 byte yang cocok dengan ciphertext yang sudah tersimpan |
| `MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION`, `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V<n>` | Runtime, server, untuk rotasi | Pilih versi aktif dan pertahankan kunci untuk setiap versi ciphertext yang masih dipakai |
| `PORT` | Lingkungan proses, sesuai host | App Hosting mengisinya. Next.js memakai 3000 bila kosong |
| `NODE_ENV` | Lingkungan proses | `next start` memakai `production`. Pertahankan nilai tersebut |

`MAILJET_API_KEY` dan `MAILJET_SECRET_KEY` hanya dibaca oleh integrasi pengembangan loopback. Variabel `KLAARIN_*` adalah konfigurasi yang dicadangkan untuk fase berikutnya. Variabel publik Next.js dibekukan saat build, sehingga perubahan domain atau proyek Supabase memerlukan build baru. [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting)

## 3. Build dan startup

### App Hosting atau Sandbox

Pilih runtime Node.js 24. Pada App Hosting, periksa **Build and run**, isi perintah berikut sesuai urutan, dan atur rilis melalui **Ask me first** bila perlu. Pembuatan aplikasi memulai deployment pertama. Pada Sandbox, jalankan perintah dari checkout privat melalui SSH sebagai akun layanan, dengan variabel yang disuntikkan oleh host atau shell privat.

```sh
npm ci --include=dev
npm run build
node node_modules/next/dist/bin/next start
```

`next start` mendengarkan `0.0.0.0` dan menghormati `PORT` yang diberikan oleh host. Untuk inspeksi lewat SSH saja, gunakan `PORT=3000 npm start -- --hostname 127.0.0.1`. Variabel `PORT` harus berada di lingkungan proses sebelum perintah start. Setelah build berhasil, `npm prune --omit=dev` dapat dipakai pada rilis yang sudah dibangun. Jalankan `npm ci --include=dev` kembali saat membangun rilis berikutnya.

### Docker Apps

Bangun untuk `linux/amd64` di mesin yang mendukung Docker. Contoh ini menyuntikkan tiga nilai publik dari lingkungan build.

```sh
docker build --platform linux/amd64 \
  --build-arg NEXT_PUBLIC_APP_URL \
  --build-arg NEXT_PUBLIC_SUPABASE_URL \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
  -t registry.example.com/team/fynflow:release .
```

Setelah rilis diotorisasi, gunakan tag unik atau digest image di registry privat. Saat membuat Docker App, pilih port **3000** dan **Data folder** `/data`. Periksa bahwa direktori hasil mount dapat ditulis oleh pengguna `node` pada image. Masukkan rahasia hanya melalui Settings → Image → Variables dan pertahankan perintah default image. Matikan pembaruan otomatis jika rilis dikendalikan melalui persetujuan. [Docker Apps Altare](https://docs.altare.gg/apps/docker)

## 4. Pindahkan data dan kredensial

1. Unduh **Settings → Data & Backup → Export Workspace Backup** dari lingkungan asal. Cocokkan dengan manifest arsip privat. Workspace lokal yang diverifikasi sebelumnya berisi 11 proyek, 26 grup, 112 aktivitas, dan 589 entri timeline. Ekspor lokal yang diperiksa berisi 13 kampanye dan belum berisi draf push server. Isi proyek Supabase tujuan perlu diverifikasi terpisah. Simpan dataset lokal dan backup asli sampai hasil tujuan diverifikasi.
2. Jika tujuan memakai proyek Supabase yang sama dengan instalasi hosted sebelumnya, record PostgreSQL dan Auth sudah berada di proyek tersebut. Cek proyek aktif dan bandingkan ekspor sebelum mengunggah. Jika data berasal dari file lokal, pilih **Migrate Local Data to Supabase** sebagai Administrator dan konfirmasi jumlah record. RPC memverifikasi isi, melewati record identik dan membatalkan seluruh transaksi jika ada konflik. Bandingkan ID, hubungan, warna, komentar, pengaturan, dan jumlah record di tujuan. Simpan snapshot tujuan sebagai bahan pemulihan.
3. Migrasi timeline tidak memasukkan laporan Push Notification, kampanye Mailjet, cache kreatif, kredensial atau akun Auth. Laporan push baru di mode hosted tersimpan pada `push_notification_reports`. Arsip lokal tetap berada di backup. Untuk dataset produksi yang sudah berada di proyek Supabase lain, siapkan pemindahan database dan Auth yang terpisah dengan verifikasi dan persetujuan. Draf push browser lama dikecualikan sesuai keputusan pemilik workspace.
4. Backup lokal mencatat 13 kampanye Mailjet. Ekspor statistik lokal mencakup kampanye tersebut sebagai arsip. Aplikasi belum memiliki impor arsip kampanye lokal ke Supabase. Pada tujuan baru, hubungkan akun Mailjet yang sama lalu lakukan sinkronisasi manual per periode. Cocokkan hasil dengan arsip. Kampanye yang tidak lagi tersedia melalui API tetap bisa dibaca dari arsip privat.
5. Untuk proyek Supabase yang sama, pertahankan baris ciphertext, account scope dan kunci yang cocok dari pengelola rahasia. Untuk pindah proyek, jalur yang didukung aplikasi ialah memasukkan kembali API Key dan Secret Key melalui **Integration Center → Mailjet**. Pada koneksi baru, buat kunci produksi sebelum menyimpan kredensial. Untuk pemulihan lokal, simpan ciphertext dan kunci lokal secara terpisah beserta izin asli. Kunci enkripsi lama harus tetap tersedia bagi ciphertext lama. Jalur deployment ini tidak memindahkan atau mengubah konfigurasi Klaarin. [Backup dan pemulihan](MAINTENANCE.md)

## 5. HTTPS, pemeriksaan dan pemeliharaan

- Gunakan HTTPS bawaan Altare melalui alamat yang ditetapkan atau domain kustom pada **Network**. Gunakan target CNAME yang diberikan konsol. Node menerima HTTP dari proxy platform. Redirect login, undangan dan pemulihan memakai origin yang dikonfigurasi. Cookie Supabase menggunakan atribut Secure di produksi.
- Atur **Health check path** App Hosting ke `/api/health`. Endpoint ini memeriksa apakah proses HTTP melayani permintaan, tanpa query database atau data privat. Startup mengecek konfigurasi Supabase, origin HTTPS dan akses direktori snapshot. Uji kesiapan Supabase terpisah dengan login ke staging dan baca dataset lewat UI. Periksa satu akun Viewer untuk memastikan akses tulis ditolak. [App Hosting Altare](https://docs.altare.gg/apps)
- Periksa `curl -fsS https://<domain>/api/health` dan akses langsung dari lingkungan aplikasi dengan `curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health"`. Pada Sandbox gunakan `ss -ltn` untuk melihat port dan log proses. Pada layanan terkelola lihat log deployment dan runtime. Gunakan kontrol Stop/Restart yang tersedia pada layanan atau kirim `SIGTERM` ke proses Next.js dan tunggu penghentian. Hindari penghentian saat impor atau sinkronisasi sedang berjalan. [Penghentian Next.js](https://nextjs.org/docs/app/guides/self-hosting)
- Coba impor workbook sintetis dan ekspor XLSX. Validasi satu periode push dan satu sinkronisasi Mailjet manual pada staging. Verifikasi SSE mengirim progres dan selesai melalui proxy Altare. Gunakan `curl -N` untuk memeriksa respons SSE dengan sesi staging yang sah, tanpa mencatat cookie. Heartbeat membantu menjaga koneksi idle. Uji dengan batas unggahan Excel 8 MiB dan batas waktu proxy yang benar-benar berlaku. Ekspor PNG, ZIP dan PowerPoint serta tangkapan CTA berlangsung di browser pengguna. Server Linux tidak memerlukan Chromium, Puppeteer atau Playwright untuk fitur tersebut.
- Untuk pembaruan, simpan backup privat, bangun commit baru, verifikasi kesehatan dan login, lalu cek data. Untuk rollback, pilih rilis/image yang sebelumnya berfungsi atau jalankan checkout sebelumnya. Pertahankan domain, direktori data, dan kunci. Rollback kode tidak mengembalikan schema atau database. Gunakan pemulihan database terpisah setelah mendapat persetujuan.
- Jika build kehabisan RAM atau disk, gunakan build terpisah dengan ruang cukup. Jika startup berhenti, periksa origin HTTPS, kunci dan izin direktori. Jika login berhasil tetapi dataset gagal, periksa proyek Supabase, grant, RLS dan fungsi revisi. Jika ekspor besar terasa lambat, pecah batch agar memori browser dan beban pengambilan kreatif lebih kecil. Sinkronisasi Mailjet mengambil statistik dengan paralelisme terbatas dan satu lease pada Supabase. Sesi progres SSE bersifat per proses. Gunakan satu proses aplikasi dan batasi sinkronisasi pertama ke satu bulan untuk mengukur durasi.
- Tinjau penggunaan disk snapshot dan log secara berkala. Cadangkan direktori privat sebelum memindahkan instance. Uji pemulihan pada instance terpisah untuk menghindari rollback isi workspace aktif.

## 6. Audit portabilitas dan batasan

Repositori menggunakan Next.js 16 dengan `npm ci`, build Turbopack dan `next start`. Output standar mempertahankan API, SSR, aset statis dan font. Paket dan konfigurasi tidak memerlukan Vercel SDK, Analytics, variabel `VERCEL_*` atau Vercel Cron. `maxDuration = 300` tetap menjadi metadata untuk penyedia serverless. Sinkronisasi hosted memiliki tenggat internal 230 detik. Proxy platform mempunyai batas terpisah. Uji timeout, buffering SSE dan ukuran request pada layanan pilihan sebelum produksi.

Klaarin masih memakai simulasi. Tidak ada job aktif yang perlu dipindahkan. Desain fase berikutnya tetap Supabase Cron dan Edge Functions pada pukul 09.00 WIB (`0 2 * * *` UTC), satu jadwal, tanpa membuat job paralel di Altare.

Audit npm terhadap lockfile juga melaporkan dependensi produksi dengan tingkat keparahan tinggi pada rantai pemrosesan Excel, ZIP, PowerPoint dan validasi. Tinjau cakupan advisori serta pembaruan yang kompatibel sebelum membuka layanan.

Kelayakan produksi mensyaratkan staging pada layanan Altare yang dipilih, verifikasi disk lintas redeploy, HTTPS dan Auth, SSE, serta verifikasi migrasi data dan kunci. Panduan [Vercel](VERCEL_DEPLOYMENT.md) tetap tersedia sebagai alternatif dengan batasan penyimpanan dan durasi.

## 7. Konfigurasi Volume Persisten Gambar Webpushr (ADR-013)

Sesuai keputusan final owner (**Zero Supabase Storage** untuk gambar campaign Webpushr):

- **Mount Volume:** Pada **Docker Apps**, pasang *Data folder* `/data` dan buat subdirektori `/data/webpushr-assets` yang dimiliki dan writable oleh user proses `node` (`0700`). Pastikan terpisah dari direktori kredensial dan backup.
- **Fail-Closed:** Aplikasi menolak upload (`503`) di mode produksi apabila `WEBPUSHR_ASSET_DIR` belum diisi, menunjuk ke checkout/`public/`/`/tmp`, atau tidak ada.
- **Verifikasi Restart & Redeploy (Wajib di Staging):** Unggah satu gambar draft → restart container → pastikan preview `/api/workspace/webpushr/assets/<id>` masih tampil → lakukan redeploy image baru → pastikan file tetap ada. **Jangan menganggap volume persisten sebelum pengujian staging lulus.**
- **Batasan Multi-Instance:** Tanpa shared filesystem (NFS/volume bersama), beberapa replika aplikasi tidak akan melihat file `.webp` yang sama. Jalankan **satu instance aplikasi** untuk konsistensi aset gambar.
- **Health Check & Backup:** Gunakan `GET /api/workspace/webpushr/assets` atau tab **Integration Center → Webpushr → Image Storage** (Administrator) untuk memeriksa kuota aplikasi, aksesibilitas/writeability direktori, aset orphan, dan rekonsiliasi read-only **Check Storage**. Sertakan `/data/webpushr-assets` dalam prosedur backup disk eksternal (terpisah dari backup JSON workspace dan `workspace-snapshots`).
- **Scheduler Cleanup Otomatis (`02:00 WIB` / `19:00 UTC`, Belum Aktif Otomatis):** Simpan `webpushr_asset_cleanup_url` (`https://<domain>/api/cron/webpushr-asset-cleanup`) dan `webpushr_asset_cleanup_secret` (sama dengan `WEBPUSHR_CLEANUP_CRON_SECRET`) di Supabase Vault, lalu aktifkan cron template pada komentar akhir `20261220000400_webpushr_asset_cleanup.sql` secara manual setelah pengujian *Dry Run*. `pg_cron` hanya memicu HTTP endpoint terautentikasi; penghapusan binary `.webp` tetap dilakukan FynFlow pada `/data/webpushr-assets`.
