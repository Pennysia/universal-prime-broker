import { mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { COUNTERS_LOG_MS, createCoinGecko } from "./client";
import { poolsRequest } from "./endpoints/pools";
import { simplePriceRequest } from "./endpoints/simple-price";
import { routeOf, testSecret } from "./harness.test";

const SOL = mint("So11111111111111111111111111111111111111112");
const PRO_KEY = "GET https://pro-api.coingecko.com/api/v3/key";
const DEMO_PING = "GET https://api.coingecko.com/api/v3/ping";

function setup(
  key: boolean,
  plan: "auto" | "demo" | "pro",
  routes: Record<string, FixtureResponse | (() => FixtureResponse)>,
) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const fake = fixtureFetch(routes);
  const cg = createCoinGecko({
    key: key ? testSecret : null,
    plan,
    fetch: fake.fetch,
    clock,
    log,
    timers,
  });
  return { cg, calls: fake.calls, clock, timers, log };
}

const planId = (state: ReturnType<ReturnType<typeof createCoinGecko>["plan"]>) =>
  state.state === "resolved" ? state.profile.id : state.state;

describe("createCoinGecko", () => {
  it.each([
    ["keyless", false, "auto", {}, "keyless"],
    [
      "demo key",
      true,
      "auto",
      {
        [PRO_KEY]: { status: 400, json: { status: { error_code: 10011 } } },
        [DEMO_PING]: { json: {} },
      },
      "demo",
    ],
    ["pro key", true, "pro", { [PRO_KEY]: { json: {} } }, "analyst"],
  ] as const)("builds per plan: %s", async (_name, key, plan, routes, expected) => {
    const { cg } = setup(key, plan, routes as Record<string, FixtureResponse>);
    expect(cg.plan().state).toBe("unresolved");
    await cg.start();
    expect(planId(cg.plan())).toBe(expected);
    await cg.stop();
  });

  it("stops the boot on a key for the wrong host", async () => {
    const { cg } = setup(true, "pro", {
      [PRO_KEY]: { status: 400, json: { status: { error_code: 10011 } } },
    });
    await expect(cg.start()).rejects.toThrow(/COINGECKO_PLAN=demo/);
  });

  it("counters move on calls: calls, 429s, errors and the minute remaining", async () => {
    const status = 200;
    const { cg } = setup(false, "auto", {
      [routeOf("keyless", simplePriceRequest([SOL]))]: () =>
        status === 200 ? { json: { [SOL]: { usd: 150 } } } : { status },
      [routeOf("keyless", poolsRequest(SOL))]: { status: 500 },
    });
    await cg.start();
    const before = cg.counters();
    expect(before.map((c) => [c.host, c.calls, c.minuteRemaining, c.dayRemaining])).toEqual([
      ["coins", 0, 4, null],
      ["onchain", 0, 4, null],
    ]);
    const prices = await cg.shopPrices([SOL]);
    expect(prices.get(SOL)?.value.value).toBe(150n * 10n ** 18n);
    expect(await cg.tokenPools(SOL, "report")).toMatchObject({ ok: false, reason: "unreachable" });
    const after = cg.counters();
    expect(after[0]).toMatchObject({
      host: "coins",
      calls: 1,
      rateLimited: 0,
      errors: 0,
      minuteRemaining: 3,
    });
    expect(after[1]).toMatchObject({
      host: "onchain",
      calls: 1,
      rateLimited: 0,
      errors: 1,
      minuteRemaining: 3,
    });
    await cg.stop();
  });

  it("logs counters every 60 s until stopped, never the key", async () => {
    const { cg, timers, log } = setup(true, "demo", { [DEMO_PING]: { json: {} } });
    await cg.start();
    timers.tick(COUNTERS_LOG_MS);
    expect(log.events().filter((e) => e === "coingecko.counters")).toHaveLength(2);
    await cg.stop();
    timers.tick(COUNTERS_LOG_MS);
    expect(log.events().filter((e) => e === "coingecko.counters")).toHaveLength(2);
    expect(timers.pending()).toBe(0);
    expect(JSON.stringify(log.entries)).not.toContain(testSecret.reveal());
  });

  it("before the plan resolves: no calls, null prices, priceFill refuses", async () => {
    const { cg, calls } = setup(true, "demo", {});
    expect((await cg.shopPrices([SOL])).get(SOL)).toBeNull();
    expect(cg.attribution(["coingecko"]).map((a) => a.where)).toEqual(["trade", "footer"]);
    const fill = {
      signature: "sig",
      wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
      blockTime: unixMs(1_796_904_000_000),
      sell: { mint: SOL, raw: raw(1n), decimals: 9 },
      buy: { mint: SOL, raw: raw(1n), decimals: 9 },
      accountKeys: [],
    };
    expect(await cg.priceFill({ fill, ownSwaps: [], pinnedPools: new Map() })).toEqual({
      reference: null,
      unpricedReason: "plan_error",
      retryAt: null,
    });
    expect(calls).toHaveLength(0);
  });
});
