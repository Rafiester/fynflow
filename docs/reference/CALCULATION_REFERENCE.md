# Calculation Reference — FynFlow

> Terakhir diverifikasi: **2026-12-20** · Branch `main` @ `f4605e5`

Referensi tunggal seluruh formula domain aktual beserta pembulatan, penanganan nilai kosong/nol, contoh perhitungan sintetis, dan lokasi source code.

---

## 1. Master Timeline & Portofolio

| Formula | Ekspresi Aktual | Pembulatan / Empty / Zero-Denom | Source & Function |
|---|---|---|---|
| **Cell Key** | `` `${projectId}:${rowId}:${year}-${pad2(month)}-W${week}` `` | — | `src/lib/calculations/timeline.ts` `makeCellKey` |
| **W1–W4 Boundaries** | `W1: 1–7`, `W2: 8–14`, `W3: 15–21`, `W4: 22–getDaysInMonth()` | `Asia/Jakarta` | `src/lib/utils/date.ts` `DEFAULT_WEEK_BUCKETS` |
| **Next Daily Sync UTC** | `02:00:00Z` (`09:00 WIB`); maju +1 hari bila jam WIB `>= 9` | ISO string | `src/lib/utils/date.ts` `getNextDailySyncJakarta` |
| **Cell `baseCount`** | `syncedCount + historicalCount + manualCount` (entri dengan `linkedKlaarinTaskId` cocok task Klaarin di bucket sama dideduplikasi; Excel count = `entry.excel ? (entry.excel.count ?? 0) : 1`) | Integer | `src/lib/calculations/timeline.ts` `assembleTimelineCell` |
| **Cell `finalCount`** | `override.overriddenCount !== null ? override.overriddenCount : baseCount` | Integer | `src/lib/calculations/timeline.ts` `assembleTimelineCell` |
| **Heatmap Level (Baseline)** | `ratio = value / maxValue`: `0` (`null`/`<=0`/`max<=0`), `1` (`<=0.25`), `2` (`<=0.50`), `3` (`<=0.75`), `4` (`>0.75`) | Diskrit `0..4` | `src/lib/calculations/project-workload.ts` `getHeatmapLevel` |

---

## 2. Management Overview (`src/lib/calculations/management-overview.ts`)

- **Task Completion %:** `(completedTasks / eligibleTotalTasks) × 100` (unrounded; `null` bila `eligibleTotalTasks === 0`). Status dikecualikan: `cancelled`, `canceled`, `deleted`, `duplicate`, `wontfix`.
- **Share of Team Hours %:** `((actualHours × 3600) / teamTotalPeriodSeconds) × 100` (unrounded; `null` bila `actualHours === null` atau total `0`).
- **Overdue Severity:** `>= 8` hari = `"Critically overdue"`, `>= 3` hari = `"Overdue"`, `1–2` hari = `"Recently overdue"` (berdasarkan `deadline < todayWib`).
- **Project Health Precedence (`determineProjectHealth`):**
  1. `Completed` (status native `completed`/`done` atau `isArchived`)
  2. `On Hold` (status native `on_hold`/`paused`)
  3. `Data Unavailable` (`eligibleTotalTasks === 0 && (!isMapped || lastTaskSyncAt === null)`)
  4. `Completed` (`eligibleTotalTasks > 0 && completed === eligible && overdue === 0 && blocked === 0`)
  5. `At Risk` (`criticalOverdue >= 1` OR `overdue >= 3` OR `blocked >= 2` OR passed `projectDeadline` *[saat ini selalu `null`]*)
  6. `Needs Attention` (`overdue > 0` OR `blocked === 1` OR `staleReview >= 1` OR `upcomingDeadlines > 0` OR `isMapped && syncAge > 26h`)
  7. `On Track`

---

## 3. Team Workload — Klaarin Operational (`klaarin-workload.ts` & `klaarin-workload-dashboard.ts`)

