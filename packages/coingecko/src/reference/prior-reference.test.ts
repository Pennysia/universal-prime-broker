/**
 * The long-tail fallback end to end on the real call chain (Demo, fixtureFetch): a pool too
 * quiet for minute candles is priced from its prior trade, with the method, pool, token= and
 * trade time in the evidence; without a trades loader the method is skipped. Constructed
 * answers only (ADR 0004).
 */
import { type Mint, mint, priceE18, raw, unixMs, wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import {
  createTradesLoader,
  rangeFor,
  type TradesLoader,
  type TradesQuery,
  tradesRequest,
} from "../endpoints/trades";
import { tradeRow } from "../endpoints/trades.test";
import { harness, routeOf } from "../harness.test";
import type { CandleQuery, PriceFillInput } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import { priceByPriorTrade } from "./prior-reference";
import type { FillWithSlot } from "./prior-trade";
import { resolveReference } from "./resolve";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const LONG = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const SOL_USDC = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const LONG_SOL = "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ";
const OTHER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = NOON + 60 * MIN;
const E15 = 10n ** 15n;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000", "");

const entry = (address: string, base: Mint, quote: Mint) => ({
  attributes: { address, reserve_in_usd: "1000000" },
  relationships: {
    base_token: { data: { id: `solana_${base}` } },
    quote_token: { data: { id: `solana_${quote}` } },
    dex: { data: { id: "dex" } },
  },
});
/** Closed candles ending `ago` ms before the fill. */
const candles = (token: Mint, other: Mint, mid: number, ago: number) => {
  const last = Math.floor((FILL_AT - ago) / MIN) * MIN;
  return {
    data: {
      attributes: {
        ohlcv_list: [
          [last / 1000, mid, mid * 1.001, mid * 0.999, mid, 1],
          [(last - MIN) / 1000, mid, mid, mid, mid, 1],
        ],
      },
    },
    meta: { base: { address: token }, quote: { address: other } },
  };
};

function setup(withTrades: boolean) {
  const ohlcv = (pool: string, currency: "usd" | "token", token: Mint) =>
    routeOf(
      "demo",
      ohlcvRequest(fillQuery({ pool, timeframe: "minute", currency, token }, FILL_AT, NOW)),
    );
  const quiet = 10 * MIN;
  const h = harness("demo", {
    [routeOf("demo", poolsRequest(SOL))]: {
      json: { data: [entry(LONG_SOL, LONG, SOL), entry(SOL_USDC, SOL, USDC)] },
    },
    [routeOf("demo", poolsRequest(LONG))]: { json: { data: [entry(LONG_SOL, LONG, SOL)] } },
    [ohlcv(LONG_SOL, "token", SOL)]: { json: candles(SOL, LONG, 2000, quiet) },
    [ohlcv(LONG_SOL, "usd", SOL)]: { json: candles(SOL, LONG, 150, quiet) },
    [ohlcv(SOL_USDC, "usd", SOL)]: { json: candles(SOL, USDC, 150, MIN) },
    [ohlcv(LONG_SOL, "usd", LONG)]: { json: candles(LONG, SOL, 0.075, quiet) },
    [routeOf("demo", tradesRequest({ pool: LONG_SOL }))]: {
      json: {
        data: [
          tradeRow({
            tx_hash: "t2",
            block_number: 299_999_950,
            block_timestamp: iso(FILL_AT - 30_000),
            to_token_address: LONG,
            tx_from_address: OTHER,
            from_token_amount: "1",
            to_token_amount: "2010",
          }),
          tradeRow({
            tx_hash: "t1",
            block_number: 299_999_900,
            block_timestamp: iso(FILL_AT - 90_000),
            to_token_address: LONG,
            tx_from_address: OTHER,
            from_token_amount: "1",
            to_token_amount: "2000",
          }),
        ],
      },
    },
  });
  h.clock.set(NOW);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
    ...(withTrades ? { trades: createTradesLoader(h.call, h.clock) } : {}),
  };
  const fill: FillWithSlot = {
    signature: "fill",
    slot: 300_000_000n,
    wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
    blockTime: FILL_AT,
    sell: { mint: SOL, raw: raw(10n ** 9n), decimals: 9 },
    buy: { mint: LONG, raw: raw(2_000_000_000n), decimals: 6 },
    accountKeys: [LONG_SOL],
  };
  const input: PriceFillInput = { fill, ownSwaps: [], pinnedPools: new Map() };
  return { h, price: () => resolveReference(input, deps) };
}

