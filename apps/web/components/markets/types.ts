/**
 * Wire types for Solana perpetual futures market comparison, live L2 orderbooks,
 * order previews, and launchpad new-token safety-gate responses.
 */

export type PerpsVenueId =
  | "pacifica"
  | "phoenix"
  | "jupiter_perps"
  | "gmtrade"
  | "bulk"
  | "bullet"
  | "imperial"
  | "velocity"
  | "hyperliquid"
  | "orderly"
  | "lighter"
  | "aster"
  | "backpack";
export type L2PerpsVenueId =
  | "pacifica"
  | "phoenix"
  | "bulk"
  | "bullet"
  | "imperial"
  | "velocity"
  | "hyperliquid"
  | "aster"
  | "backpack";
export type PerpsSide = "long" | "short";

export interface PerpsSourceRef {
  readonly venue: PerpsVenueId;
  readonly endpoint: string;
}

export interface DerivativesExchangeRow {
  readonly id: string;
  readonly name: string;
  readonly openInterestBtc: number | null;
  readonly tradeVolume24hBtc: number | null;
  readonly perpetualsCount: number | null;
  readonly futuresCount: number | null;
  readonly yearEstablished: number | null;
  readonly image: string | null;
}

export interface DerivativesTickerRow {
  readonly market: string;
  readonly symbol: string;
  readonly indexId: string | null;
  readonly priceUsd: number | null;
  readonly priceChange24hPct: number | null;
  readonly fundingRatePct: number | null;
  readonly openInterestUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly basisPct: number | null;
  readonly spreadPct: number | null;
}

export interface DerivativesMacroWire {
  readonly exchanges: readonly DerivativesExchangeRow[];
  readonly tickers: readonly DerivativesTickerRow[];
  readonly observedAt: number;
}

export interface PerpsCexBenchmark {
  readonly exchangeLabel: string;
  readonly market: string;
  readonly symbol: string;
  readonly canonicalSymbol: string;
  readonly indexId: string | null;
  readonly priceUsd: number | null;
  readonly fundingRatePct: number | null;
  readonly fundingRate24hBps: number | null;
  readonly basisPct: number | null;
  readonly spreadPct: number | null;
  readonly openInterestUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly observedAt: number;
}

export interface PerpsCexEdge {
  readonly exchangeLabel: string;
  readonly cexMarket: string;
  readonly cexSymbol: string;
  readonly cexPriceUsd: number | null;
  readonly cexFundingRate24hBps: number | null;
  readonly onchainFundingRate24hBps: number | null;
  readonly fundingEdge24hBps: number | null;
  readonly basisSpreadBps: number | null;
  readonly cexBasisPct: number | null;
  readonly cexSpreadPct: number | null;
  readonly cexOpenInterestUsd: number | null;
  readonly cexVolume24hUsd: number | null;
  readonly observedAt: number;
}

export interface PerpsMarket {
  readonly symbol: string;
  readonly venue: PerpsVenueId;
  readonly markPriceUsd: string;
  readonly indexPriceUsd: string;
  readonly fundingRateHourlyBps: number | null;
  readonly openInterestUsd: string | null;
  readonly maxLeverage: number;
  readonly minLeverage?: number;
  readonly leverageStep?: number;
  readonly minNotionalUsd: string;
  readonly takerFeeBps: number | null;
  readonly maintenanceMarginBps: number;
  readonly observedAt: number;
  readonly source: PerpsSourceRef;
  readonly cexEdge?: PerpsCexEdge | null;
}

export type PerpsVenueStatus =
  | { readonly venue: PerpsVenueId; readonly ok: true; readonly count: number }
  | { readonly venue: PerpsVenueId; readonly ok: false; readonly reason: string };

export interface PerpsMarketsResponse {
  readonly marketsBySymbol: Readonly<Record<string, readonly PerpsMarket[]>>;
  readonly venues: readonly PerpsVenueStatus[];
  readonly cexBenchmarks?: Readonly<Record<string, PerpsCexBenchmark>>;
  readonly cexObservedAt?: number;
  readonly observedAt: number;
}

export interface PerpsOrderPreview {
  readonly venue: PerpsVenueId;
  readonly symbol: string;
  readonly side: PerpsSide;
  readonly sizeUsd: string;
  readonly collateralUsd: string;
  readonly leverage: number;
  readonly entryPriceUsd: string;
  readonly estLiquidationPriceUsd: string;
  readonly estFeeUsd: string;
  readonly estimatedFeeUsd?: string;
  readonly priceImpactBps: number;
  readonly fundingRateHourlyBps: number | null;
  readonly fundingHourlyBps?: number | null;
  readonly carry24hUsd?: string | null;
  readonly allInCostBps?: number;
  readonly savingsBpsVsNext?: number | null;
  readonly observedAt: number;
  readonly source: PerpsSourceRef;
  readonly cexEdge?: PerpsCexEdge | null;
}

