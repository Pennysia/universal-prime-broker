/**
 * Pure Solana Perps order guardrails, exact bigint margin/liquidation/carry math,
 * and cross-venue ranking with `savingsBpsVsNext`.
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
import {
  PERPS_VENUE_ACTIONS,
  type PerpsGuardrailConfig,
  type PerpsGuardrailsSummary,
  type PerpsMarket,
  type PerpsOrderInput,
  type PerpsOrderPreview,
  type PerpsRefusalCode,
  type PerpsValidationResult,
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
  const raw = (sizeE6 * BPS_DENOM) / (oi.value * 20n);
  return raw > MAX_IMPACT_BPS ? MAX_IMPACT_BPS : raw;
}

function signedUsdFromE6(val: bigint): string {
  if (val < 0n) return `-${toDecimalString(-val, USD_SCALE)}`;
  return toDecimalString(val, USD_SCALE);
}

/** Returns explicit active operator guardrails for transparent preview responses. */
export function summarizeGuardrails(config: PerpsGuardrailConfig): PerpsGuardrailsSummary {
  return {
    perpsEnabled: config.perpsEnabled,
    allowedVenues: config.allowedVenues,
    maxLeverage: config.maxLeverage,
    minLeverage: config.minLeverage ?? 1,
    maxNotionalUsd: config.maxNotionalUsd,
    maxMarketAgeMs: config.maxMarketAgeMs ?? MAX_AGE_MS.shopGate,
  };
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

  const configMin = config.minLeverage ?? 1;
  const venueMin = market.minLeverage ?? 1;
  const leverageX100 = toLeverageX100(input.leverage);
  if (leverageX100 === null || input.leverage < configMin) {
    return refuse("invalid_leverage", `Leverage must be >= ${configMin}x (<= 2 decimals)`);
  }
  if (input.leverage < venueMin) {
    return refuse("invalid_leverage", `${input.leverage}x is below venue min ${venueMin}x`);
  }
  if (market.leverageStep !== undefined && market.leverageStep > 0) {
    const stepX100 = toLeverageX100(market.leverageStep);
    const d = market.leverageStep === 1 ? "whole-number steps" : `${market.leverageStep}x steps`;
    if (stepX100 !== null && leverageX100 % stepX100 !== 0n) {
      return refuse("invalid_leverage", `${market.venue} requires ${d} (got ${input.leverage}x)`);
    }
  }
  const cap = config.maxLeverage;
  if (cap !== null && (!Number.isFinite(cap) || input.leverage > cap)) {
    return refuse("leverage_exceeds_config", `${input.leverage}x exceeds ${cap}x cap`);
  }
  if (input.leverage > market.maxLeverage) {
    return refuse(
      "leverage_exceeds_market",
      `${input.leverage}x exceeds max ${market.maxLeverage}x`,
    );
  }
  const sizeE6 = (collateralE6 * leverageX100) / 100n;
  if (sizeE6 <= 0n) return refuse("invalid_size", "Computed notional size must be positive");
  const maxNotionalE6 = toUsdE6(config.maxNotionalUsd);
  if (maxNotionalE6 === null || maxNotionalE6 <= 0n || sizeE6 > maxNotionalE6) {
    return refuse("notional_exceeds_max", `Notional exceeds $${config.maxNotionalUsd} cap`);
  }
  const minNotionalParsed = parseDecimal(market.minNotionalUsd, USD_SCALE, "truncate");
  if (!minNotionalParsed.ok || sizeE6 < minNotionalParsed.value) {
    return refuse("notional_below_min", `Notional below venue min $${market.minNotionalUsd}`);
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

  // 24h carry cost: pool venues (jupiter_perps) charge borrow on both sides; CLOBs settle funding.
  let carry24hUsd: string | null = null;
  let carry24hBps = 0;
  if (market.fundingRateHourlyBps !== null && Number.isFinite(market.fundingRateHourlyBps)) {
    const directionalHourlyBps =
      market.venue === "jupiter_perps" || input.side === "long"
        ? market.fundingRateHourlyBps
        : -market.fundingRateHourlyBps;
    carry24hBps = directionalHourlyBps * 24;
    const carryCentiBps = BigInt(Math.round(carry24hBps * 100));
    const carryE6 = (sizeE6 * carryCentiBps) / CENTI_BPS_DENOM;
    carry24hUsd = signedUsdFromE6(carryE6);
  }

  const feeStr = toDecimalString(estFeeE6, USD_SCALE);
  const allInCostBps =
    Math.round((market.takerFeeBps + Number(impactBps) + carry24hBps) * 100) / 100;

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
      estFeeUsd: feeStr,
      estimatedFeeUsd: feeStr,
      priceImpactBps: Number(impactBps),
      fundingRateHourlyBps: market.fundingRateHourlyBps,
      fundingHourlyBps: market.fundingRateHourlyBps,
      carry24hUsd,
      allInCostBps,
      savingsBpsVsNext: null,
      observedAt: market.observedAt,
      source: market.source,
      executableActions: PERPS_VENUE_ACTIONS[market.venue],
    },
  };
}

/**
 * Ranks previews best-first by all-in execution cost (entry price + fee + 24h carry) and
 * annotates the #1 offer with `savingsBpsVsNext` when >= 2 venues quote the same market.
 */
export function rankAndAnnotatePreviews(
  previews: readonly PerpsOrderPreview[],
): PerpsOrderPreview[] {
  if (previews.length <= 1) return [...previews];

  const entries = previews.map((p) => {
    const parsed = parseDecimal(p.entryPriceUsd, 18, "truncate");
    return { preview: p, priceE18: parsed.ok ? parsed.value : 0n };
  });
  const side = previews[0]?.side ?? "long";
  const bestPrice = entries.reduce((best, cur) => {
    if (best === 0n) return cur.priceE18;
    if (cur.priceE18 === 0n) return best;
    const better = side === "long" ? cur.priceE18 < best : cur.priceE18 > best;
    return better ? cur.priceE18 : best;
  }, 0n);

  const scored = entries.map(({ preview, priceE18 }) => {
    const priceDiffBps =
      bestPrice > 0n && priceE18 > 0n
        ? side === "long"
          ? Number(((priceE18 - bestPrice) * 1_000_000n) / bestPrice) / 100
          : Number(((bestPrice - priceE18) * 1_000_000n) / bestPrice) / 100
        : 0;
    return { preview, totalBps: priceDiffBps + preview.allInCostBps };
  });

  scored.sort((a, b) => a.totalBps - b.totalBps);
  const best = scored[0];
  const next = scored[1];
  const savings =
    best !== undefined && next !== undefined
      ? Math.max(0, Math.round((next.totalBps - best.totalBps) * 100) / 100)
      : null;

  return scored.map((entry, idx) =>
    idx === 0
      ? { ...entry.preview, savingsBpsVsNext: savings }
      : { ...entry.preview, savingsBpsVsNext: null },
  );
}
