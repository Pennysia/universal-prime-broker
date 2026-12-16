/**
 * The receipt of a landed order (design 3.6): read the landed transaction, take what it
 * delivered with the one delivery function, price the fill with the one priceFill, and build
 * the row with the one buildFillRow and the order's stages, so the receipt and the order's
 * report row are the same function. Its pricing inputs are the report's:
 *
 * - the fill carries its slot (the prior-trade method uses only earlier slots) and the same
 *   candidate pool keys a report's discovery keeps;
 * - the wallet's own swaps before the fill, read from the chain and parsed by the same reader
 *   as a report's discovery, so the reference steps back before them as the report row does.
 *
 * One input differs: when neither leg is SOL, the receipt converts SOL fees at SOL in USD at
 * the fill (the closed, final minute USD candle of SOL's pinned pool), while a report row
 * uses the nearest SOL in USD its other rows observed. Only the net and the fees in USD can
 * then differ (the receipt's known, the report's unknown, or other last digits).
 *
 * A reference (or that SOL candle) not final yet (index lag) leaves the row `pending` (or its
 * net unknown), and one the CoinGecko budget refused leaves it `budget`; both come with the
 * time to price it again (the time priceFill gave, or one budget minute after a refusal that
 * gave none).
 *
 * Nothing is guessed: a transaction the node does not return yet is read again later; one
 * that does not read as this order's swap (other legs, a delivery the parser and the delivery
 * function disagree on, or below the signed minimum) gets no receipt and is logged.
 */
