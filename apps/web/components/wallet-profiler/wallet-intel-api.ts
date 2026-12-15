/**
 * Memory-only client fetcher and pure formatting helpers for `/wallet/[addr]` Smart-Money Profiler.
 * Never persists CoinGecko wallet PnL/balances/transfers to disk or browser storage (Rule 13).
 */
import { isAddress } from "@upb/core/model/amount";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";

export const ANALYST_TIER_REQUIRED_COPY = "Analyst tier required for Solana wallet PnL";

export interface WalletIntelSummaryWire {
  readonly totalRealizedPnlUsd: number | null;
  readonly totalUnrealizedPnlUsd: number | null;
  readonly totalValueUsd: number | null;
  readonly winRatePct: number | null;
  readonly winningTokens: number | null;
  readonly evaluatedTokens: number | null;
  readonly totalVolumeUsd: number | null;
  readonly totalTrades: number | null;
  readonly totalTokens: number | null;
}

export interface WalletIntelBalanceWire {
  readonly address: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly reviewedSymbol: string | null;
  readonly decimals: number | null;
  readonly coingeckoCoinId: string | null;
  readonly balanceRaw: string | null;
  readonly balance: string | null;
  readonly priceUsd: number | null;
  readonly valueUsd: number | null;
  readonly change24hPct: number | null;
  readonly totalReserveUsd: number | null;
}

export interface WalletIntelTokenStatWire {
  readonly address: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly reviewedSymbol: string | null;
  readonly decimals: number | null;
  readonly realizedPnlUsd: number | null;
  readonly unrealizedPnlUsd: number | null;
  readonly avgBuyPriceUsd: number | null;
  readonly avgSellPriceUsd: number | null;
  readonly totalBuyCount: number | null;
  readonly totalSellCount: number | null;
  readonly totalBuyUsd: number | null;
  readonly totalSellUsd: number | null;
}

export interface WalletIntelTransferWire {
  readonly txHash: string;
  readonly direction: "in" | "out";
  readonly tokenAddress: string | null;
  readonly amountRaw: string | null;
  readonly amount: string | null;
  readonly blockNumber: string | null;
  readonly blockTimestamp: number;
  readonly fromAddress: string | null;
  readonly toAddress: string | null;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly reviewedSymbol: string | null;
  readonly decimals: number | null;
}

export interface WalletIntelWire {
  readonly wallet: string;
  readonly observedAt: number;
  readonly tierRequired: boolean;
  readonly summary: WalletIntelSummaryWire;
  readonly tokenStats: readonly WalletIntelTokenStatWire[];
  readonly balances: readonly WalletIntelBalanceWire[];
  readonly transfers: readonly WalletIntelTransferWire[];
  readonly nextTransferCursor: string | null;
  readonly errors: {
    readonly pnl: string | null;
    readonly balances: string | null;
    readonly transfers: string | null;
  };
}

export type WalletIntelFetchResult =
  | { readonly ok: true; readonly data: WalletIntelWire }
  | { readonly ok: false; readonly message: string };

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Fetches `/api/v1/wallets/:addr/intel` strictly in memory; validates Solana base58 address first. */
export async function fetchWalletIntel(
  addr: string,
  fetchFn: typeof fetch = defaultFetch,
  signal?: AbortSignal,
): Promise<WalletIntelFetchResult> {
  const trimmed = addr.trim();
  if (!isAddress(trimmed)) {
    return { ok: false, message: "Enter a valid Solana wallet address." };
  }
  try {
    const res = await fetchFn(`/api/v1/wallets/${encodeURIComponent(trimmed)}/intel`, {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) {
      return { ok: false, message: `Wallet intelligence unavailable (${res.status}).` };
    }
    const body = (await res.json()) as WalletIntelWire;
    if (typeof body !== "object" || body === null || typeof body.wallet !== "string") {
      return { ok: false, message: "Malformed wallet intelligence response." };
    }
    return { ok: true, data: body };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, message: "aborted" };
    }
    return { ok: false, message: "Could not reach Pennysia API right now." };
  }
}

export function formatSignedUsdValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}${formatCompact(abs)}`;
  return `${sign}${formatUsd(abs)}`;
}

export function formatDecimalAmount(amount: string | null): string {
  if (amount === null) return "—";
  const trimmed = amount.trim();
  if (trimmed.length === 0) return "—";
  const dot = trimmed.indexOf(".");
  if (dot === -1) return trimmed;
  const whole = trimmed.slice(0, dot);
  const frac = trimmed.slice(dot + 1, dot + 5).replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

export function formatTransferAge(blockTimestamp: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - blockTimestamp) / 1_000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function walletTokenHref(
  reviewedSymbol: string | null,
  symbol: string | null,
  address: string | null,
): string | null {
  if (reviewedSymbol !== null && reviewedSymbol.length > 0) return tokenPath(reviewedSymbol);
  if (symbol !== null && /^[A-Za-z0-9._-]{1,24}$/.test(symbol)) return tokenPath(symbol);
  if (address !== null && isAddress(address)) return tokenPath(address);
  return null;
}

export function walletProfilerHref(addr: string): string {
  return `/wallet/${encodeURIComponent(addr)}`;
}

/** Maps raw server/CoinGecko error codes into concise, human-readable status copy. */
export function formatWalletIntelError(
  reason: string | null,
  tierRequired: boolean,
): string | null {
  if (tierRequired) return ANALYST_TIER_REQUIRED_COPY;
  if (reason === null) return null;
  const key = reason.trim().toLowerCase();
  if (key.length === 0) return null;
  if (key === "not_found" || key === "no_data") {
    return "No on-chain swap PnL history found for this wallet yet.";
  }
  if (key === "rate_limited") {
    return "On-chain PnL is temporarily rate-limited — try again shortly.";
  }
  if (key === "bad_response" || key === "unreachable" || key === "timeout" || key === "upstream") {
    return "On-chain PnL is temporarily unavailable for this wallet.";
  }
  return reason;
}
