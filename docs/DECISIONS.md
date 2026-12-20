# Architecture Decision Records (ADR) — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Keputusan arsitektur penting yang ditemukan langsung dari implementasi, migrasi, dan riwayat Git. Jika alasan historis eksplisit tidak tertulis di repo, ditandai sebagai *Inferred from implementation*.

---

### ADR-001: Prinsip Zero-AI Deterministik
- **Status:** Accepted (Active)
- **Context:** Pelaporan portofolio dan evaluasi beban kerja membutuhkan akurasi yang dapat diaudit tanpa halusinasi.
- **Decision:** Melarang seluruh integrasi AI, LLM, API key AI, maupun generasi komentar/klasifikasi otomatis.
- **Rationale:** Keandalan audit dan privasi data internal (`AGENTS.md`).
- **Consequences:** Semua pemetaan, kesehatan proyek, dan catatan bersumber eksplisit/deterministik; judul tugas ditampilkan verbatim.
- **Related:** [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md), [BUSINESS_RULES.md](BUSINESS_RULES.md).

### ADR-002: Hybrid Multi-Source dengan Pemisahan Tabel `manual_overrides`
- **Status:** Accepted (Active)
- **Context:** Data historis Excel, sinkronisasi Klaarin, dan penyesuaian manual PM harus hidup berdampingan tanpa saling menimpa.
- **Decision:** Pisahkan `source` (`excel`/`klaarin`/`manual`) dan simpan override pada `public.manual_overrides` keyed by `cell_key`. Lindungi baris/entri Excel via trigger `app_security.protect_excel_source()`.
- **Rationale:** *Inferred from migrations M1, M4, M12.* Menjamin sinkronisasi/impor ulang tidak merusak angka/komentar pelaporan manual maupun mencemari beban kerja tim.
- **Consequences:** Agregasi timeline membutuhkan penggabungan (`buildTimelineIndex`) dan deduplikasi eksplisit `linked_klaarin_task_id`.
- **Related:** [DATABASE.md](DATABASE.md), [features/MASTER_TIMELINE.md](features/MASTER_TIMELINE.md).

### ADR-003: Single-Tenant Workspace (`default`) per Proyek Supabase
- **Status:** Accepted (Active)
- **Context:** FynFlow melayani pelaporan internal satu organisasi.
- **Decision:** Menggunakan singleton `workspace_id = 'default'` (bukan multi-tenant SaaS); pemisahan staging/produksi dilakukan melalui proyek Supabase terpisah.
- **Rationale:** *Inferred from M8/M9/M17/M20 & `ALTARE_DEPLOYMENT.md`.* Menyederhanakan RLS, backup, dan migrasi.
- **Consequences:** Jika suatu saat butuh multi-workspace, 17+ tabel inti perlu kolom `workspace_id` + migrasi RLS besar.

### ADR-004: Tabel Server-Only untuk Integrasi Eksternal (Revoke `anon`/`authenticated`)
- **Status:** Accepted (Active)
- **Context:** Token OAuth Klaarin, kredensial Mailjet, serta cache operasional memerlukan isolasi ketat dari browser.
- **Decision:** Aktifkan RLS tanpa policy pada seluruh 4 tabel Mailjet dan 14 tabel Klaarin operasional, cabut seluruh hak dari `anon`/`authenticated`, dan akses hanya lewat server Next.js (`service_role`).
- **Rationale:** *Inferred from M9–M11, M17–M21.* Defense-in-depth agar kebocoran JWT client tidak pernah mengekspos kredensial maupun data eksternal mentah.
- **Consequences:** Semua pembacaan/tulis integrasi harus melalui API route handler Next.js yang memvalidasi `requireActiveUser()`.
- **Related:** [SECURITY.md](SECURITY.md), [DATABASE.md](DATABASE.md).

