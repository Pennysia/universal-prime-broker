/**
 * Wire types and pure fail-closed summary derivations for `GET /api/v1/wallets/:addr/intel`.
 * Token quantities remain validated decimal strings (Rule 7); missing metrics stay `null`.
 */
import type {
  SolanaWalletBalances,
  SolanaWalletPnl,
  SolanaWalletTransfer,
  SolanaWalletTransfers,
  WalletBalanceEntry,
  WalletTokenPnlStat,
} from "@upb/coingecko/wallet-intel-types";
import type { TokenInfo, UnixMs, Wallet } from "@upb/core/model/amount";

export const WALLET_INTEL_ROUTE_PATH = "/api/v1/wallets/:addr/intel";
export const ANALYST_TIER_REQUIRED_REASON = "Analyst tier required for Solana wallet PnL";

export interface WalletIntelSummary {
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
  readonly blockTimestamp: UnixMs;
  readonly fromAddress: string | null;
  readonly toAddress: string | null;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly reviewedSymbol: string | null;
  readonly decimals: number | null;
}

export interface WalletIntelSectionErrors {
  readonly pnl: string | null;
  readonly balances: string | null;
  readonly transfers: string | null;
}

export interface WalletIntelResponse {
  readonly wallet: Wallet;
  readonly observedAt: UnixMs;
  readonly tierRequired: boolean;
  readonly summary: WalletIntelSummary;
  readonly tokenStats: readonly WalletIntelTokenStatWire[];
  readonly balances: readonly WalletIntelBalanceWire[];
  readonly transfers: readonly WalletIntelTransferWire[];
  readonly nextTransferCursor: string | null;
  readonly errors: WalletIntelSectionErrors;
}

const isSolanaRow = (network: string | null): boolean =>
  network === null || network.toLowerCase() === "solana";

/** Derives fail-closed wallet KPIs from CoinGecko PnL and balances payloads. */
export function computeWalletIntelSummary(
  pnl: SolanaWalletPnl | null,
  balances: SolanaWalletBalances | null,
): WalletIntelSummary {
  const stats = pnl !== null ? pnl.tokenStats.filter((s) => isSolanaRow(s.network)) : [];
  let winners = 0;
  let evaluated = 0;
  let volumeSum = 0;
  let hasVolume = false;
  let tradeSum = 0;
  let hasTrades = false;

  for (const s of stats) {
    const realized = s.realizedPnlUsd;
    const closedOrActive =
      realized !== null &&
      Number.isFinite(realized) &&
      (realized !== 0 || (s.totalSellCount !== null && s.totalSellCount > 0));
    if (closedOrActive) {
      evaluated += 1;
      if (realized > 0) winners += 1;
    }
    if (s.totalBuyUsd !== null && Number.isFinite(s.totalBuyUsd)) {
      volumeSum += s.totalBuyUsd;
      hasVolume = true;
    }
    if (s.totalSellUsd !== null && Number.isFinite(s.totalSellUsd)) {
      volumeSum += s.totalSellUsd;
      hasVolume = true;
    }
    if (s.totalBuyCount !== null && Number.isFinite(s.totalBuyCount)) {
      tradeSum += s.totalBuyCount;
      hasTrades = true;
    }
    if (s.totalSellCount !== null && Number.isFinite(s.totalSellCount)) {
      tradeSum += s.totalSellCount;
      hasTrades = true;
    }
  }

  return {
    totalRealizedPnlUsd: pnl?.totalRealizedPnlUsd ?? null,
    totalUnrealizedPnlUsd: pnl?.totalUnrealizedPnlUsd ?? null,
    totalValueUsd: balances?.totalValueUsd ?? null,
    winRatePct: evaluated > 0 ? Math.round((winners / evaluated) * 10_000) / 100 : null,
    winningTokens: evaluated > 0 ? winners : null,
    evaluatedTokens: evaluated > 0 ? evaluated : null,
    totalVolumeUsd: hasVolume ? Math.round(volumeSum * 100) / 100 : null,
    totalTrades: hasTrades ? tradeSum : null,
    totalTokens: pnl?.totalTokens ?? (balances !== null ? balances.balances.length : null),
  };
}

export function mapWalletBalancesWire(
  balances: SolanaWalletBalances | null,
  reviewedByMint: ReadonlyMap<string, TokenInfo>,
): readonly WalletIntelBalanceWire[] {
  if (balances === null) return [];
  return balances.balances
    .filter((b: WalletBalanceEntry) => isSolanaRow(b.network))
    .map((b) => {
      const rev = reviewedByMint.get(b.address);
      return {
        address: b.address,
        name: b.name ?? rev?.name ?? null,
        symbol: b.symbol ?? rev?.symbol ?? null,
        reviewedSymbol: rev?.symbol ?? null,
        decimals: b.decimals ?? rev?.decimals ?? null,
        coingeckoCoinId: b.coingeckoCoinId ?? rev?.coingeckoId ?? null,
        balanceRaw: b.balanceRaw,
        balance: b.balance,
        priceUsd: b.priceUsd,
        valueUsd: b.valueUsd,
        change24hPct: b.change24hPct,
        totalReserveUsd: b.totalReserveUsd,
      };
    });
}

export function mapWalletTokenStatsWire(
  pnl: SolanaWalletPnl | null,
  reviewedByMint: ReadonlyMap<string, TokenInfo>,
): readonly WalletIntelTokenStatWire[] {
  if (pnl === null) return [];
  return pnl.tokenStats
    .filter((s: WalletTokenPnlStat) => isSolanaRow(s.network))
    .map((s) => {
      const rev = reviewedByMint.get(s.address);
      return {
        address: s.address,
        name: s.name ?? rev?.name ?? null,
        symbol: s.symbol ?? rev?.symbol ?? null,
        reviewedSymbol: rev?.symbol ?? null,
        decimals: s.decimals ?? rev?.decimals ?? null,
        realizedPnlUsd: s.realizedPnlUsd,
        unrealizedPnlUsd: s.unrealizedPnlUsd,
        avgBuyPriceUsd: s.avgBuyPriceUsd,
        avgSellPriceUsd: s.avgSellPriceUsd,
        totalBuyCount: s.totalBuyCount,
        totalSellCount: s.totalSellCount,
        totalBuyUsd: s.totalBuyUsd,
        totalSellUsd: s.totalSellUsd,
      };
    });
}

export function mapWalletTransfersWire(
  transfers: SolanaWalletTransfers | null,
  reviewedByMint: ReadonlyMap<string, TokenInfo>,
): readonly WalletIntelTransferWire[] {
  if (transfers === null) return [];
  return transfers.transfers.map((t: SolanaWalletTransfer) => {
    const rev = t.tokenAddress !== null ? reviewedByMint.get(t.tokenAddress) : undefined;
    return {
      txHash: t.txHash,
      direction: t.direction,
      tokenAddress: t.tokenAddress,
      amountRaw: t.amountRaw,
      amount: t.amount,
      blockNumber: t.blockNumber !== null ? t.blockNumber.toString() : null,
      blockTimestamp: t.blockTimestamp,
      fromAddress: t.fromAddress,
      toAddress: t.toAddress,
      name: t.name ?? rev?.name ?? null,
      symbol: t.symbol ?? rev?.symbol ?? null,
      reviewedSymbol: rev?.symbol ?? null,
      decimals: t.decimals ?? rev?.decimals ?? null,
    };
  });
}
