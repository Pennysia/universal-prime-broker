/**
 * Shared types for Solana perpetual futures market comparison, orderbooks, account reads,
 * and order guardrails.
 */
import type { UnixMs } from "@upb/core/model/amount";

export const SOLANA_NATIVE_PERPS_VENUES = [
  "pacifica",
  "phoenix",
  "jupiter_perps",
  "gmtrade",
  "bulk",
  "bullet",
  "imperial",
  "velocity",
] as const;
export const OMNICHAIN_PERPS_VENUES = [
  "hyperliquid",
  "orderly",
  "lighter",
  "aster",
  "backpack",
] as const;
export const ALL_PERPS_VENUES = [...SOLANA_NATIVE_PERPS_VENUES, ...OMNICHAIN_PERPS_VENUES] as const;

export type PerpsVenueId = (typeof ALL_PERPS_VENUES)[number];

export const L2_PERPS_VENUES = [
  "pacifica",
  "phoenix",
  "bulk",
  "bullet",
  "imperial",
  "velocity",
  "hyperliquid",
  "aster",
  "backpack",
] as const;
export type L2PerpsVenueId = (typeof L2_PERPS_VENUES)[number];

export type PerpsSide = "long" | "short";
export type PerpsExecutableAction = "open" | "close" | "deposit" | "withdraw";

/** Canonical non-custodial execution actions supported per venue today. */
export const PERPS_VENUE_ACTIONS: Readonly<Record<PerpsVenueId, readonly PerpsExecutableAction[]>> =
  Object.freeze({
    pacifica: Object.freeze(["open", "close", "deposit", "withdraw"] as const),
    jupiter_perps: Object.freeze(["open", "close"] as const),
    phoenix: Object.freeze(["withdraw"] as const),
    gmtrade: Object.freeze(["open", "close"] as const),
    bulk: Object.freeze(["open", "close", "deposit", "withdraw"] as const),
    bullet: Object.freeze([] as const),
    imperial: Object.freeze([] as const),
    velocity: Object.freeze([] as const),
    hyperliquid: Object.freeze([] as const),
    orderly: Object.freeze([] as const),
    lighter: Object.freeze([] as const),
    aster: Object.freeze([] as const),
    backpack: Object.freeze([] as const),
  });

export interface PerpsSourceRef {
  readonly venue: PerpsVenueId;
  readonly endpoint: string;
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
  readonly observedAt: UnixMs;
}

export interface PerpsCexEdge {
  readonly exchangeLabel: string;
  readonly cexMarket: string;
  readonly cexSymbol: string;
  readonly cexPriceUsd: number | null;
  readonly cexFundingRate24hBps: number | null;
  readonly onchainFundingRate24hBps: number | null;
  /** CEX 24h funding minus onchain 24h funding in bps (positive = onchain cheaper for longs). */
  readonly fundingEdge24hBps: number | null;
  /** Onchain mark vs CEX reference price in bps via exact bigint math (positive = onchain premium). */
  readonly basisSpreadBps: number | null;
  readonly cexBasisPct: number | null;
  readonly cexSpreadPct: number | null;
  readonly cexOpenInterestUsd: number | null;
  readonly cexVolume24hUsd: number | null;
  readonly observedAt: UnixMs;
}

export interface PerpsMarket {
  readonly symbol: string;
  readonly venue: PerpsVenueId;
  /** Canonical decimal string USD mark price. */
  readonly markPriceUsd: string;
  /** Canonical decimal string USD index/oracle price. */
  readonly indexPriceUsd: string;
  /** Hourly funding (or borrow) rate in basis points; null when unavailable. */
  readonly fundingRateHourlyBps: number | null;
  /** Open interest in USD (decimal string); null when unavailable. */
  readonly openInterestUsd: string | null;
  readonly maxLeverage: number;
  /** Minimum leverage supported by this venue/market (defaults to 1x when omitted). */
  readonly minLeverage?: number;
  /** Leverage increment enforced by this venue (e.g. 1 for integer-only venues, 0.01 for continuous). */
  readonly leverageStep?: number;
  /** Minimum order notional in USD (decimal string). */
  readonly minNotionalUsd: string;
  /** Minimum base-size lot increment (decimal string, e.g. "0.01" for SOL on Pacifica). */
  readonly lotSize?: string | null;
  /** Optional on-chain market token mint (e.g. GMTrade `pool_id` SPL mint for PDA derivation). */
  readonly marketTokenMint?: string;
  /** Taker fee in basis points; null fails closed in order previews. */
  readonly takerFeeBps: number | null;
  /** Maintenance margin ratio in basis points of notional (e.g. 50 = 0.5%, 200 = 2%). */
  readonly maintenanceMarginBps: number;
  readonly observedAt: UnixMs;
  readonly source: PerpsSourceRef;
  /** Non-custodial actions currently executable on this venue. */
  readonly executableActions?: readonly PerpsExecutableAction[];
  /** Canonical CEX funding & basis comparison (null when unmatched or stale). */
  readonly cexEdge?: PerpsCexEdge | null;
}

