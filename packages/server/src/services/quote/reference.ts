/**
 * The Shop's independent market reference: CoinGecko USD prices by mint (never a provider's
 * own price), what the sell amount is worth in the buy token at those prices, and each
 * offer's GROSS out against it. SOL is priced too when neither leg is SOL, so SOL fees can be
 * converted for netOut. A price that is missing, in the wrong unit or not back before the
 * request gives up is null: the offers then say "no reference", never a made-up number.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import { SOL_DECIMALS, SOL_MINT } from "@upb/core/fees";
import { offerVsMarket, shopReference } from "@upb/core/market";
import type { Mint, Price, TokenAmount, UnixMs } from "@upb/core/model/amount";
import type { PriceLookup } from "@upb/core/model/fees";
import type { Observed } from "@upb/core/model/observed";
import type { Offer, ShopReference } from "@upb/core/model/offer";
import type { Logger } from "@upb/core/model/runtime";
import { crashFields } from "../../infra/log";
import type { Pair } from "./request";

export type UsdPrices = ReadonlyMap<Mint, Observed<Price> | null>;

export interface MarketReference {
  reference: ShopReference;
  /** USD prices by mint (the legs, and SOL for fees). */
  usd: UsdPrices;
}

export interface ReferenceDeps {
  coingecko: Pick<CoinGecko, "shopPrices">;
  log: Logger;
}

/** The mints a request needs priced: both legs, and SOL when neither leg is SOL. */
export function referenceMints(pair: Pair): Mint[] {
  const mints = [pair.sell.mint, pair.buy.mint];
  if (!mints.includes(SOL_MINT)) mints.push(SOL_MINT);
  return mints;
}

/** A USD price for exactly this mint, or null. */
function usdOf(prices: UsdPrices, mint: Mint): Observed<Price> | null {
  const found = prices.get(mint) ?? null;
  return found !== null && found.value.base === mint && found.value.quote === "usd" ? found : null;
}

/** Waits for the prices, or gives up (all null) when the request is aborted or they fail. */
async function pricesBefore(
  deps: ReferenceDeps,
  mints: readonly Mint[],
  signal: AbortSignal,
): Promise<UsdPrices> {
  const none: UsdPrices = new Map(mints.map((m) => [m, null]));
  if (signal.aborted) return none;
  let stop: () => void = () => undefined;
  const aborted = new Promise<UsdPrices>((resolve) => {
    stop = () => resolve(none);
    signal.addEventListener("abort", stop, { once: true });
  });
  const fetched = deps.coingecko.shopPrices(mints).catch((thrown: unknown) => {
    deps.log.warn("quote.reference_failed", crashFields(thrown));
    return none;
  });
  try {
    return await Promise.race([fetched, aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export async function loadReference(
  deps: ReferenceDeps,
  sell: TokenAmount,
  pair: Pair,
  signal: AbortSignal,
): Promise<MarketReference> {
  const mints = referenceMints(pair);
  const fetched = await pricesBefore(deps, mints, signal);
  const usd: UsdPrices = new Map(mints.map((m) => [m, usdOf(fetched, m)]));
  const reference = shopReference(
    sell,
    pair.sell.decimals,
    pair.buy.decimals,
    usd.get(pair.sell.mint) ?? null,
    usd.get(pair.buy.mint) ?? null,
  );
  return { reference, usd };
}

/** USD prices as netOut reads them (no direct pair prices: fees convert through USD). */
export function usdLookup(usd: UsdPrices): PriceLookup {
  return (base, quote) => (quote === "usd" ? (usd.get(base) ?? null) : null);
}

/** Decimals for the mints a quote knows: the pair and SOL. */
export function decimalsOf(pair: Pair): (mint: Mint) => number | null {
  const known = new Map<Mint, number>([
    [SOL_MINT, SOL_DECIMALS],
    [pair.sell.mint, pair.sell.decimals],
    [pair.buy.mint, pair.buy.decimals],
  ]);
  return (mint) => known.get(mint) ?? null;
}

/**
 * An offer's GROSS out against the market: cost in centi-bps (positive = worse), with a reason
 * when not known, and gateKnown only when both prices are usable under the Shop gate's age.
 */
export function vsMarket(
  out: TokenAmount,
  reference: ShopReference,
  now: UnixMs,
): Offer["vsMarket"] {
  return offerVsMarket({ out }, reference, now);
}
