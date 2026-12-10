/**
 * How a fill is judged against the market (decision 0003): the reference band from a window of
 * candles, and the fill's cost. Every modelling constant lives here, in one place.
 */
import { CENTI_BPS_ONE, ceilDiv, convert, diffCentiBps, mulDiv, rawToUsd } from "./bps";
import type { CentiBps, Mint, Price, PriceE18, Raw, UsdE18 } from "./model/amount";
import type {
  CostClass,
  FillCost,
  FillReference,
  ReferenceMethod,
  UnpricedReason,
} from "./model/report";

const USD = 10n ** 18n;

/**
 * Decision 0006, guard 1: a pool is a reference only when its reserve is known and at least
 * $10,000 (USD × 1e18). A fresh launch's $81 pool is not a market price.
 */
export const MIN_REFERENCE_RESERVE_USD = (10_000n * USD) as UsdE18;
/**
 * Decision 0006, guard 2: a band above 10% (100,000 centi-bps) means the market moved more
 * around the fill than any cost we could measure; the row is `volatile`, with no cost.
 */
export const MAX_BAND_CENTI_BPS = 100_000n as CentiBps;
/**
 * Decision 0006, guard 3: a swap whose sell side is worth less than $1 at the reference (an
 * arbitrage scrap, a test swap) is not scored: `dust`.
 */
export const DUST_USD = (1n * USD) as UsdE18;
/**
 * Decision 0006, guard 4: a gap to the market beyond max(10 × band, 25%) is not a plain swap at
 * that price (arbitrage, a bundled transfer): `not_comparable`, never a cost or improvement.
 */
export const IMPLAUSIBLE_BAND_FACTOR = 10n;
export const IMPLAUSIBLE_FLOOR_CENTI_BPS = 250_000n as CentiBps;

/**
 * The largest |vsMarket| a plain swap may show against a reference with this band. A thin
 * reference (null band) has only the floor.
 */
export function plausibleLimit(band: CentiBps | null): CentiBps {
  // Bigint: Math.max does not apply.
  let limit: bigint = IMPLAUSIBLE_FLOOR_CENTI_BPS;
  const scaled = band === null ? 0n : band * IMPLAUSIBLE_BAND_FACTOR;
  if (scaled > limit) limit = scaled;
  return limit as CentiBps;
}

/** The band is never narrower than this: 10 bps for candles, 50 bps for a prior trade. */
export const BAND_FLOOR_CENTI_BPS: Readonly<Record<"candles" | "prior_trade", CentiBps>> = {
  candles: 1_000n as CentiBps,
  prior_trade: 5_000n as CentiBps,
};
/** The window W before the fill: 10 s for 1-second candles, 180 s for minute candles. */
export const BAND_WINDOW_MS = { second: 10_000, minute: 180_000 } as const;
/** With too few distinct prices the window is widened once, by this factor. */
export const BAND_WIDEN_FACTOR = 3;
/** A band needs at least this many distinct prices in its window. */
export const MIN_DISTINCT_PRICES = 2;
/**
 * Decision 0006, rule 5: a window with a single distinct price is a stable price, not a thin
 * pool, when the pool passed the reserve guard and the window holds at least this many points.
 * Its band is the method's floor.
 */
export const MIN_FLAT_POINTS = 3;

/** A candle's range, or a trade (high = low = its price). Opens are never used (spike F4). */
export interface BandPoint {
  high: PriceE18;
  low: PriceE18;
}

export interface Band {
  /**
   * Null when the window has fewer than MIN_DISTINCT_PRICES prices (thin_pool), unless it is a
   * deep pool's flat window (the floor). Never 0.
   */
  bandCentiBps: CentiBps | null;
  distinctPrices: number;
}

export interface BandOptions {
  /**
   * The pool passed the reserve guard (decision 0006, guard 1), so a flat window of at least
   * MIN_FLAT_POINTS points gets the floor band. Default false: a flat window stays thin.
   */
  deepPool?: boolean;
}

export function bandFloor(method: ReferenceMethod): CentiBps {
  return method === "prior_trade" ? BAND_FLOOR_CENTI_BPS.prior_trade : BAND_FLOOR_CENTI_BPS.candles;
}

/**
 * Half of (max high − min low) / close over the window's closed, final candles, in centi-bps,
 * rounded up and never below the method's floor. Null with fewer than 2 distinct prices, except
 * a deep pool's flat window (one price, the close, over at least MIN_FLAT_POINTS points), whose
 * band is the floor: decision 0006, rule 5.
 */
export function bandFromWindow(
  points: readonly BandPoint[],
  close: PriceE18,
  method: ReferenceMethod,
  options: BandOptions = {},
): Band {
  if (close <= 0n) throw new RangeError("band: close must be > 0");
  const distinct = new Set<bigint>();
  let maxHigh = 0n;
  let minLow: bigint | null = null;
  for (const { high, low } of points) {
    if (low <= 0n || high < low) throw new RangeError("band: a candle needs high ≥ low > 0");
    distinct.add(high).add(low);
    if (high > maxHigh) maxHigh = high;
    if (minLow === null || low < minLow) minLow = low;
  }
  if (distinct.size < MIN_DISTINCT_PRICES || minLow === null) {
    // The one price must be the reference itself, or the window does not describe it.
    const flat =
      options.deepPool === true &&
      distinct.size === 1 &&
      distinct.has(close) &&
      points.length >= MIN_FLAT_POINTS;
    return { bandCentiBps: flat ? bandFloor(method) : null, distinctPrices: distinct.size };
  }
  const half = ceilDiv((maxHigh - minLow) * 1_000_000n, 2n * close);
  let band = bandFloor(method) as bigint;
  if (half > band) band = half;
  return { bandCentiBps: band as CentiBps, distinctPrices: distinct.size };
}

