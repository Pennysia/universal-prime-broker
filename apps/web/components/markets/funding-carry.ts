/**
 * Pure deterministic cross-venue funding-rate carry (delta-neutral arbitrage) scanner.
 * Pairs the lowest-funding Long venue with the highest-funding Short venue per symbol using
 * real observed hourly funding rates and taker fee schedules (never synthesizes missing rates).
 */
import type { PerpsMarket, PerpsVenueId } from "./types";

const HOURS_PER_YEAR = 8_760;
/** Pool-based borrow-fee venues where both longs and shorts pay borrow fees (never 2-sided carry). */
const BORROW_ONLY_VENUES = new Set<PerpsVenueId>(["jupiter_perps"]);
const EXECUTABLE_OPEN_VENUES = new Set<PerpsVenueId>(["pacifica", "bulk", "gmtrade"]);

export interface FundingCarryOpportunity {
  readonly symbol: string;
  readonly longVenue: PerpsVenueId;
  readonly shortVenue: PerpsVenueId;
  readonly longFundingAprPct: number;
  readonly shortFundingAprPct: number;
  readonly netCarryAprPct: number;
  readonly hourlySpreadBps: number;
  readonly roundTripFeeBps: number;
  readonly breakEvenHours: number | null;
  readonly bothExecutable: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function hourlyBpsToAprPct(bps: number): number {
  return round2((bps * HOURS_PER_YEAR) / 100);
}

/**
 * Computes top delta-neutral cross-venue funding carry opportunities across all symbols
 * listed on >= 2 venues with valid two-sided funding rates.
 */
export function computeFundingCarryOpportunities(
  marketsBySymbol: Readonly<Record<string, readonly PerpsMarket[]>>,
  options?: { readonly minAprPct?: number; readonly limit?: number },
): readonly FundingCarryOpportunity[] {
  const minAprPct = options?.minAprPct ?? 2;
  const limit = options?.limit ?? 8;
  const out: FundingCarryOpportunity[] = [];

  for (const [symbol, rows] of Object.entries(marketsBySymbol)) {
    const valid = rows.filter(
      (
        m,
      ): m is PerpsMarket & {
        readonly fundingRateHourlyBps: number;
        readonly takerFeeBps: number;
      } =>
        !BORROW_ONLY_VENUES.has(m.venue) &&
        typeof m.fundingRateHourlyBps === "number" &&
        Number.isFinite(m.fundingRateHourlyBps) &&
        typeof m.takerFeeBps === "number" &&
        Number.isFinite(m.takerFeeBps) &&
        m.takerFeeBps >= 0,
    );
    if (valid.length < 2) continue;

    let bestLong = valid[0];
    let bestShort = valid[0];
    for (const m of valid) {
      if (bestLong === undefined || m.fundingRateHourlyBps < bestLong.fundingRateHourlyBps) {
        bestLong = m;
      }
      if (bestShort === undefined || m.fundingRateHourlyBps > bestShort.fundingRateHourlyBps) {
        bestShort = m;
      }
    }
    if (bestLong === undefined || bestShort === undefined || bestLong.venue === bestShort.venue) {
      continue;
    }

    const hourlySpreadBps = bestShort.fundingRateHourlyBps - bestLong.fundingRateHourlyBps;
    if (hourlySpreadBps <= 0) continue;
    const netCarryAprPct = hourlyBpsToAprPct(hourlySpreadBps);
    if (netCarryAprPct < minAprPct) continue;

    // Entry + exit taker fees across both legs.
    const roundTripFeeBps = round2(2 * (bestLong.takerFeeBps + bestShort.takerFeeBps));
    const breakEvenHours =
      roundTripFeeBps > 0 ? Math.round((roundTripFeeBps / hourlySpreadBps) * 10) / 10 : 0;

    out.push({
      symbol,
      longVenue: bestLong.venue,
      shortVenue: bestShort.venue,
      longFundingAprPct: hourlyBpsToAprPct(bestLong.fundingRateHourlyBps),
      shortFundingAprPct: hourlyBpsToAprPct(bestShort.fundingRateHourlyBps),
      netCarryAprPct,
      hourlySpreadBps: Math.round(hourlySpreadBps * 10_000) / 10_000,
      roundTripFeeBps,
      breakEvenHours,
      bothExecutable:
        EXECUTABLE_OPEN_VENUES.has(bestLong.venue) && EXECUTABLE_OPEN_VENUES.has(bestShort.venue),
    });
  }

  return out.sort((a, b) => b.netCarryAprPct - a.netCarryAprPct).slice(0, limit);
}

/** Formats fee break-even hours compactly (e.g., "14.5h", "2.1d", "Instant"). */
export function formatBreakEven(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return "—";
  if (hours === 0) return "Instant";
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}