export interface PerpsOrderInput {
  readonly symbol: string;
  readonly side: PerpsSide;
  /** Margin collateral in USD (decimal string). */
  readonly collateralUsd: string;
  /** Requested leverage multiplier (e.g., 2, 5, 10). */
  readonly leverage: number;
  /** Optional venue filter; omitted previews across all allowed venues. */
  readonly venue?: PerpsVenueId;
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
  readonly estimatedFeeUsd: string;
  readonly priceImpactBps: number;
  readonly fundingRateHourlyBps: number | null;
  readonly fundingHourlyBps: number | null;
  /** Estimated 24h carry cost in USD (positive = trader pays, negative = trader earns). */
  readonly carry24hUsd: string | null;
  /** Combined execution + fee + 24h carry cost in bps for cross-venue comparison. */
  readonly allInCostBps: number;
  /** Basis points saved vs the next-best venue when >= 2 venues quote the same market. */
  readonly savingsBpsVsNext: number | null;
  readonly observedAt: UnixMs;
  readonly source: PerpsSourceRef;
  /** Non-custodial actions currently executable on this venue. */
  readonly executableActions?: readonly PerpsExecutableAction[];
  /** Canonical CEX funding & basis comparison (null when unmatched or stale). */
  readonly cexEdge?: PerpsCexEdge | null;
}

export interface PerpsGuardrailsSummary {
  readonly perpsEnabled: boolean;
  readonly allowedVenues: readonly PerpsVenueId[];
  /** Optional platform-wide ceiling; null means each venue's own market limit governs. */
  readonly maxLeverage: number | null;
  readonly minLeverage: number;
  readonly maxNotionalUsd: number;
  readonly maxMarketAgeMs: number;
}

export interface PerpsGuardrailConfig {
  readonly perpsEnabled: boolean;
  /** Emergency global order kill-switch (`OPS_ORDERS_PAUSED`); blocks all build & submit actions. */
  readonly ordersPaused?: boolean;
  readonly allowedVenues: readonly PerpsVenueId[];
  readonly allowedSymbols?: readonly string[];
  /** Optional platform-wide ceiling; null lets each venue enforce its own leverage range. */
  readonly maxLeverage: number | null;
  readonly minLeverage?: number;
  /** Maximum order notional in USD (positive integer or decimal string / number). */
  readonly maxNotionalUsd: number;
  /** Maximum acceptable age of a market snapshot in ms (default 60_000). */
  readonly maxMarketAgeMs?: number;
}

export type PerpsRefusalCode =
  | "perps_disabled"
  | "venue_not_allowed"
  | "symbol_not_allowed"
  | "invalid_side"
  | "invalid_collateral"
  | "invalid_size"
  | "invalid_leverage"
  | "leverage_exceeds_config"
  | "leverage_exceeds_market"
  | "notional_exceeds_max"
  | "notional_below_min"
  | "stale_market"
  | "invalid_market_price"
  | "fee_unknown";

export type PerpsValidationResult =
  | { readonly ok: true; readonly preview: PerpsOrderPreview }
  | { readonly ok: false; readonly code: PerpsRefusalCode; readonly reason: string };

export type PerpsVenueErrorReason = "unreachable" | "rate_limited" | "bad_response";

export type PerpsVenueResult =
  | { readonly ok: true; readonly venue: PerpsVenueId; readonly markets: readonly PerpsMarket[] }
  | { readonly ok: false; readonly venue: PerpsVenueId; readonly reason: PerpsVenueErrorReason };

export interface PerpsAccountPosition {
  readonly venue: PerpsVenueId;
  readonly symbol: string;
  readonly side: PerpsSide;
  readonly sizeBase: string;
  readonly entryPriceUsd: string;
  readonly markPriceUsd: string | null;
  readonly collateralUsd: string | null;
  readonly unrealizedPnlUsd: string | null;
  readonly fundingUsd: string | null;
  readonly liquidationPriceUsd: string | null;
  readonly isolated: boolean;
}

export type PerpsVenueAccountStatus =
  | {
      readonly venue: PerpsVenueId;
      readonly ok: true;
      readonly initialized: boolean;
      readonly collateralUsd: string;
      readonly unrealizedPnlUsd: string;
      readonly positionCount: number;
    }
  | {
      readonly venue: PerpsVenueId;
      readonly ok: false;
      readonly reason: PerpsVenueErrorReason;
    };

export interface PerpsAccountResponse {
  readonly wallet: string;
  readonly totalCollateralUsd: string;
  readonly totalUnrealizedPnlUsd: string;
  readonly positions: readonly PerpsAccountPosition[];
  readonly venues: readonly PerpsVenueAccountStatus[];
  readonly observedAt: UnixMs;
}
