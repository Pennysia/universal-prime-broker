import { ApiError } from "@upb/core/model/errors";
import type { Secret, SecretUrl } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import { firstSignature } from "../rpc/send";
import { broadcast } from "./broadcast";
import { createSanctumGateway } from "./gateway";

function makeUrl(raw: string): SecretUrl {
  const u = new URL(raw);
  return { origin: u.origin, reveal: () => u, toJSON: () => u.origin };
}

function makeSecret(raw: string): Secret {
  return { reveal: () => raw, toJSON: () => "[REDACTED]", toString: () => "[REDACTED]" };
}

describe("Sanctum Gateway multi-rail failover", () => {
  it("sends JSON-RPC sendTransaction with Bearer API key and activates on RPC + Sender failure", async () => {
    const wire = new Uint8Array(70);
    wire[0] = 1;
    wire[1] = 42;
    const expectedSig = firstSignature(wire);

    let seenAuth: string | null = null;
    let seenMethod: string | null = null;
    const gateway = createSanctumGateway({
      url: makeUrl("https://tpg.sanctum.so/v1/mainnet"),
      apiKey: makeSecret("test_gateway_key"),
      fetch: async (_input, init) => {
        const hdrs = init?.headers as Record<string, string>;
        seenAuth = hdrs["authorization"] ?? null;
        const body = JSON.parse(String(init?.body ?? "{}")) as { method: string };
        seenMethod = body.method;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: expectedSig }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const res = await broadcast(
      {
        rpc: {
          sendTransaction: async () => {
            throw new ApiError("upstream_unavailable", "RPC overloaded");
          },
        },
        sender: {
          origin: "https://sender.test",
          send: async () => {
            throw new ApiError("upstream_unavailable", "Sender paced");
          },
          counters: () => ({ calls: 1, rateLimited: 1, errors: 1 }),
        },
        gateway,
      },
      wire,
    );

    expect(res.accepted).toBe(true);
    expect(res.gateway?.ok).toBe(true);
    expect(seenAuth).toBe("Bearer test_gateway_key");
    expect(seenMethod).toBe("sendTransaction");
    expect(gateway.counters()).toEqual({ calls: 1, rateLimited: 0, errors: 0 });
  });

  it("does not call Sanctum Gateway when primary RPC or Sender already accepted", async () => {
    const wire = new Uint8Array(70);
    wire[0] = 1;
    wire[1] = 7;
    const expectedSig = firstSignature(wire);
    let gwCalls = 0;

    const gateway = createSanctumGateway({
      url: makeUrl("https://tpg.sanctum.so/v1/mainnet"),
      fetch: async () => {
        gwCalls += 1;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: expectedSig }), {
          status: 200,
        });
      },
    });

    const res = await broadcast(
      {
        rpc: { sendTransaction: async () => expectedSig },
        sender: null,
        gateway,
      },
      wire,
    );
    expect(res.accepted).toBe(true);
    expect(gwCalls).toBe(0);
  });
});
