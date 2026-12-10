/**
 * Swap discovery for one report (design 3.6, 5.2): the Solana reader scans the wallet's
 * signatures inside the plan window up to the plan's scan cap and parses each transaction.
 * The report then keeps the newest swaps up to its (budget-shrunk) swap limit. Every
 * signature ends somewhere it can be counted: a kept swap, a skip reason, a missing
 * transaction (history pruned, or no block time to price at) or a swap over the limit.
 */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { SkipReason } from "@upb/core/model/report";
import { type DiscoverEvent, discoverSwaps } from "@upb/solana/read/discover";
import type { Venue } from "@upb/solana/read/labels";
import type { WalletSwap } from "@upb/solana/read/wallet-swap";
import type { Address, Rpc } from "@upb/solana/types";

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

function compareDesc(a: bigint, b: bigint): number {
  return a === b ? 0 : a > b ? -1 : 1;
}

export async function discoverReport(
  rpc: Pick<Rpc, "getSignaturesForAddress" | "getTransactions">,
  options: DiscoverReportOptions,
  onProgress: (progress: DiscoverProgress) => void = () => {},
): Promise<ReportDiscovery> {
  const found = await discoverSwaps(
    rpc,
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
  let missing = found.missing;
  const dated: ReportSwap[] = [];
  for (const { swap, venue, candidates } of found.swaps) {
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
    scanned: found.scanned,
    skipped: { ...found.skipped },
    missing,
    overLimit: dated.length - kept.length,
    complete: found.complete,
  };
}
