import type { PlanProfile } from "@upb/coingecko/types";
import { parseConfig } from "@upb/config/parse";
import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { type AppDeps, createApp } from "./app";
import { errorCode } from "./http/testing";
import {
  unwiredCoinGecko,
  unwiredOrderStore,
  unwiredProviders,
  unwiredReportStore,
  unwiredRpc,
} from "./infra/unwired";
import type { AppModule } from "./module";

const RESOLVED_PROFILE: PlanProfile = {
  id: "keyless",
  baseUrls: {
    coins: "https://api.coingecko.com/api/v3",
    onchain: "https://api.geckoterminal.com/api/v2",
  },
  onchainPrefix: "",
  keyHeader: null,
  budget: { perMinute: 5, perDay: null },
  maxAddressesPerPriceCall: 1,
  reportMethods: [],
  secondCandles: false,
  report: { maxSwaps: 10, days: 2 },
  badge: "Keyless · minute candles",
};

const PEER = { peer: "198.51.100.20" };

function deps(): AppDeps & {
  log: ReturnType<typeof captureLog>;
  timers: ReturnType<typeof fakeTimers>;
} {
  const clock = fixedClock();
  return {
    clock,
    // Any upstream call in these tests is a bug: the fixture fetch rejects everything.
    fetch: fixtureFetch({}).fetch,
    log: captureLog(),
    random: (n) => new Uint8Array(n).fill(9),
    timers: fakeTimers(clock),
  };
}

const config = parseConfig({ NODE_ENV: "test" });

function recorder() {
  const events: string[] = [];
  const clock = fixedClock();
  const coingecko = {
    ...unwiredCoinGecko(clock),
    start: async () => {
      events.push("start coingecko");
    },
    stop: async () => {
      events.push("stop coingecko");
    },
  };
  const rpc = { ...unwiredRpc(), getBlockHeight: async () => 123n };
  const quote: AppModule<"quote"> = {
    id: "quote",
    create: (ctx) => ({
      routes: [
        {
          method: "GET",
          path: "/api/v1/height",
          access: "public",
          limit: { perClient: { perMinute: 60, burst: 5 } },
          cache: "no-store",
          deadlineMs: 1000,
          handler: async () => ({
            height: await ctx.rpc.getBlockHeight(),
            plan: ctx.services.get("meta").meta().plan.state,
          }),
        },
      ],
      api: {
        quote: async () => {
          throw new Error("unused");
        },
        loadQuotedOffer: () => null,
        recordPrioritySample: () => undefined,
        providerStatus: () => null,
      },
      start: async () => {
        events.push("start quote");
      },
      stop: async () => {
        events.push("stop quote");
      },
    }),
  };
  const meta: AppModule<"meta"> = {
    id: "meta",
    create: (ctx) => ({
      routes: [],
      api: {
        meta: () => ({
          plan: ctx.coingecko.plan(),
          providers: [],
          capabilities: { sender: false, secondCandles: false },
          attribution: [],
        }),
      },
      start: async () => {
        events.push("start meta");
      },
      stop: async () => {
        events.push("stop meta");
        throw new Error("meta failed to stop");
      },
    }),
  };
  return {
    events,
    overrides: {
      rpc,
      coingecko,
      providers: unwiredProviders(),
      orderStore: unwiredOrderStore(),
      reportStore: unwiredReportStore(),
      modules: [meta, quote],
    },
  };
}