- **Extract Synced Task Hours:** `days × workingHoursPerDay + hours + minutes / 60` (`null` bila semua kosong atau `days > 0 && workingHoursPerDay <= 0`).
- **WIB Overnight Time Split:** `Math.round((durationSeconds × overlapMs) / totalSpanMs)`; hari terakhir menyerap sisa pembulatan `max(0, durationSeconds - assignedSeconds)`. Timer berjalan (`is_running = true`) & `duration_seconds === null` dikecualikan (empty map).
- **Full Month Target Hours:** `(fullMonthCapacityHours × monthlyTargetPct) / 100` (`null` bila kapasitas `null`).
- **Expected Through Elapsed:** `(elapsedCapacityHours × monthlyTargetPct) / 100`.
- **Remaining Hours to Target:** `Math.max(0, fullMonthTargetHours - actualMonthHours)`.
- **Utilization / Attainment %:** `(numerator / denominator) × 100` (unrounded; `null` bila salah satu `null` atau `denominator <= 0`).
- **Weighted Team Utilization %:** `sum(actual) / sum(capacity) × 100` (hanya anggota dengan kedua nilai valid dan `capacity > 0`; tidak pernah merata-rata persentase anggota).
- **Progress Status Precedence:** `Unavailable` (leave/holiday/zero cap) → `Data Unavailable` → `Target Achieved` (`fullMonthUtil + 1e-9 >= targetPct`) → `No Logged Activity` → `On Track` (`actualMonthToCutoff + 1e-9 >= expectedThroughElapsed`) → `Behind Target Pace`.

### Contoh Perhitungan Sintetis 1 — Klaarin Operational (Desember 2026, WIB)
- **Input:** `2026-12-01` s.d. `2026-12-31`, `cutoff = 2026-12-10`, `workingDays = [1..5]`, libur `2026-12-25`, `monthlyTargetPct = 70%`, `working_hours_per_day = 8h`.
  - Hari kerja efektif bulan: `23 - 1 = 22` → `fullMonthCapacityHours = 22 × 8 = 176h`.
  - Hari kerja s.d. cutoff (1–10 Des): `8` → `elapsedMonthCapacityHours = 64h`, `remainingMonthCapacityHours = 112h`.
- **Time logs:** Entry `2026-12-01 23:00 WIB`–`2026-12-02 01:00 WIB` (`7200s`) dibagi `3600s (1h)` di `1 Des` + `3600s (1h)` di `2 Des`. Entry final lain `3–9 Des` = `54h`. Total aktual = **`56.0h`** (1 running timer dikecualikan).
- **Task estimates:** Task A `14h` + Task B `2d × 8h = 16h` + Task C kosong (`unestimatedTaskCount = 1`) → Total estimasi = **`30.0h`** (terpisah dari `56.0h` aktual).
- **Output:**
  - `actualPeriodUtilizationPct = 56 / 176 × 100 = 31.8%`
  - `estimatedAllocationPct = 30 / 176 × 100 = 17.0%` (`underallocated = true`, `< 50%`)
  - `fullMonthTargetHours = 176 × 0.70 = 123.2h`
  - `expectedHoursThroughElapsed = 64 × 0.70 = 44.8h`
  - `monthToDateUtilizationPct = 56 / 64 × 100 = 87.5%`
  - `remainingHoursToTarget = 123.2 - 56 = 67.2h` (`<= 112h`, `insufficientRemainingCapacity = false`)
  - `progressStatus = "On Track"` (`56 >= 44.8`).

---

## 4. Team Workload — Historical Manual Baseline (`src/lib/calculations/workload.ts`)

- **Distribusi Estimasi Multi-Minggu:** `(estimatedHours × overlappingWorkingDays) / taskWorkingDays.length`. Bila task jatuh seluruhnya di akhir pekan/libur, atribusi penuh jika `taskStart` dalam rentang.
- **Planned / Recorded Utilization %:** `Math.round((hours / availableCapacityHours) × 100)` (`null` bila kapasitas `<= 0`).
- **Heatmap Status:** `>100%` *Potential Overallocation*, `>=85%` *Near Capacity*, `>=45%` *Within Capacity*, `<45%` *Low Recorded Allocation*, data hilang + task aktif → *Insufficient Data*.

### Contoh Perhitungan Sintetis 2 — Baseline Multi-Minggu (Desember 2026)
- **Input:** `7h/hari`, `workingDays = [1..5]`, libur `2026-12-25` → W1=`35h` (5d), W2=`35h` (5d), W3=`35h` (5d), W4=`49h` (7d) → Total **`154.0h`**.
- Task `T1` (`2026-12-18` s.d. `2026-12-28`, `20h`): 6 hari kerja (18, 21, 22, 23, 24, 28; 25 libur).
  - W3 (18, 21 = 2d): `20 × 2/6 = 6.7h`
  - W4 (22, 23, 24, 28 = 4d): `20 × 4/6 = 13.3h`
