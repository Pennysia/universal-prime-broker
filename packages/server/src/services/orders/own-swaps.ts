/**
 * The wallet's own swaps before a landed fill, for its receipt's reference step-back (design
 * 4.4 step 5), listed as a report's discovery lists them.
 */
import { TRADE_BAND_WINDOW_MS, TRADE_WIDEN_FACTOR } from "@upb/coingecko/reference/prior-trade";
import type { PriceFillInput } from "@upb/coingecko/types";
import type { ParsedSwap } from "@upb/core/fill-row";
import { unixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { discoverSwaps } from "@upb/solana/read/discover";
import type { Address, Rpc } from "@upb/solana/types";

type OwnSwapRpc = Pick<Rpc, "getTransactions" | "getSignaturesForAddress">;

/**
 * How far before the fill the wallet's own swaps can matter: the widest window any reference
 * looks at (the prior-trade maximum age plus its widened band window; candle windows are
 * narrower).
 */
export const OWN_SWAP_LOOKBACK_MS =
  MAX_AGE_MS.reportTrade + TRADE_BAND_WINDOW_MS * TRADE_WIDEN_FACTOR;

/**
 * Most of the wallet's successful signatures read in that window (a person makes few swaps in
 * it; a busy bot may not, and then its own swaps are unknown).
 */
export const OWN_SWAP_SCAN_CAP = 100;

/**
 * The wallet's signature pages starting at the fill (`before` = its signature), so the
 * wallet's transactions after the fill never use up the scan's pages.
 */
function fromFill(rpc: OwnSwapRpc, fill: string): OwnSwapRpc {
  return {
    getTransactions: (signatures) => rpc.getTransactions(signatures),
    getSignaturesForAddress: (address, page) =>
      rpc.getSignaturesForAddress(
        address,
        page.before === undefined ? { ...page, before: fill } : page,
      ),
  };
}

/**
 * The wallet's own dated swaps in the window before the fill, as a report's discovery lists
 * them (same reader, same parser). The scan starts at the fill, so only the window is read.
 * The fill's own second is kept: an earlier swap in it can step a prior-trade reference back,
 * as on the report row. A scan cut short by its cap or page limit before the window's start
 * leaves them unknown (null), never "none"; a failed read throws. Either way the receipt is
 * read again later.
 */
export async function ownSwapsBefore(
  rpc: OwnSwapRpc,
  swap: ParsedSwap,
): Promise<PriceFillInput["ownSwaps"] | null> {
  const found = await discoverSwaps(fromFill(rpc, swap.signature), {
    wallet: swap.wallet as string as Address,
    cap: OWN_SWAP_SCAN_CAP,
    from: unixMs(swap.blockTime - OWN_SWAP_LOOKBACK_MS),
    to: swap.blockTime,
  });
  if (!found.complete) return null;
  return found.swaps.flatMap(({ swap: s }) =>
    s.blockTime === null || s.signature === swap.signature
      ? []
      : [{ signature: s.signature, blockTime: s.blockTime, mints: [s.sell.mint, s.buy.mint] }],
  );
}