import { INTERVAL_MS } from "@upb/coingecko/endpoints/ohlcv";
import { fillQuery } from "@upb/coingecko/reference/plan-windows";
import type { FillWithSlot } from "@upb/coingecko/reference/prior-trade";
import { selectReference } from "@upb/coingecko/reference/select";
import { usdSource } from "@upb/coingecko/reference/usd-value";
import type { CoinGecko, PriceFillInput, PriceFillResult } from "@upb/coingecko/types";
import { buildFillRow, type ParsedSwap, type PricedFill } from "@upb/core/fill-row";
import { type Mint, type Price, type Raw, type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { PriceLookup } from "@upb/core/model/fees";
import { INDEX_LAG_MS, type Observed } from "@upb/core/model/observed";
import type { Receipt } from "@upb/core/model/order";
import type { TokenLeg, UnpricedReason } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS, reviewedToken } from "@upb/core/tokens/reviewed";
import { deliveredBySwap } from "@upb/solana/balance/delivered";
import { TOKEN_2022_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { candidateAccounts, venueOf } from "@upb/solana/read/labels";
import { parseWalletSwap } from "@upb/solana/read/wallet-swap";
import type { Address, ParsedTx, Rpc } from "@upb/solana/types";
import type { StoredOrder } from "../../apis";
import { ownSwapsBefore } from "./own-swaps";

export interface ReceiptDeps {
  rpc: Pick<Rpc, "getTransactions" | "getSignaturesForAddress">;
  coingecko: Pick<CoinGecko, "priceFill" | "candles">;
  clock: Pick<Clock, "now">;
}

/** When the budget refused without a time: one budget minute later. */
export const BUDGET_RETRY_MS = 60_000;

export type ReceiptOutcome =
  /**
   * The node has no readable transaction yet, or the wallet's own swaps before it could not
   * all be listed: read again later.
   */
  | { kind: "retry" }
  /** `repriceAt`: when a `pending` or `budget` row can be priced again; else null. */
  | { kind: "done"; receipt: Receipt; repriceAt: UnixMs | null }
  /** Never a receipt for this order. */
  | { kind: "unreadable"; reason: string };

/** The pinned reference pool of every reviewed token. */
const PINNED_POOLS: ReadonlyMap<Mint, string> = new Map(
  REVIEWED_TOKENS.flatMap((t) => (t.referencePool === null ? [] : [[t.mint, t.referencePool]])),
);

function legOf(mint: Mint, amount: Raw, tx?: ParsedTx): TokenLeg | null {
  const token = reviewedToken(mint);
  if (token !== null) {
    return {
      mint,
      raw: amount,
      decimals: token.decimals,
      program: token.program,
      symbol: token.symbol,
    };
  }
  if (tx === undefined) return null;
  const bal =
    tx.balances.postTokens.find((b) => b.mint === mint) ??
    tx.balances.preTokens.find((b) => b.mint === mint);
  if (bal === undefined) return null;
  return {
    mint,
    raw: amount,
    decimals: bal.decimals,
    program: bal.programId === TOKEN_2022_PROGRAM ? "token-2022" : "spl-token",
    symbol: mint.slice(0, 6),
  };
}

/** The landed transaction as this order's swap, or why it is not one. */
export function landedSwap(tx: ParsedTx, order: StoredOrder): ParsedSwap | string {
  const wallet = order.taker as string as Address;
  if (tx.blockTime === null) return "no_block_time";
  if (order.settlement?.kind === "escrow") {
    const delivered = deliveredBySwap(tx, wallet, order.offer.out.mint);
    if (!delivered.ok || delivered.raw < order.terms.minOut.raw) return "delivery_mismatch";
    const sell = legOf(order.offer.sell.mint, order.terms.sell.raw, tx);
    const buy = legOf(order.offer.out.mint, delivered.raw, tx);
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
      fees: order.terms.fees,
      anomalous: false,
    };
  }
  const parsed = parseWalletSwap(tx, wallet);
  if (!parsed.ok) return parsed.skip;
  const { swap } = parsed;
  if (swap.sell.mint !== order.offer.sell.mint || swap.buy.mint !== order.offer.out.mint) {
    return "other_legs";
  }
  const delivered = deliveredBySwap(tx, wallet, swap.buy.mint);
  if (!delivered.ok || delivered.raw !== swap.buy.raw) return "delivery_mismatch";
  const sell = legOf(swap.sell.mint, swap.sell.raw, tx);
  const buy = legOf(swap.buy.mint, swap.buy.raw, tx);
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

async function price(
  deps: ReceiptDeps,
  swap: ParsedSwap,
  tx: ParsedTx,
  ownSwaps: PriceFillInput["ownSwaps"],
): Promise<PriceFillResult> {
  const fill: FillWithSlot = {
    signature: swap.signature,
    slot: swap.slot,
    wallet: swap.wallet,
    blockTime: swap.blockTime,
    sell: { mint: swap.sell.mint, raw: swap.sell.raw, decimals: swap.sell.decimals },
    buy: { mint: swap.buy.mint, raw: swap.buy.raw, decimals: swap.buy.decimals },
    // The keys a report's discovery keeps as candidate pools (signers, the wallet's own token
    // accounts, programs and plumbing left out), so both price the same fill.
    accountKeys: [...candidateAccounts(tx, swap.wallet as string as Address)],
  };
  try {
    return await deps.coingecko.priceFill({ fill, ownSwaps, pinnedPools: PINNED_POOLS });
  } catch (thrown) {
    return { reference: null, unpricedReason: reasonOf(thrown), retryAt: null };
  }
}

/** SOL in USD at the fill, or null; `retryAt` when it may be known later. */
interface SolUsd {
  usd: Observed<Price> | null;
  retryAt: UnixMs | null;
}

const NO_SOL_USD: SolUsd = { usd: null, retryAt: null };

/**
 * SOL in USD at the fill for converting SOL fees when neither leg is SOL: the close of the
 * last minute USD candle of SOL's pinned pool that closed before the fill and is final, as
 * old as that candle's start. Not needed (a SOL leg, or no USD value of the bought token to
 * convert into) or not known: null, never a guess.
 */
export async function solUsdAt(
  deps: Pick<ReceiptDeps, "coingecko" | "clock">,
  swap: ParsedSwap,
  priced: PriceFillResult,
): Promise<SolUsd> {
  if (swap.sell.mint === WSOL_MINT || swap.buy.mint === WSOL_MINT) return NO_SOL_USD;
  if (priced.reference?.buyUsd == null) return NO_SOL_USD;
  const pool = PINNED_POOLS.get(WSOL_MINT);
  if (pool === undefined) return NO_SOL_USD;
  const now = deps.clock.now();
  const leg = { pool, timeframe: "minute", currency: "usd", token: WSOL_MINT } as const;
  let loaded: Awaited<ReturnType<CoinGecko["candles"]>>;
  try {
    loaded = await deps.coingecko.candles(fillQuery(leg, swap.blockTime, now), "report");
  } catch {
    return NO_SOL_USD;
  }
  if (!loaded.ok) {
    if (loaded.reason !== "budget" && loaded.reason !== "rate_limited") return NO_SOL_USD;
    return { usd: null, retryAt: loaded.retryAt ?? unixMs(now + BUDGET_RETRY_MS) };
  }
  const series = loaded.value;
  if (series.base !== WSOL_MINT || series.quote !== "usd") return NO_SOL_USD;
  const picked = selectReference(series, { blockTime: swap.blockTime });
  if (!picked.ok) {
    if (picked.reason !== "pending") return NO_SOL_USD;
    const interval = INTERVAL_MS.minute;
    const finalAt = Math.floor(swap.blockTime / interval) * interval + INDEX_LAG_MS;
    return { usd: null, retryAt: unixMs(finalAt) };
  }
  return {
    usd: {
      value: { value: picked.candle.close, base: WSOL_MINT, quote: "usd" },
      source: usdSource("minute", false),
      observedAt: picked.candle.start,
      fetchedAt: series.fetchedAt,
    },
    retryAt: null,
  };
}

/** The extra prices the row builder may use: SOL in USD only. */
function solUsdLookup(usd: Observed<Price> | null): PriceLookup {
  return (base, quote) => (usd !== null && base === WSOL_MINT && quote === "usd" ? usd : null);
}

/** Index lag and a refused budget pass; every other reason is final. */
function repriceAt(result: PriceFillResult, now: number): UnixMs | null {
  if (result.reference !== null) return null;
  if (result.unpricedReason === "pending") return result.retryAt;
  if (result.unpricedReason === "budget") return result.retryAt ?? unixMs(now + BUDGET_RETRY_MS);
  return null;
}

/** The earlier of two retry times, ignoring an absent one. */
function earlier(a: UnixMs | null, b: UnixMs | null): UnixMs | null {
  if (a === null) return b;
  if (b === null) return a;
  return a <= b ? a : b;
}

export async function readReceipt(deps: ReceiptDeps, order: StoredOrder): Promise<ReceiptOutcome> {
  const txSig =
    order.settlement?.kind === "escrow"
      ? (order.settlement.fillSignature ?? null)
      : order.signature;
  if (order.state !== "landed" || txSig === null) {
    return { kind: "unreadable", reason: "not_landed" };
  }
  const [tx] = await deps.rpc.getTransactions([txSig]);
  if (tx == null) return { kind: "retry" };
  if (tx.failed) return { kind: "unreadable", reason: "failed_tx" };
  const swap = landedSwap(tx, order);
  if (typeof swap === "string") {
    return swap === "no_block_time" ? { kind: "retry" } : { kind: "unreadable", reason: swap };
  }
  const ownSwaps = await ownSwapsBefore(deps.rpc, swap);
  if (ownSwaps === null) return { kind: "retry" };
  const result = await price(deps, swap, tx, ownSwaps);
  const solUsd = await solUsdAt(deps, swap, result);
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
    row = buildFillRow(swap, priced, order.stages, solUsdLookup(solUsd.usd));
  } catch {
    // Landed below the signed minimum: the guard failed, so this is no fill to show.
    return { kind: "unreadable", reason: "below_signed_minimum" };
  }
  return {
    kind: "done",
    receipt: { orderId: order.id, row },
    repriceAt: earlier(repriceAt(result, deps.clock.now()), solUsd.retryAt),
  };
}
