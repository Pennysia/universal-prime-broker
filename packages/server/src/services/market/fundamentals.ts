/**
 * Per-token fundamentals aggregator (`GET /api/v1/tokens/:key/fundamentals`).
 * Combines CoinGecko Analyst+ `/supply_breakdown` + `/coins/{id}`, Immunefi public bounties,
 * RugCheck SPL security summary, and DefiLlama keyless Fees & Revenue history.
 * Memory-cached SWR <= 24 h; every section fails closed independently.
 */
import type { CoinSupplyBreakdownData } from "@upb/coingecko/endpoints/supply-breakdown";
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import { isAddress, type TokenInfo } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import { createFinancialsLoader } from "./fundamentals-financials";
import { createSecurityFundamentalsLoaders } from "./fundamentals-security";
import type {
  SupplyAllocationSegment,
  TokenFundamentalsResponse,
  TokenomicsData,
} from "./fundamentals-types";
import type { UniverseLoader } from "./universe";

const FUNDAMENTALS_FRESH_MS = 5 * 60_000;
const FUNDAMENTALS_STALE_MS = 20 * 60_000;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;

export interface FundamentalsLoaderDeps {
  readonly coingecko: Partial<Pick<CoinGeckoExtras, "coinSupplyBreakdown" | "coinProfile">>;
  readonly universe?: UniverseLoader;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
  readonly fetch?: typeof globalThis.fetch;
}

export interface FundamentalsLoader {
  load(key: string, signal?: AbortSignal): Promise<TokenFundamentalsResponse | null>;
}

/** Builds honest supply allocation donut slices from observed circulating / total / max supply. */
export function buildSupplySegments(input: {
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly nonCirculatingSupply: number | null;
}): SupplyAllocationSegment[] {
  const circ =
    input.circulatingSupply !== null && input.circulatingSupply >= 0
      ? input.circulatingSupply
      : null;
  const total = input.totalSupply !== null && input.totalSupply > 0 ? input.totalSupply : null;
  const max = input.maxSupply !== null && input.maxSupply > 0 ? input.maxSupply : null;
  const denominator = max !== null && (total === null || max >= total) ? max : total;
  if (denominator === null || denominator <= 0 || circ === null) return [];

  const clampedCirc = Math.min(circ, denominator);
  const lockedFromField =
    input.nonCirculatingSupply !== null && input.nonCirculatingSupply > 0
      ? input.nonCirculatingSupply
      : null;
  const lockedFromTotal =
    total !== null && total > clampedCirc ? Math.max(0, total - clampedCirc) : 0;
  const locked = Math.min(
    lockedFromField ?? lockedFromTotal,
    Math.max(0, denominator - clampedCirc),
  );
  const unissued =
    max !== null && total !== null && max > total
      ? Math.max(0, denominator - clampedCirc - locked)
      : 0;

  const out: SupplyAllocationSegment[] = [];
  if (clampedCirc > 0) {
    out.push({
      id: "circulating",
      label: "Circulating supply",
      amount: clampedCirc,
      pct: (clampedCirc / denominator) * 100,
    });
  }
  if (locked > 0) {
    out.push({
      id: "locked",
      label: "Locked / Non-circulating",
      amount: locked,
      pct: (locked / denominator) * 100,
    });
  }
  if (unissued > 0) {
    out.push({
      id: "unissued",
      label: "Unissued (to max supply)",
      amount: unissued,
      pct: (unissued / denominator) * 100,
    });
  }
  return out;
}