describe("createApp", () => {
  it("serves the modules' routes with the overridden collaborators", async () => {
    const { overrides } = recorder();
    const app = await createApp(config, deps(), overrides);
    expect(app.routes.map((route) => `${route.method} ${route.path}`)).toEqual([
      "GET /healthz",
      "GET /readyz",
      "GET /internal/status",
      "GET /internal/metrics",
      "GET /api/v1/height",
    ]);
    const response = await app.fetch(new Request("http://api.test/api/v1/height"), PEER);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ height: "123", plan: "unresolved" });
  });

  it("starts in order and stops in reverse, past a part that fails to stop", async () => {
    const { overrides, events } = recorder();
    const d = deps();
    const app = await createApp(config, d, overrides);
    await app.start();
    await app.stop();
    expect(events).toEqual([
      "start coingecko",
      "start meta",
      "start quote",
      "stop quote",
      "stop meta",
      "stop coingecko",
    ]);
    const failed = d.log.entries.find((entry) => entry.event === "boot.failed");
    expect(failed?.fields).toEqual({
      stage: "stop module.meta",
      errorClass: "Error",
      errorCode: null,
    });
    await app.stop();
    expect(events).toHaveLength(6);
  });

  it("refuses services.get during create and a module listed twice", async () => {
    const { overrides } = recorder();
    const eager: AppModule<"report"> = {
      id: "report",
      create: (ctx) => {
        ctx.services.get("quote");
        throw new Error("unreachable");
      },
    };
    await expect(createApp(config, deps(), { ...overrides, modules: [eager] })).rejects.toThrow(
      /during create/,
    );
    const twice = [...overrides.modules, ...overrides.modules];
    await expect(createApp(config, deps(), { ...overrides, modules: twice })).rejects.toThrow(
      /twice/,
    );
  });

  it("boots on the defaults with the real module list and serves health", async () => {
    const d = deps();
    const app = await createApp(config, d);
    expect((await app.fetch(new Request("http://api.test/healthz"), PEER)).status).toBe(200);
    expect(d.log.events()[0]).toBe("boot.config");
    expect(JSON.stringify(d.log.entries)).not.toContain("api-key");
  });

  it("wires the real provider registry on the defaults", async () => {
    const d = deps();
    await createApp(config, d);
    const unwired = d.log.entries
      .filter((e) => e.event === "boot.unwired")
      .map((e) => (e.fields as { part?: string } | undefined)?.part);
    expect(unwired).not.toContain("providers");
    expect(unwired).not.toContain("report store");
    expect(unwired).not.toContain("order store");
  });

  it("flips /readyz from 200 to 503 draining when app.drain() is called", async () => {
    const { overrides } = recorder();
    const d = deps();
    const coingecko = {
      ...overrides.coingecko,
      plan: () => ({
        state: "resolved" as const,
        profile: RESOLVED_PROFILE,
        resolvedAt: unixMs(0),
      }),
    };
    const app = await createApp(config, d, { ...overrides, coingecko });
    expect((await app.fetch(new Request("http://api.test/readyz"), PEER)).status).toBe(200);
    app.drain();
    const drained = await app.fetch(new Request("http://api.test/readyz"), PEER);
    expect(drained.status).toBe(503);
    expect(await drained.json()).toEqual({
      error: {
        code: "unavailable",
        message: "The service is not available right now.",
        detail: { reason: "draining" },
      },
    });
  });

  it("wires production HSTS, trustedProxyCidrs and SOLANA_RPC_RPS from config", async () => {
    const prodConfig = parseConfig({
      NODE_ENV: "production",
      SOLANA_RPC_URL: "https://rpc.example.com",
      SOLANA_RPC_RPS: "1",
      TRUSTED_PROXY_HOPS: "1",
      TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
    });
    const rpcFixture = fixtureFetch({
      "POST https://rpc.example.com/": async (request) => {
        const body = (await request.json()) as { id: number };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: 42 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const limited: AppModule<"meta"> = {
      id: "meta",
      create: (ctx) => ({
        routes: [
          {
            method: "GET",
            path: "/api/v1/ping",
            access: "public",
            limit: { perClient: { perMinute: 1, burst: 1 } },
            cache: "no-store",
            deadlineMs: 1000,
            handler: async (routeCtx) => ({ client: routeCtx.client }),
          },
          {
            method: "GET",
            path: "/api/v1/height",
            access: "public",
            limit: { perClient: { perMinute: 60, burst: 20 } },
            cache: "no-store",
            deadlineMs: 15_000,
            handler: async () => ({ height: await ctx.rpc.getBlockHeight() }),
          },
        ],
        api: {
          meta: () => {
            throw new Error("unused");
          },
        },
      }),
    };
    const d = { ...deps(), fetch: rpcFixture.fetch };
    const app = await createApp(prodConfig, d, { modules: [limited] });
    const req = new Request("http://api.test/api/v1/ping", {
      headers: { "x-forwarded-for": "203.0.113.10" },
    });
    const res = await app.fetch(req, { peer: "10.1.2.3" });
    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toContain("max-age=");
    expect(await res.json()).toEqual({ client: "ip4:203.0.113.10" });
    const untrusted = await app.fetch(req, { peer: "198.51.100.1" });
    expect(await untrusted.json()).toEqual({ client: "ip4:198.51.100.1" });

    // SOLANA_RPC_RPS=1 gives perMethod=5 over a 10 s window (vs 30 default), so the 6th call paces.
    for (let i = 0; i < 5; i++) {
      const h = await app.fetch(new Request("http://api.test/api/v1/height"), PEER);
      expect(h.status).toBe(200);
      expect(await h.json()).toEqual({ height: "42" });
    }
    expect(rpcFixture.calls).toHaveLength(5);
    const sixth = app.fetch(new Request("http://api.test/api/v1/height"), PEER);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(rpcFixture.calls).toHaveLength(5);
    d.timers.tick(10_000);
    const sixthRes = await sixth;
    expect(sixthRes.status).toBe(200);
    expect(await sixthRes.json()).toEqual({ height: "42" });
    expect(rpcFixture.calls).toHaveLength(6);
  });

  it("exposes draining, memory, provider count and Prometheus metrics on internal routes", async () => {
    const token = "t".repeat(32);
    const cfg = parseConfig({ NODE_ENV: "test", INTERNAL_TOKEN: token });
    const app = await createApp(cfg, deps());
    const auth = { authorization: `Bearer ${token}` };
    const statusRes = await app.fetch(
      new Request("http://api.test/internal/status", { headers: auth }),
      PEER,
    );
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as {
      draining: boolean;
      providers: number;
      memory: { rss: number; heapUsed: number };
    };
    expect(status.draining).toBe(false);
    expect(status.providers).toBeGreaterThan(0);
    expect(status.memory.rss).toBeGreaterThan(0);
    expect(status.memory.heapUsed).toBeGreaterThan(0);

    app.drain();
    const metricsRes = await app.fetch(
      new Request("http://api.test/internal/metrics", { headers: auth }),
      PEER,
    );
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.headers.get("content-type")).toBe("text/plain; version=0.0.4; charset=utf-8");
    const body = await metricsRes.text();
    expect(body).toContain("upb_ready 0\n");
    expect(body).toContain("upb_draining 1\n");
    expect(body).toContain(`upb_providers_enabled ${status.providers}\n`);
  });

  it("enforces GEO_BLOCKED_COUNTRIES on quote/order routes from trusted proxies only", async () => {
    const cfg = parseConfig({
      NODE_ENV: "test",
      TRUSTED_PROXY_HOPS: "1",
      TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
      GEO_BLOCKED_COUNTRIES: "CU,IR",
    });
    const app = await createApp(cfg, deps());
    const blockedReq = () =>
      new Request("http://api.test/api/v1/quote", { headers: { "cf-ipcountry": "CU" } });

    // Trusted proxy CIDR carrying a blocked country code returns 451 geo_blocked.
    const blocked = await app.fetch(blockedReq(), { peer: "10.1.2.3" });
    expect(blocked.status).toBe(451);
    expect(await blocked.json()).toMatchObject({
      error: { code: "unavailable", detail: { reason: "geo_blocked" } },
    });

    // Spoofed country header from an untrusted peer is ignored (proceeds to query validation 400).
    const spoofed = await app.fetch(blockedReq(), { peer: "198.51.100.1" });
    expect(spoofed.status).toBe(400);

    // Non-trade routes such as /healthz remain accessible.
    const health = await app.fetch(
      new Request("http://api.test/healthz", { headers: { "cf-ipcountry": "CU" } }),
      { peer: "10.1.2.3" },
    );
    expect(health.status).toBe(200);
  });
});

describe("unwired stand-ins", () => {
  it("fail closed: errors, empty lists and an unresolved plan, never data", async () => {
    const rpc = unwiredRpc();
    await expect(rpc.getBlockHeight()).rejects.toMatchObject({ code: "unavailable" });
    expect(rpc.counters()).toEqual({ calls: 0, rateLimited: 0, errors: 0 });
    const coingecko = unwiredCoinGecko(fixedClock(5));
    expect(coingecko.plan()).toEqual({ state: "unresolved", since: 5 });
    await expect(coingecko.shopPrices([])).rejects.toMatchObject({ code: "unavailable" });
    expect(unwiredProviders().list()).toEqual([]);
    expect(() => unwiredOrderStore().get("o")).toThrow(/not wired/);
    expect(() => unwiredReportStore().get("r")).toThrow(/not wired/);
  });

  it("make /readyz answer 503 until the real client resolves the plan", async () => {
    const { overrides } = recorder();
    const app = await createApp(config, deps(), overrides);
    const response = await app.fetch(new Request("http://api.test/readyz"), PEER);
    expect(response.status).toBe(503);
    expect(await errorCode(response)).toBe("unavailable");
  });
});
