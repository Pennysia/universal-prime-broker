/**
 * CoinGecko Analyst+ Solana wallet intelligence loaders (TTL 2 m, memory-only <= 24 h):
 * - `GET [onchain]/wallets/{addr}/pnl`
 * - `GET [onchain]/wallets/{addr}/balances`
 * - `GET [onchain]/networks/solana/wallets/{addr}/transfers`
 * Token quantities remain validated decimal strings (Rule 7); fails closed on malformed payloads.
 */
import {
  isAddress,
  type Mint,
  mint as toMint,
  wallet as toWallet,
  type UnixMs,
  unixMs,
  type Wallet,
} from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";
import type {
  SolanaWalletBalances,
  SolanaWalletPnl,
  SolanaWalletTransfer,
  SolanaWalletTransfers,
  WalletBalanceEntry,
  WalletBalancesLoader,
  WalletPnlLoader,
  WalletTokenPnlStat,
  WalletTransfersLoader,
} from "../wallet-intel-types";

export type {
  SolanaWalletBalances,
  SolanaWalletPnl,
  SolanaWalletTransfer,
  SolanaWalletTransfers,
  WalletBalanceEntry,
  WalletBalancesLoader,
  WalletPnlLoader,
  WalletTokenPnlStat,
  WalletTransfersLoader,
} from "../wallet-intel-types";

export const WALLET_INTEL_TTL_MS = 2 * 60_000;
const MAX_ROWS = 100;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};
const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};
const nonNegInt = (v: unknown): number | null => {
  const n = nonNeg(v);
  return n !== null ? Math.floor(n) : null;
};
const rawIntStr = (v: unknown): string | null => {
  const s = typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? String(v) : str(v);
  return s !== null && /^\d+$/.test(s) ? s : null;
};
const decStr = (v: unknown): string | null => {
  const s = typeof v === "number" && Number.isFinite(v) ? String(v) : str(v);
  return s !== null && nonNeg(s) !== null ? s : null;
};
const slotOf = (v: unknown): bigint | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0
    ? BigInt(v)
    : typeof v === "string" && /^[1-9]\d{0,19}$/.test(v)
      ? BigInt(v)
      : null;
const mintOf = (v: unknown): Mint | null => {
  const s = str(v);
  return s !== null && isAddress(s) ? toMint(s) : null;
};

export const walletPnlRequest = (addr: Wallet): CgCallRequest => ({
  host: "onchain",
  path: `/wallets/${addr}/pnl`,
  query: { networks: "solana" },
  endpoint: "CG onchain/wallets/pnl",
});

export const walletBalancesRequest = (addr: Wallet): CgCallRequest => ({
  host: "onchain",
  path: `/wallets/${addr}/balances`,
  query: { networks: "solana" },
  endpoint: "CG onchain/wallets/balances",
});

export const walletTransfersRequest = (addr: Wallet): CgCallRequest => ({
  host: "onchain",
  path: `/networks/solana/wallets/${addr}/transfers`,
  query: {},
  endpoint: "CG solana/wallets/transfers",
});

export function parseWalletPnl(
  addr: Wallet,
  json: unknown,
  observedAt: UnixMs,
): SolanaWalletPnl | null {
  const attrs = rec(rec(rec(json)?.["data"])?.["attributes"]);
  if (attrs === null) return null;
  const rawStats = attrs["token_stats"];
  if (rawStats !== undefined && !Array.isArray(rawStats)) return null;
  const tokenStats: WalletTokenPnlStat[] = [];
  for (const item of rawStats ?? []) {
    if (tokenStats.length >= MAX_ROWS) break;
    const row = rec(item);
    const address = str(row?.["address"]);
    if (row === null || address === null) continue;
    tokenStats.push({
      network: str(row["network"]),
      address,
      name: str(row["name"]),
      symbol: str(row["symbol"]),
      decimals: nonNegInt(row["decimals"]),
      realizedPnlUsd: num(row["realized_pnl_usd"]),
      unrealizedPnlUsd: num(row["unrealized_pnl_usd"]),
      avgBuyPriceUsd: nonNeg(row["average_buy_price_usd"]),
      avgSellPriceUsd: nonNeg(row["average_sell_price_usd"]),
      totalBuyCount: nonNegInt(row["total_buy_count"]),
      totalSellCount: nonNegInt(row["total_sell_count"]),
      totalBuyUsd: nonNeg(row["total_buy_usd"]),
      totalSellUsd: nonNeg(row["total_sell_usd"]),
    });
  }
  return {
    wallet: toWallet(addr),
    totalRealizedPnlUsd: num(attrs["total_realized_pnl_usd"]),
    totalUnrealizedPnlUsd: num(attrs["total_unrealized_pnl_usd"]),
    totalTokens: nonNegInt(attrs["total_tokens"]),
    tokenStats,
    observedAt,
  };
}

