import { type Mint, mint, raw, type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { INTERVAL_MS, MAX_CANDLES_PER_CALL, ohlcvRequest } from "../endpoints/ohlcv";
import { createPoolsLoader, poolsRequest } from "../endpoints/pools";
import { harness, routeOf } from "../harness.test";
import type { CandleQuery, FillToPrice, Timeframe } from "../types";
import { createCandleLoader, rangeFinal } from "./finality";
import {
  CELL_MS,
  coveredRange,
  estimateReportCalls,
  fillQuery,
  type LegKey,
  lookbackMs,
  neededRange,
  planWindows,
  RECENT_BUCKET_MS,
  type WindowFill,
} from "./plan-windows";
import { resolveReference } from "./resolve";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SOL_USDC = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
/** A 12 h cell boundary (UTC noon). */
const NOON = 1_796_904_000_000;
const MIN = 60_000;
const HOUR = 3_600_000;
const LATER = NOON + 3 * 24 * HOUR;

const leg = (over: Partial<LegKey> = {}): LegKey => ({
  pool: "pool-a",
  timeframe: "minute",
  currency: "usd",
  token: SOL,
  ...over,
});
const fill = (id: string, blockTime: number, over: Partial<LegKey> = {}): WindowFill => ({
  id,
  blockTime: unixMs(blockTime),
  ...leg(over),
});

describe("lookback", () => {
  it("covers the maximum age plus a widened band window and one candle", () => {
    expect(lookbackMs("minute")).toBe(180_000 + 540_000 + 60_000);
    expect(lookbackMs("second")).toBe(30_000 + 30_000 + 1_000);
  });
});

describe("fillQuery", () => {
  it("covers the 12 h cell once the cell is final", () => {
    const q = fillQuery(leg(), unixMs(NOON + 5 * HOUR), LATER);
    expect(q).toMatchObject({ beforeMs: NOON + 12 * HOUR, limit: 720 + 13 + 1 });
    expect(rangeFinal(q, LATER)).toBe(true);
  });

  it("ends on a 10-minute bucket while the cell is still filling", () => {
    const q = fillQuery(leg(), unixMs(NOON + 5 * HOUR + 1_000), NOON + 6 * HOUR);
    expect(q).toMatchObject({ beforeMs: NOON + 5 * HOUR + 10 * MIN, limit: 10 + 13 + 1 });
  });

  it("property: covers what the fill needs within one call, cell or bucket", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 * 24 * 3600 }),
        fc.integer({ min: 0, max: 24 * 3600 }),
        fc.constantFrom<Timeframe>("second", "minute"),
        (offsetS, laterS, timeframe) => {
          const blockTime = unixMs(NOON + offsetS * 1000);
          const q = fillQuery(leg({ timeframe }), blockTime, blockTime + laterS * 1000);
          const need = neededRange({ timeframe, blockTime });
          const have = coveredRange(q);
          expect(have.from).toBeLessThanOrEqual(need.from);
          expect(have.to).toBeGreaterThanOrEqual(need.to);
          expect(q.limit).toBeLessThanOrEqual(MAX_CANDLES_PER_CALL);
          const span = q.beforeMs % CELL_MS[timeframe] === 0 ? CELL_MS : RECENT_BUCKET_MS;
          expect(q.beforeMs % span[timeframe]).toBe(0);
        },
      ),
    );
  });
});

describe("planWindows", () => {
  it("fills in one final cell share one call", () => {
    const plan = planWindows(
      [fill("a", NOON + HOUR), fill("b", NOON + 11 * HOUR), fill("c", NOON + 13 * HOUR)],
      LATER,
    );
    expect(plan.queries.map((q) => q.beforeMs)).toEqual([NOON + 12 * HOUR, NOON + 24 * HOUR]);
    expect(plan.assignment).toEqual(
      new Map([
        ["a", 0],
        ["b", 0],
        ["c", 1],
      ]),
    );
  });

  it("splits by pool, timeframe, currency and token", () => {
    const plan = planWindows(
      [
        fill("a", NOON + HOUR),
        fill("b", NOON + HOUR, { pool: "pool-b" }),
        fill("c", NOON + HOUR, { timeframe: "second" }),
        fill("d", NOON + HOUR, { currency: "token" }),
        fill("e", NOON + HOUR, { token: USDC }),
      ],
      LATER,
    );
    expect(plan.queries).toHaveLength(5);
  });
});

