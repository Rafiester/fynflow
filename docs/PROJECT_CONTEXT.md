# Project Context — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

---

## 1. Identitas Produk

- **Nama:** **FynFlow** (*sebelumnya PM Cortex*; tagline: *"Less Chaos. More Flow."*)
- **Kategori:** Internal **Operational Intelligence Platform** untuk pelaporan portofolio proyek, utilisasi beban kerja tim, analitik operasional, pelaporan kampanye, dan integrasi layanan.
- **Nama Paket Legacy:** `pm-cortex` (`package.json`). Prefix legacy `pm-cortex` masih dipertahankan pada sejumlah kunci `localStorage`, nama file migrasi awal, AAD enkripsi Mailjet (`pm-cortex:mailjet:...`), dan kelas CSS agar tidak merusak data/kredensial tersimpan.

## 2. Tujuan Bisnis & Pengguna Sasaran

FynFlow menyatukan data pelaporan operasional lintas tim IT/product agar:
1. **Executive Management (`management_viewer`)** dapat memantau kesehatan proyek, progres target beban kerja bulanan (`70%` default), serta laporan kampanye secara cepat tanpa akses mutasi.
2. **Project Manager (`project_manager`)** dapat mengelola Master Timeline mingguan/bulanan, catatan rich-text, manual override, Push Notification Report, serta memicu sinkronisasi Mailjet.
3. **Administrator (`administrator`)** memiliki kontrol penuh atas master data, integrasi (Klaarin MCP & Mailjet), impor Excel transaksional di mode Supabase, manajemen pengguna, backup/migrasi, dan pengaturan workspace.

## 3. Batasan Produk (Product Boundaries)

- **Bukan alat manajemen tugas operasional:** Eksekusi tugas harian, penugasan, dan timer tetap berada di **Klaarin**.
- **Prinsip Zero-AI:** Seluruh operasi berjalan deterministik **tanpa** AI, LLM, API key AI, maupun generasi teks/komentar/klasifikasi otomatis. Komentar dan judul tugas sumber ditampilkan apa adanya.
- **Tidak ada surveilans karyawan:** Tidak menampilkan label penghakiman (mis. "idle"/"unproductive"). Waktu kosong hanya ditandai `Unestimated`, `No Logged Activity`, atau `Data Unavailable`.
- **Tidak ada pembuatan/modifikasi di Klaarin:** Koneksi Klaarin MCP bersifat **read-only**.
- **Tidak ada integrasi CI/CD, chat, atau Kanban/sprint.**

## 4. Terminologi Inti

| Istilah | Definisi Aktual |
|---|---|
| **Workspace `default`** | FynFlow dirancang sebagai aplikasi **single-tenant / single-workspace** per proyek Supabase (`workspace_id = 'default'`). |
| **W1–W4 Buckets** | Pembagian minggu tetap berbasis `Asia/Jakarta` (WIB): `W1` (1–7), `W2` (8–14), `W3` (15–21), `W4` (22–akhir bulan). |
| **Source A (`excel`)** | Baseline historis yang diimpor dari workbook `.xlsx` Master Timeline (dilindungi trigger DB `protect_excel_source`). |
| **Source B (`klaarin`)** | Data operasional tersinkronisasi read-only dari Klaarin MCP (project directory, task directory, teams, time entries, workload snapshots, holidays). |
| **Source C (`manual`)** | Proyek standalone, baris manual, aktivitas ad-hoc, catatan rich-text, dan override pelaporan. |
| **Manual Override** | Penimpaan angka pelaporan, komentar, atau warna sel pada tabel terpisah `manual_overrides` keyed by `cell_key`. Tidak pernah mengubah data sumber maupun workload. |
| **Linked Task Deduplication** | Penautan eksplisit catatan Excel/manual ke `klaarinTaskId` (`linked_klaarin_task_id`) untuk mencegah penghitungan ganda. |
| **Account Scope (Mailjet)** | Hash SHA-256 dari API Key Mailjet untuk mempartisi kampanye, kreatif, dan AAD enkripsi per akun. |
| **Workbook CTR (Push Report)** | Rumus laporan internal `(clicked + closed) / delivered` — berbeda dari *click rate* biasa (`clicked / delivered`). |
| **CTOR (Email Report)** | Click-to-Open Rate: `clicked / opened`. |

