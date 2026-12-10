/**
 * Swap discovery for one report (design 3.6, 5.2): the Solana reader scans the wallet's
 * signatures inside the plan window up to the plan's scan cap and parses each transaction.
 * The report then keeps the newest swaps up to its (budget-shrunk) swap limit. Every
 * signature ends somewhere it can be counted: a kept swap, a skip reason, a missing
 * transaction (history pruned, or no block time to price at) or a swap over the limit.
 * Every dated swap, kept or not, is also listed as one of the wallet's own trades, so the
 * own-trade step-back sees a swap the report found but does not price.
 *
 * On Analyst the wallet's indexed trades (GeckoTerminal) are an optional second listing: when
 * the signature scan stopped at its cap before the window's start, the newest listed swaps
 * the scan did not return are read from RPC too (up to the swap limit), and parsed by the same
 * reader. Only a transaction that reads as a swap of this wallet inside the window is added;
 * the listing itself never supplies an amount.
 */

import type { WalletTradeHint } from "@upb/coingecko/endpoints/wallet-trades";
import type { PriceFillInput } from "@upb/coingecko/types";
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { SkipReason } from "@upb/core/model/report";
import { type DiscoverEvent, discoverSwaps, type FoundSwap } from "@upb/solana/read/discover";
import { candidateAccounts, type Venue, venueOf } from "@upb/solana/read/labels";
import { parseWalletSwap, type WalletSwap } from "@upb/solana/read/wallet-swap";
import { MAX_BATCH } from "@upb/solana/rpc/batch";
import type { Address, ParsedTx, Rpc } from "@upb/solana/types";

/** A swap the report will price: a block time is known. */
export interface ReportSwap {
  swap: WalletSwap;
  blockTime: UnixMs;
  venue: Venue;
  /** Account keys the reference may match against pools. */
  candidates: string[];
}

export interface ReportDiscovery {
  /** Newest first, at most `maxSwaps`. */
  swaps: ReportSwap[];
  /** Signatures read in the window. */
  scanned: number;
  skipped: Partial<Record<SkipReason, number>>;
  /** Transactions the node no longer serves, or swaps with no block time. */
  missing: number;
  /** Swaps found beyond the swap limit (older than the ones kept). */
  overLimit: number;
  /** Every swap found with a block time (kept or over the limit), for the step-back. */
  own: PriceFillInput["ownSwaps"];
  /** False when the scan cap cut the window short. */
  complete: boolean;
}

export interface DiscoverReportOptions {
  wallet: Wallet;
  window: { from: UnixMs; to: UnixMs };
  scanCap: number;
  maxSwaps: number;
}

export type DiscoverProgress = { fetched: number; total: number };

type ReadRpc = Pick<Rpc, "getSignaturesForAddress" | "getTransactions">;

/** Node answers about one transaction that say nothing about the others in its batch. */
const ITEM_ERRORS = new Set(["rpc_error", "unsupported_version"]);

function itemError(thrown: unknown): boolean {
  if (!(thrown instanceof ApiError) || thrown.code !== "upstream_unavailable") return false;
  const reason = thrown.detail?.["reason"];
  return typeof reason === "string" && ITEM_ERRORS.has(reason);
}

/**
 * The reader fails a whole batch when the node refuses one transaction in it (an unsupported
 * version, a pruned slot). For a report that is one missing transaction, not a failed report:
 * the batch is read again one by one and a refused transaction counts as missing. Rate limits
 * and time-outs still fail the read (the job retries discovery once).
 */
export function tolerantReads(rpc: ReadRpc): ReadRpc {
  return {
    getSignaturesForAddress: (address, page) => rpc.getSignaturesForAddress(address, page),
    async getTransactions(signatures) {
      try {
        return await rpc.getTransactions(signatures);
      } catch (thrown) {
        if (!itemError(thrown)) throw thrown;
      }
      const out: (ParsedTx | null)[] = [];
      for (const signature of signatures) {
        try {
          out.push(...(await rpc.getTransactions([signature])));
        } catch (thrown) {
          if (!itemError(thrown)) throw thrown;
          out.push(null);
        }
      }
      return out;
    },
  };
}

function compareDesc(a: bigint, b: bigint): number {
  return a === b ? 0 : a > b ? -1 : 1;
}

/** What the listing added: swaps, and every other transaction it read, counted. */
export interface ListedSwaps {
  swaps: FoundSwap[];
  /** Listed signatures read that lie in the window (each is a swap, a skip or missing). */
  read: number;
  skipped: Partial<Record<SkipReason, number>>;
  /** Not served by the node, refused by it, or with no block time. */
  missing: number;
}