export function createFundamentalsLoader(deps: FundamentalsLoaderDeps): FundamentalsLoader {
  const reviewed = deps.tokens ?? REVIEWED_TOKENS;
  const byMint = new Map<string, TokenInfo>(reviewed.map((t) => [t.mint, t]));
  const bySymbol = new Map<string, TokenInfo>(reviewed.map((t) => [t.symbol.toUpperCase(), t]));
  const byCgId = new Map<string, TokenInfo>();
  for (const t of reviewed) {
    if (t.coingeckoId !== undefined && t.coingeckoId !== null) {
      byCgId.set(t.coingeckoId.toLowerCase(), t);
    }
  }

  const securityLoaders = createSecurityFundamentalsLoaders(deps.cache, deps.fetch);
  const financialsLoader = createFinancialsLoader(deps.cache, deps.fetch);
  const swr = deps.cache.create<TokenFundamentalsResponse | null>("token.fundamentals", {
    freshMs: FUNDAMENTALS_FRESH_MS,
    staleMs: FUNDAMENTALS_STALE_MS,
    maxEntries: 128,
  });

  async function resolve(
    rawKey: string,
    signal?: AbortSignal,
  ): Promise<{
    mint: string | null;
    symbol: string;
    name: string;
    coingeckoId: string | null;
  } | null> {
    const key = rawKey.trim();
    if (key.length === 0 || key.length > 128) return null;

    const rev = byMint.get(key) ?? bySymbol.get(key.toUpperCase()) ?? byCgId.get(key.toLowerCase());
    if (rev !== undefined) {
      return {
        mint: rev.mint,
        symbol: rev.symbol,
        name: rev.name,
        coingeckoId: rev.coingeckoId ?? null,
      };
    }

    if (deps.universe !== undefined) {
      const uni = await deps.universe
        .load({ limit: 300, ...(signal ? { signal } : {}) })
        .catch(() => null);
      const low = key.toLowerCase();
      const hit = uni?.tokens.find(
        (t) =>
          t.mint === key || t.symbol.toLowerCase() === low || t.coingeckoId?.toLowerCase() === low,
      );
      if (hit !== undefined) {
        return {
          mint: hit.mint,
          symbol: hit.symbol,
          name: hit.name,
          coingeckoId: hit.coingeckoId,
        };
      }
    }

    if (isAddress(key)) {
      return { mint: key, symbol: key.slice(0, 6), name: key.slice(0, 6), coingeckoId: null };
    }
    if (COIN_ID_RE.test(key.toLowerCase())) {
      const id = key.toLowerCase();
      return { mint: null, symbol: id.toUpperCase(), name: id, coingeckoId: id };
    }
    return null;
  }

  async function build(
    rawKey: string,
    signal?: AbortSignal,
  ): Promise<TokenFundamentalsResponse | null> {
    const target = await resolve(rawKey, signal);
    if (target === null) return null;

    const cgId = target.coingeckoId;
    const lookupKeys = [cgId, target.symbol, target.name];

    const [breakdownRes, profileRes, immunefi, rugcheck, financials] = await Promise.all([
      cgId !== null && deps.coingecko.coinSupplyBreakdown !== undefined
        ? deps.coingecko.coinSupplyBreakdown(cgId, "interactive").catch(() => null)
        : Promise.resolve(null),
      cgId !== null && deps.coingecko.coinProfile !== undefined
        ? deps.coingecko.coinProfile(cgId, "interactive").catch(() => null)
        : Promise.resolve(null),
      securityLoaders.loadImmunefi(lookupKeys, signal).catch(() => null),
      target.mint !== null
        ? securityLoaders.loadRugCheck(target.mint, signal).catch(() => null)
        : Promise.resolve(null),
      financialsLoader.loadFinancials(lookupKeys, signal).catch(() => null),
    ]);

    const bd: CoinSupplyBreakdownData | null = breakdownRes?.ok ? breakdownRes.value : null;
    const prof = profileRes?.ok ? profileRes.value : null;

    const circulatingSupply = bd?.circulatingSupply ?? prof?.circulatingSupply ?? null;
    const totalSupply = bd?.totalSupply ?? prof?.totalSupply ?? null;
    const maxSupply = prof?.maxSupply ?? null;
    const outstandingSupply = bd?.outstandingSupply ?? null;
    const nonCirculatingSupply = bd?.nonCirculatingSupply ?? null;

    const tokenomics: TokenomicsData = {
      circulatingSupply,
      totalSupply,
      maxSupply,
      outstandingSupply,
      nonCirculatingSupply,
      lastUpdated: bd?.lastUpdated ?? null,
      segments: buildSupplySegments({
        circulatingSupply,
        totalSupply,
        maxSupply,
        nonCirculatingSupply,
      }),
      wallets: bd?.wallets ?? [],
      source: bd !== null || prof !== null ? "coingecko" : null,
    };

    return {
      mint: target.mint,
      symbol: target.symbol,
      name: target.name,
      coingeckoId: cgId,
      tokenomics,
      security: { immunefi, rugcheck },
      financials,
      observedAt: deps.clock.now(),
    };
  }

  return {
    async load(rawKey, signal) {
      const normalized = rawKey.trim();
      if (normalized.length === 0 || normalized.length > 128) return null;
      const cacheKey = normalized.toLowerCase();
      const res = await swr.get(cacheKey, () => build(normalized, signal));
      if (
        res === null ||
        (res.tokenomics.source === null &&
          res.security.immunefi === null &&
          res.security.rugcheck === null &&
          res.financials === null)
      ) {
        swr.delete(cacheKey);
      }
      return res;
    },
  };
}
