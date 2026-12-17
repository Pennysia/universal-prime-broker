/** Pure row builders and lookup helpers for the Solana token universe (`universe.ts`). */
import type { CoinMarketItem } from "@upb/coingecko/endpoints/markets";
import type { EcosystemCoin, SolanaCoinMeta } from "@upb/coingecko/endpoints/solana-universe";
import type { TokenInfo } from "@upb/core/model/amount";
import { resolvePerpSymbol } from "./orderbook";
import {
  isVerifiedEcosystemCoin,
  type TokensXyzCatalogEntry,
  type TokensXyzCatalogResult,
} from "./tokens-xyz-catalog";
import type { UniverseToken } from "./universe";

const SPARKLINE_MAX_POINTS = 36;

/** Downsamples verbose 168-point sparklines to 36 compact points (preserving start, tail & 24h slice). */
export function compactSparkline(
  points: readonly number[] | null | undefined,
): readonly number[] | null {
  if (!points || points.length === 0) return null;
  const round = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(5)) : v);
  if (points.length <= SPARKLINE_MAX_POINTS) return points.map(round);
  const out: number[] = [];
  const lastIdx = points.length - 1;
  const step = lastIdx / (SPARKLINE_MAX_POINTS - 1);
  for (let i = 0; i < SPARKLINE_MAX_POINTS; i += 1) {
    const idx = i === SPARKLINE_MAX_POINTS - 1 ? lastIdx : Math.round(i * step);
    const val = points[idx];
    if (val !== undefined) out.push(round(val));
  }
  return out;
}

export function perpLookup(
  symbol: string,
  perpsBySymbol: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  const mapped = resolvePerpSymbol(symbol);
  const key = (mapped ?? symbol).trim().toUpperCase();
  return perpsBySymbol.get(key) ?? [];
}

export function perpLeverageLookup(
  symbol: string,
  leverageBySymbol: ReadonlyMap<string, number>,
): number | null {
  const mapped = resolvePerpSymbol(symbol);
  const key = (mapped ?? symbol).trim().toUpperCase();
  const raw = leverageBySymbol.get(key);
  if (raw === undefined || !Number.isFinite(raw)) return null;
  const floored = Math.floor(raw);
  return floored >= 2 ? floored : null;
}

export function matchesUniverseQuery(token: UniverseToken, q: string): boolean {
  const lower = q.toLowerCase();
  return (
    token.symbol.toLowerCase().includes(lower) ||
    token.name.toLowerCase().includes(lower) ||
    token.mint === q ||
    token.mint.toLowerCase().startsWith(lower)
  );
}

export function buildReviewedUniverseRow(
  t: TokenInfo,
  m: CoinMarketItem | undefined,
  eco: EcosystemCoin | undefined,
  perpsMap: ReadonlyMap<string, readonly string[]>,
  perpLevMap: ReadonlyMap<string, number>,
): UniverseToken {
  const venues = perpLookup(t.symbol, perpsMap);
  return {
    mint: t.mint,
    symbol: t.symbol,
    name: t.name,
    tier: "reviewed",
    verified: true,
    decimals: t.decimals,
    program: t.program,
    coingeckoId: t.coingeckoId,
    logoUrl: t.logoUrl ?? eco?.logoUrl ?? null,
    priceUsd: m?.priceUsd ?? eco?.priceUsd ?? null,
    change1hPct: m?.change1hPct ?? eco?.change1hPct ?? null,
    change24hPct: m?.change24hPct ?? eco?.change24hPct ?? null,
    change7dPct: m?.change7dPct ?? eco?.change7dPct ?? null,
    marketCapUsd: m?.marketCapUsd ?? eco?.marketCapUsd ?? null,
    marketCapRank: eco?.marketCapRank ?? null,
    volume24hUsd: m?.volume24hUsd ?? eco?.volume24hUsd ?? null,
    high24hUsd: m?.high24hUsd ?? eco?.high24hUsd ?? null,
    low24hUsd: m?.low24hUsd ?? eco?.low24hUsd ?? null,
    sparkline7d: compactSparkline(m?.sparkline7d ?? eco?.sparkline7d ?? null),
    hasPerp: venues.length > 0,
    maxPerpLeverage: perpLeverageLookup(t.symbol, perpLevMap),
    perpVenues: venues,
  };
}

export function buildEcosystemUniverseRow(
  solMint: string,
  c: EcosystemCoin,
  txyz: TokensXyzCatalogResult,
  perpsMap: ReadonlyMap<string, readonly string[]>,
  perpLevMap: ReadonlyMap<string, number>,
): UniverseToken {
  const venues = perpLookup(c.symbol, perpsMap);
  return {
    mint: solMint,
    symbol: c.symbol,
    name: c.name,
    tier: "ecosystem",
    verified: isVerifiedEcosystemCoin({
      mint: solMint,
      logoUrl: c.logoUrl,
      marketCapRank: c.marketCapRank,
      marketCapUsd: c.marketCapUsd,
      volume24hUsd: c.volume24hUsd,
      verifiedMints: txyz.verifiedMints,
      flaggedMints: txyz.flaggedMints,
    }),
    decimals: null,
    program: null,
    coingeckoId: c.id,
    logoUrl: c.logoUrl,
    priceUsd: c.priceUsd,
    change1hPct: c.change1hPct,
    change24hPct: c.change24hPct,
    change7dPct: c.change7dPct,
    marketCapUsd: c.marketCapUsd,
    marketCapRank: c.marketCapRank,
    volume24hUsd: c.volume24hUsd,
    high24hUsd: c.high24hUsd,
    low24hUsd: c.low24hUsd,
    sparkline7d: compactSparkline(c.sparkline7d),
    hasPerp: venues.length > 0,
    maxPerpLeverage: perpLeverageLookup(c.symbol, perpLevMap),
    perpVenues: venues,
  };
}

export function buildTokensXyzUniverseRow(
  t: TokensXyzCatalogEntry,
  cgMeta: SolanaCoinMeta | undefined,
  perpsMap: ReadonlyMap<string, readonly string[]>,
  perpLevMap: ReadonlyMap<string, number>,
  cgMarket?: CoinMarketItem,
): UniverseToken {
  // Prioritize CoinGecko metadata, logos, and live market data whenever CoinGecko knows this mint;
  // every token from Tokens.xyz curated lists is verified (Solana Foundation list).
  const symbol = cgMeta?.symbol ?? t.symbol;
  const name = cgMeta?.name ?? t.name;
  const venues = perpLookup(symbol, perpsMap);
  return {
    mint: t.mint,
    symbol,
    name,
    tier: "ecosystem",
    verified: true,
    decimals: t.decimals,
    program: null,
    coingeckoId: cgMeta?.id ?? null,
    logoUrl: cgMarket?.logoUrl ?? t.logoUrl,
    priceUsd: cgMarket?.priceUsd ?? null,
    change1hPct: cgMarket?.change1hPct ?? null,
    change24hPct: cgMarket?.change24hPct ?? null,
    change7dPct: cgMarket?.change7dPct ?? null,
    marketCapUsd: cgMarket?.marketCapUsd ?? null,
    marketCapRank: t.rank,
    volume24hUsd: cgMarket?.volume24hUsd ?? null,
    high24hUsd: cgMarket?.high24hUsd ?? null,
    low24hUsd: cgMarket?.low24hUsd ?? null,
    sparkline7d: compactSparkline(cgMarket?.sparkline7d),
    hasPerp: venues.length > 0,
    maxPerpLeverage: perpLeverageLookup(symbol, perpLevMap),
    perpVenues: venues,
  };
}
