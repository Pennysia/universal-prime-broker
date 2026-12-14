import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CoinGecko, PlanState } from "@upb/coingecko/types";
import { parseConfig } from "@upb/config/parse";
import { decode } from "@upb/core/contract/codec";
import { MetaViewSchema } from "@upb/core/contract/meta";
import { type Lamports, unixMs } from "@upb/core/model/amount";
import { PROVIDER_ORDER } from "@upb/core/model/offer";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { OrdersApi, ServiceApis } from "../../apis";
import { routeHarness } from "../../http/testing";
import { createCacheFactory } from "../../infra/cache";
import {
  unwiredCoinGecko,
  unwiredOrderStore,
  unwiredProviders,
  unwiredReportStore,
  unwiredRpc,
} from "../../infra/unwired";
import type { ModuleContext } from "../../module";
import { metaModule } from "./module";
import { planView, providerViews } from "./view";

const RESOLVED: PlanState = {
  state: "resolved",
  profile: PLAN_PROFILES.keyless,
  resolvedAt: unixMs(Date.UTC(2026, 11, 10, 11, 59)),
};

interface Setup {
  plan?: PlanState;
  orders?: Partial<OrdersApi> | "stub";
  rent?: (size: number) => Promise<Lamports>;
  sender?: boolean;
}

function setup(options: Setup = {}) {
  const clock = fixedClock();
  const log = captureLog();
  const timers = fakeTimers(clock);
  const coingecko: CoinGecko = {
    ...unwiredCoinGecko(clock),
    plan: () => options.plan ?? RESOLVED,
    attribution: () => [
      { text: "Price data by CoinGecko", href: "https://www.coingecko.com", where: "trade" },
    ],
  };
  const rentCalls: number[] = [];
  const rpc = {
    ...unwiredRpc(),
    getMinimumBalanceForRentExemption: async (size: number) => {
      rentCalls.push(size);
      return options.rent
        ? options.rent(size)
        : ((size === 165 ? 2_039_280n : 2_074_080n) as Lamports);
    },
  };
  const orders: OrdersApi =
    options.orders === "stub" || options.orders === undefined
      ? {
          get: () => {
            throw new Error("not_implemented: orders.get");
          },
          findBySignature: () => null,
        }
      : { get: () => null, findBySignature: () => null, ...options.orders };
  const env =
    options.sender === false ? { NODE_ENV: "test", SENDER_URL: "off" } : { NODE_ENV: "test" };
  const ctx: ModuleContext = {
    config: parseConfig(env),
    clock,
    log,
    random: (n) => new Uint8Array(n),
    timers,
    rpc,
    coingecko,
    providers: unwiredProviders(),
    cache: createCacheFactory({ clock, log, timers }),
    stores: { orders: unwiredOrderStore(), reports: unwiredReportStore() },
    services: {
      get: <Id extends keyof ServiceApis>(id: Id) => {
        if (id !== "orders") throw new Error(`unexpected service ${id}`);
        return orders as ServiceApis[Id];
      },
    },
  };
  const instance = metaModule.create(ctx);
  const app = routeHarness(instance.routes, { clock, log, timers });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { app, instance, clock, rentCalls, log, flush };
}

async function meta(app: ReturnType<typeof setup>["app"]) {
  const response = await app.fetch("/api/v1/meta");
  expect(response.status).toBe(200);
  const decoded = decode(MetaViewSchema, await response.text());
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return { response, view: decoded.value };
}

describe("planView", () => {
  it("shows a resolved plan with its precision and badge", () => {
    expect(planView(RESOLVED)).toEqual({
      plan: "keyless",
      state: "resolved",
      precision: "minute",
      label: "Keyless · minute candles",
      resolvedAt: RESOLVED.state === "resolved" ? RESOLVED.resolvedAt : null,
    });
    const analyst = planView({ ...RESOLVED, profile: PLAN_PROFILES.analyst } as PlanState);
    expect(analyst.precision).toBe("second");
  });

  it("names nothing until the plan is resolved, and drops an error's detail", () => {
    const empty = { plan: null, precision: null, label: null, resolvedAt: null };
    expect(planView({ state: "unresolved", since: unixMs(1) })).toEqual({
      ...empty,
      state: "unresolved",
    });
    expect(
      planView({ state: "error", reason: "key_rejected", detail: "CoinGecko said no" }),
    ).toEqual({ ...empty, state: "error" });
  });
});