/** One candle per minute across the query's range, with a spread so every band exists. */
function candlesFor(query: CandleQuery, other: Mint, mid: number) {
  const { from, to } = coveredRange(query);
  const rows: number[][] = [];
  for (let t = to; t >= from; t -= INTERVAL_MS[query.timeframe]) {
    rows.push([t / 1000, mid, mid * 1.001, mid * 0.999, mid, 1]);
  }
  return {
    data: { attributes: { ohlcv_list: rows } },
    meta: { base: { address: query.token }, quote: { address: other } },
  };
}

describe("estimateReportCalls", () => {
  it("equals the calls the resolver makes, and the planned queries are the ones it fetches", async () => {
    const recent = LATER - 28 * MIN;
    const fills: { sell: Mint; buy: Mint; at: number }[] = [
      { sell: SOL, buy: USDC, at: NOON + HOUR },
      { sell: SOL, buy: USDC, at: NOON + 3 * HOUR },
      { sell: USDC, buy: SOL, at: NOON + 2 * HOUR },
      { sell: SOL, buy: USDC, at: NOON + 11 * HOUR },
      { sell: SOL, buy: USDC, at: NOON + 13 * HOUR },
      { sell: SOL, buy: USDC, at: recent },
      { sell: SOL, buy: USDC, at: recent + MIN },
    ];
    const legs: WindowFill[] = fills.flatMap((f, i) => [
      fill(`${i}:pair`, f.at, { pool: SOL_USDC, currency: "token", token: f.sell }),
      fill(`${i}:usd`, f.at, { pool: SOL_USDC, currency: "usd", token: f.buy }),
    ]);
    const planned = planWindows(legs, LATER).queries;
    const routes: Record<string, { json: unknown }> = {
      [routeOf("demo", poolsRequest(SOL))]: {
        json: {
          data: [
            {
              attributes: { address: SOL_USDC, reserve_in_usd: "1000000" },
              relationships: {
                base_token: { data: { id: `solana_${SOL}` } },
                quote_token: { data: { id: `solana_${USDC}` } },
                dex: { data: { id: "dex" } },
              },
            },
          ],
        },
      },
    };
    routes[routeOf("demo", poolsRequest(USDC))] = routes[routeOf("demo", poolsRequest(SOL))] as {
      json: unknown;
    };
    for (const q of planned) {
      const other = q.token === SOL ? USDC : SOL;
      routes[routeOf("demo", ohlcvRequest(q))] = {
        json: candlesFor(q, other, q.token === SOL ? 150 : 1 / 150),
      };
    }
    const h = harness("demo", routes);
    h.clock.set(LATER);
    const deps = {
      profile: h.profile,
      clock: h.clock,
      pools: createPoolsLoader(h.call, h.clock),
      candles: createCandleLoader(h.call, h.clock),
    };
    for (const [i, f] of fills.entries()) {
      const toPrice: FillToPrice = {
        signature: `sig-${i}`,
        wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
        blockTime: unixMs(f.at),
        sell: { mint: f.sell, raw: raw(1_000_000n), decimals: 6 },
        buy: { mint: f.buy, raw: raw(1_000_000n), decimals: 6 },
        accountKeys: [SOL_USDC],
      };
      const got = await resolveReference(
        { fill: toPrice, ownSwaps: [], pinnedPools: new Map() },
        deps,
      );
      expect(got.unpricedReason).toBeNull();
    }
    const estimate = estimateReportCalls(
      fills.map((f) => ({ sell: f.sell, buy: f.buy, blockTime: unixMs(f.at) as UnixMs })),
      h.profile,
      LATER,
    );
    // Cell 1: 2 pairs × (pair + buyUsd); cell 2: 2; the recent bucket: 2.
    expect(estimate).toEqual({ pools: 2, candles: 8, total: 10 });
    expect(h.calls).toHaveLength(estimate.total);
    const fetched = new Set(h.calls.map((c) => c.key));
    for (const q of planned) expect(fetched.has(routeOf("demo", ohlcvRequest(q)))).toBe(true);
    expect(planned).toHaveLength(estimate.candles);
  });

  it("counts nothing for a fill that sells and buys the same mint, and no candles without a candle method", () => {
    const same = [{ sell: SOL, buy: SOL, blockTime: unixMs(NOON) }];
    expect(estimateReportCalls(same, { reportMethods: ["pair_1m"] }, LATER).total).toBe(0);
    const trade = [{ sell: SOL, buy: USDC, blockTime: unixMs(NOON) }];
    expect(estimateReportCalls(trade, { reportMethods: ["prior_trade"] }, LATER)).toEqual({
      pools: 2,
      candles: 0,
      total: 2,
    });
  });
});
