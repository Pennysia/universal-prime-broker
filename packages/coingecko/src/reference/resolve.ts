/**
 * The reference resolver (design 4.4): for one fill, try the plan's methods in order: pair_*
 * (one pool holding both mints, `currency=token`, `token=sell`: buy per sell, one age, one
 * band), then usd_* (two pools, `currency=usd`, `token=` each mint: the ratio of two USD legs,
 * ages max'd and bands added). A reference with a band wins at once; a thin one (no band) is
 * kept as the fallback. Budget and plan errors stop at once with their reason (a plan error
 * on second candles falls back to minute candles); anything else moves to the next pool or
 * method, and the most telling reason is reported. Then prior_trade, the long-tail fallback
 * (prior-reference.ts), when the plan lists it and pool trades can be read. Every number
 * carries its source note.
 */

import type { Price } from "@upb/core/model/amount";
import { type CentiBps, centiBps, type Mint, type UnixMs } from "@upb/core/model/amount";
import type { Observed, SourceRef } from "@upb/core/model/observed";
import type { FillReference, ReferenceMethod, UnpricedReason } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";
import { ratioE18 } from "../decimal";
import type { PoolsLoader } from "../endpoints/pools";
import type { TradesLoader } from "../endpoints/trades";
import { timeframeOf, tradesInRange } from "../plan";
import type {
  CgPriority,
  PlanProfile,
  PoolInfo,
  PriceFillInput,
  PriceFillResult,
  Timeframe,
} from "../types";
import {
  type Candidate,
  candidatePools,
  deepEnough,
  deepOnly,
  holds,
  holdsBoth,
  pairPools,
} from "./candidates";
import type { CandleLoader } from "./finality";
import { type Attempt, type LegContext, legQuery, moreTelling, reasonOf, tryPool } from "./legs";
import { priceByPriorTrade } from "./prior-reference";

export interface ReferenceDeps {
  profile: PlanProfile;
  /** Picks each leg's query; the planner's estimate uses the same clock reading. */
  clock: Clock;
  pools: PoolsLoader;
  candles: CandleLoader;
  /** Pool trades for the prior_trade method; without it that method is skipped. */
  trades?: TradesLoader;
  priority?: CgPriority;
}

type Ok = Extract<Attempt, { ok: true }>;
type Unpriced = Extract<PriceFillResult, { reference: null }>;

export function sourceOf(timeframe: Timeframe): SourceRef {
  return { id: "geckoterminal", endpoint: `GT pool OHLCV ${timeframe}` };
}

function observed(price: Price, leg: Ok, timeframe: Timeframe): Observed<Price> {
  return {
    value: price,
    source: sourceOf(timeframe),
    observedAt: leg.selection.candle.start,
    fetchedAt: leg.series.fetchedAt,
  };
}

function addBands(a: CentiBps | null, b: CentiBps | null): CentiBps | null {
  return a === null || b === null ? null : centiBps(a + b);
}

export type Outcome =
  | { done: Unpriced }
  | { reference: FillReference; own: boolean }
  | { reason: UnpricedReason };

/** Why a candidate list is empty: every pool was refused for its reserve, or there is none. */
export function emptyReason(refused: boolean | undefined): "thin_pool" | "no_pool" {
  return refused === true ? "thin_pool" : "no_pool";
}

/** Tries candidates in order; returns the first with a band, else the first thin one. */
async function firstLeg(
  ctx: LegContext,
  candidates: readonly Candidate[],
  refused: boolean | undefined,
  timeframe: Timeframe,
  currency: "usd" | "token",
  token: Mint,
  quote: Mint | "usd",
): Promise<{ leg: Ok | null; reason: UnpricedReason | null; stop: Unpriced | null }> {
  let thin: Ok | null = null;
  let reason: UnpricedReason | null = candidates.length === 0 ? emptyReason(refused) : null;
  for (const candidate of candidates) {
    const query = legQuery(ctx, { pool: candidate.address, timeframe, currency, token });
    const attempt = await tryPool(ctx, query, quote);
    if (!attempt.ok) {
      if (attempt.fatal) {
        return {
          leg: null,
          reason: null,
          stop: { reference: null, unpricedReason: attempt.reason, retryAt: attempt.retryAt },
        };
      }
      reason = moreTelling(reason, attempt.reason);
      continue;
    }
    if (attempt.selection.bandCentiBps !== null) return { leg: attempt, reason: null, stop: null };
    thin ??= attempt;
  }
  return { leg: thin, reason, stop: null };
}