describe("prior_trade in the resolver", () => {
  it("prices a pool too quiet for candles from its prior trade", async () => {
    const { price } = setup(true);
    const got = await price();
    expect(got.unpricedReason).toBeNull();
    expect(got.reference?.evidence).toEqual({
      method: "prior_trade",
      pools: [LONG_SOL],
      tokenParam: [SOL],
      timeframe: "trade",
      lastCandleStart: FILL_AT - 30_000,
      window: { from: FILL_AT - 200_000, to: FILL_AT },
      distinctPrices: 2,
      steppedBackFrom: null,
    });
    expect(got.reference?.price.value.value).toBe(2010n * 10n ** 18n);
    expect(got.reference?.price.source.endpoint).toBe("GT pool trades");
    expect(got.reference?.ageUpperS).toBe(31);
    expect(got.reference?.bandCentiBps).toBe(5_000n);
    // LONG's only pool is too quiet for a USD candle, so its dollar value is derived from SOL's
    // ($150, from SOL/USDC after the quiet in-tx pool) divided by 2010 LONG per SOL.
    expect(got.reference?.buyUsd).toEqual({
      value: { value: (150n * 10n ** 36n) / (2010n * 10n ** 18n), base: LONG, quote: "usd" },
      source: {
        id: "geckoterminal",
        endpoint: "GT pool OHLCV minute, derived from the sold token",
      },
      observedAt: NOON - MIN,
      fetchedAt: NOW,
    });
  });

  it("is skipped without a trades loader: the candle reason stands", async () => {
    const { h, price } = setup(false);
    expect(await price()).toEqual({ reference: null, unpricedReason: "stale", retryAt: null });
    expect(h.calls.some((c) => c.key.includes("/trades"))).toBe(false);
  });
});

