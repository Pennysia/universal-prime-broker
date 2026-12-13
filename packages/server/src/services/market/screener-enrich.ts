/**
 * Pure pool signal enrichment and Pennysia Screener Model evaluation for screened Solana pools.
 */
import type { ScreenedSolanaPool } from "@upb/coingecko/endpoints/pools-screener";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import {
  type AssetProfile,
  classifyAssetProfile,
  evaluateScreenerPool,
  isRegulatedIssuerAsset,
  type ScreenerEvaluation,
} from "@upb/core/screener-score";

export interface ScreenerSignal {
  readonly code: string;
  readonly label: string;
  readonly tone: "positive" | "warn" | "negative" | "neutral";
}

export interface EnrichedScreenedPool extends ScreenedSolanaPool {
  readonly reviewedSymbol: string | null;
  readonly assetProfile: AssetProfile;
  readonly buyPressurePct: number | null;
  readonly turnoverRatio: number | null;
  readonly ageHours: number | null;
  readonly signals: readonly ScreenerSignal[];
  readonly evaluation: ScreenerEvaluation;
}

export function enrichScreenedPool(
  pool: ScreenedSolanaPool,
  reviewedByMint: ReadonlyMap<string, Pick<TokenInfo, "symbol" | "coingeckoId">>,
  nowMs: UnixMs,
): EnrichedScreenedPool {
  const totalTx =
    pool.buys24h !== null && pool.sells24h !== null ? pool.buys24h + pool.sells24h : 0;
  const buyPressurePct =
    totalTx > 0 && pool.buys24h !== null ? Math.round((pool.buys24h / totalTx) * 1000) / 10 : null;
  const turnoverRatio =
    pool.volume24hUsd !== null && pool.reserveUsd !== null && pool.reserveUsd > 0
      ? Math.round((pool.volume24hUsd / pool.reserveUsd) * 100) / 100
      : null;
  const createdMs = pool.poolCreatedAt !== null ? Date.parse(pool.poolCreatedAt) : Number.NaN;
  const ageHours =
    Number.isFinite(createdMs) && nowMs >= createdMs
      ? Math.round(((nowMs - createdMs) / 3_600_000) * 10) / 10
      : null;

  const signals: ScreenerSignal[] = [];
  if (buyPressurePct !== null && buyPressurePct >= 62) {
    signals.push({ code: "buy_flow", label: "Buy flow", tone: "positive" });
  } else if (buyPressurePct !== null && buyPressurePct <= 38) {
    signals.push({ code: "sell_pressure", label: "Sell flow", tone: "negative" });
  }
  if (ageHours !== null && ageHours <= 24) {
    signals.push({ code: "new_pool", label: "New <24h", tone: "warn" });
  }
  if (pool.reserveUsd !== null && pool.reserveUsd < 25_000) {
    signals.push({ code: "thin_liq", label: "Thin liq", tone: "negative" });
  } else if (pool.reserveUsd !== null && pool.reserveUsd >= 1_000_000) {
    signals.push({ code: "deep_liq", label: "Deep liq", tone: "positive" });
  }
  if (turnoverRatio !== null && turnoverRatio >= 3) {
    signals.push({ code: "hot_turnover", label: "Hot vol/liq", tone: "positive" });
  }
  if (pool.change1hPct !== null && pool.change1hPct >= 5) {
    signals.push({ code: "breakout_1h", label: "1h breakout", tone: "positive" });
  } else if (pool.change1hPct !== null && pool.change1hPct <= -5) {
    signals.push({ code: "pullback_1h", label: "1h dip", tone: "negative" });
  }

  const reviewed =
    pool.baseTokenMint !== null ? (reviewedByMint.get(pool.baseTokenMint) ?? null) : null;
  const assetProfile = classifyAssetProfile(reviewed);
  const evaluation = evaluateScreenerPool({
    assetProfile,
    regulatedIssuer: isRegulatedIssuerAsset(reviewed),
    reserveUsd: pool.reserveUsd,
    volume24hUsd: pool.volume24hUsd,
    turnoverRatio,
    buyPressurePct,
    buys24h: pool.buys24h,
    sells24h: pool.sells24h,
    buyers24h: pool.buyers24h,
    change1hPct: pool.change1hPct,
    change24hPct: pool.change24hPct,
    ageHours,
  });

  return {
    ...pool,
    reviewedSymbol: reviewed?.symbol ?? null,
    assetProfile,
    buyPressurePct,
    turnoverRatio,
    ageHours,
    signals,
    evaluation,
  };
}
