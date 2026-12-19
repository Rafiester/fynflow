# Data Flow Diagrams — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Diagram Mermaid terpisah per proses utama untuk memvisualisasikan alur data end-to-end berdasarkan implementasi aktual.

---

## 1. Authentication & Session Flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as src/proxy.ts
  participant SA as Supabase Auth
  participant S as readUserContext()
  participant DB as public.user_profiles

  B->>P: GET /timeline
  P->>SA: auth.getUser() (validasi server)
  alt Tidak terautentikasi
    P-->>B: 302 /login?next=/timeline
  else Terautentikasi
    P->>DB: SELECT role, status
    alt profil kosong / deactivated
      P->>SA: auth.signOut()
      P-->>B: 302 /login?error=deactivated
    else invited / active
      P-->>B: Lanjut ke DashboardLayout
      DashboardLayout->>S: getAuthenticatedUserContext()
      opt status === "invited" & SUPABASE_SECRET_KEY ada
        S->>DB: Admin UPDATE status='active' WHERE status='invited'
      end
      S-->>B: Render AppShell + AuthProvider
    end
  end
```

---

## 2. Workspace Data Loading & Revision Check

```mermaid
flowchart LR
  Layout["DashboardLayout"] --> Store["ReportingStoreProvider"]
  Store --> Check{"needsReportingWorkspace?"}
  Check -->|"Local / /timeline / /settings"| Get["GET /api/workspace/dataset"]
  Check -->|"/overview / /workload / /users / /tools"| Lazy["Lazy / Dedicated APIs"]
  Get -->|"Hosted"| Rev1["sharedRevision() + loadSharedWorkspaceDataset() (16 tabel)"]
  Rev1 --> ReCheck{"Revisi sama?"}
  ReCheck -->|"Tidak"| C409["409 Conflict"]
  ReCheck -->|"Ya"| OK["200 { dataset, revision, accountId }"]
  Get -->|"Local"| LocalFS["<dataDir>/workspace/dataset.json"]
  Store -.->|"visibilitychange (30s cooldown)"| Head["HEAD /api/workspace/dataset"]
```

---

## 3. Master Timeline Editing & Override Protection

```mermaid
sequenceDiagram
  participant U as User
  participant Grid as MasterTimelineView
  participant Store as ReportingStoreProvider
  participant Repo as mockReportingRepository
  participant API as PUT /api/workspace/dataset
  participant RPC as save_workspace_edits()

  U->>Grid: Edit angka/komentar/warna sel
  Grid->>Store: Mutate (optimistic)
  Store->>Repo: Transform pure dataset (manualOverrides[])
  Store->>API: Serial write queue + expectedWorkspaceUpdatedAt
  API->>API: protectExcelEntries() + cek accountId & role
  API->>RPC: Diff 10 tabel + removed_overrides + cek workspace_records_revision()
  alt Revisi berubah
    RPC-->>API: 40001 conflict
    API-->>Store: 409 -> rollback ke savedDataset
  else Sukses
    RPC-->>API: Revisi baru
    API-->>Store: 200 { revision }
  end
```

---

## 4. Klaarin Synchronization (OAuth + Scheduled Daily Cron)

```mermaid
flowchart TB
  Admin["Administrator"] -->|"POST /api/workspace/klaarin 'connect'"| OAuth["OAuth 2.1 + PKCE + Encrypted Cookie"]
  OAuth --> CB["GET /api/workspace/klaarin/callback"]
  CB --> Conn["public.klaarin_mcp_connection (AES-256-GCM)"]

  Cron["pg_cron 'klaarin-daily-sync' (0 2 * * * UTC = 09:00 WIB)"] --> Net["pg_net HTTP POST (timeout 10s)"]
  Net --> Route["POST /api/cron/klaarin-daily-sync (Bearer timingSafeEqual)"]
  Manual["Admin Run Now"] --> SchedRoute["POST /api/workspace/klaarin/schedule"]
  Route --> Orch["runScheduledKlaarinSync()"]
  SchedRoute --> Orch
  Orch --> S1["1. projects -> klaarin_project_directory"]
  S1 --> S2["2. teams -> klaarin_teams/members/memberships"]
  S2 --> S3["3. calendar -> klaarin_calendar_holidays"]
  S3 --> S4["4. workload -> klaarin_workload_snapshots"]
  S4 --> S5["5. timeLogs -> klaarin_time_entries"]
  S5 --> S6["6. tasks -> klaarin_task_directory (44s budget)*"]
```

*\*Catatan Audit P0: kegagalan `syncTaskProject` pada langkah 6 saat ini tertelan diam-diam di `scheduled-sync.ts:265`.*

---

## 5. Team Workload Calculation Flow

```mermaid
flowchart LR
  Req["GET /api/workload/dashboard"] --> Sel["readKlaarinWorkloadDashboard() (12 tabel)"]
  Sel --> BFS["resolveDescendantTeamIds() (BFS)"]
  Sel --> Time["allocateTimeEntrySecondsByJakartaDay() (UTC+7 split, skip running)"]
  Sel --> Cap["Snapshot capacity OR effectiveWorkingDays * hoursPerDay"]
  Sel --> Est["extractSyncedTaskHours() (null jika kosong)"]
  BFS --> Calc["computeKlaarinWorkloadDashboard()"]
  Time --> Calc
  Cap --> Calc
  Est --> Calc
  Calc --> Out["Summary (weighted util), Members, Daily Trend, Project Dist, Drilldown"]
