/**
 * Pure institutional desk transforms for Public Treasuries and Tokenized RWAs:
 * - Combines public company + government treasuries into a ranked entity ledger.
 * - Classifies CoinGecko tokenized RWA markets and links Solana-tradable `REVIEWED_TOKENS`.
 * Zero I/O, fail-closed, never synthesize missing numeric values.
 */
import type { RwaMarketEntry } from "@upb/coingecko/endpoints/rwas";
import type {
  PublicTreasuryData,
  TreasuryCoin,
  TreasuryEntity,
} from "@upb/coingecko/endpoints/treasuries";
import type { CgResult } from "@upb/coingecko/types";
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import {
  type RwaCategory,
  type RwaDeskMarket,
  type RwasRouteResponse,
  TREASURY_COIN_SYMBOL,
  type TreasuriesRouteResponse,
  type TreasuryGroupSummary,
  type TreasuryLedgerEntry,
} from "./institutional-types";

export function sumNullable(values: readonly (number | null)[]): number | null {
  let sum = 0;
  let seen = false;
  for (const v of values) {
    if (v === null || !Number.isFinite(v)) continue;
    sum += v;
    seen = true;
  }
  return seen ? sum : null;
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function emptyGroup(entityType: TreasuryEntity, reason: string | null): TreasuryGroupSummary {
  return {
    entityType,
    holderCount: 0,
    totalHoldings: null,
    totalValueUsd: null,
    pctOfTotalSupply: null,
    observedAt: null,
    reason,
  };
}

function summarizeGroup(
  entityType: TreasuryEntity,
  res: CgResult<PublicTreasuryData>,
): { readonly summary: TreasuryGroupSummary; readonly entries: readonly TreasuryLedgerEntry[] } {
  if (!res.ok) {
    return { summary: emptyGroup(entityType, res.reason), entries: [] };
  }
  const { value } = res;
  const entries: TreasuryLedgerEntry[] = value.holders.map((h) => ({
    entityType,
    name: h.name,
    symbol: h.symbol,
    country: h.country,
    totalHoldings: h.totalHoldings,
    entryValueUsd: h.entryValueUsd,
    currentValueUsd: h.currentValueUsd,
    pctOfTotalSupply: h.pctOfTotalSupply,
  }));
  const pctFromHolders = sumNullable(entries.map((e) => e.pctOfTotalSupply));
  const pct =
    value.marketCapDominancePct !== null
      ? value.marketCapDominancePct
      : pctFromHolders !== null
        ? roundTo(pctFromHolders, 4)
        : null;
  const holdings = value.totalHoldings ?? sumNullable(entries.map((e) => e.totalHoldings));
  const usd = value.totalValueUsd ?? sumNullable(entries.map((e) => e.currentValueUsd));
  return {
    summary: {
      entityType,
      holderCount: entries.length,
      totalHoldings: holdings,
      totalValueUsd: usd,
      pctOfTotalSupply: pct,
      observedAt: value.observedAt,
      reason: null,
    },
    entries,
  };
}

/** Merges public company + government treasury responses into one ranked ledger. */
export function buildTreasuriesResponse(
  coin: TreasuryCoin,
  companiesRes: CgResult<PublicTreasuryData>,
  governmentsRes: CgResult<PublicTreasuryData>,
): TreasuriesRouteResponse {
  const symbol = TREASURY_COIN_SYMBOL[coin];
  const companies = summarizeGroup("companies", companiesRes);
  const governments = summarizeGroup("governments", governmentsRes);

  if (!companiesRes.ok && !governmentsRes.ok) {
    return {
      coin,
      symbol,
      totalHoldings: null,
      totalValueUsd: null,
      pctOfTotalSupply: null,
      companies: companies.summary,
      governments: governments.summary,
      ledger: [],
      source: null,
      observedAt: null,
      reason: companiesRes.reason,
    };
  }

  const ledger = [...companies.entries, ...governments.entries].sort(
    (a, b) =>
      compareNullableDesc(a.totalHoldings, b.totalHoldings) ||
      compareNullableDesc(a.currentValueUsd, b.currentValueUsd) ||
      a.name.localeCompare(b.name),
  );
  const observedCandidates = [companies.summary.observedAt, governments.summary.observedAt].filter(
    (t): t is UnixMs => t !== null,
  );
  const observedAt =
    observedCandidates.length > 0 ? (Math.max(...observedCandidates) as UnixMs) : null;
  const totalPct = sumNullable([
    companies.summary.pctOfTotalSupply,
    governments.summary.pctOfTotalSupply,
  ]);

  return {
    coin,
    symbol,
    totalHoldings: sumNullable([
      companies.summary.totalHoldings,
      governments.summary.totalHoldings,
    ]),
    totalValueUsd: sumNullable([
      companies.summary.totalValueUsd,
      governments.summary.totalValueUsd,
    ]),
    pctOfTotalSupply: totalPct !== null ? roundTo(totalPct, 4) : null,
    companies: companies.summary,
    governments: governments.summary,
    ledger,
    source: "coingecko",
    observedAt,
    reason: null,
  };
}

const TREASURY_PATTERN =
  /\b(treasur[a-z]*|t-?bills?|bonds?|govt|government|sovereign|money market|yield)\b/i;
const COMMODITY_PATTERN = /\b(gold|silver|commodit[a-z]*|metals?|oil|platinum|paxg|xaut|gld)\b/i;
const EQUITY_PATTERN = /\b(equit[a-z]*|stocks?|etfs?|shares?|xstocks?|index|s&p|nasdaq|sp500)\b/i;

/** Classifies a CoinGecko RWA market entry into equities, treasuries, commodities, or other. */
export function classifyRwaCategory(
  entry: Pick<RwaMarketEntry, "assetClass" | "name" | "symbol">,
): RwaCategory {
  const haystack = `${entry.assetClass ?? ""} ${entry.name} ${entry.symbol}`;
  if (TREASURY_PATTERN.test(haystack)) return "treasuries";
  if (COMMODITY_PATTERN.test(haystack)) return "commodities";
  if (EQUITY_PATTERN.test(haystack)) return "equities";
  return "other";
}

/** Enriches CoinGecko RWA markets with Solana-tradable `/t/[symbol]` links from `REVIEWED_TOKENS`. */
export function buildRwasResponse(
  markets: readonly RwaMarketEntry[],
  tokens: readonly TokenInfo[],
  observedAt: UnixMs,
): RwasRouteResponse {
  const byCgId = new Map<string, TokenInfo>();
  const bySymbol = new Map<string, TokenInfo>();
  for (const token of tokens) {
    if (token.coingeckoId !== null) byCgId.set(token.coingeckoId.toLowerCase(), token);
    bySymbol.set(token.symbol.toUpperCase(), token);
  }

  const enriched: RwaDeskMarket[] = markets.map((entry) => {
    const match =
      byCgId.get(entry.id.toLowerCase()) ?? bySymbol.get(entry.symbol.toUpperCase()) ?? null;
    return {
      ...entry,
      category: classifyRwaCategory(entry),
      tradableOnSolana: match !== null,
      solanaSymbol: match?.symbol ?? null,
      solanaMint: match?.mint ?? null,
      tradeHref: match !== null ? `/t/${encodeURIComponent(match.symbol)}` : null,
    };
  });

  enriched.sort(
    (a, b) =>
      Number(b.tradableOnSolana) - Number(a.tradableOnSolana) ||
      compareNullableDesc(a.marketCapUsd, b.marketCapUsd) ||
      compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
      a.symbol.localeCompare(b.symbol),
  );

  return {
    markets: enriched,
    summary: {
      totalMarkets: enriched.length,
      solanaTradableCount: enriched.filter((m) => m.tradableOnSolana).length,
      totalMarketCapUsd: sumNullable(enriched.map((m) => m.marketCapUsd)),
      totalVolume24hUsd: sumNullable(enriched.map((m) => m.volume24hUsd)),
    },
    source: "coingecko",
    observedAt,
    reason: null,
  };
}
