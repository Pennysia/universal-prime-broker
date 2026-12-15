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
  readonly change5mPct: number | null;
  readonly change6hPct: number | null;
  readonly volume1hUsd: number | null;
  readonly buys1h: number | null;
  readonly sells1h: number | null;
  readonly fdvUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly sellers24h: number | null;
  readonly quoteTokenMint: ScreenedSolanaPool["quoteTokenMint"];
  readonly reviewedSymbol: string | null;
  readonly assetProfile: AssetProfile;
  readonly buyPressurePct: number | null;
  readonly turnoverRatio: number | null;
  readonly volAcceleration1h: number | null;
  readonly buyerSellerRatio: number | null;
  readonly fdvToReserve: number | null;
  readonly ageHours: number | null;
  readonly signals: readonly ScreenerSignal[];
  readonly evaluation: ScreenerEvaluation;
}

function safePositiveRatio(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
): number | null {
  if (
    numerator === null ||
    numerator === undefined ||
    denominator === null ||
    denominator === undefined ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    numerator <= 0 ||
    denominator <= 0
  ) {
    return null;
  }
  const ratio = numerator / denominator;
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const rounded = Math.round(ratio * 100) / 100;
  return rounded > 0 ? rounded : ratio;
}

/** Pure fail-closed 1h volume acceleration (`volume1hUsd / (volume24hUsd / 24)`). */
export function computeVolAcceleration1h(
  volume1hUsd: number | null | undefined,
  volume24hUsd: number | null | undefined,
): number | null {
  if (
    volume24hUsd === null ||
    volume24hUsd === undefined ||
    !Number.isFinite(volume24hUsd) ||
    volume24hUsd <= 0
  ) {
    return null;
  }
  return safePositiveRatio(volume1hUsd, volume24hUsd / 24);
}

/** Pure fail-closed unique buyer/seller ratio (`buyers24h / sellers24h`). */
export function computeBuyerSellerRatio(
  buyers24h: number | null | undefined,
  sellers24h: number | null | undefined,
): number | null {
  return safePositiveRatio(buyers24h, sellers24h);
}

/** Pure fail-closed FDV-to-pool-reserve multiple (`fdvUsd / reserveUsd`). */
export function computeFdvToReserve(
  fdvUsd: number | null | undefined,
  reserveUsd: number | null | undefined,
): number | null {
  return safePositiveRatio(fdvUsd, reserveUsd);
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

  const volume1hUsd = pool.volume1hUsd ?? null;
  const buys1h = pool.buys1h ?? null;
  const sells1h = pool.sells1h ?? null;
  const volAcceleration1h = computeVolAcceleration1h(volume1hUsd, pool.volume24hUsd);
  const buyerSellerRatio = computeBuyerSellerRatio(pool.buyers24h, pool.sellers24h);
  const fdvToReserve = computeFdvToReserve(pool.fdvUsd, pool.reserveUsd);

  return {
    ...pool,
    change5mPct: pool.change5mPct ?? null,
    change6hPct: pool.change6hPct ?? null,
    volume1hUsd,
    buys1h,
    sells1h,
    fdvUsd: pool.fdvUsd ?? null,
    marketCapUsd: pool.marketCapUsd ?? null,
    sellers24h: pool.sellers24h ?? null,
    quoteTokenMint: pool.quoteTokenMint ?? null,
    reviewedSymbol: reviewed?.symbol ?? null,
    assetProfile,
    buyPressurePct,
    turnoverRatio,
    volAcceleration1h,
    buyerSellerRatio,
    fdvToReserve,
    ageHours,
    signals,
    evaluation,
  };
}
