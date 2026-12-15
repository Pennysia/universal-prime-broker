/**
 * Leg pricing for one report job (design 4.2-4.4). Each fill goes through the one library
 * priceFill, with the wallet's other swaps for the own-trade step-back, over the shared
 * CoinGecko client's pools and candle loaders (same budget, same caches). Three things are
 * decided here, at the job level, not per row:
 *
 * - A plan error (401/403, CoinGecko plan codes) stops the job: it is never a row's no_candle.
 * - A plan error on a second-candle call downgrades the whole job to minute candles (the
 *   resolver already retries that fill on minutes; later fills never ask for seconds again).
 * - Pool trades, when the client can read them, give long-tail rows the prior_trade method.
 * - A budget refusal with a near retry time is a wait ("next price in N s"), then the same fill
 *   again; a refusal further out (the day is spent) is the row's `budget` reason.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import { withoutSecondCandles } from "@upb/coingecko/plan";
import { priceFill } from "@upb/coingecko/reference/price-fill";
import type {
  CandleSeries,
  CgResult,
  CoinGecko,
  FillToPrice,
  PlanProfile,
  PriceFillInput,
  PriceFillResult,
} from "@upb/coingecko/types";
import type { Mint, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { poolShareForFill } from "./pool-share";

/** Longest budget wait the job sits through before giving the row `budget`. */
export const MAX_BUDGET_WAIT_MS = 120_000;

export type PriceOutcome =
  /** A reference, or a row-level reason (pending, no_pool, stale, ...). */
  | { kind: "priced"; result: PriceFillResult; poolVolumeSharePct: number | null }
  /** The budget refused for now: wait until retryAt and price the same fill again. */
  | { kind: "wait"; retryAt: UnixMs }
  /** The CoinGecko plan failed: the job stops. */
  | { kind: "plan_error" };

export type OwnSwaps = PriceFillInput["ownSwaps"];

export interface LegPricer {
  price(fill: FillToPrice, ownSwaps: OwnSwaps, signal?: AbortSignal): Promise<PriceOutcome>;
  /** True once a second-candle plan error moved this job to minute candles. */
  downgraded(): boolean;
  /** The plan profile this job prices with now. */
  profile(): PlanProfile;
}

/** The pinned reference pool of every reviewed token. */
export function reviewedPools(): ReadonlyMap<Mint, string> {
  const out = new Map<Mint, string>();
  for (const token of REVIEWED_TOKENS) {
    if (token.referencePool !== null) out.set(token.mint, token.referencePool);
  }
  return out;
}

/** The same plan without second candles (and a badge that says so). */
export function minuteOnly(profile: PlanProfile): PlanProfile {
  return withoutSecondCandles(profile);
}

/** What the job reads from CoinGecko; pool and wallet trades only when the client has them. */
export type ReportCoinGecko = Pick<CoinGecko, "tokenPools" | "candles"> &
  Partial<Pick<CoinGeckoExtras, "poolTrades" | "walletTrades">>;

export interface LegPricerOptions {
  coingecko: ReportCoinGecko;
  profile: PlanProfile;
  clock: Clock;
  pinnedPools?: ReadonlyMap<Mint, string>;
  maxWaitMs?: number;
}

export function createLegPricer(options: LegPricerOptions): LegPricer {
  const { coingecko, clock } = options;
  const pinnedPools = options.pinnedPools ?? reviewedPools();
  const maxWaitMs = options.maxWaitMs ?? MAX_BUDGET_WAIT_MS;
  let profile = options.profile;
  let downgraded = false;

  const candles: typeof coingecko.candles = async (query, priority) => {
    const result = await coingecko.candles(query, priority);
    if (!result.ok && result.reason === "plan_error" && query.timeframe === "second") {
      if (!downgraded) {
        downgraded = true;
        profile = minuteOnly(profile);
      }
    }
    return result;
  };
  const pools: typeof coingecko.tokenPools = (mint, priority) =>
    coingecko.tokenPools(mint, priority);
  const poolTrades = coingecko.poolTrades;
  const aborted = { ok: false, reason: "budget", retryAt: null } as const;

  return {
    downgraded: () => downgraded,
    profile: () => profile,
    async price(fill, ownSwaps, signal) {
      const guard = <T>(fn: () => Promise<CgResult<T>>): Promise<CgResult<T>> =>
        signal?.aborted ? Promise.resolve(aborted) : fn();
      const usdSeries: CandleSeries[] = [];
      const observedCandles: typeof coingecko.candles = async (query, priority) => {
        const res = await guard(() => candles(query, priority));
        if (res.ok && query.currency === "usd") usdSeries.push(res.value);
        return res;
      };
      const input: PriceFillInput = { fill, ownSwaps, pinnedPools };
      const result = await priceFill(input, {
        profile,
        clock,
        pools: (mint, priority) => guard(() => pools(mint, priority)),
        candles: observedCandles,
        ...(poolTrades === undefined
          ? {}
          : { trades: (query, priority) => guard(() => poolTrades(query, priority)) }),
      });
      if (result.reference !== null) {
        const share = poolShareForFill(usdSeries, fill.buy, result.reference);
        return { kind: "priced", result, poolVolumeSharePct: share };
      }
      if (result.unpricedReason === "plan_error") return { kind: "plan_error" };
      if (result.unpricedReason === "budget" && result.retryAt !== null) {
        const wait = result.retryAt - clock.now();
        if (wait <= maxWaitMs) return { kind: "wait", retryAt: result.retryAt };
      }
      return { kind: "priced", result, poolVolumeSharePct: null };
    },
  };
}
