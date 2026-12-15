/** Client-side multi-criteria filtration & sorting for CoinGecko's Solana ecosystem universe. */
import type { UniverseTokenWire } from "../markets/intelligence-types";

export interface TokenFilterState {
  readonly query: string;
  readonly tier: "all" | "verified" | "unverified" | "reviewed" | "ecosystem";
  readonly venue: "all" | "perps" | "spot_only";
  readonly minMcap: number;
  readonly minVol: number;
  readonly move: "all" | "gainers" | "strong_gainers" | "dips" | "volatile";
  readonly hotTurnover: boolean;
  readonly sortBy: "marketCap" | "volume" | "change24h" | "change7d" | "turnover";
}

export const DEFAULT_TOKEN_FILTERS: TokenFilterState = {
  query: "",
  tier: "all",
  venue: "all",
  minMcap: 0,
  minVol: 0,
  move: "all",
  hotTurnover: false,
  sortBy: "volume",
};

export function tokenTurnoverPct(t: UniverseTokenWire): number | null {
  if (t.volume24hUsd === null || t.marketCapUsd === null || t.marketCapUsd <= 0) return null;
  return (t.volume24hUsd / t.marketCapUsd) * 100;
}

export function isUniverseTokenVerified(t: UniverseTokenWire): boolean {
  return t.verified ?? t.tier === "reviewed";
}

export function filterAndSortUniverseTokens(
  tokens: readonly UniverseTokenWire[],
  f: TokenFilterState,
): readonly UniverseTokenWire[] {
  const q = f.query.trim().toLowerCase();
  const matched = tokens.filter((t) => {
    if (f.tier === "verified" && !isUniverseTokenVerified(t)) return false;
    if (f.tier === "unverified" && isUniverseTokenVerified(t)) return false;
    if ((f.tier === "reviewed" || f.tier === "ecosystem") && t.tier !== f.tier) return false;
    if (f.venue === "perps" && !t.hasPerp) return false;
    if (f.venue === "spot_only" && t.hasPerp) return false;
    if (f.minMcap > 0 && (t.marketCapUsd === null || t.marketCapUsd < f.minMcap)) return false;
    if (f.minVol > 0 && (t.volume24hUsd === null || t.volume24hUsd < f.minVol)) return false;
    if (f.move === "gainers" && (t.change24hPct === null || t.change24hPct <= 0)) return false;
    if (f.move === "strong_gainers" && (t.change24hPct === null || t.change24hPct < 5))
      return false;
    if (f.move === "dips" && (t.change24hPct === null || t.change24hPct > -5)) return false;
    if (f.move === "volatile" && (t.change24hPct === null || Math.abs(t.change24hPct) < 10)) {
      return false;
    }
    if (f.hotTurnover) {
      const turn = tokenTurnoverPct(t);
      if (turn === null || turn < 15) return false;
    }
    if (q !== "") {
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.mint.toLowerCase().startsWith(q)
      );
    }
    return true;
  });

  const cmpNull = (a: number | null, b: number | null) =>
    a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : b - a;

  return [...matched].sort((a, b) => {
    switch (f.sortBy) {
      case "marketCap":
        return cmpNull(a.marketCapUsd, b.marketCapUsd) || a.symbol.localeCompare(b.symbol);
      case "change24h":
        return cmpNull(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol);
      case "change7d":
        return cmpNull(a.change7dPct, b.change7dPct) || a.symbol.localeCompare(b.symbol);
      case "turnover":
        return (
          cmpNull(tokenTurnoverPct(a), tokenTurnoverPct(b)) || a.symbol.localeCompare(b.symbol)
        );
      default:
        return cmpNull(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol);
    }
  });
}
