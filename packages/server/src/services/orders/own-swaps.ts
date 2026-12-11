/**
 * The wallet's own swaps before a landed fill, for its receipt's reference step-back (design
 * 4.4 step 5), listed as a report's discovery lists them. Scans signatures first and returns
 * null immediately without fetching any transactions when the scan is incomplete (e.g. a busy
 * wallet hitting OWN_SWAP_SCAN_CAP or the page limit).
 */
import { TRADE_BAND_WINDOW_MS, TRADE_WIDEN_FACTOR } from "@upb/coingecko/reference/prior-trade";
import type { PriceFillInput } from "@upb/coingecko/types";
import type { ParsedSwap } from "@upb/core/fill-row";
import { unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { parseWalletSwap } from "@upb/solana/read/wallet-swap";
import { MAX_BATCH } from "@upb/solana/rpc/batch";
import { scanSignatures } from "@upb/solana/rpc/signatures";
import type { Address, ParsedTx, Rpc } from "@upb/solana/types";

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

function isAmountUnsafe(error: unknown): boolean {
  return error instanceof ApiError && error.detail?.["reason"] === "amount_unsafe";
}

/** A batch, or one at a time when the batch held an amount we cannot read exactly. */
async function fetchChunk(rpc: OwnSwapRpc, signatures: string[]): Promise<(ParsedTx | null)[]> {
  try {
    return await rpc.getTransactions(signatures);
  } catch (error) {
    if (!isAmountUnsafe(error)) throw error;
  }
  const out: (ParsedTx | null)[] = [];
  for (const signature of signatures) {
    try {
      out.push(...(await rpc.getTransactions([signature])));
    } catch (error) {
      if (!isAmountUnsafe(error)) throw error;
      out.push(null);
    }
  }
  return out;
}

/**
 * The wallet's own dated swaps in the window before the fill, as a report's discovery lists
 * them (same scanner, same parser). The scan starts at the fill (`before` = its signature), so
 * only the window is read. The fill's own second is kept: an earlier swap in it can step a
 * prior-trade reference back, as on the report row. A scan cut short by its cap or page limit
 * before the window's start returns null immediately without fetching any transactions; a
 * failed read throws. Either way the receipt is read again later.
 */
export async function ownSwapsBefore(
  rpc: OwnSwapRpc,
  swap: ParsedSwap,
): Promise<PriceFillInput["ownSwaps"] | null> {
  const wallet = swap.wallet as string as Address;
  const scan = await scanSignatures(
    (page) =>
      rpc.getSignaturesForAddress(
        wallet,
        page.before === undefined ? { ...page, before: swap.signature } : page,
      ),
    {
      cap: OWN_SWAP_SCAN_CAP,
      from: unixMs(swap.blockTime - OWN_SWAP_LOOKBACK_MS),
      to: swap.blockTime,
    },
  );
  if (!scan.complete) return null;
  const signatures = scan.signatures.map((s) => s.signature).filter((s) => s !== swap.signature);
  if (signatures.length === 0) return [];
  const out: NonNullable<PriceFillInput["ownSwaps"]>[number][] = [];
  for (let i = 0; i < signatures.length; i += MAX_BATCH) {
    const chunk = signatures.slice(i, i + MAX_BATCH);
    const txs = await fetchChunk(rpc, chunk);
    for (const tx of txs) {
      if (tx === null) continue;
      const parsed = parseWalletSwap(tx, wallet);
      if (!parsed.ok) continue;
      const s = parsed.swap;
      if (s.blockTime === null) continue;
      out.push({
        signature: s.signature,
        blockTime: s.blockTime,
        mints: [s.sell.mint, s.buy.mint],
      });
    }
  }
  return out;
}
