/**
 * Swap discovery for one report (design 3.6, 5.2): the Solana reader scans the wallet's
 * signatures inside the plan window up to the plan's scan cap and parses each transaction.
 * The report then keeps the newest swaps up to its (budget-shrunk) swap limit. Every
 * signature ends somewhere it can be counted: a kept swap, a skip reason, a missing
 * transaction (history pruned, or no block time to price at) or a swap over the limit.
 * Every dated swap, kept or not, is also listed as one of the wallet's own trades, so the
 * own-trade step-back sees a swap the report found but does not price.
 */
import type { PriceFillInput } from "@upb/coingecko/types";
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { SkipReason } from "@upb/core/model/report";
import { type DiscoverEvent, discoverSwaps } from "@upb/solana/read/discover";
import type { Venue } from "@upb/solana/read/labels";
import type { WalletSwap } from "@upb/solana/read/wallet-swap";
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

export async function discoverReport(
  rpc: ReadRpc,
  options: DiscoverReportOptions,
  onProgress: (progress: DiscoverProgress) => void = () => {},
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
    own: dated.map(({ swap, blockTime }) => ({
      signature: swap.signature,
      blockTime,
      mints: [swap.sell.mint, swap.buy.mint],
    })),
    complete: found.complete,
  };
}