describe("prior_trade on Analyst: trades in a range around the fill", () => {
  const fill: FillWithSlot = {
    signature: "fill",
    slot: 300_000_000n,
    wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
    blockTime: FILL_AT,
    sell: { mint: SOL, raw: raw(10n ** 9n), decimals: 9 },
    buy: { mint: LONG, raw: raw(2_000_000_000n), decimals: 6 },
    accountKeys: [LONG_SOL],
  };
  const pair = [{ address: LONG_SOL, origin: "in_tx" as const, pool: null }];
  const trade = (hash: string, ago: number, long: bigint) => ({
    txHash: hash,
    sender: OTHER,
    slot: 300_000_000n - BigInt(ago * 3),
    at: unixMs(FILL_AT - ago * 1000),
    fromMint: SOL,
    toMint: LONG,
    fromAmount: 10n ** 18n,
    toAmount: long * 10n ** 18n,
    anomalous: false,
  });

  function run(truncated: boolean, now = NOW) {
    const asked: TradesQuery[] = [];
    const trades: TradesLoader = async (query) => {
      asked.push(query);
      const list = [trade("a", 90, 2000n), trade("b", 30, 2010n)];
      return { ok: true, value: { query, trades: list, truncated, fetchedAt: unixMs(NOW) } };
    };
    const ctx = {
      input: { fill, ownSwaps: [], pinnedPools: new Map() },
      candles: async () => ({ ok: false as const, reason: "not_found" as const, retryAt: null }),
      priority: "report" as const,
      now,
    };
    return { asked, outcome: priceByPriorTrade(ctx, trades, { pair, buy: [], sell: [] }, true) };
  }

  it("asks /trades/range for the window around the fill and prices from it", async () => {
    const { asked, outcome } = run(false);
    const got = await outcome;
    expect(asked).toEqual([{ pool: LONG_SOL, range: rangeFor(FILL_AT, 600_000) }]);
    expect("reference" in got && got.reference.evidence.method).toBe("prior_trade");
  });

  it("values the buy token in dollars from the buy mint's first pool", async () => {
    const USD_POOL = "9wFFyRfZBsuAha4YcuxcXLKwMxJR43S7fPfQLusDBzvT";
    const asked: string[] = [];
    const usd = (start: number, close: bigint) => {
      const p = priceE18(close);
      return { start: unixMs(start), open: p, high: p, low: p, close: p };
    };
    const trades: TradesLoader = async (query) => ({
      ok: true,
      value: {
        query,
        trades: [trade("a", 90, 2000n), trade("b", 30, 2010n)],
        truncated: false,
        fetchedAt: unixMs(NOW),
      },
    });
    const ctx = {
      input: { fill, ownSwaps: [], pinnedPools: new Map() },
      candles: async (query: CandleQuery) => {
        asked.push(`${query.pool} ${query.currency} ${query.token}`);
        const candles = [usd(NOON - 2 * MIN, 74n * E15), usd(NOON - MIN, 75n * E15)];
        const value = { query, base: LONG, quote: "usd" as const, candles, fetchedAt: unixMs(NOW) };
        return { ok: true as const, value };
      },
      priority: "report" as const,
      now: NOW,
    };
    const buy = [{ address: USD_POOL, origin: "top" as const, pool: null }];
    const got = await priceByPriorTrade(ctx, trades, { pair, buy, sell: [] }, true);
    expect(asked).toEqual([`${USD_POOL} usd ${LONG}`]);
    expect("reference" in got && got.reference.buyUsd).toEqual({
      value: { value: 75n * E15, base: LONG, quote: "usd" },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: NOON - MIN,
      fetchedAt: NOW,
    });
  });

  it("prefers a later pair pool with a band over a thin first one", async () => {
    const THIN = "HWHvQhFmJB3NUcu1aihKmrKegfVxBEHzwVX6yZCKEsi1";
    const trades: TradesLoader = async (query) => {
      const list =
        query.pool === THIN
          ? [trade("only", 30, 2000n)]
          : [trade("a", 90, 2000n), trade("b", 30, 2010n)];
      return { ok: true, value: { query, trades: list, truncated: false, fetchedAt: unixMs(NOW) } };
    };
    const ctx = {
      input: { fill, ownSwaps: [], pinnedPools: new Map() },
      candles: async () => ({ ok: false as const, reason: "not_found" as const, retryAt: null }),
      priority: "report" as const,
      now: NOW,
    };
    const thinPool = { address: THIN, origin: "in_tx" as const, pool: null };
    const both = [thinPool, ...pair];
    const got = await priceByPriorTrade(ctx, trades, { pair: both, buy: [], sell: [] }, true);
    expect("reference" in got && got.reference.evidence.pools).toEqual([LONG_SOL]);
    expect("reference" in got && got.reference.bandCentiBps).toBe(5_000n);
    // With only the thin pool, it is the fallback: shown, with no band.
    const alone = await priceByPriorTrade(
      ctx,
      trades,
      { pair: [thinPool], buy: [], sell: [] },
      true,
    );
    expect("reference" in alone && alone.reference.evidence.pools).toEqual([THIN]);
    expect("reference" in alone && alone.reference.bandCentiBps).toBeNull();
  });

  it("uses nothing from a truncated range", async () => {
    expect(await run(true).outcome).toEqual({ reason: "no_candle" });
  });

  it("is pending before any call while the fill is inside the index lag", async () => {
    const { asked, outcome } = run(false, FILL_AT + 1_000);
    expect(await outcome).toEqual({
      done: { reference: null, unpricedReason: "pending", retryAt: FILL_AT + 120_000 },
    });
    expect(asked).toEqual([]);
  });
});
