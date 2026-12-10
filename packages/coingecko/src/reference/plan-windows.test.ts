import { mint, unixMs } from "@upb/core/model/amount";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { INTERVAL_MS, MAX_CANDLES_PER_CALL } from "../endpoints/ohlcv";
import type { Timeframe } from "../types";
import {
  coveredRange,
  lookbackMs,
  neededRange,
  planWindows,
  type WindowFill,
} from "./plan-windows";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const NOON = 1_796_904_000_000;

const fill = (id: string, blockTime: number, over: Partial<WindowFill> = {}): WindowFill => ({
  id,
  pool: "pool-a",
  timeframe: "minute",
  currency: "usd",
  token: SOL,
  blockTime: unixMs(blockTime),
  ...over,
});

/** An independent count: greedy from the oldest fill (also optimal for equal spans). */
function ascendingCount(fills: readonly WindowFill[]): number {
  const sorted = [...fills].sort((a, b) => a.blockTime - b.blockTime);
  let count = 0;
  let coveredTo = Number.NEGATIVE_INFINITY;
  let windowFrom = 0;
  for (const f of sorted) {
    const need = neededRange(f);
    if (need.to <= coveredTo && need.from >= windowFrom) continue;
    count += 1;
    windowFrom = need.from;
    coveredTo = need.from + (MAX_CANDLES_PER_CALL - 1) * INTERVAL_MS[f.timeframe];
  }
  return count;
}

describe("lookback", () => {
  it("covers the maximum age plus a widened band window and one candle", () => {
    expect(lookbackMs("minute")).toBe(180_000 + 540_000 + 60_000);
    expect(lookbackMs("second")).toBe(30_000 + 30_000 + 1_000);
  });
});

describe("planWindows", () => {
  it("covers nearby fills with one call and trims the limit", () => {
    const plan = planWindows([fill("a", NOON), fill("b", NOON - 5 * 60_000)]);
    expect(plan.queries).toEqual([
      {
        pool: "pool-a",
        timeframe: "minute",
        currency: "usd",
        token: SOL,
        beforeMs: NOON,
        limit: 14 + 5,
      },
    ]);
    expect(plan.assignment).toEqual(
      new Map([
        ["a", 0],
        ["b", 0],
      ]),
    );
  });

  it("splits groups by pool, timeframe, currency and token", () => {
    const plan = planWindows([
      fill("a", NOON),
      fill("b", NOON, { pool: "pool-b" }),
      fill("c", NOON, { timeframe: "second" }),
      fill("d", NOON, { currency: "token" }),
      fill("e", NOON, { token: USDC }),
    ]);
    expect(plan.queries).toHaveLength(5);
  });

  it("opens a new call when fills are further apart than one call reaches", () => {
    const plan = planWindows([fill("a", NOON), fill("b", NOON - 2_000 * 60_000)]);
    expect(plan.queries).toHaveLength(2);
    expect(plan.queries.every((q) => q.limit <= MAX_CANDLES_PER_CALL)).toBe(true);
  });

  it("property: every fill covered by its call, limits ≤ 1000, count minimal", () => {
    const tf = fc.constantFrom<Timeframe>("second", "minute");
    const fillArb = fc.record({
      offset: fc.integer({ min: 0, max: 3 * 24 * 3600 }),
      pool: fc.constantFrom("p1", "p2"),
      timeframe: tf,
    });
    fc.assert(
      fc.property(fc.array(fillArb, { minLength: 1, maxLength: 60 }), (raw) => {
        const fills = raw.map((r, i) =>
          fill(`f${i}`, NOON - r.offset * 1000, { pool: r.pool, timeframe: r.timeframe }),
        );
        const plan = planWindows(fills);
        for (const f of fills) {
          const index = plan.assignment.get(f.id);
          expect(index).toBeDefined();
          const q = plan.queries[index ?? -1];
          expect(q).toBeDefined();
          if (q === undefined) return;
          expect([q.pool, q.timeframe, q.currency, q.token]).toEqual([
            f.pool,
            f.timeframe,
            f.currency,
            f.token,
          ]);
          const need = neededRange(f);
          const have = coveredRange(q);
          expect(have.from).toBeLessThanOrEqual(need.from);
          expect(have.to).toBeGreaterThanOrEqual(need.to);
          expect(q.limit).toBeGreaterThanOrEqual(1);
          expect(q.limit).toBeLessThanOrEqual(MAX_CANDLES_PER_CALL);
        }
        const groups = new Map<string, WindowFill[]>();
        for (const f of fills) {
          const key = `${f.pool}|${f.timeframe}`;
          groups.set(key, [...(groups.get(key) ?? []), f]);
        }
        const minimal = [...groups.values()].reduce((n, g) => n + ascendingCount(g), 0);
        expect(plan.queries).toHaveLength(minimal);
      }),
    );
  });
});
