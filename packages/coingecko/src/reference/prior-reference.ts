/**
 * The `prior_trade` method (design 4.4 step 3): tries the fill's pair pools in order, reads
 * each pool's trades and picks the prior trade (prior-trade.ts). A picked trade with a band
 * wins at once; a thin one is kept as the fallback. Budget, plan errors and `pending` stop at
 * once, as for candles. The buy token's USD value, only to value the cost in dollars, comes
 * from a minute USD candle of the buy mint's first candidate pool (best effort: null when that
 * pool has no usable candle).
 */
import { type Mint, type Price, priceE18, type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS, MAX_AGE_MS } from "@upb/core/model/observed";
import type { FillReference, UnpricedReason } from "@upb/core/model/report";
import { rangeFor, type TradesLoader } from "../endpoints/trades";
import type { PriceFillResult } from "../types";
import type { Candidate } from "./candidates";
import { type LegContext, legQuery, moreTelling, reasonOf, tryPool } from "./legs";
import { selectPriorTrade, type TradePick } from "./prior-trade";

type Unpriced = Extract<PriceFillResult, { reference: null }>;
type Picked = Extract<TradePick, { ok: true }>;

export type PriorOutcome =
  | { done: Unpriced }
  | { reference: FillReference; own: boolean }
  | { reason: UnpricedReason };

const stop = (reason: UnpricedReason, retryAt: UnixMs | null): PriorOutcome => ({
  done: { reference: null, unpricedReason: reason, retryAt },
});

export async function priceByPriorTrade(
  ctx: LegContext,
  trades: TradesLoader,
  pools: {
    pair: readonly Candidate[];
    buy: readonly Candidate[];
    refused?: { pair: boolean };
  },
  ranged: boolean,
): Promise<PriorOutcome> {
  const { fill } = ctx.input;
  const pairPools = pools.pair;
  const finalAt = unixMs(fill.blockTime + INDEX_LAG_MS);
  if (pairPools.length > 0 && ctx.now < finalAt) return stop("pending", finalAt);
  const range = ranged ? { range: rangeFor(fill.blockTime, MAX_AGE_MS.reportTrade) } : {};
  const empty = pools.refused?.pair === true ? "thin_pool" : "no_pool";
  let reason: UnpricedReason | null = pairPools.length === 0 ? empty : null;
  let thin: { pool: string; pick: Picked; fetchedAt: UnixMs } | null = null;
  let found: { pool: string; pick: Picked; fetchedAt: UnixMs } | null = null;
  for (const candidate of pairPools) {
    const loaded = await trades({ pool: candidate.address, ...range }, ctx.priority);
    if (!loaded.ok) {
      const why = reasonOf(loaded.reason);
      if (why === "budget" || why === "plan_error") return stop(why, loaded.retryAt);
      reason = moreTelling(reason, why);
      continue;
    }
    const pick = selectPriorTrade(loaded.value, ctx.input);
    if (!pick.ok) {
      if (pick.reason === "pending") return stop("pending", finalAt);
      reason = moreTelling(reason, pick.reason);
      continue;
    }
    const hit = { pool: candidate.address, pick, fetchedAt: loaded.value.fetchedAt };
    if (pick.bandCentiBps !== null) {
      found = hit;
      break;
    }
    thin ??= hit;
  }
  const chosen = found ?? thin;
  if (chosen === null) return { reason: reason ?? empty };

  const buy: Mint = fill.buy.mint;
  let buyUsd: FillReference["buyUsd"] = null;
  const usdPool = pools.buy[0];
  if (usdPool !== undefined) {
    const query = legQuery(ctx, {
      pool: usdPool.address,
      timeframe: "minute",
      currency: "usd",
      token: buy,
    });
    const usd = await tryPool(ctx, query, "usd");
    if (!usd.ok && usd.fatal && usd.reason !== "pending") return stop(usd.reason, usd.retryAt);
    if (usd.ok) {
      buyUsd = {
        value: { value: usd.selection.candle.close, base: buy, quote: "usd" },
        source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
        observedAt: usd.selection.candle.start,
        fetchedAt: usd.series.fetchedAt,
      };
    }
  }

  const { pick } = chosen;
  const price: Price = { value: priceE18(pick.price), base: fill.sell.mint, quote: buy };
  return {
    own: pick.ownTradeInWindow,
    reference: {
      price: {
        value: price,
        source: { id: "geckoterminal", endpoint: "GT pool trades" },
        observedAt: pick.trade.at,
        fetchedAt: chosen.fetchedAt,
      },
      ageUpperS: pick.ageUpperS,
      bandCentiBps: pick.bandCentiBps,
      evidence: {
        method: "prior_trade",
        pools: [chosen.pool],
        tokenParam: [fill.sell.mint],
        timeframe: "trade",
        lastCandleStart: pick.trade.at,
        window: pick.window,
        distinctPrices: pick.distinctPrices,
        steppedBackFrom: pick.steppedBackFrom,
      },
      buyUsd,
    },
  };
}
