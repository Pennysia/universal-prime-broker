/**
 * Pure bigint balance aggregation, display-edge USD valuation, 24h weighted move,
 * and 8-category allocation breakdown for /portfolio.
 * Raw balances remain bigint end-to-end; missing live prices stay null (never 0).
 */

import type { WalletBalances } from "@upb/core/contract/balances";
import { formatAmount, rawToUsd } from "@upb/core/format";
import { type EnrichedToken, TOKEN_CATEGORIES, type TokenCategory } from "../../lib/market/catalog";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const SOL_DECIMALS = 9;
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;

export interface PortfolioHolding {
  readonly token: EnrichedToken;
  readonly raw: bigint;
  readonly balanceText: string;
  readonly valueUsd: number | null;
  readonly sharePct: number | null;
}

export interface CategoryAllocation {
  readonly category: TokenCategory;
  readonly label: string;
  readonly valueUsd: number;
  readonly sharePct: number;
}

export interface PortfolioSummary {
  readonly holdings: readonly PortfolioHolding[];
  readonly solRaw: bigint;
  readonly solBalanceText: string;
  readonly cashUsdcRaw: bigint;
  readonly cashUsdcText: string;
  readonly totalReviewedUsd: number | null;
  readonly weightedChange24hPct: number | null;
  readonly allocations: readonly CategoryAllocation[];
  readonly unpricedCount: number;
}

/**
 * Converts a bigint raw amount to a display-edge USD number using whole + fractional parts
 * so large bigint balances do not overflow intermediate integer operations.
 */
export function holdingUsdValue(
  raw: bigint,
  decimals: number,
  priceUsd: number | null,
): number | null {
  return rawToUsd(raw, decimals, priceUsd);
}

/** Joins live WalletBalances (bigint lamports + SPL raw amounts) with reviewed market data. */
export function buildPortfolioSummary(
  balances: WalletBalances,
  tokens: readonly EnrichedToken[],
): PortfolioSummary {
  const wrappedSolRaw = balances.tokens[SOL_MINT] ?? 0n;
  const solRaw = balances.lamports + wrappedSolRaw;
  const cashUsdcRaw = balances.tokens[USDC_MINT] ?? 0n;
  const rawHoldings: {
    token: EnrichedToken;
    raw: bigint;
    balanceText: string;
    valueUsd: number | null;
  }[] = [];

  for (const token of tokens) {
    const raw = token.mint === SOL_MINT ? solRaw : (balances.tokens[token.mint] ?? 0n);
    if (raw <= 0n) continue;
    rawHoldings.push({
      token,
      raw,
      balanceText: `${formatAmount(raw, token.decimals)} ${token.symbol}`,
      valueUsd: holdingUsdValue(raw, token.decimals, token.priceUsd),
    });
  }

  rawHoldings.sort((a, b) => {
    if (a.valueUsd === null && b.valueUsd === null)
      return a.token.symbol.localeCompare(b.token.symbol);
    if (a.valueUsd === null) return 1;
    if (b.valueUsd === null) return -1;
    return b.valueUsd - a.valueUsd;
  });

  let pricedSum = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  let weightedMoveNum = 0;
  let weightedMoveDen = 0;
  const valueByCategory = new Map<TokenCategory, number>();

  for (const row of rawHoldings) {
    if (row.valueUsd === null) {
      unpricedCount += 1;
      continue;
    }
    pricedSum += row.valueUsd;
    pricedCount += 1;
    valueByCategory.set(
      row.token.category,
      (valueByCategory.get(row.token.category) ?? 0) + row.valueUsd,
    );
    if (row.token.change24hPct !== null && Number.isFinite(row.token.change24hPct)) {
      weightedMoveNum += row.valueUsd * row.token.change24hPct;
      weightedMoveDen += row.valueUsd;
    }
  }

  const totalReviewedUsd = rawHoldings.length === 0 ? 0 : pricedCount > 0 ? pricedSum : null;
  const weightedChange24hPct = weightedMoveDen > 0 ? weightedMoveNum / weightedMoveDen : null;

  const holdings: PortfolioHolding[] = rawHoldings.map((row) => ({
    ...row,
    sharePct:
      totalReviewedUsd !== null && totalReviewedUsd > 0 && row.valueUsd !== null
        ? (row.valueUsd / totalReviewedUsd) * 100
        : null,
  }));

  const allocations: CategoryAllocation[] =
    totalReviewedUsd !== null && totalReviewedUsd > 0
      ? TOKEN_CATEGORIES.map((meta) => {
          const val = valueByCategory.get(meta.id) ?? 0;
          return {
            category: meta.id,
            label: meta.label,
            valueUsd: val,
            sharePct: (val / totalReviewedUsd) * 100,
          };
        })
          .filter((slice) => slice.valueUsd > 0)
          .sort((a, b) => b.valueUsd - a.valueUsd)
      : [];

  return {
    holdings,
    solRaw,
    solBalanceText: `${formatAmount(solRaw, SOL_DECIMALS)} SOL`,
    cashUsdcRaw,
    cashUsdcText: `$${formatAmount(cashUsdcRaw, USDC_DECIMALS)}`,
    totalReviewedUsd,
    weightedChange24hPct,
    allocations,
    unpricedCount,
  };
}