export interface PerpsGuardrailsSummary {
  readonly perpsEnabled: boolean;
  readonly allowedVenues: readonly PerpsVenueId[];
  readonly maxLeverage: number | null;
  readonly minLeverage: number;
  readonly maxNotionalUsd: number;
  readonly maxMarketAgeMs: number;
}

export interface PerpsVenueRefusal {
  readonly venue: PerpsVenueId;
  readonly code: string;
  readonly reason: string;
}

export interface PerpsPreviewResponse {
  readonly previews: readonly PerpsOrderPreview[];
  readonly refusals: readonly PerpsVenueRefusal[];
  readonly guardrails?: PerpsGuardrailsSummary;
  readonly observedAt: number;
}

export interface PerpsBookLevel {
  readonly price: number;
  readonly size: number;
  readonly total: number;
  readonly venue?: L2PerpsVenueId;
}

export interface PerpsBookVenueStat {
  readonly venue: L2PerpsVenueId;
  readonly healthy: boolean;
  readonly latencyMs: number | null;
  readonly stale: boolean;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
}

export interface PerpsOrderbookResponse {
  readonly symbol: string;
  readonly mode: "l2";
  readonly venue: string | null;
  readonly venues?: readonly L2PerpsVenueId[];
  readonly bids: readonly PerpsBookLevel[];
  readonly asks: readonly PerpsBookLevel[];
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
  readonly crossed?: boolean;
  readonly arbEdgeBps?: number | null;
  readonly venueStats?: readonly PerpsBookVenueStat[];
  readonly observedAt: number | null;
  readonly source: string | null;
  readonly reason: string | null;
}

export interface PerpsPreviewError {
  readonly kind: "disabled" | "guardrail" | "unavailable" | "invalid";
  readonly code: string;
  readonly title: string;
  readonly message: string;
}

export type GateFlag =
  | "mint_authority_active"
  | "mint_authority_unknown"
  | "freeze_authority_active"
  | "freeze_authority_unknown"
  | "token2022_transfer_hook"
  | "token2022_permanent_delegate"
  | "token2022_pausable"
  | "token2022_high_transfer_fee"
  | "token2022_extensions_unknown"
  | "low_liquidity"
  | "liquidity_unknown"
  | "high_holder_concentration"
  | "holder_concentration_unknown"
  | "advisory_blocked"
  | "advisory_caution";

export type TokenGateGrade = "pass" | "caution" | "reject";
export type AdvisoryStatus = "none" | "caution" | "compromised" | "blocked";
export type NewTokensFilter = "all" | "passed";
export type GateCheckStatus = "pass" | "caution" | "reject";

export interface Token2022ExtensionInfo {
  readonly transferHook: boolean;
  readonly permanentDelegate: boolean;
  readonly pausable: boolean;
  readonly transferFeeBps: number | null;
}

export interface TokenGateEvaluation {
  readonly passed: boolean;
  readonly grade: TokenGateGrade;
  readonly flags: readonly GateFlag[];
  readonly reasons: readonly string[];
}

export interface LaunchpadToken {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly poolAddress: string;
  readonly dex: string | null;
  readonly program: "spl-token" | "token-2022" | "unknown";
  readonly priceUsd: string | null;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly fdvUsd: number | null;
  readonly holders?: number | null;
  readonly top10HoldersPct: number | null;
  readonly mintAuthority: string | null | undefined;
  readonly freezeAuthority: string | null | undefined;
  readonly extensions: Token2022ExtensionInfo | null | undefined;
  readonly advisoryStatus: AdvisoryStatus | null;
  readonly createdAt: number | null;
  readonly observedAt: number;
  readonly fetchedAt: number;
  readonly source: { readonly id: string; readonly endpoint: string };
  readonly gates: TokenGateEvaluation;
}

export interface NewTokensResponse {
  readonly tokens: readonly LaunchpadToken[];
  readonly total: number;
  readonly filter: NewTokensFilter;
  readonly observedAt: number;
  readonly source: { readonly id: string; readonly endpoint: string };
}

export interface ApiErrorEnvelope {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly detail?: Readonly<Record<string, string | number | boolean | null>>;
  };
}

export interface SafetyGateCheckItem {
  readonly id: string;
  readonly label: string;
  readonly status: GateCheckStatus;
  readonly detail: string;
}
