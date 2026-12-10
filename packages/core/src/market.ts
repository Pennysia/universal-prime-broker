/**
 * The Shop's independent market reference: CoinGecko USD prices by mint, turned into what the
 * sell amount is worth in the buy token, and each offer's GROSS out compared with it.
 */
import { crossPrice, diffCentiBps, mulDiv } from "./bps";
import {
  type CentiBps,
  decimals as checkDecimals,
  type Price,
  type Raw,
  type TokenAmount,
  U64_MAX,
  type UnixMs,
} from "./model/amount";
import { MAX_AGE_MS, type Observed } from "./model/observed";
import type { Offer, ShopReference } from "./model/offer";
import { ageMs, usable } from "./observed";

/** The web asks for a tick before Swap at or above this cost (500 bps), or when not known. */
export const RISK_GATE_CENTI_BPS = 50_000n as CentiBps;

function checkUsd(o: Observed<Price>, what: string): void {
  if (o.value.quote !== "usd") throw new RangeError(`unit mismatch: ${what} price is not in USD`);
}

/**
 * What `sell` is worth in the buy token at the two USD prices, rounded down once (sell ×
 * sellUsd / buyUsd in one division; a rounded cross price would floor twice). Null when either
 * price is missing, the cross price is below 1e-12, or the result does not fit in u64. Ages are
 * judged by the caller.
 */
export function marketOut(
  sell: TokenAmount,
  sellDecimals: number,
  buyDecimals: number,
  sellUsd: Observed<Price> | null,
  buyUsd: Observed<Price> | null,
): Raw | null {
  if (sellUsd === null || buyUsd === null) return null;
  checkUsd(sellUsd, "sell");
  checkUsd(buyUsd, "buy");
  if (sellUsd.value.base !== sell.mint) {
    throw new RangeError(`unit mismatch: price of ${sellUsd.value.base} for ${sell.mint}`);
  }
  if (crossPrice(sellUsd.value, buyUsd.value, "floor") === null) return null;
  const out = mulDiv(
    sell.raw * 10n ** BigInt(checkDecimals(buyDecimals)),
    sellUsd.value.value,
    10n ** BigInt(checkDecimals(sellDecimals)) * buyUsd.value.value,
    "floor",
  );
  return out > U64_MAX ? null : (out as Raw);
}

/** The ShopReference for a request: both USD prices as observed, and the market out. */
export function shopReference(
  sell: TokenAmount,
  sellDecimals: number,
  buyDecimals: number,
  sellUsd: Observed<Price> | null,
  buyUsd: Observed<Price> | null,
): ShopReference {
  return {
    sell: sellUsd,
    buy: buyUsd,
    marketOut: marketOut(sell, sellDecimals, buyDecimals, sellUsd, buyUsd),
  };
}

/**
 * An offer's cost against the market, always on GROSS out (positive = worse). Unknown ages
 * still show the cost but never count for the gate; a price older than MAX_AGE_MS.shopDisplay
 * shows nothing; `gateKnown` needs both prices usable under MAX_AGE_MS.shopGate.
 */
export function offerVsMarket(
  offer: Pick<Offer, "out">,
  ref: ShopReference,
  now: UnixMs,
): Offer["vsMarket"] {
  const { sell, buy, marketOut: market } = ref;
  if (sell === null || buy === null || market === null) {
    return { costCentiBps: null, reason: "no_reference", gateKnown: false };
  }
  if (buy.value.base !== offer.out.mint) {
    throw new RangeError("unit mismatch: reference buy price is for another mint");
  }
  const legs = [sell, buy];
  if (legs.some((o) => ageMs(o, now) !== null && !usable(o, now, MAX_AGE_MS.shopDisplay))) {
    return { costCentiBps: null, reason: "stale_reference", gateKnown: false };
  }
  const costCentiBps = diffCentiBps(offer.out.raw, market);
  if (costCentiBps === null) {
    return { costCentiBps: null, reason: "no_reference", gateKnown: false };
  }
  if (legs.some((o) => o.observedAt === null)) {
    return { costCentiBps, reason: "age_unknown", gateKnown: false };
  }
  const gateKnown = legs.every((o) => usable(o, now, MAX_AGE_MS.shopGate));
  return { costCentiBps, reason: null, gateKnown };
}

/** True when the web must ask for a tick before Swap: a large or unknown cost. */
export function needsRiskTick(vsMarket: Offer["vsMarket"]): boolean {
  return (
    !vsMarket.gateKnown ||
    vsMarket.costCentiBps === null ||
    vsMarket.costCentiBps >= RISK_GATE_CENTI_BPS
  );
}
