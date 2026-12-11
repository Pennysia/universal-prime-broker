/**
 * The `prior_trade` method (design 4.4 step 3): tries the fill's pair pools in order, reads
 * each pool's trades and picks the prior trade (prior-trade.ts). A picked trade with a band
 * wins at once; a thin one is kept as the fallback. Budget, plan errors and `pending` stop at
 * once, as for candles. The buy token's USD value, only to value the cost in dollars, comes
 * from a minute USD candle of the buy mint's deep pools (pools against a reviewed token first),
 * else from the sold token's (usd-value.ts); null when neither is usable.
 */
import { type Price, priceE18, type UnixMs, unixMs } from "@upb/core/model/amount";
import { INDEX_LAG_MS, MAX_AGE_MS, type Observed } from "@upb/core/model/observed";
import type { FillReference, UnpricedReason } from "@upb/core/model/report";
import { rangeFor, type TradesLoader } from "../endpoints/trades";
import type { PriceFillResult } from "../types";
import type { Candidate } from "./candidates";
import { type LegContext, moreTelling, reasonOf } from "./legs";
import { selectPriorTrade, type TradePick } from "./prior-trade";
import { buyUsdFor } from "./usd-value";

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
    sell: readonly Candidate[];
    buyUsd?: readonly Candidate[];
    sellUsd?: readonly Candidate[];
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

  const { pick } = chosen;
  const price: Observed<Price> = {
    value: { value: priceE18(pick.price), base: fill.sell.mint, quote: fill.buy.mint },
    source: { id: "geckoterminal", endpoint: "GT pool trades" },
    observedAt: pick.trade.at,
    fetchedAt: chosen.fetchedAt,
  };
  // Dollars from a minute USD candle of the buy mint's own pools, else derived from the sold
  // token's (usd-value.ts). Pools against a reviewed token come first: a stablecoin's top
  // listed pools can be quiet ones with only stale candles.
  const usd = await buyUsdFor(ctx, {
    timeframe: "minute",
    reference: price,
    buyPools: (pools.buyUsd ?? pools.buy).map((c) => c.address),
    sellPools: pools.sellUsd ?? pools.sell,
  });
  if ("done" in usd) return usd;
  return {
    own: pick.ownTradeInWindow,
    reference: {
      price,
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
      buyUsd: usd.usd,
    },
  };
}
