/**
 * Shared CoinGecko per-token profile DTOs, pure formatting helpers, and memory-only
 * client fetcher for `GET /api/v1/tokens/:key/profile`.
 */
import { isAddress, type Mint, type TokenInfo, type UnixMs } from "@upb/core/model/amount";
import type { TokenMarketData } from "../../lib/market/catalog";

export type TokenTier = "reviewed" | "ecosystem";

export interface TokenProfileLinks {
  readonly website: string | null;
  readonly whitepaper?: string | null;
  readonly x: string | null;
  readonly telegram?: string | null;
  readonly discord?: string | null;
  readonly github?: string | null;
  readonly reddit?: string | null;
  readonly coingecko: string | null;
}

export interface TokenCommunityStats {
  readonly twitterFollowers: number | null;
  readonly telegramUsers: number | null;
  readonly redditSubscribers: number | null;
}

export interface TokenProfileData {
  readonly tier: TokenTier;
  readonly mint: string | null;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number | null;
  readonly program: "spl-token" | "token-2022" | null;
  readonly logoUrl: string | null;
  readonly coingeckoId: string | null;
  readonly sentimentUpPct: number | null;
  readonly sentimentDownPct: number | null;
  readonly marketCapRank: number | null;
  readonly athUsd: number | null;
  readonly athChangePct: number | null;
  readonly athDate: string | null;
  readonly atlUsd: number | null;
  readonly atlChangePct: number | null;
  readonly atlDate?: string | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct?: number | null;
  readonly change30dPct?: number | null;
  readonly change1yPct?: number | null;
  readonly marketCapUsd: number | null;
  readonly fdvUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly description: string | null;
  readonly categories?: readonly string[];
  readonly genesisDate?: string | null;
  readonly watchlistUsers?: number | null;
  readonly community?: TokenCommunityStats;
  readonly links: TokenProfileLinks;
  readonly observedAt: UnixMs;
  readonly source: "coingecko" | "catalog";
}

/**
 * Converts a resolved `TokenProfileData` into a valid `TokenInfo` for `/t/[symbol]`.
 * Fails closed (`null`) when no valid base58 Solana mint address is present.
 */
export function profileToTokenInfo(profile: TokenProfileData | null): TokenInfo | null {
  if (profile === null || profile.mint === null || !isAddress(profile.mint)) return null;
  const symbol = profile.symbol.trim();
  const name = profile.name.trim();
  if (symbol.length === 0 || name.length === 0) return null;
  const decimals =
    typeof profile.decimals === "number" &&
    Number.isInteger(profile.decimals) &&
    profile.decimals >= 0 &&
    profile.decimals <= 18
      ? profile.decimals
      : 6;
  return {
    mint: profile.mint as Mint,
    symbol: symbol.toUpperCase(),
    name,
    decimals,
    program: profile.program === "token-2022" ? "token-2022" : "spl-token",
    logoUrl: profile.logoUrl,
    coingeckoId: profile.coingeckoId,
    referencePool: null,
  };
}

/** Derives a `TokenMarketData` fallback from a profile for ecosystem tokens not in `/api/v1/market`. */
export function marketFromProfile(profile: TokenProfileData | null): TokenMarketData | null {
  if (profile === null || profile.mint === null || !isAddress(profile.mint)) return null;
  if (
    profile.priceUsd === null &&
    profile.change24hPct === null &&
    profile.marketCapUsd === null &&
    profile.volume24hUsd === null
  ) {
    return null;
  }
  return {
    mint: profile.mint,
    priceUsd: profile.priceUsd,
    change1hPct: null,
    change24hPct: profile.change24hPct,
    change7dPct: null,
    marketCapUsd: profile.marketCapUsd,
    volume24hUsd: profile.volume24hUsd,
    high24hUsd: null,
    low24hUsd: null,
    sparkline7d: null,
    observedAt: profile.observedAt,
  };
}

/** Compact supply figure (e.g., `594.18M`, `1.00B`), or `—` when unknown. */
export function formatSupply(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return "—";
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}

/** Signed percentage (e.g., `-80.9%`, `+11,095.6%`), or `—` when unknown. */
export function formatSignedPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const formatted =
    abs >= 1000
      ? abs.toLocaleString("en-US", { maximumFractionDigits: 1 })
      : abs >= 10
        ? abs.toFixed(1)
        : abs.toFixed(2);
  if (value > 0) return `+${formatted}%`;
  if (value < 0) return `-${formatted}%`;
  return "0.0%";
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Short calendar date from ISO string (e.g., `Jan 19, 2025`), or `null` when invalid. */
export function formatIsoDateShort(iso: string | null | undefined): string | null {
  if (iso === null || iso === undefined || iso.trim() === "") return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const mon = MONTHS[parsed.getUTCMonth()];
  if (mon === undefined) return null;
  return `${mon} ${parsed.getUTCDate()}, ${parsed.getUTCFullYear()}`;
}

/** Builds the validated project links list from a CoinGecko profile. */
export function projectProfileLinks(
  profile: TokenProfileData | null,
  coingeckoId: string | null,
  isSafe: (href: string) => boolean,
): readonly { readonly label: string; readonly href: string }[] {
  const cgFallback =
    coingeckoId !== null
      ? `https://www.coingecko.com/en/coins/${encodeURIComponent(coingeckoId)}`
      : null;
  return [
    { label: "Website", href: profile?.links.website ?? null },
    { label: "Whitepaper", href: profile?.links.whitepaper ?? null },
    { label: "X", href: profile?.links.x ?? null },
    { label: "Telegram", href: profile?.links.telegram ?? null },
    { label: "Discord", href: profile?.links.discord ?? null },
    { label: "GitHub", href: profile?.links.github ?? null },
    { label: "Reddit", href: profile?.links.reddit ?? null },
    { label: "CoinGecko", href: profile?.links.coingecko ?? cgFallback },
  ].filter(
    (item): item is { label: string; href: string } => item.href !== null && isSafe(item.href),
  );
}

const PROFILE_TTL_MS = 2 * 60_000;
const profileCache = new Map<string, { readonly data: TokenProfileData; readonly at: number }>();
const inflightProfile = new Map<string, Promise<TokenProfileData | null>>();

/** Memory-cached client loader for `GET /api/v1/tokens/:key/profile` (evicts <= 2m). */
export function fetchTokenProfileCached(key: string): Promise<TokenProfileData | null> {
  const normalized = key.trim();
  if (normalized.length === 0) return Promise.resolve(null);
  const now = Date.now();
  const hit = profileCache.get(normalized);
  if (hit !== undefined && now - hit.at < PROFILE_TTL_MS) {
    return Promise.resolve(hit.data);
  }
  const existing = inflightProfile.get(normalized);
  if (existing !== undefined) return existing;
  const req = fetch(`/api/v1/tokens/${encodeURIComponent(normalized)}/profile`, {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as TokenProfileData;
      profileCache.set(normalized, { data, at: Date.now() });
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightProfile.delete(normalized);
    });
  inflightProfile.set(normalized, req);
  return req;
}
