/**
 * One-second candles on Analyst (design 4.2, M1): a fill is priced from 1-second candles when
 * their history reaches it, and falls back to minute candles per row (the row's method says
 * which) when it does not: an empty series (history too short), or a last second candle older
 * than the 30 s maximum age. A short history is never a plan error and never stops seconds for
 * the next fill. Constructed fixtures only (ADR 0004).
 */
import { type Mint, mint, raw, type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { FillToPrice, Timeframe } from "../types";
import { createCandleLoader } from "./finality";
import { fillQuery } from "./plan-windows";
import { resolveReference } from "./resolve";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOON = 1_796_904_000_000;
const SEC = 1_000;
const MIN = 60_000;
const NOW = NOON + 60 * MIN;
const RECENT = unixMs(NOON + 20_500);
const OLD = unixMs(NOON - 40 * MIN + 20_500);

type Row = [number, number, number, number, number, number];
const row = (start: number, low: number, high: number, close: number): Row => [
  start / 1000,
  close,
  high,
  low,
  close,
  1,
];
const series = (token: Mint, other: Mint, rows: Row[]) => ({
  data: { attributes: { ohlcv_list: rows } },
  meta: { base: { address: token }, quote: { address: other } },
});
/** Closed candles ending just before `at`, one interval apart, newest first. */
const closedBefore = (at: number, interval: number, mid: number): Row[] => {
  const last = Math.floor(at / interval) * interval - interval;
  return [
    row(last, mid * 0.999, mid * 1.001, mid),
    row(last - interval, mid, mid, mid),
    row(last - 2 * interval, mid * 0.998, mid, mid),
  ];
};
const pools = {
  data: [
    {
      attributes: { address: POOL, reserve_in_usd: "1000000" },
      relationships: {
        base_token: { data: { id: `solana_${SOL}` } },
        quote_token: { data: { id: `solana_${USDC}` } },
        dex: { data: { id: "dex" } },
      },
    },
  ],
};

type Answer = { status?: number; json?: unknown };
/** The four OHLCV queries a SOL→USDC fill can make per timeframe (pair, buyUsd, two USD legs). */
function answers(at: UnixMs, timeframe: Timeframe, make: (token: Mint) => Answer) {
  const out: Record<string, Answer> = {};
  for (const [currency, token] of [
    ["token", SOL],
    ["usd", USDC],
    ["usd", SOL],
  ] as const) {
    const query = fillQuery({ pool: POOL, timeframe, currency, token }, at, NOW);
    out[routeOf("analyst", ohlcvRequest(query))] = make(token);
  }
  return out;
}
const mids = (token: Mint) => (token === SOL ? 150 : 1);
const other = (token: Mint) => (token === SOL ? USDC : SOL);

function setup(table: Record<string, Answer>) {
  const h = harness("analyst", {
    [routeOf("analyst", poolsRequest(SOL))]: { json: pools },
    [routeOf("analyst", poolsRequest(USDC))]: { json: pools },
    ...table,
  });
  h.clock.set(NOW);
  const deps = {
    profile: h.profile,
    clock: h.clock,
    pools: createPoolsLoader(h.call, h.clock),
    candles: createCandleLoader(h.call, h.clock),
  };
  const price = (blockTime: UnixMs) => {
    const fill: FillToPrice = {
      signature: `sig-${blockTime}`,
      wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
      blockTime,
      sell: { mint: SOL, raw: raw(1_000_000_000n), decimals: 9 },
      buy: { mint: USDC, raw: raw(150_000_000n), decimals: 6 },
      accountKeys: [POOL],
    };
    return resolveReference({ fill, ownSwaps: [], pinnedPools: new Map() }, deps);
  };
  const secondCalls = () => h.calls.filter((c) => c.key.includes("/ohlcv/second")).length;
  return { price, secondCalls };
}

const minutes = (at: UnixMs) =>
  answers(at, "minute", (t) => ({ json: series(t, other(t), closedBefore(at, MIN, mids(t))) }));

describe("Analyst one-second candles", () => {
  it("prices from 1-second candles when their history reaches the fill", async () => {
    const { price } = setup({
      ...answers(RECENT, "second", (t) => ({
        json: series(t, other(t), closedBefore(RECENT, SEC, mids(t))),
      })),
    });
    const ref = (await price(RECENT)).reference;
    expect(ref?.evidence).toMatchObject({ method: "pair_1s", timeframe: "second" });
    // The last closed second started 1.5 s before the fill: "≤ 2 s".
    expect(ref?.ageUpperS).toBe(2);
    expect(ref?.buyUsd?.source.endpoint).toBe("GT pool OHLCV second");
    expect(ref?.bandCentiBps).not.toBeNull();
  });

  it("short history (an empty second series) falls back to minute candles for that row", async () => {
    const { price, secondCalls } = setup({
      ...answers(OLD, "second", (t) => ({ json: series(t, other(t), []) })),
      ...minutes(OLD),
      ...answers(RECENT, "second", (t) => ({
        json: series(t, other(t), closedBefore(RECENT, SEC, mids(t))),
      })),
    });
    const old = await price(OLD);
    expect(old.reference?.evidence).toMatchObject({ method: "pair_1m", timeframe: "minute" });
    expect(old.reference?.price.source.endpoint).toBe("GT pool OHLCV minute");
    // pair_1s and the sell leg of usd_1s were asked: a short history is not a plan error.
    expect(secondCalls()).toBe(2);
    // The next row still uses seconds: the fallback is per row, never a downgrade.
    expect((await price(RECENT)).reference?.evidence.method).toBe("pair_1s");
  });

  it("a last second candle older than 30 s falls back to minute candles", async () => {
    const quiet = (t: Mint) => ({
      json: series(t, other(t), closedBefore(OLD - 45 * SEC, SEC, mids(t))),
    });
    const { price } = setup({ ...answers(OLD, "second", quiet), ...minutes(OLD) });
    const got = await price(OLD);
    expect(got.reference?.evidence.method).toBe("pair_1m");
    expect(got.reference?.ageUpperS).toBeLessThanOrEqual(180);
  });
});