export function parseWalletBalances(
  addr: Wallet,
  json: unknown,
  observedAt: UnixMs,
): SolanaWalletBalances | null {
  const attrs = rec(rec(rec(json)?.["data"])?.["attributes"]);
  const rawList = attrs?.["balances"];
  if (attrs === null || !Array.isArray(rawList)) return null;
  const balances: WalletBalanceEntry[] = [];
  for (const item of rawList) {
    if (balances.length >= MAX_ROWS) break;
    const row = rec(item);
    const address = str(row?.["address"]);
    if (row === null || address === null) continue;
    balances.push({
      network: str(row["network"]),
      address,
      name: str(row["name"]),
      symbol: str(row["symbol"]),
      decimals: nonNegInt(row["decimals"]),
      coingeckoCoinId: str(row["coingecko_coin_id"]),
      balanceRaw: rawIntStr(row["balance_raw"]),
      balance: decStr(row["balance"]),
      priceUsd: nonNeg(row["price_usd"]),
      valueUsd: nonNeg(row["value_usd"]),
      change24hPct: num(row["h24_price_change_percentage"]),
      totalReserveUsd: nonNeg(row["total_reserve_in_usd"]),
    });
  }
  return {
    wallet: toWallet(addr),
    totalValueUsd: nonNeg(attrs["total_value_usd"]),
    balances,
    observedAt,
  };
}

export function parseWalletTransfers(
  addr: Wallet,
  json: unknown,
  observedAt: UnixMs,
): SolanaWalletTransfers | null {
  const body = rec(json);
  const data = body?.["data"];
  if (!Array.isArray(data)) return null;
  const transfers: SolanaWalletTransfer[] = [];
  for (const item of data) {
    if (transfers.length >= MAX_ROWS) break;
    const attrs = rec(rec(item)?.["attributes"]);
    const txHash = str(attrs?.["tx_hash"]);
    const dir = str(attrs?.["direction"])?.toLowerCase();
    const rawTs = str(attrs?.["block_timestamp"]);
    if (attrs === null || txHash === null || (dir !== "in" && dir !== "out") || rawTs === null) {
      continue;
    }
    const ms = Date.parse(rawTs);
    if (!Number.isSafeInteger(ms) || ms <= 0) continue;
    transfers.push({
      txHash,
      direction: dir,
      tokenAddress: mintOf(attrs["token_address"]),
      amountRaw: rawIntStr(attrs["amount_raw"]),
      amount: decStr(attrs["amount"]),
      blockNumber: slotOf(attrs["block_number"]),
      blockTimestamp: unixMs(ms),
      fromAddress: str(attrs["from_address"]),
      toAddress: str(attrs["to_address"]),
      name: str(attrs["name"]),
      symbol: str(attrs["symbol"]),
      decimals: nonNegInt(attrs["decimals"]),
    });
  }
  return {
    wallet: toWallet(addr),
    transfers,
    nextCursor: str(rec(body?.["meta"])?.["next_cursor"]),
    observedAt,
  };
}

function makeWalletLoader<T>(
  call: CgCall,
  clock: Clock,
  req: (addr: Wallet) => CgCallRequest,
  parse: (addr: Wallet, json: unknown, observedAt: UnixMs) => T | null,
): (addr: Wallet, p?: CgPriority) => Promise<CgResult<T>> {
  const cache = createTtlCache<T>(clock, 128);
  const flight = singleFlight<CgResult<T>>();
  return (addr, priority = "interactive") => {
    if (!isAddress(addr)) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const hit = cache.get(addr);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(addr, async () => {
      const res = await call(req(addr), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parse(addr, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(addr, parsed, WALLET_INTEL_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export const createWalletPnlLoader = (call: CgCall, clock: Clock): WalletPnlLoader =>
  makeWalletLoader(call, clock, walletPnlRequest, parseWalletPnl);

export const createWalletBalancesLoader = (call: CgCall, clock: Clock): WalletBalancesLoader =>
  makeWalletLoader(call, clock, walletBalancesRequest, parseWalletBalances);

export const createWalletTransfersLoader = (call: CgCall, clock: Clock): WalletTransfersLoader =>
  makeWalletLoader(call, clock, walletTransfersRequest, parseWalletTransfers);
