import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeReconciliationContentHash,
  deleteReconciliationLink,
  listReconciliationLinks,
  saveReconciliationLink,
} from "./reconciliation";

describe("Phase 8.2 reconciliation persistence service (local isolated)", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "fynflow-reconcile-"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("computes deterministic content hash over descriptive fields only (ignores metrics)", () => {
    const h1 = computeReconciliationContentHash({
      title: "Year-End Promo ",
      reportingDate: "2026-12-16",
      targetUrl: "https://EXAMPLE.com/promo?a=1",
    });
    const h2 = computeReconciliationContentHash({
      title: "year-end promo",
      reportingDate: "2026-12-16",
      targetUrl: "https://example.com/promo?a=1",
    });
    const h3 = computeReconciliationContentHash({
      title: "Different Promo",
      reportingDate: "2026-12-16",
      targetUrl: "https://example.com/promo?a=1",
    });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(24);
  });

  it("persists, updates with optimistic concurrency (409 on stale revision), and deletes links atomically", async () => {
    const manualRowId = "10000000-0000-4000-8000-000000000001";
    const campaignId = "20000000-0000-4000-8000-000000000001";

    const created = await saveReconciliationLink(
      {
        period: "2026-12",
        manualRowId,
        campaignId,
        providerCampaignId: "117",
        action: "link_records",
      },
      { isLocal: true, actorUserId: null, rootOverride: tmpDir },
    );
    expect(created.action).toBe("link_records");
    expect(created.revision).toBeTruthy();

    const listed = await listReconciliationLinks("2026-12", {
      isLocal: true,
      rootOverride: tmpDir,
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(created.id);

    // Updating with the current revision succeeds and rotates revision.
    const updated = await saveReconciliationLink(
      {
        period: "2026-12",
        manualRowId,
        campaignId,
        providerCampaignId: "117",
        action: "use_manual",
        expectedRevision: created.revision,
      },
      { isLocal: true, actorUserId: null, rootOverride: tmpDir },
    );
    expect(updated.action).toBe("use_manual");
    expect(updated.revision).not.toBe(created.revision);

    // Updating with stale revision fails with 409 Conflict.
    await expect(
      saveReconciliationLink(
        {
          period: "2026-12",
          manualRowId,
          campaignId,
          providerCampaignId: "117",
          action: "keep_both",
          expectedRevision: created.revision,
        },
        { isLocal: true, actorUserId: null, rootOverride: tmpDir },
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Deleting with stale revision fails with 409 Conflict.
    await expect(
      deleteReconciliationLink(
        {
          id: created.id,
          period: "2026-12",
          expectedRevision: created.revision,
        },
        { isLocal: true, rootOverride: tmpDir },
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Deleting with current revision succeeds.
    const deleted = await deleteReconciliationLink(
      {
        id: created.id,
        period: "2026-12",
        expectedRevision: updated.revision,
      },
      { isLocal: true, rootOverride: tmpDir },
    );
    expect(deleted).toBe(true);

    const afterDelete = await listReconciliationLinks("2026-12", {
      isLocal: true,
      rootOverride: tmpDir,
    });
    expect(afterDelete).toHaveLength(0);
  });
});
