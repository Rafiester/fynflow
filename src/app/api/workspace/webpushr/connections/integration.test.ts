import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetWebpushrRateLimitForTests } from "@/services/webpushr/client";

const state = { tmpRoot: "", key: randomBytes(32) };

vi.mock("@/services/local/data-directory", () => ({
  dataDirectory: () => state.tmpRoot,
}));
vi.mock("@/services/webpushr/local-access", () => ({
  allowsLocalWebpushr: () => true,
}));
vi.mock("@/services/webpushr/credentials", async () => {
  const actual = await vi.importActual<typeof import("@/services/webpushr/credentials")>(
    "@/services/webpushr/credentials",
  );
  return {
    ...actual,
    webpushrEncryptionKey: () => state.key,
  };
});

import { GET, POST } from "./route";

describe("/api/workspace/webpushr/connections end-to-end route integration (offline)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    state.tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fynflow-wp-e2e-"));
    resetWebpushrRateLimitForTests();
    globalThis.fetch = async (url) => {
      if (String(url) === "https://api.webpushr.com/v1/authentication") {
        return new Response(
          JSON.stringify({ status: "success", description: "You are authorized" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected outbound fetch blocked: ${String(url)}`);
    };
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (state.tmpRoot) await rm(state.tmpRoot, { recursive: true, force: true });
  });

  it("executes full create -> list -> update -> rotate -> disable -> enable -> delete lifecycle", async () => {
    const req = (body: object) =>
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    // 1. Rejects missing acknowledgeWebsiteIdentity
    const missingAck = await POST(
      req({
        action: "create",
        websiteName: "Suzuki Test",
        websiteUrl: "https://suzuki.example.com",
        environment: "staging",
        credentials: { apiKey: "szk_key_12345678", authToken: "szk_tok_12345678" },
      }),
    );
    expect(missingAck.status).toBe(400);

    // 2. Creates staging connection (deliveryEnabled must start false)
    const createRes = await POST(
      req({
        action: "create",
        websiteName: "Suzuki Staging",
        websiteUrl: "https://staging.suzuki.example.com",
        environment: "staging",
        credentials: { apiKey: "stg_key_12345678", authToken: "stg_tok_12345678" },
        acknowledgeWebsiteIdentity: true,
      }),
    );
    expect(createRes.status).toBe(201);
    const { connection: created } = await createRes.json();
    expect(created.deliveryEnabled).toBe(false);
    expect(created.aadVersion).toBe(2);
    expect(JSON.stringify(created)).not.toContain("stg_tok_12345678");

    // 3. Lists connections via GET (redacted + discoverySupported=false)
    const listRes = await GET(
      new NextRequest("http://127.0.0.1:3000/api/workspace/webpushr/connections"),
    );
    expect(listRes.status).toBe(200);
    const listed = await listRes.json();
    expect(listed.connections).toHaveLength(1);
    expect(listed.discoverySupported).toBe(false);

    // 4. Updates deliveryEnabled = true with revision CAS
    const updRes = await POST(
      req({
        action: "update",
        id: created.id,
        revision: created.revision,
        deliveryEnabled: true,
      }),
    );
    expect(updRes.status).toBe(200);
    const { connection: updated } = await updRes.json();
    expect(updated.deliveryEnabled).toBe(true);

    // 5. Rotates credentials -> disables deliveryEnabled & flags approval reverification
    resetWebpushrRateLimitForTests();
    const rotRes = await POST(
      req({
        action: "replace_credentials",
        id: updated.id,
        revision: updated.revision,
        credentials: { apiKey: "new_key_87654321", authToken: "new_tok_87654321" },
        acknowledgeWebsiteIdentity: true,
      }),
    );
    expect(rotRes.status).toBe(200);
    const rotBody = await rotRes.json();
    expect(rotBody.credentialsRotated).toBe(true);
    expect(rotBody.approvalReverificationRequired).toBe(true);
    expect(rotBody.connection.deliveryEnabled).toBe(false);

    // 6. Disable & enable cycle
    const disRes = await POST(
      req({ action: "disable", id: rotBody.connection.id, revision: rotBody.connection.revision }),
    );
    expect(disRes.status).toBe(200);
    const { connection: disabled } = await disRes.json();
    expect(disabled.enabled).toBe(false);
    expect(disabled.connectionStatus).toBe("disabled");

    const enRes = await POST(
      req({ action: "enable", id: disabled.id, revision: disabled.revision }),
    );
    expect(enRes.status).toBe(200);
    const { connection: enabled } = await enRes.json();
    expect(enabled.enabled).toBe(true);

    // 7. Delete unreferenced connection
    const delRes = await POST(
      req({ action: "delete", id: enabled.id, revision: enabled.revision }),
    );
    expect(delRes.status).toBe(200);
    expect((await delRes.json()).deleted).toBe(true);
  });
});
