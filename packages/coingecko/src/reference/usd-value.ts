/**
 * The bought token's USD price, used only to value a row's cost and fees in dollars (decision
 * 0003, rule 8). First the buy mint's own USD candle: the method's pool for pair_*; for
 * prior_trade, the first of the buy mint's deep pools that has one, pools pairing it with a
 * reviewed token first (usdValuePools in candidates.ts). When none has a usable candle, the
 * price is derived from the sold token's: its USD candle (`currency=usd`, closed before the
 * fill, final) from the first of its deep pools that has one, in the same order, divided by the
 * fill's reference price (buy per sell). The derived value is as old as the older of its two
 * parts and says so in its source. Neither side known: null, never a guess. GeckoTerminal
 * trade USD fields are never used (H4). Budget and plan errors stop the fill as for any leg;
 * `pending` leaves it null.
 */
import type { Price, UnixMs } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import { ratioE18 } from "../decimal";
import type { PriceFillResult, Timeframe } from "../types";
import type { Candidate } from "./candidates";
import { type Attempt, type LegContext, legQuery, tryPool } from "./legs";

type Unpriced = Extract<PriceFillResult, { reference: null }>;
type Ok = Extract<Attempt, { ok: true }>;

export type UsdValue = { usd: Observed<Price> | null } | { done: Unpriced };

/** The source note of a candle-based USD value. */
export function usdSource(timeframe: Timeframe, derived: boolean): Observed<Price>["source"] {
  const endpoint = `GT pool OHLCV ${timeframe}`;
  return {
    id: "geckoterminal",
    endpoint: derived ? `${endpoint}, derived from the sold token` : endpoint,
  };
}

/** One USD candle of `token` in `pool`: the selection, null when unusable, or a stop. */
async function usdLeg(
  ctx: LegContext,
  pool: string,
  timeframe: Timeframe,
  token: Price["base"],
): Promise<{ leg: Ok | null } | { done: Unpriced }> {
  const query = legQuery(ctx, { pool, timeframe, currency: "usd", token });
  const usd = await tryPool(ctx, query, "usd");
  if (usd.ok) return { leg: usd };
  if (usd.fatal && usd.reason !== "pending") {
    return { done: { reference: null, unpricedReason: usd.reason, retryAt: usd.retryAt } };
  }
  return { leg: null };
}

function older(a: UnixMs, b: UnixMs): UnixMs {
  return a <= b ? a : b;
}

/**
 * The buy token's USD price for a fill priced at `reference` (buy per sell): the buy mint's
 * own candle in the first of `buyPools` that has one, else derived from the sold token's.
 */
export async function buyUsdFor(
  ctx: LegContext,
  options: {
    timeframe: Timeframe;
    reference: Observed<Price>;
    /** The pools whose USD candle of the buy mint is tried first, in order; may be empty. */
    buyPools: readonly string[];
    /** The sold mint's deep pools, in the resolver's order. */
    sellPools: readonly Candidate[];
  },
): Promise<UsdValue> {
  const { timeframe, reference } = options;
  const { sell, buy } = ctx.input.fill;
  for (const pool of options.buyPools) {
    const direct = await usdLeg(ctx, pool, timeframe, buy.mint);
    if ("done" in direct) return direct;
    if (direct.leg !== null) {
      const leg = direct.leg;
      return {
        usd: {
          value: { value: leg.selection.candle.close, base: buy.mint, quote: "usd" },
          source: usdSource(timeframe, false),
          observedAt: leg.selection.candle.start,
          fetchedAt: leg.series.fetchedAt,
        },
      };
    }
  }

  // An unknown age is never usable, so neither is a value derived from it.
  const refAt = reference.observedAt;
  const unit = reference.value;
  if (refAt === null || unit.base !== sell.mint || unit.quote !== buy.mint) return { usd: null };
  for (const candidate of options.sellPools) {
    const found = await usdLeg(ctx, candidate.address, timeframe, sell.mint);
    if ("done" in found) return found;
    if (found.leg === null) continue;
    const leg = found.leg;
    // USD per buy token = (USD per sell token) / (buy per sell token).
    const value = ratioE18(leg.selection.candle.close, unit.value);
    if (value === null) return { usd: null };
    return {
      usd: {
        value: { value, base: buy.mint, quote: "usd" },
        source: usdSource(timeframe, true),
        observedAt: older(refAt, leg.selection.candle.start),
        fetchedAt: older(reference.fetchedAt, leg.series.fetchedAt),
      },
    };
  }
  return { usd: null };
}
