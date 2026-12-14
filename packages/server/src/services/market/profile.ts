/**
 * Per-token CoinGecko fundamentals & sentiment loader (`GET /api/v1/tokens/:key/profile`).
 * Accepts a symbol (case-insensitive against reviewed or universe), Solana mint, or coingeckoId.
 * Returns null (404) if genuinely unknown/invalid; caches in memory SWR <= 24 h.
 */
import type {
  CoinCommunityStats,
  CoinProfileData,
  CoinProfileLinks,
} from "@upb/coingecko/endpoints/coin-profile";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import {
  isAddress,
  type Mint,
  type TokenInfo,
  mint as toMint,
  type UnixMs,
} from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import type { TokenTier, UniverseLoader } from "./universe";

const PROFILE_FRESH_MS = 2 * 60_000;
const PROFILE_STALE_MS = 10 * 60_000;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;

export interface TokenProfileResponse {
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
  readonly atlDate: string | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly change30dPct: number | null;
  readonly change1yPct: number | null;
  readonly marketCapUsd: number | null;
  readonly fdvUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly description: string | null;
  readonly categories: readonly string[];
  readonly genesisDate: string | null;
  readonly watchlistUsers: number | null;
  readonly community: CoinCommunityStats;
  readonly links: Omit<CoinProfileLinks, "coingecko"> & { readonly coingecko: string | null };
  readonly observedAt: UnixMs;
  readonly source: "coingecko" | "catalog";
}

