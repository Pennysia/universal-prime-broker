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
import type { CandleQuery, CandleSeries, CgFailure, CgPriority, PriceFillInput } from "../types";
import type { CandleLoader } from "./finality";
import { type StepBack, selectAvoidingOwnTrades } from "./own-trades";
import { fillQuery, type LegKey } from "./plan-windows";
import type { Selection } from "./select";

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

export interface LegContext {
  input: PriceFillInput;
  candles: CandleLoader;
  priority: CgPriority;
  /** When pricing started: picks each leg's query (`fillQuery`), the same as the planner. */
  now: number;
}

/** The query this fill makes on one pool (the planner's `fillQuery`). */
export function legQuery(ctx: LegContext, leg: LegKey): CandleQuery {
  return fillQuery(leg, ctx.input.fill.blockTime, ctx.now);
}

/**
 * `deepPool`: the pool passed the reserve guard (decision 0006), so a flat window may get the
 * floor band. Default false (fail closed): only a band-bearing leg's caller sets it.
 */
export async function tryPool(
  ctx: LegContext,
  query: CandleQuery,
  expectQuote: Mint | "usd",
  deepPool = false,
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
    deepPool,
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
  // A pool too thin to use says more than no pool at all.
  const rank: UnpricedReason[] = ["stale", "no_candle", "bad_response", "thin_pool", "no_pool"];
  if (a === null) return b;
  const ra = rank.indexOf(a);
  const rb = rank.indexOf(b);
  return rb !== -1 && (ra === -1 || rb < ra) ? b : a;
}