- Time entry `2026-12-22`: `4.5h` (hanya W4).
- **Output:** `estimated = 20.0h`, `actual = 4.5h`, `remaining = 134.0h`, `plannedUtil = Math.round(20/154*100) = 13%`, `recordedUtil = Math.round(4.5/154*100) = 3%`, status `"Low Recorded Allocation"`.

---

## 5. Push Notification Report (`src/lib/calculations/push-notification-report.ts`)

- **Auto-Derivasi Identitas:** Jika tepat 1 dari `[attempts, sent, failed]` kosong & tanpa parse error: `attempts = sent + failed`, `sent = attempts - failed`, `failed = attempts - sent` (wajib `>= 0 && Number.isSafeInteger`).
- **Row Workbook CTR:** `(clicked + closed) / delivered` (`null` bila `delivered` `0`/kosong atau salah satu `clicked`/`closed` kosong).
- **Aggregate Weighted Workbook CTR:** `(Σ (clicked + closed)) / (Σ delivered)` hanya atas baris valid (`delivered > 0`, `clicked !== null`, `closed !== null`).
- **Comparison `ctrDiffers`:** `Math.round(ctr * 1000) !== Math.round(sourceCtr * 1000)`.
- **Format Tampilan (`report-grid.tsx`):** Sejak Phase 8.3, `formatCtr()` memformat rasio langsung ke **2 desimal persen** tanpa pembulatan perantara `0.1%` (mis. `0.247402 → "24.74%"`, `0.43846 → "43.85%"`). Perbandingan `ctrDiffers` tetap memakai `Math.round(v * 1000)` untuk kompatibilitas workbook legacy.
- **Ranking Top 3 / Bottom 3:** Hanya baris dengan `name.trim() !== ""` dan `clicked !== null`. Tie-breaker: urutan baris asli (`a.order - b.order`).

### Contoh Perhitungan Sintetis 3 — Push Notification Report
- Row A: `attempts="", sent=100, failed=5, delivered=90, clicked=18, closed=27, sourceCtr="50%"` → `attempts=105`, `ctr=45/90=0.50` (`50.00%`).
- Row B: `attempts=50, sent=48, failed=2, delivered=40, clicked=2, closed=10, sourceCtr="35%"` → `ctr=12/40=0.30` (`30.00%`, `ctrDiffers=true`).
- Row C: `attempts=20, sent=20, failed=0, delivered=20, clicked=5, closed=""` → `ctr=null`.
- Total: `attempts=175, sent=168, failed=7, delivered=150, clicked=25, closed=37`. Weighted CTR: `(45+12)/(90+40) = 57/130 ≈ 0.43846` (`43.80%`).
- Top 3: `[A(18), C(5), B(2)]`; Bottom 3: `[B(2), C(5), A(18)]`.

---

## 6. Email Marketing Report — 10 Metrik Mailjet (`src/lib/calculations/mailjet.ts`)

`delivered = counts.sent` (`MessageSentCount`). `rate(n, d) = (n===null || d===null || d===0) ? null : n/d`. Format `en-US` 2 desimal (`null → "—"`).

| # | Label | Count Field | Rate Formula | Contoh (`total=1000, sent=980, open=245, click=49, soft=12, hard=5, blk=3, unsub=2, spam=1, def=0`) |
|---|---|---|---|---|
| 1 | Total Email Sent | `total` | `—` | `1,000` (`—`) |
| 2 | Delivered | `sent` | `delivered / total` | `980` (`98.00%`) |
| 3 | Opened | `opened` | `opened / delivered` | `245` (`25.00%`) |
| 4 | Clicked | `clicked` | `clicked / opened` (**CTOR**) | `49` (`20.00%`) |
| 5 | Soft Bounced | `softBounced` | `softBounced / total` | `12` (`1.20%`) |
| 6 | Hard Bounced | `hardBounced` | `hardBounced / total` | `5` (`0.50%`) |
| 7 | Blocked | `blocked` | `blocked / total` | `3` (`0.30%`) |
| 8 | Unsub | `unsubscribed` | `unsubscribed / delivered` | `2` (`0.20%`) |
| 9 | Spam | `spam` | `spam / delivered` | `1` (`0.10%`) |
| 10 | Retrying | `deferred` | `deferred / total` | `0` (`0.00%`) |