/**
 * Swaps the wallet-trade listing names that the capped scan did not return: the newest first,
 * at most `room`, read and parsed like the scan's. A listed transaction that is not a swap of
 * this wallet is counted as a skip or missing, never dropped silently; one whose block time
 * on chain is outside the window is not counted at all (the listing's time was wrong).
 */
export async function listedSwaps(
  rpc: ReadRpc,
  options: DiscoverReportOptions,
  hints: readonly WalletTradeHint[],
  known: ReadonlySet<string>,
  room: number,
): Promise<ListedSwaps> {
  const { from, to } = options.window;
  const wanted = hints
    .filter((h) => !known.has(h.txHash) && h.blockTime >= from && h.blockTime <= to)
    .sort((a, b) => b.blockTime - a.blockTime)
    .slice(0, Math.max(0, room))
    .map((h) => h.txHash);
  const wallet = options.wallet as string as Address;
  const reads = tolerantReads(rpc);
  const out: ListedSwaps = { swaps: [], read: wanted.length, skipped: {}, missing: 0 };
  for (let i = 0; i < wanted.length; i += MAX_BATCH) {
    const chunk = wanted.slice(i, i + MAX_BATCH);
    let txs: (ParsedTx | null)[];
    try {
      txs = await reads.getTransactions(chunk);
    } catch (thrown) {
      // The listing is optional: an RPC refusal here costs those swaps, not the report.
      if (!(thrown instanceof ApiError)) throw thrown;
      out.missing += chunk.length;
      continue;
    }
    for (const tx of txs) {
      if (tx === null) {
        out.missing += 1;
        continue;
      }
      const at = tx.blockTime;
      if (at !== null && (at < from || at > to)) {
        out.read -= 1;
        continue;
      }
      const parsed = parseWalletSwap(tx, wallet);
      if (!parsed.ok) {
        out.skipped[parsed.skip] = (out.skipped[parsed.skip] ?? 0) + 1;
        continue;
      }
      // A swap with no block time is counted missing where every swap is dated.
      out.swaps.push({
        swap: parsed.swap,
        venue: venueOf(tx),
        candidates: candidateAccounts(tx, wallet),
      });
    }
  }
  return out;
}

export async function discoverReport(
  rpc: ReadRpc,
  options: DiscoverReportOptions,
  onProgress: (progress: DiscoverProgress) => void = () => {},
  hints: readonly WalletTradeHint[] = [],
): Promise<ReportDiscovery> {
  const found = await discoverSwaps(
    tolerantReads(rpc),
    {
      // A Wallet is a checked 32-byte base58 address.
      wallet: options.wallet as string as Address,
      cap: options.scanCap,
      from: options.window.from,
      to: options.window.to,
    },
    (event: DiscoverEvent) => {
      if (event.kind === "transactions") {
        onProgress({ fetched: event.fetched, total: event.total });
      }
    },
  );
  let scanned = found.scanned;
  let missing = found.missing;
  const skipped: Partial<Record<SkipReason, number>> = { ...found.skipped };
  const all = [...found.swaps];
  if (!found.complete && hints.length > 0) {
    const known = new Set(all.map((f) => f.swap.signature));
    const extra = await listedSwaps(rpc, options, hints, known, options.maxSwaps - all.length);
    all.push(...extra.swaps);
    scanned += extra.read;
    missing += extra.missing;
    for (const [reason, n] of Object.entries(extra.skipped) as [SkipReason, number][]) {
      skipped[reason] = (skipped[reason] ?? 0) + n;
    }
  }
  const dated: ReportSwap[] = [];
  for (const { swap, venue, candidates } of all) {
    if (swap.blockTime === null) {
      missing += 1;
      continue;
    }
    dated.push({ swap, blockTime: swap.blockTime, venue, candidates: [...candidates] });
  }
  dated.sort((a, b) => b.blockTime - a.blockTime || compareDesc(a.swap.slot, b.swap.slot));
  const kept = dated.slice(0, Math.max(0, options.maxSwaps));
  return {
    swaps: kept,
    scanned,
    skipped,
    missing,
    overLimit: dated.length - kept.length,
    own: dated.map(({ swap, blockTime }) => ({
      signature: swap.signature,
      blockTime,
      mints: [swap.sell.mint, swap.buy.mint],
    })),
    complete: found.complete,
  };
}
