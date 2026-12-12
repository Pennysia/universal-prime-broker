/**
 * Shared wire contract and internal enrichment types for the 4-level Market Health Terminal
 * (`GET /api/v1/market/health?scope=global|solana|rwa&industry=<id>&submarket=<cg-category-id>`).
 */

export type MarketHealthScope = "global" | "solana" | "rwa";

export interface HealthBenchmark {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly tradeHref: string | null;
}

export interface HealthSectorRow {
  readonly id: string;
  readonly name: string;
  readonly industryId: string;
  readonly industryName: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly top3Logos: readonly string[];
}

export interface HealthIndustryGroup {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly submarkets: readonly HealthSectorRow[];
}

export interface HealthBreadth {
  readonly upCount: number;
  readonly downCount: number;
  readonly flatCount: number;
  readonly totalCount: number;
  readonly nearAthCount: number;
  readonly nearLowCount: number;
  readonly bigGainersCount: number;
  readonly bigLosersCount: number;
}

export interface HealthMapToken {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly athChangePct: number | null;
  readonly tradeHref: string | null;
  readonly hasPerp: boolean;
  readonly maxPerpLeverage: number | null;
  readonly submarketId: string;
  readonly submarketName: string;
  readonly industryId: string;
}

export interface HealthMapGroup {
  readonly id: string;
  readonly name: string;
  readonly industryId: string;
  readonly change24hPct: number | null;
  readonly marketCapUsd: number;
  readonly volume24hUsd: number;
  readonly tokens: readonly HealthMapToken[];
}

export interface HealthWatchItem {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly tradeHref: string | null;
  readonly maxPerpLeverage: number | null;
  readonly badges: readonly string[];
}

export interface HealthMoverRow {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly tradeHref: string | null;
  readonly maxPerpLeverage: number | null;
}

export interface MarketHealthWire {
  readonly scope: MarketHealthScope;
  readonly industry: string | null;
  readonly submarket: string | null;
  readonly submarketName: string | null;
  readonly observedAt: number;
  readonly source: "coingecko" | null;
  readonly macro: {
    readonly totalMarketCapUsd: number | null;
    readonly totalVolume24hUsd: number | null;
    readonly marketCapChange24hPct: number | null;
    readonly btcDominancePct: number | null;
    readonly ethDominancePct: number | null;
    readonly solDominancePct: number | null;
    readonly activeCryptocurrencies: number | null;
    readonly defiMarketCapUsd: number | null;
    readonly defiDominancePct: number | null;
  };
  readonly benchmarks: readonly HealthBenchmark[];
  readonly industries: readonly HealthIndustryGroup[];
  readonly sectors: readonly HealthSectorRow[];
  readonly breadth: HealthBreadth;
  readonly mapGroups: readonly HealthMapGroup[];
  readonly watchlist: readonly HealthWatchItem[];
  readonly gainers: readonly HealthMoverRow[];
  readonly losers: readonly HealthMoverRow[];
  readonly mostActive: readonly HealthMoverRow[];
}

/** Internal token carrying 24h high/low + optional Solana mint for breadth & signal badges. */
export interface EnrichedHealthToken extends HealthMapToken {
  readonly high24hUsd: number | null;
  readonly low24hUsd: number | null;
  readonly solanaMint: string | null;
}
