/**
 * The candle window planner (design 4.3). One function, `fillQuery`, decides the OHLCV call a
 * fill makes on a pool; the resolver fetches exactly that query and the planner counts it, so
 * the estimate and the cache keys always match what a report really does. A query covers a
 * fixed cell of time (12 h of minute candles, 15 min of second candles) once the whole cell is
 * final, so every fill in a cell shares one cached call (C2: only final ranges are cached);
 * while its cell is still filling, a fill uses a short bucket that becomes final soon.
 * Pure: `now` is passed in.
 */
import { type Mint, type UnixMs, unixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { INTERVAL_MS } from "../endpoints/ohlcv";
import { timeframeOf } from "../plan";
import type { CandleQuery, PlanProfile, Timeframe } from "../types";
import { candleKey, rangeFinal } from "./finality";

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
/** Fills in one final cell share one call (limit = cell + lookback + 1 ≤ 1000 candles). */
export const CELL_MS: Readonly<Record<Timeframe, number>> = {
  second: 900_000,
  minute: 43_200_000,
};
/** While its cell is not final, a fill's call ends on this shorter bucket instead. */
export const RECENT_BUCKET_MS: Readonly<Record<Timeframe, number>> = {
  second: 60_000,
  minute: 600_000,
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

/** What a call is about, without its time range. */
export type LegKey = Pick<CandleQuery, "pool" | "timeframe" | "currency" | "token">;

function alignedQuery(leg: LegKey, blockTime: number, bucket: number): CandleQuery {
  const interval = INTERVAL_MS[leg.timeframe];
  const end = Math.ceil(blockTime / bucket) * bucket;
  return {
    pool: leg.pool,
    timeframe: leg.timeframe,
    currency: leg.currency,
    token: leg.token,
    beforeMs: unixMs(end),
    limit: (bucket + lookbackMs(leg.timeframe)) / interval + 1,
  };
}

/** The one OHLCV query a fill at `blockTime` makes for `leg`, as of `now`. */
export function fillQuery(leg: LegKey, blockTime: UnixMs, now: number): CandleQuery {
  const cell = alignedQuery(leg, blockTime, CELL_MS[leg.timeframe]);
  if (rangeFinal(cell, now)) return cell;
  return alignedQuery(leg, blockTime, RECENT_BUCKET_MS[leg.timeframe]);
}

export interface WindowFill extends LegKey {
  id: string;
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

/** The distinct calls a set of fill legs makes: the same queries, and cache keys, as pricing. */
export function planWindows(fills: readonly WindowFill[], now: number): WindowPlan {
  const queries: CandleQuery[] = [];
  const assignment = new Map<string, number>();
  const byKey = new Map<string, number>();
  for (const fill of fills) {
    const query = fillQuery(fill, fill.blockTime, now);
    const key = candleKey(query);
    let index = byKey.get(key);
    if (index === undefined) {
      index = queries.length;
      byKey.set(key, index);
      queries.push(query);
    }
    assignment.set(fill.id, index);
  }
  return { queries, assignment };
}

export interface EstimateFill {
  sell: Mint;
  buy: Mint;
  blockTime: UnixMs;
}

export interface CallEstimate {
  /** One pools call per distinct mint (cached 1 h). */
  pools: number;
  /** OHLCV calls: the pair leg and the buy token's USD leg, per fill, deduplicated. */
  candles: number;
  total: number;
}

/**
 * The calls a report will make before it starts (design 4.3, M15), assuming the first pool
 * tried answers. Both candle methods make two OHLCV calls per fill (pair + buyUsd, or two USD
 * legs), so the count does not depend on which one wins; extra pools tried, and the sold
 * token's USD leg when the bought token's has no candle (usd-value.ts), only add calls.
 */
export function estimateReportCalls(
  fills: readonly EstimateFill[],
  profile: Pick<PlanProfile, "reportMethods">,
  now: number,
): CallEstimate {
  let timeframe: Timeframe | null = null;
  for (const method of profile.reportMethods) {
    const tf = timeframeOf(method);
    if (tf !== "trade") {
      timeframe = tf;
      break;
    }
  }
  const mints = new Set<Mint>();
  const legs: WindowFill[] = [];
  for (const [i, fill] of fills.entries()) {
    if (fill.sell === fill.buy) continue;
    mints.add(fill.sell);
    mints.add(fill.buy);
    if (timeframe === null) continue;
    // The pool is not known before the pools call; the pair stands in for it.
    const pool = [fill.sell, fill.buy].sort().join("/");
    const at = { pool, timeframe, blockTime: fill.blockTime };
    legs.push({ ...at, id: `${i}:pair`, currency: "token", token: fill.sell });
    legs.push({ ...at, id: `${i}:usd`, currency: "usd", token: fill.buy });
  }
  const candles = planWindows(legs, now).queries.length;
  return { pools: mints.size, candles, total: mints.size + candles };
}