```

---

## 6. Mailjet Synchronization & Creative Rendering

```mermaid
sequenceDiagram
  participant UI as Email Report / Integration
  participant API as POST /api/workspace/mailjet
  participant SSE as sync-stream.ts (in-memory)
  participant MJ as Mailjet REST API v3
  participant DB as Supabase PostgreSQL
  participant Img as creative-images.ts

  UI->>API: POST { action: "sync", period } (Accept: text/event-stream)
  API->>DB: Dekripsi AES-256-GCM + acquire lease
  API->>SSE: Register run (409 jika aktif)
  API->>MJ: GET campaignoverview + statcounters (batch 3, retry 429)
  SSE-->>UI: data: { type: "progress" } (keep-alive 15s)
  API->>DB: commit_mailjet_campaign_sync(lease, campaigns)
  SSE-->>UI: data: { type: "complete", count }

  UI->>API: GET ?creative=<id>
  API->>MJ: campaign -> campaigndraft -> detailcontent
  API->>Img: Fetch https://*.mjt.lu (IPv4 unicast pin, TLS SNI, magic-byte, 1.5MB)
  API->>API: parse5 allowlist + strip pixels + CSP meta
  API->>DB: Cache ke mailjet_creatives
  API-->>UI: { status: "ready", creative } -> <iframe sandbox="">
```

---

## 7. Push Notification Reporting Flow

```mermaid
flowchart LR
  Input["Manual Edit / Bulk Paste TSV"] --> Parse["paste.ts (RFC TSV + shape detection)"]
  Parse --> Map["PasteDialog (jika ambigu/duplikat)"]
  Map --> Val["source-values.ts (parseCount/CTR/SentAt)"]
  Val --> Calc["push-notification-report.ts (auto-derive, warnings, Workbook CTR, Top/Bottom 3)"]
  Calc --> Draft["use-report-draft.ts (pending queue + beforeunload)"]
  Draft --> API["PUT /api/workspace/push-notification-report (optimistic UUID)"]
  API --> Store["push_notification_reports / <dataDir>/push-notifications/v1/"]
  Calc --> Export["export-ranking-visuals.ts (3x Canvas 2D PNG)"]
```

---

## 8. Excel Import Flow (Merge / Scoped Replace)

```mermaid
sequenceDiagram
  participant Admin as Administrator
  participant API as POST /api/workspace/excel-import
  participant OOXML as ooxml-package.ts + parse-timeline.ts
  participant Snap as workspace-snapshots / backups/
  participant RPC as apply_timeline_import*

  Admin->>API: action="review" (XLSX <= 8 MiB)
  API->>OOXML: Safe ZIP + saxes (no DOCTYPE/VBA, streaming cap)
  API-->>Admin: { book, base, revision }
  Admin->>API: action="confirm" (options, fingerprint, revision)
  API->>Snap: Upload immutable JSON + re-download verifikasi SHA-256
  API->>RPC: Lock 8 tabel + cek timeline_import_revision() + delta upsert (+ scoped delete)
  API->>API: Verifikasi baris import_batches (503 jika gagal)
  API-->>Admin: { batch, skipped, snapshotId }
```

---

## 9. Backup, Restore & Local-to-Supabase Migration

```mermaid
flowchart LR
  Settings["Settings -> Data & Backup"] --> Backup["GET /api/workspace/backup"]
  Backup --> JSON["FynFlow_Backup_YYYY-MM-DD.json (dataset + pushReports + mailjet)"]
  JSON --> CLI["scripts/restore-workspace.mjs -> direktori privat baru (0700/0600 + SHA-256)"]
  JSON --> Mig["POST /api/workspace/migrate (Admin)"]
  Mig --> LocalSnap["snapshotWorkspace() ke WORKSPACE_DATA_DIR/backups/*"]
  LocalSnap --> MigRPC["RPC migrate_workspace_snapshot() (ON CONFLICT DO NOTHING + EXCEPT ALL)"]
```

*\*Catatan P1: ketergantungan `snapshotWorkspace()` ke filesystem lokal membuat endpoint migrate gagal pada serverless tanpa `WORKSPACE_DATA_DIR`.*

---

## 10. Credential Encryption Architecture (Mailjet & Klaarin)

```mermaid
flowchart TB
  subgraph Mailjet["Mailjet (v1 / v2 rotation)"]
    MK["MAILJET_CREDENTIAL_ENCRYPTION_KEY[_V<n>] (32B base64)"] --> MC["AES-256-GCM (12B IV, 16B tag)"]
    MAAD["AAD: pm-cortex:mailjet:v<n>:default:<sha256(apiKey)>"] --> MC
    MC --> MDB["mailjet_connection.credentials_ciphertext / .local/mailjet-credentials/"]
  end
  subgraph Klaarin["Klaarin MCP (v1)"]
    KK["KLAARIN_MCP_ENCRYPTION_KEY (32B base64)"] --> KC["AES-256-GCM (12B IV, 16B tag)"]
    KAAD["AAD: [fynflow:klaarin:v1, workspaceId, oauth:<uid>:<origin> | grant:<grantId>]"] --> KC
    KC --> KDB["fynflow-klaarin-oauth cookie / klaarin_mcp_connection.access_ciphertext"]
  end
```
