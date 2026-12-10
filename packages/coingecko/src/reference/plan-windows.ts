/**
 * The candle window planner (design 4.3): group fills by pool, timeframe, currency and token,
 * then cover each group with the fewest OHLCV calls (limit ≤ 1000). Pure. The call count is
 * the estimate a report returns before it starts.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { INTERVAL_MS, MAX_CANDLES_PER_CALL } from "../endpoints/ohlcv";
import type { CandleQuery, Timeframe } from "../types";

/** The band looks at closed candles this far before the fill (design 4.4 step 6). */
export const BAND_WINDOW_MS: Readonly<Record<Timeframe, number>> = {
  second: 10_000,
  minute: 180_000,
};
/** A thin window is widened once by this factor. */
export const WIDEN_FACTOR = 3;
/** The reference may be at most this old (fill time − candle start). */
export const MAX_REFERENCE_AGE_MS: Readonly<Record<Timeframe, number>> = {
  second: MAX_AGE_MS.report1s,
  minute: MAX_AGE_MS.report1m,
};

/**
 * History one fill may need before its block time: the reference may step back up to the
 * maximum age (own trades), and its band window may then be widened once.
 */
export function lookbackMs(timeframe: Timeframe): number {
  return (
    MAX_REFERENCE_AGE_MS[timeframe] +
    BAND_WINDOW_MS[timeframe] * WIDEN_FACTOR +
    INTERVAL_MS[timeframe]
  );
}

export interface WindowFill {
  id: string;
  pool: string;
  timeframe: Timeframe;
  currency: CandleQuery["currency"];
  token: CandleQuery["token"];
  blockTime: UnixMs;
}

export interface WindowPlan {
  queries: CandleQuery[];
  /** Fill id → index into `queries`. */
  assignment: Map<string, number>;
}

/** First and last candle start a fill needs. */
export function neededRange(fill: Pick<WindowFill, "timeframe" | "blockTime">): {
  from: number;
  to: number;
} {
  const interval = INTERVAL_MS[fill.timeframe];
  const floor = (t: number) => Math.floor(t / interval) * interval;
  return { from: floor(fill.blockTime - lookbackMs(fill.timeframe)), to: floor(fill.blockTime) };
}

/** First and last candle start a query can return. */
export function coveredRange(query: CandleQuery): { from: number; to: number } {
  const interval = INTERVAL_MS[query.timeframe];
  const to = Math.floor(query.beforeMs / interval) * interval;
  return { from: to - (query.limit - 1) * interval, to };
}

const groupKey = (f: WindowFill) => [f.pool, f.timeframe, f.currency, f.token].join("|");

export function planWindows(fills: readonly WindowFill[]): WindowPlan {
  const groups = new Map<string, WindowFill[]>();
  for (const fill of fills) {
    const key = groupKey(fill);
    groups.set(key, [...(groups.get(key) ?? []), fill]);
  }
  const queries: CandleQuery[] = [];
  const assignment = new Map<string, number>();
  for (const group of groups.values()) {
    // Greedy from the newest fill: each call ends at the newest uncovered fill and reaches
    // back as far as one call can. Every fill needs the same span, so this is minimal.
    const byTime = [...group].sort((a, b) => b.blockTime - a.blockTime);
    let i = 0;
    while (i < byTime.length) {
      const top = byTime[i] as WindowFill;
      const interval = INTERVAL_MS[top.timeframe];
      const end = neededRange(top).to;
      const floorLimit = end - (MAX_CANDLES_PER_CALL - 1) * interval;
      let lowest = neededRange(top).from;
      const index = queries.length;
      while (i < byTime.length) {
        const fill = byTime[i] as WindowFill;
        const need = neededRange(fill);
        if (need.from < floorLimit) break;
        lowest = Math.min(lowest, need.from);
        assignment.set(fill.id, index);
        i += 1;
      }
      queries.push({
        pool: top.pool,
        timeframe: top.timeframe,
        currency: top.currency,
        token: top.token,
        beforeMs: unixMs(end),
        limit: (end - lowest) / interval + 1,
      });
    }
  }
  return { queries, assignment };
}
