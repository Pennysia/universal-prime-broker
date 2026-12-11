/**
 * Where a row's dollar value is read, end to end on the real call chain (Demo, fixtureFetch).
 * USDC's listing leads with deep but quiet pools against unreviewed tokens, whose candles are
 * stale, and SOL/USDC comes fourth (as seen live on 2026-12-11). The bought token's own USD
 * candle and the sold token's, for a derived value, are read from pools against a reviewed
 * token first, so a long-tail row against USDC keeps its dollar value. Constructed answers
 * only (ADR 0004).
 */
import { type Mint, mint, priceE18, raw, unixMs, wallet } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import { ratioE18 } from "../decimal";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { createTradesLoader, tradesRequest } from "../endpoints/trades";
import { tradeRow } from "../endpoints/trades.test";
import { harness, routeOf } from "../harness.test";
import type { PriceFillInput } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import type { FillWithSlot } from "./prior-trade";
import { resolveReference } from "./resolve";

const key = (n: number) => base58Encode(new Uint8Array(32).fill(n));
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
/** Two tokens that are not on the reviewed list. */
const LONG = mint(key(1));
const JUNK = mint(key(2));
const QUIET = [key(10), key(11), key(12)];
const SOL_USDC = key(13);
const LONG_USDC = key(14);
const OTHER = key(20);
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const FILL_AT = unixMs(NOON + 20_000);
const NOW = NOON + 60 * MIN;
const E18 = 10n ** 18n;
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

const FRESH = MIN;
const STALE = 10 * MIN;

/**
 * A fill between LONG and USDC through LONG/USDC. LONG's USD candles are stale; USDC's are
 * stale in its three quiet top pools and fresh in SOL/USDC. The pair candle is fresh only when
 * asked, so the row is priced by pair_1m or, failing that, by its prior trade.
 */
function setup(sell: Mint, buy: Mint, pairFresh: boolean) {
  const ohlcv = (pool: string, currency: "usd" | "token", token: Mint) =>
    routeOf(
      "demo",
      ohlcvRequest(fillQuery({ pool, timeframe: "minute", currency, token }, FILL_AT, NOW)),
    );
  const longToUsdc = sell === LONG;
  // USDC per LONG in the trades: 0.075 then 0.0754 (LONG per USDC is the inverse).
  const trade = (hash: string, block: number, at: number, usdc: string) =>
    tradeRow({
      tx_hash: hash,
      block_number: block,
      block_timestamp: iso(at),
      tx_from_address: OTHER,
      from_token_address: sell,
      to_token_address: buy,
      from_token_amount: longToUsdc ? "1000" : usdc,
      to_token_amount: longToUsdc ? usdc : "1000",
    });
  const h = harness("demo", {
    [routeOf("demo", poolsRequest(LONG))]: { json: { data: [entry(LONG_USDC, LONG, USDC)] } },
    [routeOf("demo", poolsRequest(USDC))]: {
      json: {
        data: [...QUIET.map((pool) => entry(pool, JUNK, USDC)), entry(SOL_USDC, SOL, USDC)],
      },
    },
    [ohlcv(LONG_USDC, "token", sell)]: {
      json: candles(sell, buy, longToUsdc ? 0.0754 : 13.25, pairFresh ? FRESH : STALE),
    },
    [ohlcv(LONG_USDC, "usd", LONG)]: { json: candles(LONG, USDC, 0.075, STALE) },
    ...Object.fromEntries(
      QUIET.map((pool) => [ohlcv(pool, "usd", USDC), { json: candles(USDC, JUNK, 1, STALE) }]),
    ),
    [ohlcv(SOL_USDC, "usd", USDC)]: { json: candles(USDC, SOL, 1, FRESH) },
    [routeOf("demo", tradesRequest({ pool: LONG_USDC }))]: {
      json: {
        data: [
          trade("t2", 299_999_950, FILL_AT - 30_000, "75.4"),
          trade("t1", 299_999_900, FILL_AT - 90_000, "75"),
        ],
      },
    },
  });
  h.clock.set(NOW);
  const fill: FillWithSlot = {
    signature: "fill",
    slot: 300_000_000n,
    wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
    blockTime: FILL_AT,
    sell: { mint: sell, raw: raw(longToUsdc ? 1_000_000_000n : 75_000_000n), decimals: 6 },
    buy: { mint: buy, raw: raw(longToUsdc ? 75_000_000n : 1_000_000_000n), decimals: 6 },
    accountKeys: [LONG_USDC],
  };
  const input: PriceFillInput = { fill, ownSwaps: [], pinnedPools: new Map() };
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
    trades: createTradesLoader(h.call, h.clock),
  };
  const asked = () => h.calls.map((c) => c.key).filter((k) => k.includes("/ohlcv/"));
  return { asked, price: () => resolveReference(input, deps) };
}

describe("a row's dollar value: pools against a reviewed token first", () => {
  it("prior_trade LONG → USDC values USDC from SOL/USDC, not its quiet top pool", async () => {
    const { asked, price } = setup(LONG, USDC, false);
    const got = await price();
    expect(got.reference?.evidence.method).toBe("prior_trade");
    expect(got.reference?.buyUsd).toEqual({
      value: { value: priceE18(E18), base: USDC, quote: "usd" },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: NOON - MIN,
      fetchedAt: NOW,
    });
    // The quiet pools were never asked for the dollar value.
    expect(asked().filter((k) => QUIET.some((pool) => k.includes(pool)))).toEqual([]);
  });

  // The sold token's USD candle, for a derived value: USDC's three top candidates are stale,
  // only SOL/USDC (listed fourth) has a fresh one.
  it("prior_trade USDC → LONG derives LONG's value from USDC in SOL/USDC", async () => {
    const { price } = setup(USDC, LONG, false);
    const got = await price();
    const reference = got.reference ?? expect.unreachable();
    expect(reference.evidence.method).toBe("prior_trade");
    expect(reference.buyUsd).toEqual({
      value: {
        value: ratioE18(priceE18(E18), reference.price.value.value),
        base: LONG,
        quote: "usd",
      },
      source: {
        id: "geckoterminal",
        endpoint: "GT pool OHLCV minute, derived from the sold token",
      },
      observedAt: NOON - MIN,
      fetchedAt: NOW,
    });
  });

  it("pair_1m USDC → LONG derives LONG's value from USDC in SOL/USDC", async () => {
    const { price } = setup(USDC, LONG, true);
    const got = await price();
    const reference = got.reference ?? expect.unreachable();
    expect(reference.evidence.method).toBe("pair_1m");
    expect(reference.evidence.pools).toEqual([LONG_USDC]);
    expect(reference.buyUsd).toEqual({
      value: {
        value: ratioE18(priceE18(E18), reference.price.value.value),
        base: LONG,
        quote: "usd",
      },
      source: {
        id: "geckoterminal",
        endpoint: "GT pool OHLCV minute, derived from the sold token",
      },
      observedAt: NOON - MIN,
      fetchedAt: NOW,
    });
  });
});