## 5. Alur Kerja Utama

1. **Pelaporan Timeline:** Impor baseline `.xlsx` (opsional, transaksional + snapshot pra-impor) → edit catatan/warna/manual override mingguan di Master Timeline → ekspor laporan `.xlsx`.
2. **Pemantauan Operasional Klaarin:** Admin menghubungkan Klaarin MCP via OAuth 2.1 + PKCE → sync *Projects* & *Mapping* → sync *Teams*, *Calendar*, *Workload*, *Time Logs*, *Tasks* (manual atau via `pg_cron` 09:00 WIB) → tampil di *Dashboard (Operations)* dan *Team Workload*.
3. **Pelaporan Email Marketing (Mailjet):** Admin menyimpan API Key/Secret terenkripsi → Admin/PM menjalankan *Sync Now* (SSE) → pratinjau kreatif terisolasi & crop CTA 16:9 → ekspor PNG / ZIP / PPTX (editable table).
4. **Pelaporan Push Notification:** Input manual / paste TSV per periode `YYYY-MM` → auto-derivasi & validasi peringatan → peringkat Top 3 & Bottom 3 → ekspor PNG.
5. **Backup & Migrasi:** Ekspor JSON lokal di Settings → uji restore dengan `scripts/restore-workspace.mjs` → migrasi terkontrol ke Supabase oleh Administrator.

## 6. Integrasi Saat Ini & Kandidat Berikutnya

- **Klaarin MCP (Hosted: Implemented Read-Only; Lokal: Mock Mode)** — detail di [integrations/KLAARIN.md](integrations/KLAARIN.md).
- **Mailjet REST API v3 (Implemented — Hosted & Local Loopback)** — detail di [integrations/MAILJET.md](integrations/MAILJET.md).
- **Webpushr (Planned — Not Implemented)** — kandidat pengembangan berikutnya untuk penjadwalan & sinkronisasi push notification, didokumentasikan di [proposals/WEBPUSHR_INTEGRATION.md](proposals/WEBPUSHR_INTEGRATION.md).

## 7. Local Mode vs Hosted Mode

| Aspek | Local Mode (Tanpa Supabase) | Hosted Mode (Supabase) |
|---|---|---|
| Aktivasi | `NODE_ENV=development` + Supabase kosong + loopback ketat (`allowsLocalMailjet`) | `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` valid |
| Autentikasi | Dilewati (role efektif `administrator`) | Wajib login Supabase Auth + `public.user_profiles` (`active`) |
| Workspace & Push Storage | Filesystem privat (`WORKSPACE_DATA_DIR` atau `.local/`) | PostgreSQL + RLS + RPC transaksional |
| Snapshot Impor Excel | `<dataDir>/backups/` | Bucket privat `workspace-snapshots` (default di Vercel) atau `WORKSPACE_DATA_DIR` |
| Klaarin | Mock UI (`KlaarinWorkspace`) | Live MCP OAuth 2.1 + PKCE + `pg_cron` |
| Mailjet | `.local/mailjet-credentials/` (v1 key) atau env vars | `public.mailjet_connection` (versioned AES-256-GCM) |

## 8. Batasan Arsitektural Penting

- `src/proxy.ts` **tidak** menjaga rute `/api/*`; seluruh keamanan API wajib diterapkan langsung di masing-masing route handler.
- Next.js `next.config.ts` menolak `next start` produksi apabila `NEXT_PUBLIC_APP_URL` bukan `https://`, konfigurasi Supabase tidak lengkap, atau `WORKSPACE_DATA_DIR` tidak writable (ketika snapshot backend bukan `supabase`).
- Seluruh ekspor PNG, ZIP, PPTX, dan XLSX (untuk report) dijalankan di **browser pengguna** (tanpa Chromium headless di server).
- Sesi progres SSE Mailjet disimpan *in-memory* per proses Node.js (`globalThis.pmCortexMailjetStreams`).