/** The pools a method may try, in order: pair pools, or one list per USD leg. */
export interface MethodCandidates {
  pair: readonly Candidate[];
  sell: readonly Candidate[];
  buy: readonly Candidate[];
  /**
   * Per list: true when a pool was left out for a reserve under the minimum or unknown (0006),
   * so an empty list reads thin_pool rather than no_pool for that list alone.
   */
  refused?: { pair: boolean; sell: boolean; buy: boolean };
}

/**
 * The candidate lists, keeping only pools deep enough to be a reference (decision 0006). The
 * listings are filtered before the top-3 cut, so a deep pool ranked below three thin ones is
 * still tried; a pinned pool that is not deep enough is refused.
 */
export function candidatesFor(
  input: PriceFillInput,
  pools: { sell: PoolInfo[]; buy: PoolInfo[] },
): MethodCandidates {
  const { fill, pinnedPools } = input;
  const sell = fill.sell.mint;
  const buy = fill.buy.mint;
  const pinSell = pinnedPools.get(sell) ?? null;
  const pinBuy = pinnedPools.get(buy) ?? null;
  const keys = fill.accountKeys;
  const deep = { sell: pools.sell.filter(deepEnough), buy: pools.buy.filter(deepEnough) };
  const thinListed = (holding: (p: PoolInfo) => boolean) =>
    [...pools.sell, ...pools.buy].some((p) => holding(p) && !deepEnough(p));
  const pair = deepOnly(pairPools(sell, buy, deep.sell, deep.buy, keys, [pinSell, pinBuy]));
  const sellLeg = deepOnly(candidatePools(sell, deep.sell, keys, pinSell));
  const buyLeg = deepOnly(candidatePools(buy, deep.buy, keys, pinBuy));
  return {
    pair: pair.kept,
    sell: sellLeg.kept,
    buy: buyLeg.kept,
    refused: {
      pair: pair.refused || thinListed((p) => holdsBoth(p, sell, buy)),
      sell: sellLeg.refused || thinListed((p) => holds(p, sell)),
      buy: buyLeg.refused || thinListed((p) => holds(p, buy)),
    },
  };
}

/** One method over the given candidates (the resolver's lists, or a stored evidence's pools). */
export async function priceByMethod(
  ctx: LegContext,
  method: ReferenceMethod,
  candidates: MethodCandidates,
): Promise<Outcome> {
  const { fill } = ctx.input;
  const sell = fill.sell.mint;
  const buy = fill.buy.mint;
  const timeframe = timeframeOf(method) as Timeframe;
  const evidenceBase = { timeframe };

  if (method.startsWith("pair")) {
    const refused = candidates.refused?.pair;
    const found = await firstLeg(ctx, candidates.pair, refused, timeframe, "token", sell, buy);
    if (found.stop !== null) return { done: found.stop };
    const leg = found.leg;
    if (leg === null) return { reason: found.reason ?? emptyReason(refused) };
    const pool = leg.series.query.pool;
    // The buy token's USD candle from the same pool values the cost in dollars (best effort).
    const usdQuery = legQuery(ctx, { pool, timeframe, currency: "usd", token: buy });
    const usd = await tryPool(ctx, usdQuery, "usd");
    if (!usd.ok && usd.fatal && usd.reason !== "pending") {
      return { done: { reference: null, unpricedReason: usd.reason, retryAt: usd.retryAt } };
    }
    const price: Price = { value: leg.selection.candle.close, base: sell, quote: buy };
    return {
      own: leg.step.ownTradeInWindow,
      reference: {
        price: observed(price, leg, timeframe),
        ageUpperS: leg.selection.ageUpperS,
        bandCentiBps: leg.selection.bandCentiBps,
        evidence: {
          ...evidenceBase,
          method,
          pools: [pool],
          tokenParam: [sell],
          lastCandleStart: leg.selection.candle.start,
          window: leg.selection.window,
          distinctPrices: leg.selection.distinctPrices,
          steppedBackFrom: leg.step.steppedBackFrom,
        },
        buyUsd: usd.ok
          ? observed({ value: usd.selection.candle.close, base: buy, quote: "usd" }, usd, timeframe)
          : null,
      },
    };
  }

  const refused = candidates.refused;
  const sellLeg = await firstLeg(
    ctx,
    candidates.sell,
    refused?.sell,
    timeframe,
    "usd",
    sell,
    "usd",
  );
  if (sellLeg.stop !== null) return { done: sellLeg.stop };
  if (sellLeg.leg === null) return { reason: sellLeg.reason ?? emptyReason(refused?.sell) };
  const buyLeg = await firstLeg(ctx, candidates.buy, refused?.buy, timeframe, "usd", buy, "usd");
  if (buyLeg.stop !== null) return { done: buyLeg.stop };
  if (buyLeg.leg === null) return { reason: buyLeg.reason ?? emptyReason(refused?.buy) };
  const a = sellLeg.leg;
  const b = buyLeg.leg;
  const ratio = ratioE18(a.selection.candle.close, b.selection.candle.close);
  if (ratio === null) return { reason: "precision" };
  const older = a.selection.candle.start <= b.selection.candle.start ? a : b;
  return {
    own: a.step.ownTradeInWindow || b.step.ownTradeInWindow,
    reference: {
      price: observed({ value: ratio, base: sell, quote: buy }, older, timeframe),
      ageUpperS: Math.max(a.selection.ageUpperS, b.selection.ageUpperS),
      bandCentiBps: addBands(a.selection.bandCentiBps, b.selection.bandCentiBps),
      evidence: {
        ...evidenceBase,
        method,
        pools: [a.series.query.pool, b.series.query.pool],
        tokenParam: [sell, buy],
        lastCandleStart: older.selection.candle.start,
        window: {
          from: Math.min(a.selection.window.from, b.selection.window.from) as UnixMs,
          to: Math.max(a.selection.window.to, b.selection.window.to) as UnixMs,
        },
        distinctPrices: Math.min(a.selection.distinctPrices, b.selection.distinctPrices),
        steppedBackFrom: a.step.steppedBackFrom ?? b.step.steppedBackFrom,
      },
      buyUsd: observed({ value: b.selection.candle.close, base: buy, quote: "usd" }, b, timeframe),
    },
  };
}

