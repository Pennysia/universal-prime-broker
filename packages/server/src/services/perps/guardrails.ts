/**
 * Pure Solana Perps order guardrails and exact bigint margin/liquidation math.
 * Fails closed on disabled perps, disallowed venues/symbols, stale snapshots, missing fees,
 * excessive leverage, out-of-bounds notional, or non-positive collateral.
 */
import {
  parseDecimal,
  plainDecimalFromNumber,
  priceE18FromDecimal,
  toDecimalString,
} from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { MAX_AGE_MS } from "@upb/core/model/observed";
import { MAX_FUTURE_SKEW_MS } from "@upb/core/observed";
import type {
  PerpsGuardrailConfig,
  PerpsMarket,
  PerpsOrderInput,
  PerpsRefusalCode,
  PerpsValidationResult,
} from "./types";

const USD_SCALE = 6;
const BPS_DENOM = 10_000n;
const CENTI_BPS_DENOM = 1_000_000n;
const MAX_IMPACT_BPS = 500n;

function refuse(code: PerpsRefusalCode, reason: string): PerpsValidationResult {
  return { ok: false, code, reason };
}

function toUsdE6(raw: string | number): bigint | null {
  const text = typeof raw === "string" ? raw.trim() : plainDecimalFromNumber(raw);
  if (text === null) return null;
  const parsed = parseDecimal(text, USD_SCALE, "refuse");
  return parsed.ok ? parsed.value : null;
}

/** Converts a leverage float to exact ×100 integer (at most 2 decimal places). */
function toLeverageX100(leverage: number): bigint | null {
  if (!Number.isFinite(leverage) || leverage <= 0 || leverage > 1_000) return null;
  const text = plainDecimalFromNumber(leverage);
  if (text === null) return null;
  const parsed = parseDecimal(text, 2, "refuse");
  return parsed.ok && parsed.value > 0n ? parsed.value : null;
}

/** Conservative linear price impact estimate in basis points from order size vs open interest. */
function estimateImpactBps(sizeE6: bigint, openInterestUsd: string | null): bigint {
  if (openInterestUsd === null) return 0n;
  const oi = parseDecimal(openInterestUsd, USD_SCALE, "truncate");
  if (!oi.ok || oi.value <= 0n) return 0n;
  // 5% of open interest => 25 bps impact; capped at 500 bps.
  const raw = (sizeE6 * BPS_DENOM) / (oi.value * 20n);
  return raw > MAX_IMPACT_BPS ? MAX_IMPACT_BPS : raw;
}

/**
 * Validates a perpetual order request against operator guardrails and a live market snapshot,
 * returning an exact bigint-derived `PerpsOrderPreview` or a typed refusal.
 */
