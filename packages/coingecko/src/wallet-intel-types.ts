/**
 * Types for CoinGecko Analyst+ Solana wallet intelligence endpoints (`pnl`, `balances`, `transfers`).
 */
import type { Mint, UnixMs, Wallet } from "@upb/core/model/amount";
import type { CgPriority, CgResult } from "./types";

export interface WalletTokenPnlStat {
  readonly network: string | null;
  readonly address: string;
  readonly name: string | null;
  readonly symbol: string | null;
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

export interface SolanaWalletPnl {
  readonly wallet: Wallet;
  readonly totalRealizedPnlUsd: number | null;
  readonly totalUnrealizedPnlUsd: number | null;
  readonly totalTokens: number | null;
  readonly tokenStats: readonly WalletTokenPnlStat[];
  readonly observedAt: UnixMs;
}

export interface WalletBalanceEntry {
  readonly network: string | null;
  readonly address: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly decimals: number | null;
  readonly coingeckoCoinId: string | null;
  readonly balanceRaw: string | null;
  readonly balance: string | null;
  readonly priceUsd: number | null;
  readonly valueUsd: number | null;
  readonly change24hPct: number | null;
  readonly totalReserveUsd: number | null;
}

export interface SolanaWalletBalances {
  readonly wallet: Wallet;
  readonly totalValueUsd: number | null;
  readonly balances: readonly WalletBalanceEntry[];
  readonly observedAt: UnixMs;
}

export interface SolanaWalletTransfer {
  readonly txHash: string;
  readonly direction: "in" | "out";
  readonly tokenAddress: Mint | null;
  readonly amountRaw: string | null;
  readonly amount: string | null;
  readonly blockNumber: bigint | null;
  readonly blockTimestamp: UnixMs;
  readonly fromAddress: string | null;
  readonly toAddress: string | null;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly decimals: number | null;
}

export interface SolanaWalletTransfers {
  readonly wallet: Wallet;
  readonly transfers: readonly SolanaWalletTransfer[];
  readonly nextCursor: string | null;
  readonly observedAt: UnixMs;
}

export type WalletPnlLoader = (addr: Wallet, p?: CgPriority) => Promise<CgResult<SolanaWalletPnl>>;
export type WalletBalancesLoader = (
  addr: Wallet,
  p?: CgPriority,
) => Promise<CgResult<SolanaWalletBalances>>;
export type WalletTransfersLoader = (
  addr: Wallet,
  p?: CgPriority,
) => Promise<CgResult<SolanaWalletTransfers>>;
