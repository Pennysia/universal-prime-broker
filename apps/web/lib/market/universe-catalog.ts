"use client";

import { isAddress, type Mint } from "@upb/core/model/amount";
import { useEffect, useMemo, useState } from "react";
import {
  loadSearchUniverse,
  type UniverseSearchToken,
} from "../../components/shell/search/universe-cache";
import type { EnrichedToken } from "./catalog";
import { categoryLabelOf, inferTokenCategory } from "./categories";

/**
 * Fallback verification heuristic when an ecosystem entry does not carry an explicit server
 * `verified` flag: established CoinGecko coins (logo + rank <= 1500, or >= $5M cap & >= $100k vol)
 * are verified; long-tail/unranked entries stay unverified.
 */
export function isVerifiedUniverseToken(entry: UniverseSearchToken): boolean {
  if (entry.tier !== "ecosystem") return true;
  if (entry.logoUrl === null) return false;
  if (entry.marketCapRank !== null && entry.marketCapRank <= 1500) return true;
  return (
    entry.marketCapUsd != null &&
    entry.marketCapUsd >= 5_000_000 &&
    entry.volume24hUsd != null &&
    entry.volume24hUsd >= 100_000
  );
}

/**
 * Merges the 67 curated reviewed tokens (`verified: true`) with CoinGecko & Tokens.xyz live Solana
 * ecosystem entries, deduplicated by mint so reviewed entries win.
 */
export function mergeUniverseEnriched(
  reviewed: readonly EnrichedToken[],
  universe: readonly UniverseSearchToken[] | null,
): EnrichedToken[] {
  if (universe === null || universe.length === 0) return [...reviewed];

  const byMint = new Map<string, UniverseSearchToken>();
  for (const entry of universe) byMint.set(entry.mint, entry);

  const seen = new Set<string>();
  const out: EnrichedToken[] = [];

  for (const token of reviewed) {
    seen.add(token.mint);
    const live = byMint.get(token.mint);
    const sparkline7d = token.sparkline7d ?? live?.sparkline7d ?? null;
    const sparkline24h =
      token.sparkline24h ??
      (sparkline7d !== null && sparkline7d.length >= 25 ? sparkline7d.slice(-25) : null);
    out.push({
      ...token,
      logoUrl: token.logoUrl ?? live?.logoUrl ?? null,
      priceUsd: token.priceUsd ?? live?.priceUsd ?? null,
      change1hPct: token.change1hPct ?? live?.change1hPct ?? null,
      change24hPct: token.change24hPct ?? live?.change24hPct ?? null,
      change7dPct: token.change7dPct ?? live?.change7dPct ?? null,
      marketCapUsd: token.marketCapUsd ?? live?.marketCapUsd ?? null,
      volume24hUsd: token.volume24hUsd ?? live?.volume24hUsd ?? null,
      high24hUsd: token.high24hUsd ?? live?.high24hUsd ?? null,
      low24hUsd: token.low24hUsd ?? live?.low24hUsd ?? null,
      sparkline7d,
      sparkline24h,
    });
  }

  for (const entry of universe) {
    if (seen.has(entry.mint) || !isAddress(entry.mint)) continue;
    seen.add(entry.mint);
    const category = inferTokenCategory(entry.symbol, entry.name);
    const sparkline7d = entry.sparkline7d ?? null;
    const sparkline24h =
      sparkline7d !== null && sparkline7d.length >= 25 ? sparkline7d.slice(-25) : null;
    out.push({
      mint: entry.mint as Mint,
      symbol: entry.symbol,
      name: entry.name,
      decimals: entry.decimals ?? 6,
      program: entry.program ?? "spl-token",
      logoUrl: entry.logoUrl,
      coingeckoId: entry.coingeckoId ?? null,
      referencePool: null,
      category,
      categoryLabel: categoryLabelOf(category),
      priceUsd: entry.priceUsd ?? null,
      change1hPct: entry.change1hPct ?? null,
      change24hPct: entry.change24hPct ?? null,
      change7dPct: entry.change7dPct ?? null,
      marketCapUsd: entry.marketCapUsd ?? null,
      volume24hUsd: entry.volume24hUsd ?? null,
      volumeChange24hPct: null,
      high24hUsd: entry.high24hUsd ?? null,
      low24hUsd: entry.low24hUsd ?? null,
      holders: null,
      liquidityUsd: null,
      buySharePct: null,
      sparkline7d,
      sparkline24h,
      observedAt: null,
      verified: entry.verified ?? isVerifiedUniverseToken(entry),
    });
  }

  return out;
}

/**
 * Reuses the shared 5-minute `/api/v1/tokens/universe` cache (same cache as GlobalSearch)
 * to expand Explore and Storefront beyond the 67 reviewed tokens with zero extra API calls.
 */
export function useExpandedCatalog(reviewed: readonly EnrichedToken[]): readonly EnrichedToken[] {
  const [universe, setUniverse] = useState<readonly UniverseSearchToken[] | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void loadSearchUniverse({ signal: controller.signal }).then((list) => {
      if (active && list !== null) setUniverse(list);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  return useMemo(() => mergeUniverseEnriched(reviewed, universe), [reviewed, universe]);
}
