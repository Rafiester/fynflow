import { randomUUID } from "node:crypto";
import { usesSupabaseImportSnapshots } from "@/lib/persistence/snapshot-backend";
import { assertWorkspace } from "@/lib/persistence/workspace";
import { snapshotWorkspace } from "@/services/local/private-file";
import { NextResponse, type NextRequest } from "next/server";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import { saveExcelImportSnapshot } from "@/services/supabase/excel-import-snapshot";
import {
  loadSharedWorkspaceDataset,
  migrateLocalDatasetToSupabase,
} from "@/services/supabase/workspace-service";
import type { ReportingDataset } from "@/types/domain";

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: { dataset?: ReportingDataset; confirmed?: boolean };
  try {
    body = (await request.json()) as { dataset?: ReportingDataset };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    if (body.confirmed !== true) throw Error();
    assertWorkspace(body.dataset);
  } catch {
    return NextResponse.json(
      { error: "Valid local dataset backup JSON is required." },
      { status: 400 }
    );
  }

  try {
    const admin = createSupabaseAdminClient();
    const targetDataset = await loadSharedWorkspaceDataset(auth.supabase);
    if (usesSupabaseImportSnapshots()) {
      await saveExcelImportSnapshot(admin, body.dataset, {
        operationId: randomUUID(),
        workspaceRevision: body.dataset.workspaceUpdatedAt ?? new Date(0).toISOString(),
        importRevision: "migration-source",
        mode: "replace",
        scope: { projects: [], periods: [] },
      });
      await saveExcelImportSnapshot(admin, targetDataset, {
        operationId: randomUUID(),
        workspaceRevision: targetDataset.workspaceUpdatedAt ?? new Date(0).toISOString(),
        importRevision: "migration-target",
        mode: "replace",
        scope: { projects: [], periods: [] },
      });
    } else {
      await snapshotWorkspace(body.dataset, "migration-source");
      await snapshotWorkspace(targetDataset, "migration-target");
    }
    const result = await migrateLocalDatasetToSupabase({
      admin,
      dataset: body.dataset,
      user: auth.user,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to migrate workspace data.",
      },
      { status: 500 }
    );
  }
}
