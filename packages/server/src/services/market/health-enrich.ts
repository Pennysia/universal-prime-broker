/**
 * Token enrichment, tradability matching, slice resolution, and treemap group assembly
 * for `GET /api/v1/market/health`.
 */
import type { CategorySector } from "@upb/coingecko/endpoints/intelligence-feed";
import type { CategoryMarketCoin } from "@upb/coingecko/endpoints/market-health";
import {
  GLOBAL_PRIMARY_SLICES,
  humanizeSlug,
  industryForCategory,
  MACRO_INDUSTRIES,
  type SliceDef,
} from "./health-taxonomy";
import type {
  EnrichedHealthToken,
  HealthMapGroup,
  HealthMapToken,
  MarketHealthScope,
} from "./health-types";
import type { UniverseToken } from "./universe";

const MAX_TOKENS_PER_GROUP = 28;

const BENCHMARK_ALIASES: Readonly<Record<string, string>> = {
  bitcoin: "cbBTC",
  ethereum: "ETH",
  solana: "SOL",
};

export interface TradeLookup {
  readonly byCgId: ReadonlyMap<string, UniverseToken>;
  readonly bySymbol: ReadonlyMap<string, UniverseToken>;
}

export function buildTradeLookup(universeTokens: readonly UniverseToken[]): TradeLookup {
  const byCgId = new Map<string, UniverseToken>();
  const bySymbol = new Map<string, UniverseToken>();
  for (const t of universeTokens) {
    if (t.coingeckoId !== null && !byCgId.has(t.coingeckoId)) byCgId.set(t.coingeckoId, t);
    const sym = t.symbol.toUpperCase();
    if (!bySymbol.has(sym)) bySymbol.set(sym, t);
  }
  return { byCgId, bySymbol };
}

function matchTradable(
  id: string,
  symbol: string,
  lookup: TradeLookup,
): {
  tradeHref: string | null;
  hasPerp: boolean;
  maxPerpLeverage: number | null;
  solanaMint: string | null;
} {
  const aliasSym = BENCHMARK_ALIASES[id];
  const matched =
    lookup.byCgId.get(id) ??
    (aliasSym !== undefined ? lookup.bySymbol.get(aliasSym.toUpperCase()) : undefined) ??
    lookup.bySymbol.get(symbol.toUpperCase());
  if (matched === undefined) {
    return { tradeHref: null, hasPerp: false, maxPerpLeverage: null, solanaMint: null };
  }
  return {
    tradeHref:
      matched.tier === "reviewed"
        ? `/t/${encodeURIComponent(matched.symbol)}`
        : `/t/${encodeURIComponent(matched.mint)}`,
    hasPerp: matched.hasPerp,
    maxPerpLeverage: matched.maxPerpLeverage,
    solanaMint: matched.mint,
  };
}

export function enrichCategoryCoin(
  coin: CategoryMarketCoin,
  slice: SliceDef,
  lookup: TradeLookup,
): EnrichedHealthToken {
  const trade = matchTradable(coin.id, coin.symbol, lookup);
  return {
    id: coin.id,
    symbol: coin.symbol,
    name: coin.name,
    logoUrl: coin.logoUrl,
    priceUsd: coin.priceUsd,
    change1hPct: coin.change1hPct,
    change24hPct: coin.change24hPct,
    change7dPct: coin.change7dPct,
    marketCapUsd: coin.marketCapUsd,
    volume24hUsd: coin.volume24hUsd,
    athChangePct: coin.athChangePct,
    high24hUsd: coin.high24hUsd,
    low24hUsd: coin.low24hUsd,
    tradeHref: trade.tradeHref,
    hasPerp: trade.hasPerp,
    maxPerpLeverage: trade.maxPerpLeverage,
    solanaMint: trade.solanaMint,
    submarketId: slice.categoryId,
    submarketName: slice.name,
    industryId: slice.industryId,
  };
}

