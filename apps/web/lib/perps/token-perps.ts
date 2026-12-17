"use client";

import { useEffect, useMemo, useState } from "react";
import {
  fetchPerpsMarketsCached,
  formatLeverage,
  type PerpsMarketItem,
  type PerpsMarketsPayload,
  type PerpsVenueId,
  perpSymbolFor,
  venueDisplayName,
} from "../../components/token/provider-groups";
import type { EnrichedToken } from "../market/catalog";

export interface TokenPerpsVenueItem {
  readonly venue: PerpsVenueId;
  readonly venueName: string;
  readonly symbol: string;
  readonly maxLeverage: number;
  readonly openInterestUsd: number | null;
  readonly fundingRateHourlyBps: number | null;
  /** True for 1-sided pool borrow venues (e.g. Jupiter Perps) vs 2-sided peer-to-peer funding. */
  readonly isBorrowFee?: boolean;
}

const BORROW_FEE_VENUES: ReadonlySet<PerpsVenueId> = new Set(["jupiter_perps"]);

export type FundingAggregationMethod = "oi-weighted" | "venue-average" | "single-venue";

export interface TokenPerpsSummary {
  readonly perpSymbol: string;
  readonly maxLeverage: number;
  readonly totalOpenInterestUsd: number | null;
  /** OI-weighted hourly funding in bps (falls back to simple mean if venues omit OI). */
  readonly fundingRateHourlyBps: number | null;
  readonly fundingMethod: FundingAggregationMethod | null;
  readonly venues: readonly TokenPerpsVenueItem[];
}

const EXTRA_SYMBOL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  BONK: ["KBONK", "BONK", "1000BONK"],
  KBONK: ["KBONK", "BONK", "1000BONK"],
  PEPE: ["KPEPE", "PEPE", "1000PEPE"],
  SHIB: ["KSHIB", "SHIB", "1000SHIB"],
  FLOKI: ["KFLOKI", "FLOKI", "1000FLOKI"],
  PENGU: ["PENGU"],
};

