/**
 * Wire types & structural contracts for `GET /api/v1/market/macro-regime`:
 * 30d Macro Cycle Regime (Global Market Cap + Fear & Greed), CoinGecko AI Market Insights,
 * DeFi pulse (`tradingVolume24hUsd`, `topCoinName`), `trending.categories`, and
 * Catalyst-to-Flow Solana Sector Rotation with perp funding regimes.
 */
import type { DefiMarketData, TrendingCategory } from "@upb/coingecko/endpoints/intelligence";
import type {
  FearGreedPoint,
  GlobalChartPoint,
  MarketInsight,
} from "@upb/coingecko/endpoints/macro-insights";
import type { UnixMs } from "@upb/core/model/amount";

export type FearGreedRegime = "extreme_fear" | "fear" | "neutral" | "greed" | "extreme_greed";

export type SectorFundingRegime = "crowded_long" | "neutral" | "negative_carry" | "spot_only";

export type MacroRegimeSectionReason =
  | "analyst_tier_required"
  | "rate_limited"
  | "budget"
  | "not_found"
  | "bad_response"
  | "unreachable"
  | "unavailable";

export interface MacroInsightsSection {
  readonly items: readonly MarketInsight[];
  readonly observedAt: UnixMs | null;
  readonly reason: MacroRegimeSectionReason | null;
}

export interface MacroFearGreedSection {
  readonly days: "30";
  readonly points: readonly FearGreedPoint[];
  readonly latest: FearGreedPoint | null;
  readonly regime: FearGreedRegime | null;
  readonly observedAt: UnixMs | null;
  readonly reason: MacroRegimeSectionReason | null;
}

export interface MacroMarketCapSection {
  readonly days: "30";
  readonly points: readonly GlobalChartPoint[];
  readonly volumes: readonly GlobalChartPoint[];
  readonly change30dPct: number | null;
  readonly observedAt: UnixMs | null;
  readonly reason: MacroRegimeSectionReason | null;
}

export interface SectorTrendingMatch {
  readonly id: string;
  readonly name: string;
  readonly change24hPct: number | null;
}

export interface SectorRotationEntry {
  /** Matches Pennysia `/explore?tab=bundles` bundle id (`mag7`, `token`, `wrapped`, `lst`, `meme`, `stock`, `fund`, `commodity`). */
  readonly categoryId: string;
  readonly label: string;
  readonly trending: boolean;
  readonly matchedTrendingCategory: SectorTrendingMatch | null;
  readonly catalystHeadline: string | null;
  readonly catalystPostedAt: UnixMs | null;
  /** Mean hourly funding rate in bps across overlapping Solana perp markets; null when spot-only. */
  readonly avgFundingHourlyBps: number | null;
  /** Annualized perp funding rate % derived from `avgFundingHourlyBps`; null when spot-only. */
  readonly annualizedFundingPct: number | null;
  readonly fundingRegime: SectorFundingRegime;
  readonly perpMarketCount: number;
}

export interface MacroRegimeResponse {
  readonly insights: MacroInsightsSection;
  readonly fearGreed: MacroFearGreedSection;
  readonly marketCap: MacroMarketCapSection;
  readonly defi: DefiMarketData | null;
  readonly trendingCategories: readonly TrendingCategory[];
  readonly sectorRotation: readonly SectorRotationEntry[];
  readonly observedAt: UnixMs;
  readonly source: "coingecko" | null;
}

/** Structural perp market shape so market service stays decoupled from perps service. */
export interface PerpFundingMarketLike {
  readonly symbol: string;
  readonly fundingRateHourlyBps: number | null;
}

export type PerpVenueBatchLike =
  | { readonly ok: true; readonly markets: readonly PerpFundingMarketLike[] }
  | { readonly ok: false };

export type PerpMarketsLoader = (signal?: AbortSignal) => Promise<readonly PerpVenueBatchLike[]>;
