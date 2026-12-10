/**
 * Wallet trades (design 4.1, Analyst only, optional discovery): `/networks/solana/wallets/
 * {wallet}/trades?from&to&per_page=300&include_anomalous=true` lists the DEX trades
 * GeckoTerminal indexed for a wallet (from and to at most 30 days apart, ISO minutes, UTC;
 * cursor paging; docs read 2026-12-11). Only `{txHash, pools, blockTime, anomalous}` is kept
 * (H4): every amount and both USD price fields, `price_from_in_usd` and `price_to_in_usd`,
 * are dropped here, in the one file allowed to name them. The chain stays the source of every
 * amount: each transaction is still read from RPC. A multi-hop swap lists one trade per pool,
 * so trades are merged by transaction hash; a transaction is anomalous if any of its trades is.
 */
import { isAddress, type UnixMs, unixMs, type Wallet } from "@upb/core/model/amount";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";
import { isoMinute } from "./trades";

export const WALLET_TRADES_PAGE = 300;
/** Pages read per report at most (1,200 trades). */
export const MAX_WALLET_PAGES = 4;

export interface WalletTradeHint {
  txHash: string;
  /** Every pool the transaction traded in, in the order first seen. */
  pools: string[];
  /** block_timestamp, whole seconds. */
  blockTime: UnixMs;
  anomalous: boolean;
}

export interface WalletTrades {
  /** One per transaction, newest first. */
  hints: WalletTradeHint[];
  /** False when the page limit cut the listing short. */
  complete: boolean;
}

export interface WalletTradesQuery {
  wallet: Wallet;
  from: UnixMs;
  to: UnixMs;
}

export type WalletTradesLoader = (
  query: WalletTradesQuery,
  priority: CgPriority,
) => Promise<CgResult<WalletTrades>>;

export function walletTradesRequest(query: WalletTradesQuery, cursor?: string): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/wallets/${query.wallet}/trades`,
    query: {
      from: isoMinute(query.from),
      to: isoMinute(query.to),
      per_page: String(WALLET_TRADES_PAGE),
      include_anomalous: "true",
      ...(cursor === undefined ? {} : { cursor }),
    },
    endpoint: "GT wallet trades",
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** One trade reduced to what discovery keeps; null when a kept field is unreadable. */
export function hintOf(item: unknown): WalletTradeHint | null {
  const a = record(record(item)?.["attributes"]);
  if (a === null) return null;
  // Kept: four fields. Everything else (amounts, price_from_in_usd, price_to_in_usd) is
  // never read, so it cannot leave this function.
  const txHash = a["tx_hash"];
  const pool = a["pool_address"];
  const time = a["block_timestamp"];
  const anomalous = a["is_anomalous"];
  if (typeof txHash !== "string" || txHash === "") return null;
  if (typeof pool !== "string" || !isAddress(pool)) return null;
  if (typeof time !== "string") return null;
  const parsed = Date.parse(time);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return {
    txHash,
    pools: [pool],
    blockTime: unixMs(Math.floor(parsed / 1000) * 1000),
    anomalous: anomalous === true,
  };
}

/** One page: the hints in it (null when the body or a trade is unreadable) and the cursor. */
export function parseWalletTrades(
  json: unknown,
): { hints: WalletTradeHint[]; next: string | null } | null {
  const body = record(json);
  const data = body?.["data"];
  if (!Array.isArray(data)) return null;
  const hints: WalletTradeHint[] = [];
  for (const item of data) {
    const hint = hintOf(item);
    if (hint === null) return null;
    hints.push(hint);
  }
  const cursor = record(body?.["meta"])?.["next_cursor"];
  return { hints, next: typeof cursor === "string" && cursor !== "" ? cursor : null };
}

/** Trades of one transaction merged: pools in order, anomalous if any is. Newest first. */
export function mergeByTx(hints: readonly WalletTradeHint[]): WalletTradeHint[] {
  const byTx = new Map<string, WalletTradeHint>();
  for (const hint of hints) {
    const seen = byTx.get(hint.txHash);
    if (seen === undefined) {
      byTx.set(hint.txHash, { ...hint, pools: [...hint.pools] });
      continue;
    }
    for (const pool of hint.pools) if (!seen.pools.includes(pool)) seen.pools.push(pool);
    seen.anomalous ||= hint.anomalous;
    if (hint.blockTime > seen.blockTime) seen.blockTime = hint.blockTime;
  }
  return [...byTx.values()].sort((a, b) => b.blockTime - a.blockTime);
}

/** Reads up to MAX_WALLET_PAGES pages; never cached (a report asks once). */
export function createWalletTradesLoader(call: CgCall): WalletTradesLoader {
  return async (query, priority) => {
    const all: WalletTradeHint[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_WALLET_PAGES; page += 1) {
      const result = await call(walletTradesRequest(query, cursor), priority);
      if (!result.ok) return { ok: false, reason: result.reason, retryAt: result.retryAt };
      const parsed = parseWalletTrades(result.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      all.push(...parsed.hints);
      if (parsed.next === null)
        return { ok: true, value: { hints: mergeByTx(all), complete: true } };
      cursor = parsed.next;
    }
    return { ok: true, value: { hints: mergeByTx(all), complete: false } };
  };
}
