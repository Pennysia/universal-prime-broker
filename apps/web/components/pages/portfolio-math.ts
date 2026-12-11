/**
 * Pure bigint balance aggregation and display-edge USD valuation for /portfolio.
 * Raw balances remain bigint end-to-end; missing live prices stay null (never 0).
 */

import type { WalletBalances } from "@upb/core/contract/balances";
import { formatAmount, rawToUsd } from "@upb/core/format";
import type { EnrichedToken } from "../../lib/market/catalog";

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

export interface PortfolioSummary {
  readonly holdings: readonly PortfolioHolding[];
  readonly solRaw: bigint;
  readonly solBalanceText: string;
  readonly cashUsdcRaw: bigint;
  readonly cashUsdcText: string;
  readonly totalReviewedUsd: number | null;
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

  for (const row of rawHoldings) {
    if (row.valueUsd === null) {
      unpricedCount += 1;
    } else {
      pricedSum += row.valueUsd;
      pricedCount += 1;
    }
  }

  const totalReviewedUsd = rawHoldings.length === 0 ? 0 : pricedCount > 0 ? pricedSum : null;

  const holdings: PortfolioHolding[] = rawHoldings.map((row) => ({
    ...row,
    sharePct:
      totalReviewedUsd !== null && totalReviewedUsd > 0 && row.valueUsd !== null
        ? (row.valueUsd / totalReviewedUsd) * 100
        : null,
  }));

  return {
    holdings,
    solRaw,
    solBalanceText: `${formatAmount(solRaw, SOL_DECIMALS)} SOL`,
    cashUsdcRaw,
    cashUsdcText: `$${formatAmount(cashUsdcRaw, USDC_DECIMALS)}`,
    totalReviewedUsd,
    unpricedCount,
  };
}
