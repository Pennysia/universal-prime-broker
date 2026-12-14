/**
 * Deterministic Pennysia Score (0–100) and pool Age helpers for reviewed & launchpad tokens.
 * Computed strictly from observed market metrics; fails closed to null when inputs are absent.
 */
import {
  classifyAssetProfile,
  evaluateScreenerPool,
  isRegulatedIssuerAsset,
  type ScreenerEvaluation,
} from "@upb/core/screener-score";
import type { EnrichedToken } from "./catalog";

const MS_PER_HOUR = 3_600_000;

/** Observed pool age in hours (null when launch timestamp is unknown or in the future). */
export function tokenAgeHours(token: EnrichedToken, nowMs?: number): number | null {
  const created = token.createdAt ?? token.launchpad?.createdAt ?? null;
  if (created === null || !Number.isFinite(created) || created <= 0) return null;
  const ref = nowMs ?? token.observedAt ?? token.launchpad?.observedAt ?? Date.now();
  if (!Number.isFinite(ref) || ref < created) return null;
  return (ref - created) / MS_PER_HOUR;
}

/** Compact age string matching the Screener table (`14m`, `18h`, `227d`, `2y`, or `—`). */
export function formatTokenAge(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  const days = Math.round(hours / 24);
  if (days < 365) return `${days}d`;
  return `${Math.floor(days / 365)}y`;
}

/**
 * Evaluates Pennysia's 0–100 composite score for an enriched token.
 * Fails closed to null when both observed liquidity and 24h volume are missing.
 */
export function scoreEnrichedToken(
  token: EnrichedToken,
  nowMs?: number,
): ScreenerEvaluation | null {
  if (token.liquidityUsd === null && token.volume24hUsd === null) return null;
  const reviewedRef = token.verified !== false ? token : null;
  const assetProfile = classifyAssetProfile(reviewedRef);
  const turnoverRatio =
    token.liquidityUsd !== null && token.liquidityUsd > 0 && token.volume24hUsd !== null
      ? token.volume24hUsd / token.liquidityUsd
      : null;

  return evaluateScreenerPool({
    assetProfile,
    regulatedIssuer: isRegulatedIssuerAsset(reviewedRef),
    reserveUsd: token.liquidityUsd,
    volume24hUsd: token.volume24hUsd,
    turnoverRatio,
    buyPressurePct: token.buySharePct,
    buys24h: null,
    sells24h: null,
    buyers24h: null,
    change1hPct: token.change1hPct,
    change24hPct: token.change24hPct,
    ageHours: tokenAgeHours(token, nowMs),
    intel: null,
  });
}