export async function resolveReference(
  input: PriceFillInput,
  deps: ReferenceDeps,
): Promise<PriceFillResult> {
  const priority = deps.priority ?? "report";
  const { sell, buy } = input.fill;
  if (sell.mint === buy.mint) return { reference: null, unpricedReason: "no_pool", retryAt: null };
  const pools: { sell: PoolInfo[]; buy: PoolInfo[] } = { sell: [], buy: [] };
  // A pools call that failed (not "unknown mint") explains an empty candidate list better
  // than no_pool, which reads as permanent.
  let reason: UnpricedReason | null = null;
  for (const side of ["sell", "buy"] as const) {
    const loaded = await deps.pools(input.fill[side].mint, priority);
    if (loaded.ok) {
      pools[side] = loaded.value;
      continue;
    }
    const failed = reasonOf(loaded.reason);
    if (failed === "budget" || failed === "plan_error") {
      return { reference: null, unpricedReason: failed, retryAt: loaded.retryAt };
    }
    if (loaded.reason !== "not_found") reason = moreTelling(reason, failed);
  }

  const ctx: LegContext = { input, candles: deps.candles, priority, now: deps.clock.now() };
  let thin: { reference: FillReference; own: boolean } | null = null;
  let secondBlocked = false;
  const candidates = candidatesFor(input, pools);
  for (const method of deps.profile.reportMethods) {
    const timeframe = timeframeOf(method);
    if (timeframe === "second" && secondBlocked) continue;
    let outcome: Outcome;
    if (timeframe === "trade") {
      // The long-tail fallback, when the caller can read pool trades.
      if (deps.trades === undefined) continue;
      const ranged = tradesInRange(deps.profile);
      outcome = await priceByPriorTrade(ctx, deps.trades, candidates, ranged);
    } else {
      outcome = await priceByMethod(ctx, method, candidates);
    }
    if ("done" in outcome) {
      // A plan error on second candles downgrades the fill to minute candles (design 4.2).
      if (timeframe === "second" && outcome.done.unpricedReason === "plan_error") {
        secondBlocked = true;
        continue;
      }
      return outcome.done;
    }
    if ("reason" in outcome) {
      reason = moreTelling(reason, outcome.reason);
      continue;
    }
    if (outcome.reference.bandCentiBps !== null) {
      return { reference: outcome.reference, unpricedReason: null, ownTradeInWindow: outcome.own };
    }
    thin ??= outcome;
  }
  if (thin !== null) {
    // Band null: the row is thin_pool, outside totals; it shows its cost only when the guards
    // of decision 0006 pass (core's row builder).
    return { reference: thin.reference, unpricedReason: null, ownTradeInWindow: thin.own };
  }
  if (secondBlocked && reason === null) {
    return { reference: null, unpricedReason: "plan_error", retryAt: null };
  }
  // thin_pool (decision 0006) comes from the list that was empty only for want of reserve.
  return { reference: null, unpricedReason: reason ?? "no_pool", retryAt: null };
}