describe("providerViews", () => {
  it("lists every provider in order; an off provider needs a key unless it has a keyless tier", () => {
    const keyed = [
      "zerox",
      "titan",
      "okx",
      "dflow",
      "bitget",
      "binance",
      "hashflow",
      "liquidmesh",
      "jupiterz",
      "oneinch",
      "delora",
      "sunrise",
      "rango",
      "rocketx",
    ];
    expect(providerViews(unwiredProviders())).toEqual(
      PROVIDER_ORDER.map((id) => ({ id, enabled: false, needsKey: keyed.includes(id) })),
    );
  });
});

describe("GET /api/v1/meta", () => {
  it("parses with the contract schema and carries assumptions and rent from start", async () => {
    const { app, instance, flush, rentCalls } = setup();
    await instance.start?.();
    await flush();
    const { response, view } = await meta(app);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=10, stale-while-revalidate=50",
    );
    expect(view.plan.state).toBe("resolved");
    expect(view.rent).toEqual({ "spl-token": 2_039_280n, "token-2022": 2_074_080n });
    expect(rentCalls.sort()).toEqual([165, 170]);
    expect(view.assumptions).toEqual({
      bandFloorCentiBps: { candles: 1_000n, priorTrade: 5_000n },
      indexLagMs: 120_000,
    });
    expect(view.attribution).toHaveLength(1);
  });

  it("enables orders only when the orders service answers", async () => {
    expect((await meta(setup({ orders: "stub" }).app)).view.capabilities.orders).toBe(false);
    expect((await meta(setup({ orders: {} }).app)).view.capabilities.orders).toBe(true);
  });

  it("says whether Sender is on and whether second candles are available", async () => {
    const on = (await meta(setup().app)).view.capabilities;
    expect(on).toMatchObject({ sender: true, secondCandles: false });
    const off = (await meta(setup({ sender: false }).app)).view.capabilities;
    expect(off.sender).toBe(false);
  });

  it("shows an unresolved plan with null fields and null rent before the read", async () => {
    const { app } = setup({ plan: { state: "unresolved", since: unixMs(0) } });
    const { view } = await meta(app);
    expect(view.plan).toEqual({
      plan: null,
      state: "unresolved",
      precision: null,
      label: null,
      resolvedAt: null,
    });
    expect(view.rent).toEqual({ "spl-token": null, "token-2022": null });
  });

  it("keeps rent null after a failed read and retries no sooner than 30 s", async () => {
    let fail = true;
    const { app, instance, clock, flush, rentCalls, log } = setup({
      rent: async (size) => {
        if (fail) throw new Error("rpc down");
        return (size === 165 ? 2_039_280n : 2_074_080n) as Lamports;
      },
    });
    await instance.start?.();
    await flush();
    expect(log.events("warn")).toContain("rpc.rent_unavailable");
    expect((await meta(app)).view.rent["spl-token"]).toBeNull();
    expect(rentCalls).toHaveLength(2);
    fail = false;
    clock.advance(29_000);
    await meta(app);
    expect(rentCalls).toHaveLength(2);
    clock.advance(1_000);
    await meta(app);
    await flush();
    expect(rentCalls).toHaveLength(4);
    expect((await meta(app)).view.rent["token-2022"]).toBe(2_074_080n);
  });

  it("gives the plan state and providers through the service API", () => {
    const { instance } = setup();
    const info = instance.api.meta();
    expect(info.plan.state).toBe("resolved");
    expect(info.providers.map((p) => p.id)).toEqual(PROVIDER_ORDER);
    expect(info.capabilities).toEqual({ sender: true, secondCandles: false });
  });
});
