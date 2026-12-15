/**
 * Wire types, path constants, and dependency contracts for Institutional Desk server routes:
 * - GET /api/v1/market/treasuries?coin=solana|bitcoin|ethereum
 * - GET /api/v1/market/rwas
 * - GET /api/v1/perps/underlyings
 */

import type { TreasuryCoin, TreasuryEntity } from "@upb/coingecko/endpoints/treasuries";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { SwrCacheFactory } from "../../module";

export const TREASURIES_PATH = "/api/v1/market/treasuries";
export const RWAS_PATH = "/api/v1/market/rwas";
export const PERPS_UNDERLYINGS_PATH = "/api/v1/perps/underlyings";

export type TreasurySymbol = "SOL" | "BTC" | "ETH";

export const TREASURY_COIN_SYMBOL: Readonly<Record<TreasuryCoin, TreasurySymbol>> = {
  solana: "SOL",
  bitcoin: "BTC",
  ethereum: "ETH",
};

export interface TreasuryLedgerEntry {
  readonly entityType: TreasuryEntity;
  readonly name: string;
  readonly symbol: string | null;
  readonly country: string | null;
  readonly totalHoldings: number | null;
  readonly entryValueUsd: number | null;
  readonly currentValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
}

export interface TreasuryGroupSummary {
  readonly entityType: TreasuryEntity;
  readonly holderCount: number;
  readonly totalHoldings: number | null;
  readonly totalValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export interface TreasuriesRouteResponse {
  readonly coin: TreasuryCoin;
  readonly symbol: TreasurySymbol;
  readonly totalHoldings: number | null;
  readonly totalValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
  readonly companies: TreasuryGroupSummary;
  readonly governments: TreasuryGroupSummary;
  readonly ledger: readonly TreasuryLedgerEntry[];
  readonly source: "coingecko" | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export type RwaCategory = "equities" | "treasuries" | "commodities" | "other";

export interface RwaDeskMarket {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly category: RwaCategory;
  readonly assetClass: string | null;
  readonly issuer: string | null;
  readonly chain: string | null;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly change24hPct: number | null;
  readonly yieldPct: number | null;
  readonly lastUpdated: UnixMs | null;
  readonly tradableOnSolana: boolean;
  readonly solanaSymbol: string | null;
  readonly solanaMint: string | null;
  readonly tradeHref: string | null;
}

export interface RwaDeskSummary {
  readonly totalMarkets: number;
  readonly solanaTradableCount: number;
  readonly totalMarketCapUsd: number | null;
  readonly totalVolume24hUsd: number | null;
}

export interface RwasRouteResponse {
  readonly markets: readonly RwaDeskMarket[];
  readonly summary: RwaDeskSummary;
  readonly source: "coingecko" | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export interface InstitutionalPerpMarketInput {
  readonly symbol: string;
  readonly venue: string;
  readonly markPriceUsd: string;
  readonly indexPriceUsd: string;
  readonly fundingRateHourlyBps: number | null;
  readonly openInterestUsd: string | null;
  readonly maxLeverage: number;
  readonly observedAt: UnixMs;
}

export interface PerpsUnderlyingComparison {
  readonly symbol: string;
  readonly name: string;
  readonly coinId: string | null;
  readonly globalIndexPriceUsd: number | null;
  readonly globalOpenInterestUsd: number | null;
  readonly globalVolume24hUsd: number | null;
  readonly globalAvgFundingRatePct: number | null;
  readonly globalFundingRate24hBps: number | null;
  readonly globalBasisPct: number | null;
  readonly globalContractsCount: number | null;
  readonly pennysiaVenueCount: number;
  readonly pennysiaVenues: readonly string[];
  readonly pennysiaTotalOpenInterestUsd: number | null;
  readonly pennysiaAvgFundingRateHourlyBps: number | null;
  readonly pennysiaAvgFundingRate24hBps: number | null;
  readonly pennysiaOiSharePct: number | null;
  readonly fundingEdge24hBps: number | null;
  readonly maxLeverage: number | null;
}

export interface PerpsUnderlyingsRouteResponse {
  readonly underlyings: readonly PerpsUnderlyingComparison[];
  readonly benchmarks: readonly PerpsUnderlyingComparison[];
  readonly pennysiaVenueCount: number;
  readonly source: "coingecko" | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
  readonly tierRequired: "analyst" | null;
}

export type InstitutionalPerpMarketsLoader = (
  signal?: AbortSignal,
) => Promise<readonly InstitutionalPerpMarketInput[]>;

export interface InstitutionalRoutesDeps {
  readonly coingecko: Partial<
    Pick<CoinGeckoExtras, "publicTreasuries" | "rwaMarkets" | "derivativesUnderlyings">
  >;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
  readonly listPerpMarkets?: InstitutionalPerpMarketsLoader;
}
