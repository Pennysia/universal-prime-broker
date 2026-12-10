/**
 * getSignaturesForAddress, one page and a capped, windowed scan (design 5.2: ≤ 200 scanned
 * keyless/Demo, ≤ 1000 Analyst). Failed transactions are dropped from the scan and counted.
 */
import type { Address } from "@solana/kit";
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { SignatureInfo } from "../types";
import type { RpcCaller } from "./batch";
import { arr, blockTimeMs, obj, str, uint } from "./fields";

const METHOD = "getSignaturesForAddress";
/** The RPC's own page limit. */
export const MAX_PAGE = 1000;

export async function getSignaturesForAddress(
  caller: RpcCaller,
  account: Address,
  options: { limit: number; before?: string },
): Promise<SignatureInfo[]> {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > MAX_PAGE) {
    throw new RangeError(`limit ${options.limit} outside 1..${MAX_PAGE}`);
  }
  const config: Record<string, string | number> = { limit: options.limit, commitment: "confirmed" };
  if (options.before !== undefined) config["before"] = options.before;
  const rows = arr(await caller.call(METHOD, [account, config]), METHOD, "result");
  return rows.map((value) => {
    const row = obj(value, METHOD, "row");
    const time = blockTimeMs(row["blockTime"], METHOD);
    return {
      signature: str(row["signature"], METHOD, "signature"),
      slot: uint(row["slot"], METHOD, "slot"),
      blockTime: time === null ? null : unixMs(time),
      failed: row["err"] !== null && row["err"] !== undefined,
    };
  });
}

export interface ScanOptions {
  /** Most signatures kept (successful and inside the window). */
  cap: number;
  /** Oldest blockTime kept; the scan stops at the first older row. */
  from?: UnixMs;
  /** Newest blockTime kept. */
  to?: UnixMs;
  /** Default 5: bounds the calls a wallet full of failed transactions can cost. */
  maxPages?: number;
}

export interface SignatureScan {
  /** Newest first, as the RPC returns them. */
  signatures: SignatureInfo[];
  /** Rows read, failed ones included. */
  scanned: number;
  failed: number;
  /** True when the history or the window ended before the cap or the page limit. */
  complete: boolean;
}

/** One page of signatures, newest first (Rpc.getSignaturesForAddress bound to an address). */
export type SignaturePage = (options: {
  limit: number;
  before?: string;
}) => Promise<SignatureInfo[]>;

/** Pages back with the `before` cursor until the cap, the window start or the history ends. */
export async function scanSignatures(
  page: SignaturePage,
  options: ScanOptions,
): Promise<SignatureScan> {
  const maxPages = options.maxPages ?? 5;
  const out: SignatureScan = { signatures: [], scanned: 0, failed: 0, complete: false };
  let before: string | undefined;
  for (let n = 0; n < maxPages; n++) {
    const want = Math.min(MAX_PAGE, Math.max(1, options.cap - out.signatures.length));
    const rows = await page(before === undefined ? { limit: want } : { limit: want, before });
    for (const row of rows) {
      if (row.blockTime !== null && options.from !== undefined && row.blockTime < options.from) {
        out.complete = true;
        return out;
      }
      out.scanned += 1;
      if (row.failed) {
        out.failed += 1;
        continue;
      }
      const outside =
        (row.blockTime === null && options.from !== undefined) ||
        (row.blockTime !== null && options.to !== undefined && row.blockTime > options.to);
      if (outside) continue;
      out.signatures.push(row);
      if (out.signatures.length >= options.cap) return out;
    }
    if (rows.length < want) {
      out.complete = true;
      return out;
    }
    before = rows[rows.length - 1]?.signature;
  }
  return out;
}