/** The two legs of a usd_* reference: their bands add. Null when either is null. */
export function addBands(a: CentiBps | null, b: CentiBps | null): CentiBps | null {
  return a === null || b === null ? null : ((a + b) as CentiBps);
}

/** A side of a fill: a mint, an amount and its decimals (TokenLeg fits). */
export interface FillLeg {
  mint: Mint;
  raw: Raw;
  decimals: number;
}

/** The execution cost of a fill against its reference, GROSS; fees are reported apart. */
export type FillCostMath = Omit<FillCost, "feesUsd">;

export const NO_COST: FillCostMath = {
  marketOut: null,
  vsMarketCentiBps: null,
  costUsd: null,
  lowerBoundCentiBps: null,
  class: null,
};

/** Cost when above the band, improvement when below −band, noise within; null without both. */
export function costClass(vsMarket: CentiBps | null, band: CentiBps | null): CostClass | null {
  if (vsMarket === null || band === null) return null;
  if (vsMarket > band) return "cost";
  if (vsMarket < -band) return "improvement";
  return "noise";
}

/**
 * The fill's cost (design 4.4 step 7): marketOut = the sell amount at the reference price
 * (buy per sell, rounded down); vsMarket = diffCentiBps(landed, marketOut); costUsd =
 * (marketOut − landed) at the buy token's USD price (rounded up; null without one);
 * lowerBound = vsMarket − band; class from ±band. All null without a reference.
 */
export function fillCost(
  sell: FillLeg,
  landed: FillLeg,
  reference: Pick<FillReference, "price" | "bandCentiBps" | "buyUsd"> | null,
): FillCostMath {
  if (reference === null) return NO_COST;
  const price = reference.price.value;
  if (price.quote !== landed.mint) {
    throw new RangeError("unit mismatch: the reference is not priced in the buy mint");
  }
  const market = convert(sell, sell.decimals, price, landed.decimals, "floor");
  if (market === null) return NO_COST;
  const vsMarket = diffCentiBps(landed.raw, market.raw);
  const band = reference.bandCentiBps;
  const buyUsd = reference.buyUsd;
  const costUsd =
    buyUsd === null || vsMarket === null
      ? null
      : rawToUsd(
          { mint: landed.mint, raw: market.raw - landed.raw },
          landed.decimals,
          buyUsd.value,
          "ceil",
        );
  return {
    marketOut: market.raw,
    vsMarketCentiBps: vsMarket,
    costUsd,
    lowerBoundCentiBps: vsMarket === null || band === null ? null : ((vsMarket - band) as CentiBps),
    class: costClass(vsMarket, band),
  };
}

/** The reasons decision 0006 gives a priced fill whose reference cannot support a number. */
export type GuardReason = Extract<UnpricedReason, "volatile" | "dust" | "not_comparable">;

/** True for a reason that a guard gave (the row keeps its reference but has no cost). */
export function isGuardReason(reason: UnpricedReason | null): reason is GuardReason {
  return reason === "volatile" || reason === "dust" || reason === "not_comparable";
}

/**
 * The sell side's value in USD: the market output at the reference (buy units) at the bought
 * token's USD price, rounded down. Null without either.
 */
export function sellUsdAtReference(
  reference: Pick<FillReference, "buyUsd">,
  cost: Pick<FillCostMath, "marketOut">,
  buy: { mint: Mint; decimals: number },
): UsdE18 | null {
  const buyUsd = reference.buyUsd;
  if (cost.marketOut === null || buyUsd === null) return null;
  return rawToUsd({ mint: buy.mint, raw: cost.marketOut }, buy.decimals, buyUsd.value, "floor");
}

/**
 * The first guard of decision 0006 a priced fill fails, or null, in order: volatile (band over
 * the cap), dust (sell side under DUST_USD; needs a USD price), not_comparable (|vsMarket|
 * beyond plausibleLimit). A thin reference (null band) cannot be volatile but is still judged
 * for dust and against the 25% floor, so a thin row never prints a gap the guards refuse.
 */
export function guardReason(
  reference: Pick<FillReference, "bandCentiBps" | "buyUsd"> | null,
  cost: FillCostMath,
  buy: { mint: Mint; decimals: number },
): GuardReason | null {
  if (reference === null) return null;
  const band = reference.bandCentiBps;
  if (band !== null && band > MAX_BAND_CENTI_BPS) return "volatile";
  const sellUsd = sellUsdAtReference(reference, cost, buy);
  if (sellUsd !== null && sellUsd < DUST_USD) return "dust";
  const vs = cost.vsMarketCentiBps;
  if (vs !== null && (vs < 0n ? -vs : vs) > plausibleLimit(band)) return "not_comparable";
  return null;
}

/** The band of one fill in USD (its worst case): marketOut × band at the buy USD price. */
export function bandUsd(
  marketOut: Raw,
  band: CentiBps,
  buy: { mint: Mint; decimals: number },
  buyUsd: Price,
): UsdE18 {
  const inBuy = mulDiv(marketOut, band, CENTI_BPS_ONE, "ceil");
  return rawToUsd({ mint: buy.mint, raw: inBuy }, buy.decimals, buyUsd, "ceil");
}