### ADR-005: Enkripsi Kredensial AES-256-GCM dengan Context-Bound AAD
- **Status:** Accepted (Active)
- **Context:** Kredensial pihak ketiga harus aman *at rest* di PostgreSQL maupun filesystem lokal.
- **Decision:** Gunakan Node.js `crypto` `aes-256-gcm` (12B IV, 16B tag) dengan AAD terikat workspace/scope/versi (`pm-cortex:mailjet:v<n>:default:<sha256>` dan `["fynflow:klaarin:v1", wsId, scope]`). Mailjet mendukung rotasi kunci `v1`→`v<n>`.
- **Rationale:** Mencegah serangan *ciphertext transplant* lintas akun/konteks. Prefix `pm-cortex:mailjet:` dipertahankan demi kompatibilitas data tersimpan.
- **Consequences:** Kehilangan kunci enkripsi membutuhkan penyimpanan ulang API Key dari UI (data kampanye historis tetap aman).
- **Related:** [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md), [SECURITY.md](SECURITY.md).

### ADR-006: Browser-Side Export Rendering (Tanpa Chromium Headless Server)
- **Status:** Accepted (Active)
- **Context:** Ekspor PNG, ZIP, PowerPoint (`.pptx`), dan XLSX harus berjalan ringan di Altare.gg maupun Vercel serverless.
- **Decision:** Lakukan sanitasi HTML & fetch gambar SSRF-safe di server, lalu jalankan rendering visual (`html2canvas`, Canvas 2D), ZIP (`JSZip`), PPTX (`PptxGenJS` native editable tables), dan XLSX (`ExcelJS`) di **browser pengguna**.
- **Rationale:** Menghindari biaya/memori Puppeteer/Chromium dan batas disk serverless.
- **Consequences:** Ekspor batch sangat besar bergantung pada RAM browser pengguna.
- **Related:** [features/EMAIL_MARKETING_REPORT.md](features/EMAIL_MARKETING_REPORT.md), [features/PUSH_NOTIFICATION_REPORT.md](features/PUSH_NOTIFICATION_REPORT.md).

### ADR-007: Live Klaarin Read-Only MCP + `pg_cron` (Bukan Mock-Only / Edge Function)
- **Status:** Accepted (Active)
- **Context:** Dokumentasi awal merencanakan Edge Functions (`klaarin-daily-sync`) dan REST API Klaarin.
- **Decision:** Implementasi aktual (commits `96d3ea0`–`db9a65f`, M17–M21) memakai **`@modelcontextprotocol/sdk` (MCP Streamable HTTP + OAuth 2.1 PKCE + Refresh Token)** terhadap `https://api.klaarin.com/mcp`, dengan **`pg_cron` + `pg_net` + Vault** memanggil `POST /api/cron/klaarin-daily-sync` pada `0 2 * * *` UTC (`09:00 WIB`).
- **Rationale:** *Inferred from Git history & M17–M20.* Memanfaatkan server MCP resmi Klaarin dengan izin read-only ter-scope dan menghindari kode terpisah di Deno Edge Functions.
- **Consequences:** Dokumentasi lama (`supabase/functions/README.md`, `KLAARIN_INTEGRATION.md`, `README.md`) menjadi usang dan sudah direkonsiliasi di [BASELINE_AUDIT.md](BASELINE_AUDIT.md).

### ADR-008: Snapshot Impor Excel Immutabel di Supabase Storage (Bucket Privat)
- **Status:** Accepted (Active)
- **Context:** Deployment serverless (Vercel) tidak memiliki volume disk persisten untuk menyimpan snapshot pra-impor Excel.
- **Decision:** Tambahkan backend `supabase` (`WORKSPACE_SNAPSHOT_BACKEND=supabase`, default bila `VERCEL=1`) menggunakan bucket privat `workspace-snapshots` (M16) dengan verifikasi ulang checksum SHA-256 sebelum RPC mutasi.
- **Rationale:** Memastikan pemulihan deterministik sebelum merge/replace Excel tanpa membuka URL publik/signed URL.
- **Consequences:** Endpoint `POST /api/workspace/migrate` belum diselaraskan ke bucket ini (lihat `TD-06`).

