/**
 * Report rows (design 3.6): one per screened swap, built by core's buildFillRow, the same
 * function that builds an order's receipt. Fees come from the landed transaction (base and
 * priority when the wallet paid, tips, third-party transfers, rent) and landedNet is the one
 * netOut. When neither leg is SOL, SOL fees need SOL in USD at the fill's time: the job passes
 * the SOL/USD observations its own references carry, and the nearest that netOut would accept
 * is used. None usable: landedNet stays null (never a guess).
 */

import { buildFillRow, type ParsedSwap, type PricedFill } from "@upb/core/fill-row";
import type { Price, UnixMs } from "@upb/core/model/amount";
import type { PriceLookup } from "@upb/core/model/fees";
import { MAX_AGE_MS, type Observed } from "@upb/core/model/observed";
import type { FillRow } from "@upb/core/model/report";
import { usable } from "@upb/core/observed";
import { WSOL_MINT } from "@upb/solana/constants";
import type { ScreenedSwap } from "./screen";

/** The swap as core's row builder takes it. Discovery from the chain is never anomalous. */
export function parsedSwapOf(s: ScreenedSwap): ParsedSwap {
  const { swap, venue, blockTime } = s.found;
  return {
    signature: swap.signature,
    slot: swap.slot,
    blockTime,
    wallet: swap.wallet as string as ParsedSwap["wallet"],
    sell: s.sell,
    buy: s.buy,
    venue: { programs: [...venue.programs], label: venue.label },
    fees: swap.fees,
    anomalous: false,
  };
}

/** The pricing a refused mint gets: shown, never priced. */
export const UNSUPPORTED: PricedFill = { reference: null, unpricedReason: "unsupported_token" };

/** SOL in USD as observed by the job's own references (a buy-SOL row's USD leg). */
export function solUsdObservations(priced: readonly (PricedFill | null)[]): Observed<Price>[] {
  const out: Observed<Price>[] = [];
  for (const p of priced) {
    const usd = p?.reference?.buyUsd ?? null;
    if (usd !== null && usd.value.base === WSOL_MINT && usd.value.quote === "usd") out.push(usd);
  }
  return out;
}

/**
 * A lookup that answers SOL/USD with the observation nearest `at` among those netOut accepts
 * (at most MAX_AGE_MS.feeConversion old, at most the future skew ahead), preferring one at or
 * before `at`. An old observation before the fill never hides a usable one just after it.
 */
export function solUsdNear(observations: readonly Observed<Price>[], at: UnixMs): PriceLookup {
  let best: Observed<Price> | null = null;
  const before = (o: Observed<Price>) => o.observedAt !== null && o.observedAt <= at;
  const distance = (o: Observed<Price>) => Math.abs(at - (o.observedAt ?? at));
  for (const o of observations) {
    if (!usable(o, at, MAX_AGE_MS.feeConversion)) continue;
    if (
      best === null ||
      (before(o) && !before(best)) ||
      (before(o) === before(best) && distance(o) < distance(best))
    ) {
      best = o;
    }
  }
  return (base, quote) => (base === WSOL_MINT && quote === "usd" ? best : null);
}

/** One row: a priced or unpriced swap, with fees and landedNet from the landed transaction. */
export function rowFor(
  s: ScreenedSwap,
  priced: PricedFill,
  solUsd: readonly Observed<Price>[],
): FillRow {
  const swap = parsedSwapOf(s);
  const extra =
    swap.sell.mint === WSOL_MINT || swap.buy.mint === WSOL_MINT
      ? undefined
      : solUsdNear(solUsd, swap.blockTime);
  return buildFillRow(swap, priced, null, extra);
}
