import type { AdminSnapshot } from "@upb/core/contract/admin";
import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { afterEach, describe, expect, it } from "vitest";
import {
  AdminClientError,
  clearToken,
  createAdminClient,
  getStoredToken,
  setStoredToken,
} from "./client";

const SAMPLE_SNAPSHOT: AdminSnapshot = {
  generatedAt: 1_797_000_000_000 as UnixMs,
  uptimeSec: 3_661,
  rules: {
    ordersPaused: false,
    pausedSources: [],
    maxProtocolFeeBps: 50,
    maxSlippageBps: 300,
    maxOrderUsd: 50_000,
    walletDailyUsd: 250_000,
    perpsEnabled: true,
    perpsAllowedVenues: ["pacifica", "jupiter_perps"],
    perpsMaxLeverage: 20,
    perpsMaxNotionalUsd: 100_000,
    gaslessEnabled: true,
    privySponsorEnabled: false,
    koraMaxLamports: "5000000",
    koraDailyLamports: null,
    koraPerWalletDailyLamports: null,
    verifiedTokensOnlyDefault: true,
    maintenanceBanner: null,
  },
  defaults: {
    ordersPaused: false,
    pausedSources: [],
    maxProtocolFeeBps: 50,
    maxSlippageBps: 300,
    maxOrderUsd: 50_000,
    walletDailyUsd: 250_000,
    perpsEnabled: true,
    perpsAllowedVenues: ["pacifica", "jupiter_perps"],
    perpsMaxLeverage: 20,
    perpsMaxNotionalUsd: 100_000,
    gaslessEnabled: true,
    privySponsorEnabled: false,
    koraMaxLamports: "5000000",
    koraDailyLamports: null,
    koraPerWalletDailyLamports: null,
    verifiedTokensOnlyDefault: true,
    maintenanceBanner: null,
  },
  overrides: [],
  integrations: [
    {
      id: "jupiter",
      name: "Jupiter",
      category: "spot_aggregator",
      kind: "aggregator",
      authStatus: "configured",
      active: true,
      paused: false,
      envKeys: ["JUPITER_API_KEY"],
      notes: "Primary Solana meta-aggregator",
      metrics: { ok: 42, errors: 1, avgMs: 112 },
    },
  ],
  system: {
    nodeEnv: "production",
    internalTokenConfigured: true,
    orderStoreMode: "durable",
    rateLimitStoreMode: "memory",
    rpcEndpointCount: 3,
    coingeckoTier: "pro",
    totalOrders: 120,
    activeOrders: 2,
  },
  audit: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  clearToken();
});

describe("admin token storage", () => {
  it("keeps token in memory and clears cleanly on clearToken()", () => {
    expect(getStoredToken()).toBeNull();
    setStoredToken("  operator-secret-value  ");
    expect(getStoredToken()).toBe("operator-secret-value");
    clearToken();
    expect(getStoredToken()).toBeNull();
  });

  it("ignores blank tokens", () => {
    setStoredToken("   ");
    expect(getStoredToken()).toBeNull();
  });
});

describe("createAdminClient", () => {
  it("sends Bearer token and JSON headers across all 5 admin endpoints", async () => {
    const calls: { url: string; method: string; headers: Headers; body: string | null }[] = [];
    const fetchFn: FetchFn = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : null,
      });
      return jsonResponse(SAMPLE_SNAPSHOT, 200);
    };

    const client = createAdminClient(fetchFn);
    const s1 = await client.getState("tok-123");
    expect(s1.system.rpcEndpointCount).toBe(3);

    await client.patchConfig("tok-123", { maxProtocolFeeBps: 75 });
    await client.toggleProvider("tok-123", { id: "jupiter", kind: "spot", paused: true });
    await client.setOrdersPaused("tok-123", true);
    await client.reset("tok-123");

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /internal/admin/state",
      "POST /internal/admin/config",
      "POST /internal/admin/providers/toggle",
      "POST /internal/admin/orders/pause",
      "POST /internal/admin/reset",
    ]);

    for (const c of calls) {
      expect(c.headers.get("authorization")).toBe("Bearer tok-123");
      expect(c.headers.get("content-type")).toBe("application/json");
    }
    expect(calls[1]?.body).toBe(JSON.stringify({ maxProtocolFeeBps: 75 }));
    expect(calls[2]?.body).toBe(JSON.stringify({ id: "jupiter", kind: "spot", paused: true }));
    expect(calls[3]?.body).toBe(JSON.stringify({ paused: true }));
    expect(calls[4]?.body).toBe("{}");
  });

  it("maps 401 -> invalid_token and clears stored token", async () => {
    setStoredToken("bad-token");
    const client = createAdminClient(async () =>
      jsonResponse({ error: { code: "unauthorized", message: "Not authorized." } }, 401),
    );
    await expect(client.getState("bad-token")).rejects.toMatchObject({
      name: "AdminClientError",
      code: "invalid_token",
      status: 401,
    });
    expect(getStoredToken()).toBeNull();
  });

  it("maps 503 -> not_configured", async () => {
    const client = createAdminClient(async () =>
      jsonResponse({ error: { code: "unavailable", message: "INTERNAL_TOKEN unset." } }, 503),
    );
    await expect(client.getState("tok")).rejects.toMatchObject({
      name: "AdminClientError",
      code: "not_configured",
      status: 503,
    });
  });

  it("maps 400 -> validation_error preserving structured message and detail", async () => {
    const client = createAdminClient(async () =>
      jsonResponse(
        {
          error: {
            code: "bad_request",
            message: "maxProtocolFeeBps must be <= 100",
            detail: { field: "maxProtocolFeeBps" },
          },
        },
        400,
      ),
    );
    try {
      await client.patchConfig("tok", { maxProtocolFeeBps: 50 });
      expect.unreachable("should reject");
    } catch (error) {
      expect(error).toBeInstanceOf(AdminClientError);
      const err = error as AdminClientError;
      expect(err.code).toBe("validation_error");
      expect(err.status).toBe(400);
      expect(err.message).toBe("maxProtocolFeeBps must be <= 100");
      expect(err.detail).toEqual({ field: "maxProtocolFeeBps" });
    }
  });

  it("fails closed client-side when patch exceeds maxProtocolFeeBps (100)", async () => {
    let called = false;
    const client = createAdminClient(async () => {
      called = true;
      return jsonResponse(SAMPLE_SNAPSHOT, 200);
    });
    await expect(client.patchConfig("tok", { maxProtocolFeeBps: 150 })).rejects.toMatchObject({
      code: "validation_error",
      status: 400,
    });
    expect(called).toBe(false);
  });

  it("maps malformed responses to invalid_response and fetch rejections to network_error", async () => {
    const badJsonClient = createAdminClient(async () => jsonResponse({ bad: true }, 200));
    await expect(badJsonClient.getState("tok")).rejects.toMatchObject({
      code: "invalid_response",
      status: 200,
    });

    const netClient = createAdminClient(async () => {
      throw new TypeError("connection refused");
    });
    await expect(netClient.getState("tok")).rejects.toMatchObject({
      code: "network_error",
      status: null,
    });
  });
});
