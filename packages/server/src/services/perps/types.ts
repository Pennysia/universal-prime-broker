/**
 * Shared types for Solana perpetual futures market comparison and order guardrails.
 */
import type { UnixMs } from "@upb/core/model/amount";

export type PerpsVenueId = "pacifica" | "phoenix" | "jupiter_perps";

export type PerpsSide = "long" | "short";

export interface PerpsSourceRef {
  readonly venue: PerpsVenueId;
  readonly endpoint: string;
}

export interface PerpsMarket {
  readonly symbol: string;
  readonly venue: PerpsVenueId;
  /** Canonical decimal string USD mark price. */
  readonly markPriceUsd: string;
  /** Canonical decimal string USD index/oracle price. */
  readonly indexPriceUsd: string;
  /** Hourly funding rate in basis points; null when unavailable. */
  readonly fundingRateHourlyBps: number | null;
  /** Open interest in USD (decimal string); null when unavailable. */
  readonly openInterestUsd: string | null;
  readonly maxLeverage: number;
  /** Minimum order notional in USD (decimal string). */
  readonly minNotionalUsd: string;
  /** Taker fee in basis points; null fails closed in order previews. */
  readonly takerFeeBps: number | null;
  /** Maintenance margin ratio in basis points (e.g. 50 = 0.5%, 500 = 5%). */
  readonly maintenanceMarginBps: number;
  readonly observedAt: UnixMs;
  readonly source: PerpsSourceRef;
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
  readonly priceImpactBps: number;
  readonly fundingRateHourlyBps: number | null;
  readonly observedAt: UnixMs;
  readonly source: PerpsSourceRef;
}

export interface PerpsGuardrailConfig {
  readonly perpsEnabled: boolean;
  readonly allowedVenues: readonly PerpsVenueId[];
  readonly allowedSymbols?: readonly string[];
  readonly maxLeverage: number;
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
