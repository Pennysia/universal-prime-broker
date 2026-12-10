/**
 * Swap discovery for a report (design 3.6, 5.2): scan the wallet's signatures inside the plan
 * window and cap (200 keyless/Demo, 1000 Analyst), fetch the transactions in batches of 10,
 * parse each with the wallet swap parser, and report progress as it goes. Every signature
 * ends as a swap, a counted skip or a missing transaction; nothing is dropped silently.
 */
import type { Address } from "@solana/kit";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { SkipReason } from "@upb/core/model/report";
import { MAX_BATCH } from "../rpc/batch";
import { scanSignatures } from "../rpc/signatures";
import type { ParsedTx, Rpc } from "../types";
import { candidateAccounts, type Venue, venueOf } from "./labels";
import { parseWalletSwap, type WalletSwap } from "./wallet-swap";

export interface DiscoverOptions {
  wallet: Address;
  /** Most successful signatures to read (the plan's limit). */
  cap: number;
  from: UnixMs;
  to: UnixMs;
  maxPages?: number;
}

export interface FoundSwap {
  swap: WalletSwap;
  venue: Venue;
  /** Keys the reference may match against pools. */
  candidates: Address[];
}

export type DiscoverEvent =
  | { kind: "signatures"; scanned: number; failed: number; candidates: number }
  | { kind: "transactions"; fetched: number; total: number }
  | { kind: "swap"; found: FoundSwap }
  | { kind: "skip"; signature: string; reason: SkipReason };

export interface Discovery {
  swaps: FoundSwap[];
  scanned: number;
  skipped: Partial<Record<SkipReason, number>>;
  /** Signatures the node no longer serves (history pruned). */
  missing: number;
  /** False when the cap or page limit cut the scan short. */
  complete: boolean;
}

type ReadRpc = Pick<Rpc, "getSignaturesForAddress" | "getTransactions">;

function isAmountUnsafe(error: unknown): boolean {
  return error instanceof ApiError && error.detail?.["reason"] === "amount_unsafe";
}

/** A batch, or one at a time when the batch held an amount we cannot read exactly. */
async function fetchChunk(rpc: ReadRpc, signatures: string[]) {
  try {
    return await rpc.getTransactions(signatures);
  } catch (error) {
    if (!isAmountUnsafe(error)) throw error;
  }
  const out: (ParsedTx | null | "amount_unsafe")[] = [];
  for (const signature of signatures) {
    try {
      out.push(...(await rpc.getTransactions([signature])));
    } catch (error) {
      if (!isAmountUnsafe(error)) throw error;
      out.push("amount_unsafe");
    }
  }
  return out;
}

export async function discoverSwaps(
  rpc: ReadRpc,
  options: DiscoverOptions,
  onEvent: (event: DiscoverEvent) => void = () => {},
): Promise<Discovery> {
  const { wallet } = options;
  const scan = await scanSignatures((page) => rpc.getSignaturesForAddress(wallet, page), {
    cap: options.cap,
    from: options.from,
    to: options.to,
    ...(options.maxPages === undefined ? {} : { maxPages: options.maxPages }),
  });
  const result: Discovery = {
    swaps: [],
    scanned: scan.scanned,
    skipped: scan.failed > 0 ? { failed_tx: scan.failed } : {},
    missing: 0,
    complete: scan.complete,
  };
  const skip = (signature: string, reason: SkipReason) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
    onEvent({ kind: "skip", signature, reason });
  };
  const signatures = scan.signatures.map((s) => s.signature);
  onEvent({
    kind: "signatures",
    scanned: scan.scanned,
    failed: scan.failed,
    candidates: signatures.length,
  });
  for (let i = 0; i < signatures.length; i += MAX_BATCH) {
    const chunk = signatures.slice(i, i + MAX_BATCH);
    const txs = await fetchChunk(rpc, chunk);
    onEvent({ kind: "transactions", fetched: i + chunk.length, total: signatures.length });
    for (const [j, tx] of txs.entries()) {
      const signature = chunk[j] ?? "";
      if (tx === null) {
        result.missing += 1;
        continue;
      }
      if (tx === "amount_unsafe") {
        skip(signature, "amount_unsafe");
        continue;
      }
      const parsed = parseWalletSwap(tx, wallet);
      if (!parsed.ok) {
        skip(signature, parsed.skip);
        continue;
      }
      const found = {
        swap: parsed.swap,
        venue: venueOf(tx),
        candidates: candidateAccounts(tx, wallet),
      };
      result.swaps.push(found);
      onEvent({ kind: "swap", found });
    }
  }
  return result;
}
