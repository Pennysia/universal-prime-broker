import { mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { COUNTERS_LOG_MS, createCoinGecko, SECOND_CANDLES_RETRY_MS } from "./client";
import { ohlcvRequest } from "./endpoints/ohlcv";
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

  it("a 401 on second candles serves the plan as minute-only for an hour, then tries again", async () => {
    const second = {
      pool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
      timeframe: "second",
      currency: "usd",
      token: SOL,
      beforeMs: unixMs(1_796_904_000_000),
      limit: 10,
    } as const;
    const { cg, clock, log } = setup(true, "pro", {
      [PRO_KEY]: { json: {} },
      [routeOf("analyst", ohlcvRequest(second))]: {
        status: 401,
        json: { status: { error_code: 401 } },
      },
    });
    await cg.start();
    const profileOf = () => {
      const state = cg.plan();
      return state.state === "resolved" ? state.profile : null;
    };
    expect(profileOf()).toMatchObject({ secondCandles: true, badge: "Analyst · 1-second candles" });
    expect(await cg.candles(second, "report")).toMatchObject({ ok: false, reason: "plan_error" });
    expect(profileOf()).toMatchObject({
      id: "analyst",
      secondCandles: false,
      reportMethods: ["pair_1m", "usd_1m", "prior_trade"],
      badge: "Analyst · minute candles",
    });
    expect(log.events()).toContain("coingecko.second_candles_refused");
    clock.set(unixMs(clock.now() + SECOND_CANDLES_RETRY_MS));
    expect(profileOf()?.secondCandles).toBe(true);
    await cg.stop();
  });

  it("a 401 on minute candles is a plan_error for that call only, never a downgrade", async () => {
    const minute = {
      pool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
      timeframe: "minute",
      currency: "usd",
      token: SOL,
      beforeMs: unixMs(1_796_904_000_000),
      limit: 10,
    } as const;
    const { cg, log } = setup(true, "pro", {
      [PRO_KEY]: { json: {} },
      [routeOf("analyst", ohlcvRequest(minute))]: {
        status: 401,
        json: { status: { error_code: 401 } },
      },
    });
    await cg.start();
    expect(await cg.candles(minute, "report")).toMatchObject({ ok: false, reason: "plan_error" });
    const state = cg.plan();
    expect(state.state === "resolved" && state.profile).toMatchObject({
      secondCandles: true,
      badge: "Analyst · 1-second candles",
    });
    expect(log.events()).not.toContain("coingecko.second_candles_refused");
    await cg.stop();
  });

  it("reads wallet trades only on Analyst: other plans get plan_error without a call", async () => {
    const { cg, calls } = setup(false, "auto", {});
    await cg.start();
    const query = {
      wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
      from: unixMs(1_796_000_000_000),
      to: unixMs(1_796_900_000_000),
    };
    expect(await cg.walletTrades(query, "report")).toEqual({
      ok: false,
      reason: "plan_error",
      retryAt: null,
    });
    expect(calls).toHaveLength(0);
    await cg.stop();
  });

  it("exposes live keyInfo on Analyst and gates Analyst+/Demo+ loaders fail-closed", async () => {
    const { cg: proCg } = setup(true, "pro", {
      [PRO_KEY]: {
        json: {
          plan: "Analyst",
          rate_limit_request_per_minute: 500,
          monthly_call_credit: 500_000,
          current_total_monthly_calls: 100,
          current_remaining_monthly_calls: 499_900,
        },
      },
    });
    await proCg.start();
    expect(proCg.keyInfo?.()).toMatchObject({
      plan: "Analyst",
      rateLimitPerMin: 500,
      monthlyCallCredit: 500_000,
      currentTotalMonthlyCalls: 100,
      currentRemainingMonthlyCalls: 499_900,
    });
    await proCg.stop();

    const { cg: keylessCg, calls } = setup(false, "auto", {});
    await keylessCg.start();
    expect(keylessCg.keyInfo?.()).toBeNull();
    const addr = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    const pool = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
    expect(await keylessCg.coinTickers?.("solana")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaPoolLiquidityEvents?.(pool)).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaTokenOhlcv?.(SOL, "minute")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaTokenTrades?.(SOL)).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaWalletPnl?.(addr)).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaWalletBalances?.(addr)).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaWalletTransfers?.(addr)).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.marketInsights?.()).toMatchObject({ ok: false, reason: "plan_error" });
    expect(await keylessCg.globalFearGreedChart?.("30")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.globalMarketCapChart?.("30")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaTokenList?.()).toMatchObject({ ok: false, reason: "plan_error" });
    expect(await keylessCg.solanaSearchPools?.("SOL")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.solanaNetworkPools?.(1)).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.coinsMegafilter?.({})).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.onchainCategories?.()).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.onchainCategoryPools?.("pump-fun")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.publicTreasuries?.("companies", "solana")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.rwaMarkets?.()).toMatchObject({ ok: false, reason: "plan_error" });
    expect(await keylessCg.derivativesUnderlyings?.()).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await keylessCg.coinHistory?.("solana", "15-12-2026")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(keylessCg.ws?.state()).toMatchObject({ status: "disabled" });
    expect(calls).toHaveLength(0);
    await keylessCg.stop();

    const { cg: demoCg, calls: demoCalls } = setup(true, "demo", { [DEMO_PING]: { json: {} } });
    await demoCg.start();
    expect(await demoCg.coinsMegafilter?.({})).toMatchObject({ ok: false, reason: "plan_error" });
    expect(await demoCg.onchainCategories?.()).toMatchObject({ ok: false, reason: "plan_error" });
    expect(await demoCg.onchainCategoryPools?.("pump-fun")).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(await demoCg.derivativesUnderlyings?.()).toMatchObject({
      ok: false,
      reason: "plan_error",
    });
    expect(demoCalls).toHaveLength(1);
    await demoCg.stop();
  });
});
