import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDemoWebsiteConnections,
  DEMO_CONN_FLOOTHINK_DEV,
  DEMO_CONN_SUZUKI_PROD,
  DEMO_CONN_SUZUKI_STAGING,
  DEMO_METRICS_BY_CONNECTION,
} from "@/features/webpushr/connections-demo-fixtures";
import { createWebsiteConnection, updateWebsiteConnection } from "./connections-store";
import { resolveOperationalWebpushrConnection } from "./website-isolation";

const TEST_KEY = Buffer.alloc(32, 7);

const okAuthFetch: typeof fetch = vi.fn(async () =>
  new Response(
    JSON.stringify({ status: "success", description: "You are authorized" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  ),
);

describe("Phase 11.4.1 + 11.5 multi-website isolation & integration guards", () => {
  let tmpRoot = "";

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-p1141-"));
  });

  afterEach(async () => {
    vi.clearAllMocks();
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true });
  });

  const makeOpts = () => ({
    isLocal: true,
    metaRootOverride: tmpRoot,
    encryptionKeyOverride: TEST_KEY,
    fetchImpl: okAuthFetch,
  });

  it("returns disconnected without singleton fallback when zero connections exist", async () => {
    const res = await resolveOperationalWebpushrConnection(null, makeOpts());
    expect(res).toEqual({
      connected: false,
      connectionId: null,
      websiteName: null,
      websiteUrl: null,
      connectionFingerprint: null,
      credentials: null,
    });
  });

  it("resolves single configured connection, then refuses auto-select once >1 connection exists", async () => {
    vi.useFakeTimers();
    try {
      const opts = makeOpts();
      const prod = await createWebsiteConnection(
        {
          websiteName: "Site Alpha",
          websiteUrl: "https://alpha.example.com",
          environment: "production",
          credentials: { apiKey: "alpha_key_123456", authToken: "alpha_tok_123456" },
          acknowledgeWebsiteIdentity: true,
          actorUserId: null,
        },
        opts,
      );

      const implicitSingle = await resolveOperationalWebpushrConnection(null, opts);
      expect(implicitSingle.connected).toBe(false);
      expect(implicitSingle.connectionId).toBeNull();

      const explicitSingle = await resolveOperationalWebpushrConnection(prod.id, opts);
      expect(explicitSingle.connected).toBe(true);
      expect(explicitSingle.connectionId).toBe(prod.id);
      expect(explicitSingle.websiteUrl).toBe("https://alpha.example.com");

      vi.advanceTimersByTime(1_500);
      const staging = await createWebsiteConnection(
        {
          websiteName: "Site Beta Staging",
          websiteUrl: "https://beta.example.com",
          environment: "staging",
          credentials: { apiKey: "beta_key_987654", authToken: "beta_tok_987654" },
          acknowledgeWebsiteIdentity: true,
          actorUserId: null,
        },
        opts,
      );

      // Omitting connectionId must fail closed when requireExplicit=true
      await expect(
        resolveOperationalWebpushrConnection(null, { ...opts, requireExplicit: true }),
      ).rejects.toThrow(/Explicit website connectionId/i);

      // Explicit connectionId resolves that exact site strictly
      const beta = await resolveOperationalWebpushrConnection(staging.id, opts);
      expect(beta.connected).toBe(true);
      expect(beta.connectionId).toBe(staging.id);
      expect(beta.credentials?.apiKey).toBe("beta_key_987654");

      // Unknown explicit connectionId NEVER substitutes an active website
      const unknownId = "99999999-9999-4999-8999-999999999999";
      const missing = await resolveOperationalWebpushrConnection(unknownId, opts);
      expect(missing.connected).toBe(false);
      expect(missing.connectionId).toBe(unknownId);
      expect(missing.credentials).toBeNull();

      // Disabled explicit connectionId NEVER falls back to another enabled site
      await updateWebsiteConnection(
        staging.id,
        staging.revision,
        { enabled: false, actorUserId: null },
        opts,
      );
      const disabled = await resolveOperationalWebpushrConnection(staging.id, opts);
      expect(disabled.connected).toBe(false);
      expect(disabled.connectionId).toBe(staging.id);
      expect(disabled.credentials).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("enforces distinct deterministic demo datasets per website with delivery disabled", () => {
    const demo = buildDemoWebsiteConnections();
    expect(demo).toHaveLength(3);
    expect(demo.every((c) => c.deliveryEnabled === false)).toBe(true);

    const prod = DEMO_METRICS_BY_CONNECTION[DEMO_CONN_SUZUKI_PROD]!;
    const staging = DEMO_METRICS_BY_CONNECTION[DEMO_CONN_SUZUKI_STAGING]!;
    const dev = DEMO_METRICS_BY_CONNECTION[DEMO_CONN_FLOOTHINK_DEV]!;

    expect(prod.delivered).toBeGreaterThan(staging.delivered);
    expect(staging.delivered).toBeGreaterThan(dev.delivered);
    expect(dev.campaigns).toBe(0);
    expect(prod.campaigns).not.toBe(staging.campaigns);
  });

  it("enforces v2 claim RPC in scheduling.ts and workspace-wide asset protection in cleanup.ts", async () => {
    const schedulingSrc = await readFile(
      path.join(process.cwd(), "src/services/webpushr/scheduling.ts"),
      "utf8",
    );
    expect(schedulingSrc).toContain('db.rpc("claim_webpushr_campaign_schedule_v2"');
    expect(schedulingSrc).not.toMatch(/db\.rpc\(["']claim_webpushr_campaign_schedule["']/);
    expect(schedulingSrc).toContain("p_connection_id: targetConnId");
    expect(schedulingSrc).not.toContain("loadHostedWebpushrSchedulingConnection");

    const cleanupSrc = await readFile(
      path.join(process.cwd(), "src/services/webpushr/assets/cleanup.ts"),
      "utf8",
    );
    const refQueryBlock = cleanupSrc.slice(
      cleanupSrc.indexOf('.from("webpushr_campaigns")'),
      cleanupSrc.indexOf('.from("webpushr_campaigns")') + 260,
    );
    expect(refQueryBlock).toContain('.eq("workspace_id", WORKSPACE_ID)');
    expect(refQueryBlock).not.toContain("connection_id");
    expect(refQueryBlock).not.toContain("delivery_enabled");
  });
});