export function enrichUniverseToken(
  u: UniverseToken,
  slice: SliceDef,
  athById: ReadonlyMap<string, number | null>,
): EnrichedHealthToken {
  const id = u.coingeckoId ?? u.mint;
  return {
    id,
    symbol: u.symbol,
    name: u.name,
    logoUrl: u.logoUrl,
    priceUsd: u.priceUsd,
    change1hPct: u.change1hPct,
    change24hPct: u.change24hPct,
    change7dPct: u.change7dPct,
    marketCapUsd: u.marketCapUsd,
    volume24hUsd: u.volume24hUsd,
    athChangePct: u.coingeckoId !== null ? (athById.get(u.coingeckoId) ?? null) : null,
    high24hUsd: u.high24hUsd,
    low24hUsd: u.low24hUsd,
    tradeHref:
      u.tier === "reviewed"
        ? `/t/${encodeURIComponent(u.symbol)}`
        : `/t/${encodeURIComponent(u.mint)}`,
    hasPerp: u.hasPerp,
    maxPerpLeverage: u.maxPerpLeverage,
    solanaMint: u.mint,
    submarketId: slice.categoryId,
    submarketName: slice.name,
    industryId: slice.industryId,
  };
}

function weightedChange(tokens: readonly HealthMapToken[]): number | null {
  let weightedSum = 0;
  let weightSum = 0;
  let simpleSum = 0;
  let simpleCount = 0;
  for (const t of tokens) {
    if (t.change24hPct === null) continue;
    simpleSum += t.change24hPct;
    simpleCount += 1;
    const w = t.marketCapUsd ?? 0;
    if (w > 0) {
      weightedSum += t.change24hPct * w;
      weightSum += w;
    }
  }
  if (weightSum > 0) return Number((weightedSum / weightSum).toFixed(2));
  if (simpleCount > 0) return Number((simpleSum / simpleCount).toFixed(2));
  return null;
}

export function toMapGroup(
  slice: SliceDef,
  tokens: readonly EnrichedHealthToken[],
): HealthMapGroup {
  const sorted: HealthMapToken[] = [...tokens]
    .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0))
    .slice(0, MAX_TOKENS_PER_GROUP)
    .map(({ high24hUsd: _h, low24hUsd: _l, solanaMint: _m, ...rest }) => rest);
  return {
    id: slice.categoryId,
    name: slice.name,
    industryId: slice.industryId,
    change24hPct: weightedChange(sorted),
    marketCapUsd: sorted.reduce((acc, t) => acc + (t.marketCapUsd ?? 0), 0),
    volume24hUsd: sorted.reduce((acc, t) => acc + (t.volume24hUsd ?? 0), 0),
    tokens: sorted,
  };
}

export function resolveCategorySlices(
  scope: MarketHealthScope,
  industry: string | null,
  submarket: string | null,
  catById: ReadonlyMap<string, CategorySector>,
): { slices: SliceDef[]; submarketName: string | null } {
  if (submarket !== null) {
    const parent = industryForCategory(submarket);
    const name = catById.get(submarket)?.name ?? humanizeSlug(submarket);
    return {
      slices: [{ categoryId: submarket, name, industryId: parent.id }],
      submarketName: name,
    };
  }
  if (scope === "rwa") {
    return {
      slices: [
        { categoryId: "tokenized-stock", name: "Tokenized Stocks", industryId: "rwa-stocks" },
        {
          categoryId: "real-world-assets-rwa",
          name: "Real-World Assets",
          industryId: "rwa-stocks",
        },
      ],
      submarketName: null,
    };
  }
  if (industry !== null) {
    const ind = MACRO_INDUSTRIES.find((i) => i.id === industry);
    const indId = ind?.id ?? industry;
    const slices = (ind?.categories ?? []).map((c) => ({
      categoryId: c,
      name: catById.get(c)?.name ?? humanizeSlug(c),
      industryId: indId,
    }));
    return { slices, submarketName: null };
  }
  return { slices: [...GLOBAL_PRIMARY_SLICES], submarketName: null };
}