export interface ProfileLoaderDeps {
  readonly coingecko: Partial<
    Pick<CoinGeckoExtras, "coinProfile" | "solanaPlatformIndex" | "solanaTokenInfo">
  >;
  readonly universe?: UniverseLoader;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

export interface ProfileLoader {
  load(key: string, signal?: AbortSignal): Promise<TokenProfileResponse | null>;
}

interface ResolvedTarget {
  tier: TokenTier;
  mint: string | null;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  program: "spl-token" | "token-2022" | null;
  logoUrl: string | null;
  coingeckoId: string | null;
  description?: string | null;
  website?: string | null;
  x?: string | null;
  telegram?: string | null;
  discord?: string | null;
  fromOnchain?: boolean;
}

function mergeProfile(
  target: ResolvedTarget,
  cg: CoinProfileData | null,
  observedAt: UnixMs,
): TokenProfileResponse {
  const cgId = cg?.id ?? target.coingeckoId;
  return {
    tier: target.tier,
    mint: target.mint ?? cg?.solanaMint ?? null,
    symbol: target.symbol ?? cg?.symbol ?? "",
    name: target.name ?? cg?.name ?? "",
    decimals: target.decimals,
    program: target.program,
    logoUrl: target.logoUrl ?? cg?.logoUrl ?? null,
    coingeckoId: cgId,
    sentimentUpPct: cg?.sentimentUpPct ?? null,
    sentimentDownPct: cg?.sentimentDownPct ?? null,
    marketCapRank: cg?.marketCapRank ?? null,
    athUsd: cg?.athUsd ?? null,
    athChangePct: cg?.athChangePct ?? null,
    athDate: cg?.athDate ?? null,
    atlUsd: cg?.atlUsd ?? null,
    atlChangePct: cg?.atlChangePct ?? null,
    atlDate: cg?.atlDate ?? null,
    circulatingSupply: cg?.circulatingSupply ?? null,
    totalSupply: cg?.totalSupply ?? null,
    maxSupply: cg?.maxSupply ?? null,
    priceUsd: cg?.priceUsd ?? null,
    change24hPct: cg?.change24hPct ?? null,
    change7dPct: cg?.change7dPct ?? null,
    change30dPct: cg?.change30dPct ?? null,
    change1yPct: cg?.change1yPct ?? null,
    marketCapUsd: cg?.marketCapUsd ?? null,
    fdvUsd: cg?.fdvUsd ?? null,
    volume24hUsd: cg?.volume24hUsd ?? null,
    description: cg?.description ?? target.description ?? null,
    categories: cg?.categories ?? [],
    genesisDate: cg?.genesisDate ?? null,
    watchlistUsers: cg?.watchlistUsers ?? null,
    community: cg?.community ?? {
      twitterFollowers: null,
      telegramUsers: null,
      redditSubscribers: null,
    },
    links: {
      website: cg?.links.website ?? target.website ?? null,
      whitepaper: cg?.links.whitepaper ?? null,
      x: cg?.links.x ?? target.x ?? null,
      telegram: cg?.links.telegram ?? target.telegram ?? null,
      discord: cg?.links.discord ?? target.discord ?? null,
      github: cg?.links.github ?? null,
      reddit: cg?.links.reddit ?? null,
      coingecko:
        cg?.links.coingecko ??
        (cgId !== null ? `https://www.coingecko.com/en/coins/${encodeURIComponent(cgId)}` : null),
    },
    observedAt,
    source: cg !== null || target.fromOnchain === true ? "coingecko" : "catalog",
  };
}

export function createProfileLoader(deps: ProfileLoaderDeps): ProfileLoader {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const byMint = new Map<string, TokenInfo>();
  const bySymbol = new Map<string, TokenInfo>();
  const byCgId = new Map<string, TokenInfo>();
  for (const t of tokens) {
    byMint.set(t.mint, t);
    bySymbol.set(t.symbol.toLowerCase(), t);
    if (t.coingeckoId !== null) byCgId.set(t.coingeckoId.toLowerCase(), t);
  }

  const swr = deps.cache.create<TokenProfileResponse>("market.profile", {
    freshMs: PROFILE_FRESH_MS,
    staleMs: PROFILE_STALE_MS,
    maxEntries: 250,
  });

  async function resolveKey(rawKey: string, signal?: AbortSignal): Promise<ResolvedTarget | null> {
    const key = rawKey.trim();
    if (key.length === 0 || key.length > 128) return null;
    const lower = key.toLowerCase();

    const rev = byMint.get(key) ?? bySymbol.get(lower) ?? byCgId.get(lower);
    if (rev !== undefined) {
      return {
        tier: "reviewed",
        mint: rev.mint,
        symbol: rev.symbol,
        name: rev.name,
        decimals: rev.decimals,
        program: rev.program,
        logoUrl: rev.logoUrl,
        coingeckoId: rev.coingeckoId,
      };
    }

    if (isAddress(key)) {
      if (deps.coingecko.solanaPlatformIndex !== undefined) {
        const idx = await deps.coingecko.solanaPlatformIndex("interactive").catch(() => null);
        const found = idx?.ok ? idx.value.byMint.get(toMint(key) as Mint) : undefined;
        if (found !== undefined) {
          return {
            tier: "ecosystem",
            mint: key,
            symbol: found.symbol,
            name: found.name,
            decimals: null,
            program: null,
            logoUrl: null,
            coingeckoId: found.id,
          };
        }
      }
      if (deps.coingecko.solanaTokenInfo !== undefined) {
        const infoRes = await deps.coingecko.solanaTokenInfo
          .load(toMint(key) as Mint, "interactive")
          .catch(() => null);
        const info = infoRes?.ok ? infoRes.value : null;
        if (info !== null && info.symbol !== null && info.name !== null) {
          return {
            tier: "ecosystem",
            mint: key,
            symbol: info.symbol,
            name: info.name,
            decimals: info.decimals,
            program: null,
            logoUrl: info.imageUrl,
            coingeckoId: info.coingeckoCoinId,
            description: info.description,
            website: info.websites[0] ?? null,
            x: info.twitterHandle !== null ? `https://x.com/${info.twitterHandle}` : null,
            telegram: info.telegramHandle !== null ? `https://t.me/${info.telegramHandle}` : null,
            discord: info.discordUrl,
            fromOnchain: true,
          };
        }
      }
      return null;
    }

    if (deps.universe !== undefined) {
      const uni = await deps.universe
        .load({ limit: 500, ...(signal ? { signal } : {}) })
        .catch(() => null);
      const match = uni?.tokens.find(
        (t) => t.symbol.toLowerCase() === lower || t.coingeckoId?.toLowerCase() === lower,
      );
      if (match !== undefined) {
        return {
          tier: match.tier,
          mint: match.mint,
          symbol: match.symbol,
          name: match.name,
          decimals: match.decimals,
          program: match.program,
          logoUrl: match.logoUrl,
          coingeckoId: match.coingeckoId,
        };
      }
    }

    if (COIN_ID_RE.test(lower)) {
      return {
        tier: "ecosystem",
        mint: null,
        symbol: null,
        name: null,
        decimals: null,
        program: null,
        logoUrl: null,
        coingeckoId: lower,
      };
    }
    return null;
  }

  return {
    async load(rawKey, signal) {
      const target = await resolveKey(rawKey, signal);
      if (target === null) return null;
      const cacheKey = target.mint ?? target.coingeckoId ?? rawKey.toLowerCase();
      try {
        return await swr.get(cacheKey, async () => {
          let cgProfile: CoinProfileData | null = null;
          if (target.coingeckoId !== null && deps.coingecko.coinProfile !== undefined) {
            const res = await deps.coingecko
              .coinProfile(target.coingeckoId, "interactive")
              .catch(() => null);
            if (res?.ok) cgProfile = res.value;
          }
          if (cgProfile === null && target.symbol === null) {
            throw new Error("profile_not_found");
          }
          return mergeProfile(target, cgProfile, deps.clock.now());
        });
      } catch {
        return null;
      }
    },
  };
}