### ADR-009: Altare.gg sebagai Target Produksi Utama (Vercel Alternatif)
- **Status:** Accepted (Active)
- **Context:** Proses Node.js persisten lebih cocok untuk SSE in-memory Mailjet, batas upload 8 MiB Excel, dan volume snapshot `WORKSPACE_DATA_DIR`.
- **Decision:** Menetapkan Altare.gg (Docker Apps / App Hosting / Sandbox) sebagai target utama; Vercel tetap didukung dengan batasan request 4,5 MB, `maxDuration`, dan snapshot Supabase Storage.
- **Rationale:** Dokumen `ALTARE_DEPLOYMENT.md` & `VERCEL_DEPLOYMENT.md`.
- **Consequences:** Next.js tetap bebas ketergantungan Vercel SDK/Analytics/Cron.

### ADR-010: Penggunaan `next/proxy.ts` Tanpa Menjaga `/api/*`
- **Status:** Accepted (Active)
- **Context:** Next.js 16 menggantikan konvensi middleware dengan `src/proxy.ts`; route handler API perlu mengembalikan kode JSON `401/403` alih-alih redirect HTML ke `/login`.
- **Decision:** `src/proxy.ts` hanya menjaga route halaman dan melewatkan `/api/*` sehingga setiap route handler memanggil `requireActiveUser()`.
- **Rationale:** *Inferred from `src/proxy.ts:34`.*
- **Consequences:** Route API baru **wajib** menyertakan auth/role check eksplisit sejak awal agar tidak terbuka secara tidak sengaja.

### ADR-011: Proteksi `last_active_administrator` di Trigger PostgreSQL
- **Status:** Accepted (Active)
- **Context:** Mencegah workspace terkunci tanpa Administrator akibat race condition atau penghapusan tak sengaja.
- **Decision:** Selain validasi aplikasi, tambahkan trigger `BEFORE DELETE OR UPDATE OF role, status` (`app_security.protect_last_active_administrator`) dengan lock `FOR SHARE` (M15).
- **Rationale:** Menjamin invariant atomik di level database.

### ADR-012: Mempertahankan Identifier Legacy `pm-cortex`
- **Status:** Accepted (Active)
- **Context:** Rebranding dari PM Cortex ke FynFlow terjadi setelah ada data pengguna, `localStorage`, migrasi SQL, dan ciphertext Mailjet.
- **Decision:** Tidak mengganti nama paket `pm-cortex`, nama file M1, kunci `localStorage`, maupun AAD `pm-cortex:mailjet:...`.
- **Rationale:** Kompatibilitas mundur penuh tanpa risiko memutus dekripsi kredensial atau preferensi browser.

### ADR-013: Zero Supabase Storage untuk Gambar Campaign Webpushr (Filesystem Persisten)
- **Status:** Superseded by **ADR-014** *(riwayat keputusan dipertahankan)*
- **Context:** Gambar notifikasi Webpushr berukuran kecil (WebP maks 500 px / 2 MB) dan memerlukan penyimpanan sementara tanpa menambah subscription/ketergantungan object storage baru maupun membebani Supabase Storage.
- **Decision:** **Zero Supabase Storage** untuk gambar campaign Webpushr. Binary `.webp` disimpan pada direktori filesystem persisten terdedikasi (`WEBPUSHR_ASSET_DIR`, mis. `/data/webpushr-assets` di Altare atau `.local/webpushr-assets` di lokal), sedangkan Supabase PostgreSQL hanya menyimpan metadata, checksum SHA-256, `public_token`, dan referensi `image_asset_id`. Bucket privat `workspace-snapshots` tetap dipertahankan tanpa perubahan.
- **Rationale:** Keputusan awal owner pada Phase 3.2 sebelum kebutuhan deployment serverless/Vercel tanpa persistent disk dievaluasi ulang.
- **Consequences:** Digantikan oleh ADR-014 pada Phase 3.4; implementasi filesystem tetap dipertahankan sebagai adapter opsional.
- **Related:** [ALTARE_DEPLOYMENT.md](ALTARE_DEPLOYMENT.md), [reference/STORAGE_LIFECYCLE.md](reference/STORAGE_LIFECYCLE.md), [features/PUSH_NOTIFICATION_CAMPAIGNS.md](features/PUSH_NOTIFICATION_CAMPAIGNS.md).