export function validatePerpsOrder(
  input: PerpsOrderInput,
  market: PerpsMarket,
  config: PerpsGuardrailConfig,
  now: UnixMs,
): PerpsValidationResult {
  if (config.perpsEnabled !== true) {
    return refuse("perps_disabled", "Perpetuals trading is disabled");
  }
  if (!config.allowedVenues.includes(market.venue)) {
    return refuse("venue_not_allowed", `Venue '${market.venue}' is not enabled`);
  }
  if (config.allowedSymbols !== undefined && !config.allowedSymbols.includes(market.symbol)) {
    return refuse("symbol_not_allowed", `Market '${market.symbol}' is not allowed`);
  }
  if (input.side !== "long" && input.side !== "short") {
    return refuse("invalid_side", "Order side must be 'long' or 'short'");
  }

  const maxAgeMs = config.maxMarketAgeMs ?? MAX_AGE_MS.shopGate;
  const age = now - market.observedAt;
  if (age > maxAgeMs || age < -MAX_FUTURE_SKEW_MS) {
    return refuse("stale_market", "Market snapshot is stale or has invalid timestamp");
  }

  const collateralE6 = toUsdE6(input.collateralUsd);
  if (collateralE6 === null || collateralE6 <= 0n) {
    return refuse("invalid_collateral", "Collateral must be a positive USD amount");
  }

  const minLeverage = config.minLeverage ?? 1;
  const leverageX100 = toLeverageX100(input.leverage);
  if (leverageX100 === null || input.leverage < minLeverage) {
    return refuse(
      "invalid_leverage",
      `Leverage must be at least ${minLeverage}x with <= 2 decimals`,
    );
  }
  if (!Number.isFinite(config.maxLeverage) || input.leverage > config.maxLeverage) {
    return refuse(
      "leverage_exceeds_config",
      `Requested leverage ${input.leverage}x exceeds configured ${config.maxLeverage}x cap`,
    );
  }
  if (input.leverage > market.maxLeverage) {
    return refuse(
      "leverage_exceeds_market",
      `Requested leverage ${input.leverage}x exceeds venue max ${market.maxLeverage}x`,
    );
  }

  const sizeE6 = (collateralE6 * leverageX100) / 100n;
  if (sizeE6 <= 0n) {
    return refuse("invalid_size", "Computed notional size must be positive");
  }

  const maxNotionalE6 = toUsdE6(config.maxNotionalUsd);
  if (maxNotionalE6 === null || maxNotionalE6 <= 0n || sizeE6 > maxNotionalE6) {
    return refuse(
      "notional_exceeds_max",
      `Order notional $${toDecimalString(sizeE6, USD_SCALE)} exceeds $${config.maxNotionalUsd} cap`,
    );
  }

  const minNotionalParsed = parseDecimal(market.minNotionalUsd, USD_SCALE, "truncate");
  if (!minNotionalParsed.ok || sizeE6 < minNotionalParsed.value) {
    return refuse(
      "notional_below_min",
      `Order notional $${toDecimalString(sizeE6, USD_SCALE)} is below venue minimum $${market.minNotionalUsd}`,
    );
  }

  const markParsed = priceE18FromDecimal(market.markPriceUsd);
  if (!markParsed.ok) {
    return refuse("invalid_market_price", "Market mark price is missing or invalid");
  }
  if (
    market.takerFeeBps === null ||
    !Number.isFinite(market.takerFeeBps) ||
    market.takerFeeBps < 0
  ) {
    return refuse("fee_unknown", "Venue taker fee is unavailable");
  }
  if (
    !Number.isFinite(market.maintenanceMarginBps) ||
    market.maintenanceMarginBps < 0 ||
    market.maintenanceMarginBps >= 10_000
  ) {
    return refuse("invalid_market_price", "Market maintenance margin ratio is invalid");
  }

  const feeCentiBps = BigInt(Math.round(market.takerFeeBps * 100));
  // Round opening fee up to the nearest micro-USD (conservative).
  const estFeeE6 = (sizeE6 * feeCentiBps + (CENTI_BPS_DENOM - 1n)) / CENTI_BPS_DENOM;
  const netCollateralE6 = collateralE6 - estFeeE6;
  if (netCollateralE6 <= 0n) {
    return refuse("invalid_collateral", "Collateral does not cover estimated opening fee");
  }

  const maintBps = BigInt(Math.round(market.maintenanceMarginBps));
  const maintMarginE6 = (sizeE6 * maintBps) / BPS_DENOM;
  const bufferE6 = netCollateralE6 - maintMarginE6;
  if (bufferE6 <= 0n) {
    return refuse(
      "leverage_exceeds_market",
      "Margin after fees is below venue maintenance requirement",
    );
  }

  const impactBps = estimateImpactBps(sizeE6, market.openInterestUsd);
  const entryPriceE18 =
    input.side === "long"
      ? (markParsed.value * (BPS_DENOM + impactBps)) / BPS_DENOM
      : (markParsed.value * (BPS_DENOM - impactBps)) / BPS_DENOM;

  const liqPriceE18 =
    input.side === "long"
      ? bufferE6 >= sizeE6
        ? 0n
        : (entryPriceE18 * (sizeE6 - bufferE6)) / sizeE6
      : (entryPriceE18 * (sizeE6 + bufferE6)) / sizeE6;

  return {
    ok: true,
    preview: {
      venue: market.venue,
      symbol: market.symbol,
      side: input.side,
      sizeUsd: toDecimalString(sizeE6, USD_SCALE),
      collateralUsd: toDecimalString(collateralE6, USD_SCALE),
      leverage: input.leverage,
      entryPriceUsd: toDecimalString(entryPriceE18, 18),
      estLiquidationPriceUsd: toDecimalString(liqPriceE18, 18),
      estFeeUsd: toDecimalString(estFeeE6, USD_SCALE),
      priceImpactBps: Number(impactBps),
      fundingRateHourlyBps: market.fundingRateHourlyBps,
      observedAt: market.observedAt,
      source: market.source,
    },
  };
}
