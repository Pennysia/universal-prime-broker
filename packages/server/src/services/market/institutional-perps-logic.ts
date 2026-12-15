/**
 * Pure aggregation comparing global CEX+DEX derivatives underlyings (CoinGecko Analyst+)
 * against Pennysia's 10 executable perpetual venues. Zero I/O, fail-closed on missing metrics.
 */
import type { DerivativeUnderlying } from "@upb/coingecko/endpoints/perps-underlyings";
import type { UnixMs } from "@upb/core/model/amount";
import { roundTo } from "./institutional-logic";
import type {
  InstitutionalPerpMarketInput,
  PerpsUnderlyingComparison,
  PerpsUnderlyingsRouteResponse,
} from "./institutional-types";

export const FEATURED_UNDERLYINGS = ["SOL", "BTC", "ETH", "JUP"] as const;

const CEX_8H_PCT_TO_24H_BPS = 300; // 1% = 100 bps, 3 x 8h periods per 24h
const HOURS_PER_DAY = 24;

interface PennysiaSymbolAgg {
  readonly venues: Set<string>;
  oiSumUsd: number;
  oiCount: number;
  fundingSumHourlyBps: number;
  fundingCount: number;
  maxLeverage: number | null;
}

function normalizeSymbol(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[-_/]?(PERP|USDT|USDC|USD)$/u, "");
}

function parseNonNegDecimal(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function aggregatePennysiaMarkets(markets: readonly InstitutionalPerpMarketInput[]): {
  readonly bySymbol: ReadonlyMap<string, PennysiaSymbolAgg>;
  readonly venueCount: number;
} {
  const bySymbol = new Map<string, PennysiaSymbolAgg>();
  const allVenues = new Set<string>();
  for (const m of markets) {
    const sym = normalizeSymbol(m.symbol);
    if (sym === "") continue;
    allVenues.add(m.venue);
    let agg = bySymbol.get(sym);
    if (agg === undefined) {
      agg = {
        venues: new Set<string>(),
        oiSumUsd: 0,
        oiCount: 0,
        fundingSumHourlyBps: 0,
        fundingCount: 0,
        maxLeverage: null,
      };
      bySymbol.set(sym, agg);
    }
    agg.venues.add(m.venue);
    const oi = parseNonNegDecimal(m.openInterestUsd);
    if (oi !== null) {
      agg.oiSumUsd += oi;
      agg.oiCount += 1;
    }
    if (m.fundingRateHourlyBps !== null && Number.isFinite(m.fundingRateHourlyBps)) {
      agg.fundingSumHourlyBps += m.fundingRateHourlyBps;
      agg.fundingCount += 1;
    }
    if (Number.isFinite(m.maxLeverage) && m.maxLeverage > 0) {
      agg.maxLeverage =
        agg.maxLeverage === null ? m.maxLeverage : Math.max(agg.maxLeverage, m.maxLeverage);
    }
  }
  return { bySymbol, venueCount: allVenues.size };
}

/** Joins CoinGecko global derivatives underlyings against Pennysia's live perp venues. */
export function buildPerpsUnderlyingsResponse(
  underlyings: readonly DerivativeUnderlying[],
  pennysiaMarkets: readonly InstitutionalPerpMarketInput[],
  observedAt: UnixMs,
): PerpsUnderlyingsRouteResponse {
  const { bySymbol, venueCount } = aggregatePennysiaMarkets(pennysiaMarkets);

  const rows: PerpsUnderlyingComparison[] = underlyings.map((u) => {
    const sym = normalizeSymbol(u.symbol);
    const local = bySymbol.get(sym);
    const globalFunding24h =
      u.avgFundingRatePct !== null ? roundTo(u.avgFundingRatePct * CEX_8H_PCT_TO_24H_BPS, 2) : null;
    const localOi = local !== undefined && local.oiCount > 0 ? roundTo(local.oiSumUsd, 2) : null;
    const localFundingHourly =
      local !== undefined && local.fundingCount > 0
        ? roundTo(local.fundingSumHourlyBps / local.fundingCount, 4)
        : null;
    const localFunding24h =
      localFundingHourly !== null ? roundTo(localFundingHourly * HOURS_PER_DAY, 2) : null;
    const oiSharePct =
      localOi !== null && u.openInterestUsd !== null && u.openInterestUsd > 0
        ? roundTo((localOi / u.openInterestUsd) * 100, 4)
        : null;
    const fundingEdge24hBps =
      globalFunding24h !== null && localFunding24h !== null
        ? roundTo(globalFunding24h - localFunding24h, 2)
        : null;

    return {
      symbol: sym,
      name: u.name,
      coinId: u.coinId,
      globalIndexPriceUsd: u.indexPriceUsd,
      globalOpenInterestUsd: u.openInterestUsd,
      globalVolume24hUsd: u.volume24hUsd,
      globalAvgFundingRatePct: u.avgFundingRatePct,
      globalFundingRate24hBps: globalFunding24h,
      globalBasisPct: u.basisPct,
      globalContractsCount: u.contractsCount,
      pennysiaVenueCount: local?.venues.size ?? 0,
      pennysiaVenues: local !== undefined ? Array.from(local.venues).sort() : [],
      pennysiaTotalOpenInterestUsd: localOi,
      pennysiaAvgFundingRateHourlyBps: localFundingHourly,
      pennysiaAvgFundingRate24hBps: localFunding24h,
      pennysiaOiSharePct: oiSharePct,
      fundingEdge24hBps,
      maxLeverage: local?.maxLeverage ?? null,
    };
  });

  const byUpper = new Map(rows.map((r) => [r.symbol, r]));
  const benchmarks = FEATURED_UNDERLYINGS.map((sym) => byUpper.get(sym)).filter(
    (r): r is PerpsUnderlyingComparison => r !== undefined,
  );

  return {
    underlyings: rows,
    benchmarks,
    pennysiaVenueCount: venueCount,
    source: "coingecko",
    observedAt,
    reason: null,
    tierRequired: null,
  };
}