### ADR-014: Supabase Storage sebagai Default Hosted Image Storage Webpushr (Multi-Provider)
- **Status:** Accepted (Active — Owner Decision, Phase 3.4)
- **Context:** Deployment hosted tanpa persistent disk (termasuk Vercel serverless) tidak cocok mengandalkan filesystem lokal, sementara owner ingin tetap menjaga fleksibilitas penyimpanan lokal untuk development maupun host ber-volume persisten.
- **Decision:** Menggantikan ADR-013: **Supabase Storage privat (`webpushr-campaign-images`, `image/webp`, maks `2 MB`, server-side only via official Storage API)** menjadi default hosted image storage untuk Webpushr. Adapter **`filesystem`** tetap dipertahankan untuk local loopback development dan host ber-volume persisten (`WEBPUSHR_ASSET_DIR`). Administrator dapat memilih provider (`"supabase" | "filesystem"`) di UI tanpa migrasi file otomatis; setiap aset selalu dibaca/dihapus dari provider asalnya (`storage_provider`, `storage_bucket`). Altare U3, MinIO, AWS S3, Cloudflare R2, dan generic S3-compatible ditunda sebagai opsi masa depan. Bucket privat `workspace-snapshots` tidak diubah.
- **Rationale:** Menghilangkan ketergantungan wajib terhadap persistent mounted disk di produksi tanpa menambah subscription/dependency baru, sambil tetap menjaga gambar draft privat di balik autentikasi dan URL publik stabil lewat proxy server `/api/webpushr/images/[publicToken]`.
- **Consequences:** Tidak ada silent fallback antarprovider; lingkungan serverless menonaktifkan opsi filesystem. Deployment hosted wajib menerapkan migrasi `20261220000500_webpushr_supabase_storage.sql`.
- **Related:** [SUPABASE_SETUP.md](SUPABASE_SETUP.md), [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md), [integrations/WEBPUSHR.md](integrations/WEBPUSHR.md), [reference/STORAGE_LIFECYCLE.md](reference/STORAGE_LIFECYCLE.md).

### ADR-015: Optional Object Storage Integration (S3-Compatible) & Pluggable SigV4 Signer
- **Status:** Accepted (Active — Owner Decision, Phase 5.6)
- **Context:** Owner memiliki bucket Altare U3 dan menginginkan dukungan S3-compatible (Altare U3, AWS S3, Cloudflare R2, MinIO, Custom S3) sebagai provider integrasi independen tanpa membuang default Supabase Storage maupun Local Filesystem, dan tanpa menginstal AWS SDK penuh.
- **Decision:** Menambahkan **Object Storage** sebagai provider keempat opsional di Integration Center (`/integration#object-storage`) dengan tabel server-only `object_storage_connections` (`20261220000800_object_storage_connections.sql`), enkripsi provider-specific AES-256-GCM (`OBJECT_STORAGE_CREDENTIAL_ENCRYPTION_KEY`), dan adapter `object_storage` pada `AssetStorageAdapter`. **Supabase Storage** tetap default hosted dan **Local Filesystem** tetap default lokal. Karena repository belum memiliki dependency SigV4, signing diekspos melalui interface `S3RequestSigner` (fail-closed) tanpa menulis kriptografi SigV4 manual; dependency ringan yang direkomendasikan adalah **`aws4fetch`**.
- **Rationale:** Menjaga aplikasi tetap ringan, aman terhadap SSRF/redirect leakage, tidak terikat satu host deployment, serta menjaga histori ADR-013 dan ADR-014 tetap utuh.
- **Consequences:** Penambahan koneksi tidak pernah mengganti provider default secara otomatis. Aset yang sudah tersimpan tetap terikat pada `storage_provider` + `storage_connection_id` asal; perubahan lokasi diblokir bila ada aset terkelola. Live testing membutuhkan persetujuan instalasi `aws4fetch`.
- **Related:** [integrations/OBJECT_STORAGE.md](integrations/OBJECT_STORAGE.md), [integrations/PROVIDER_ARCHITECTURE.md](integrations/PROVIDER_ARCHITECTURE.md), [reference/STORAGE_LIFECYCLE.md](reference/STORAGE_LIFECYCLE.md).
