/**
 * One attempt at one pool: fetch its candles, check the response names the expected quote,
 * select a reference before the fill (stepping back before own trades). Budget, plan errors
 * and "not final yet" stop the whole resolution (never a different pool, design 4.3); any
 * other failure lets the resolver try the next pool or method.
 */
import { type Mint, type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { UnpricedReason } from "@upb/core/model/report";
import { INTERVAL_MS } from "../endpoints/ohlcv";
import type {
  CandleQuery,
  CandleSeries,
  CgFailure,
  CgPriority,
  PriceFillInput,
  Timeframe,
} from "../types";
import type { CandleLoader } from "./finality";
import { type StepBack, selectAvoidingOwnTrades } from "./own-trades";
import { lookbackMs } from "./plan-windows";
import type { Selection } from "./select";

/** Per-fill queries end on a bucket boundary, so fills close in time share one cached call. */
export const QUERY_BUCKET_MS: Readonly<Record<Timeframe, number>> = {
  second: 60_000,
  minute: 600_000,
};

export type Picked = Extract<Selection, { ok: true }>;

export type Attempt =
  | { ok: true; series: CandleSeries; selection: Picked; step: StepBack }
  | { ok: false; reason: UnpricedReason; retryAt: UnixMs | null; fatal: boolean };

export function reasonOf(failure: CgFailure): UnpricedReason {
  switch (failure) {
    case "budget":
    case "rate_limited":
      return "budget";
    case "plan_error":
      return "plan_error";
    case "not_found":
      return "no_candle";
    case "bad_response":
    case "unreachable":
      return "bad_response";
  }
}

/** The candle query for one fill on one pool: bucket-aligned, covering the lookback. */
export function legQuery(
  pool: string,
  timeframe: Timeframe,
  currency: CandleQuery["currency"],
  token: Mint,
  blockTime: UnixMs,
): CandleQuery {
  const interval = INTERVAL_MS[timeframe];
  const bucket = QUERY_BUCKET_MS[timeframe];
  const end = Math.ceil(blockTime / bucket) * bucket;
  return {
    pool,
    timeframe,
    currency,
    token,
    beforeMs: unixMs(end),
    limit: (bucket + lookbackMs(timeframe)) / interval + 1,
  };
}

export interface LegContext {
  input: PriceFillInput;
  candles: CandleLoader;
  priority: CgPriority;
}

export async function tryPool(
  ctx: LegContext,
  query: CandleQuery,
  expectQuote: Mint | "usd",
): Promise<Attempt> {
  const { fill, ownSwaps } = ctx.input;
  const loaded = await ctx.candles(query, ctx.priority);
  if (!loaded.ok) {
    const reason = reasonOf(loaded.reason);
    const fatal = reason === "budget" || reason === "plan_error";
    return { ok: false, reason, retryAt: loaded.retryAt, fatal };
  }
  const series = loaded.value;
  if (series.quote !== expectQuote) {
    return { ok: false, reason: "bad_response", retryAt: null, fatal: false };
  }
  const step = selectAvoidingOwnTrades(
    series,
    {
      signature: fill.signature,
      blockTime: fill.blockTime,
      mints: [fill.sell.mint, fill.buy.mint],
    },
    ownSwaps,
  );
  const selection = step.selection;
  if (!selection.ok) {
    if (selection.reason === "pending") {
      const interval = INTERVAL_MS[query.timeframe];
      const finalAt = Math.floor(fill.blockTime / interval) * interval + INDEX_LAG_MS;
      return { ok: false, reason: "pending", retryAt: unixMs(finalAt), fatal: true };
    }
    return { ok: false, reason: selection.reason, retryAt: null, fatal: false };
  }
  return { ok: true, series, selection, step };
}

/** Of two non-fatal reasons, the one that says more about the fill. */
export function moreTelling(a: UnpricedReason | null, b: UnpricedReason): UnpricedReason {
  const rank: UnpricedReason[] = ["stale", "no_candle", "bad_response", "no_pool"];
  if (a === null) return b;
  const ra = rank.indexOf(a);
  const rb = rank.indexOf(b);
  return rb !== -1 && (ra === -1 || rb < ra) ? b : a;
}