/** Returns candidate perp market keys for a spot token symbol in priority order. */
export function perpCandidateSymbols(tokenSymbol: string): readonly string[] {
  const upper = tokenSymbol.trim().toUpperCase();
  const primary = perpSymbolFor(upper);
  const extras = EXTRA_SYMBOL_ALIASES[upper] ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of [primary, upper, ...extras]) {
    if (key !== "" && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function parseNonNegativeNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  let whole = 0;
  for (let i = 0; i < wholePart.length; i += 1) {
    whole = whole * 10 + (wholePart.charCodeAt(i) - 48);
  }
  const fracSlice = fracPart.slice(0, 6);
  let frac = 0;
  for (let i = 0; i < fracSlice.length; i += 1) {
    frac = frac * 10 + (fracSlice.charCodeAt(i) - 48);
  }
  const value = fracSlice.length === 0 ? whole : whole + frac / 10 ** fracSlice.length;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Aggregates live perp venues for a spot token into OI, OI-weighted funding, and max leverage. */
export function summarizePerpsForSymbol(
  tokenSymbol: string,
  marketsBySymbol: Readonly<Record<string, readonly PerpsMarketItem[]>>,
): TokenPerpsSummary | null {
  const candidates = perpCandidateSymbols(tokenSymbol);
  const byVenue = new Map<PerpsVenueId, TokenPerpsVenueItem>();
  let matchedSymbol = candidates[0] ?? tokenSymbol.toUpperCase();

  for (const key of candidates) {
    const rows = marketsBySymbol[key];
    if (!rows || rows.length === 0) continue;
    if (byVenue.size === 0) matchedSymbol = key;
    for (const row of rows) {
      if (!Number.isFinite(row.maxLeverage) || row.maxLeverage <= 0) continue;
      const oi = parseNonNegativeNumber(row.openInterestUsd);
      const fr =
        row.fundingRateHourlyBps !== null && Number.isFinite(row.fundingRateHourlyBps)
          ? row.fundingRateHourlyBps
          : null;
      const existing = byVenue.get(row.venue);
      if (existing === undefined || (oi ?? -1) > (existing.openInterestUsd ?? -1)) {
        byVenue.set(row.venue, {
          venue: row.venue,
          venueName: venueDisplayName(row.venue),
          symbol: row.symbol,
          maxLeverage: row.maxLeverage,
          openInterestUsd: oi,
          fundingRateHourlyBps: fr,
          ...(BORROW_FEE_VENUES.has(row.venue) ? { isBorrowFee: true } : {}),
        });
      }
    }
  }

  if (byVenue.size === 0) return null;

  const venues = [...byVenue.values()].sort((a, b) => {
    const oiDiff = (b.openInterestUsd ?? -1) - (a.openInterestUsd ?? -1);
    if (oiDiff !== 0) return oiDiff;
    if (b.maxLeverage !== a.maxLeverage) return b.maxLeverage - a.maxLeverage;
    return a.venueName.localeCompare(b.venueName);
  });

  let maxLeverage = 0;
  let totalOi = 0;
  let hasAnyOi = false;
  for (const v of venues) {
    if (v.maxLeverage > maxLeverage) maxLeverage = v.maxLeverage;
    if (v.openInterestUsd !== null) {
      hasAnyOi = true;
      totalOi += v.openInterestUsd;
    }
  }

  // Prefer genuine 2-sided funding venues for the headline funding rate so 1-sided pool borrow fees
  // (like Jupiter Perps JLP borrow) do not distort longs-vs-shorts funding direction.
  const twoSidedFunding = venues.filter((v) => !v.isBorrowFee && v.fundingRateHourlyBps !== null);
  const fundingPool = twoSidedFunding.length > 0 ? twoSidedFunding : venues;

  let weightedFrNum = 0;
  let weightedFrDen = 0;
  let weightedFrCount = 0;
  let simpleFrSum = 0;
  let simpleFrCount = 0;

  for (const v of fundingPool) {
    if (v.fundingRateHourlyBps !== null) {
      simpleFrSum += v.fundingRateHourlyBps;
      simpleFrCount += 1;
      if (v.openInterestUsd !== null && v.openInterestUsd > 0) {
        weightedFrNum += v.fundingRateHourlyBps * v.openInterestUsd;
        weightedFrDen += v.openInterestUsd;
        weightedFrCount += 1;
      }
    }
  }

  let fundingRateHourlyBps: number | null = null;
  let fundingMethod: FundingAggregationMethod | null = null;
  if (weightedFrDen > 0) {
    fundingRateHourlyBps = weightedFrNum / weightedFrDen;
    fundingMethod = weightedFrCount === 1 ? "single-venue" : "oi-weighted";
  } else if (simpleFrCount > 0) {
    fundingRateHourlyBps = simpleFrSum / simpleFrCount;
    fundingMethod = simpleFrCount === 1 ? "single-venue" : "venue-average";
  }

  return {
    perpSymbol: matchedSymbol,
    maxLeverage,
    totalOpenInterestUsd: hasAnyOi ? totalOi : null,
    fundingRateHourlyBps,
    fundingMethod,
    venues,
  };
}

/** Attaches live perp summaries onto EnrichedToken entries without mutating inputs. */
export function attachPerpsToTokens(
  tokens: readonly EnrichedToken[],
  payload: PerpsMarketsPayload | null,
): readonly EnrichedToken[] {
  if (payload === null) return tokens;
  const bySymbol = payload.marketsBySymbol;
  return tokens.map((token) => {
    const perps = summarizePerpsForSymbol(token.symbol, bySymbol);
    return perps === null ? token : { ...token, perps };
  });
}

/** Formats an hourly funding rate in bps as a compact hourly percentage (e.g. "+0.0011%"). */
export function formatFundingHourlyPct(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "—";
  const pct = bps / 100;
  if (Math.abs(pct) < 0.00005) return "0.0000%";
  const sign = pct > 0 ? "+" : "−";
  return `${sign}${Math.abs(pct).toFixed(4)}%`;
}

/** Formats an hourly funding rate in bps as annualized APR (e.g. "+9.7% APR"). */
export function formatFundingApr(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "—";
  const apr = (bps * 24 * 365) / 100;
  if (Math.abs(apr) < 0.05) return "0.0% APR";
  const sign = apr > 0 ? "+" : "−";
  return `${sign}${Math.abs(apr).toFixed(1)}% APR`;
}

/** Formats a token's maximum perpetual leverage badge label (e.g. "25x", "100x"), or null. */
export function formatMaxLeverageBadge(perps: TokenPerpsSummary | null | undefined): string | null {
  if (perps === null || perps === undefined) return null;
  if (!Number.isFinite(perps.maxLeverage) || perps.maxLeverage <= 0) return null;
  return `${formatLeverage(perps.maxLeverage)}x`;
}

/** Client hook enriching tokens with cached live `/api/v1/perps/markets` OI, funding, and max leverage. */
export function usePerpsEnrichedTokens(tokens: readonly EnrichedToken[]): readonly EnrichedToken[] {
  const [payload, setPayload] = useState<PerpsMarketsPayload | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPerpsMarketsCached().then((data) => {
      if (active && data !== null) setPayload(data);
    });
    return () => {
      active = false;
    };
  }, []);

  return useMemo(() => attachPerpsToTokens(tokens, payload), [tokens, payload]);
}
