/**
 * The receipt of a landed order (design 3.6): read the landed transaction, take what it
 * delivered with the one delivery function, price the fill with the one priceFill, and build
 * the row with the one buildFillRow and the order's stages, so the receipt and the order's
 * report row are the same function on the same inputs. A reference whose candles are not
 * final yet (index lag) leaves the row `pending`, and one the CoinGecko budget refused leaves
 * it `budget`; both come with the time to price it again (the time priceFill gave, or one
 * budget minute after a refusal that gave none).
 *
 * Nothing is guessed: a transaction the node does not return yet is read again later; one
 * that does not read as this order's swap (other legs, a delivery the parser and the delivery
 * function disagree on, or below the signed minimum) gets no receipt and is logged.
 */
import type { CoinGecko, PriceFillResult } from "@upb/coingecko/types";
import { buildFillRow, type ParsedSwap, type PricedFill } from "@upb/core/fill-row";
import { type Mint, type Raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Receipt } from "@upb/core/model/order";
import type { TokenLeg, UnpricedReason } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS, reviewedToken } from "@upb/core/tokens/reviewed";
import { deliveredBySwap } from "@upb/solana/balance/delivered";
import { venueOf } from "@upb/solana/read/labels";
import { parseWalletSwap } from "@upb/solana/read/wallet-swap";
import type { Address, ParsedTx, Rpc } from "@upb/solana/types";
import type { StoredOrder } from "../../apis";

export interface ReceiptDeps {
  rpc: Pick<Rpc, "getTransactions">;
  coingecko: Pick<CoinGecko, "priceFill">;
  clock: Pick<Clock, "now">;
}

/** When the budget refused without a time: one budget minute later. */
export const BUDGET_RETRY_MS = 60_000;

export type ReceiptOutcome =
  /** The node has no readable transaction yet: read again later. */
  | { kind: "retry" }
  /** `repriceAt`: when a `pending` or `budget` row can be priced again; else null. */
  | { kind: "done"; receipt: Receipt; repriceAt: UnixMs | null }
  /** Never a receipt for this order. */
  | { kind: "unreadable"; reason: string };

/** The pinned reference pool of every reviewed token. */
const PINNED_POOLS: ReadonlyMap<Mint, string> = new Map(
  REVIEWED_TOKENS.flatMap((t) => (t.referencePool === null ? [] : [[t.mint, t.referencePool]])),
);

function legOf(mint: Mint, amount: Raw): TokenLeg | null {
  const token = reviewedToken(mint);
  if (token === null) return null;
  return {
    mint,
    raw: amount,
    decimals: token.decimals,
    program: token.program,
    symbol: token.symbol,
  };
}

/** The landed transaction as this order's swap, or why it is not one. */
export function landedSwap(tx: ParsedTx, order: StoredOrder): ParsedSwap | string {
  const wallet = order.taker as string as Address;
  if (tx.blockTime === null) return "no_block_time";
  const parsed = parseWalletSwap(tx, wallet);
  if (!parsed.ok) return parsed.skip;
  const { swap } = parsed;
  if (swap.sell.mint !== order.offer.sell.mint || swap.buy.mint !== order.offer.out.mint) {
    return "other_legs";
  }
  const delivered = deliveredBySwap(tx, wallet, swap.buy.mint);
  if (!delivered.ok || delivered.raw !== swap.buy.raw) return "delivery_mismatch";
  const sell = legOf(swap.sell.mint, swap.sell.raw);
  const buy = legOf(swap.buy.mint, swap.buy.raw);
  if (sell === null || buy === null) return "not_reviewed";
  const venue = venueOf(tx);
  return {
    signature: tx.signature,
    slot: tx.slot,
    blockTime: tx.blockTime,
    wallet: order.taker,
    sell,
    buy,
    venue: { programs: [...venue.programs], label: venue.label },
    fees: swap.fees,
    anomalous: false,
  };
}

/** A pricing call that threw is a row-level reason, never a missing receipt. */
function reasonOf(thrown: unknown): UnpricedReason {
  if (thrown instanceof ApiError && thrown.code === "plan_error") return "plan_error";
  if (thrown instanceof ApiError && thrown.code === "budget_exhausted") return "budget";
  return "bad_response";
}

async function price(deps: ReceiptDeps, swap: ParsedSwap, tx: ParsedTx): Promise<PriceFillResult> {
  try {
    return await deps.coingecko.priceFill({
      fill: {
        signature: swap.signature,
        wallet: swap.wallet,
        blockTime: swap.blockTime,
        sell: { mint: swap.sell.mint, raw: swap.sell.raw, decimals: swap.sell.decimals },
        buy: { mint: swap.buy.mint, raw: swap.buy.raw, decimals: swap.buy.decimals },
        accountKeys: [...tx.balances.accountKeys],
      },
      ownSwaps: [],
      pinnedPools: PINNED_POOLS,
    });
  } catch (thrown) {
    return { reference: null, unpricedReason: reasonOf(thrown), retryAt: null };
  }
}

/** Index lag and a refused budget pass; every other reason is final. */
function repriceAt(result: PriceFillResult, now: number): UnixMs | null {
  if (result.reference !== null) return null;
  if (result.unpricedReason === "pending") return result.retryAt;
  if (result.unpricedReason === "budget") return result.retryAt ?? unixMs(now + BUDGET_RETRY_MS);
  return null;
}

export async function readReceipt(deps: ReceiptDeps, order: StoredOrder): Promise<ReceiptOutcome> {
  if (order.state !== "landed" || order.signature === null) {
    return { kind: "unreadable", reason: "not_landed" };
  }
  const [tx] = await deps.rpc.getTransactions([order.signature]);
  if (tx == null) return { kind: "retry" };
  if (tx.failed) return { kind: "unreadable", reason: "failed_tx" };
  const swap = landedSwap(tx, order);
  if (typeof swap === "string") {
    return swap === "no_block_time" ? { kind: "retry" } : { kind: "unreadable", reason: swap };
  }
  const result = await price(deps, swap, tx);
  const priced: PricedFill =
    result.reference === null
      ? { reference: null, unpricedReason: result.unpricedReason }
      : {
          reference: result.reference,
          unpricedReason: null,
          ownTradeInWindow: result.ownTradeInWindow,
        };
  let row: Receipt["row"];
  try {
    row = buildFillRow(swap, priced, order.stages);
  } catch {
    // Landed below the signed minimum: the guard failed, so this is no fill to show.
    return { kind: "unreadable", reason: "below_signed_minimum" };
  }
  return {
    kind: "done",
    receipt: { orderId: order.id, row },
    repriceAt: repriceAt(result, deps.clock.now()),
  };
}
