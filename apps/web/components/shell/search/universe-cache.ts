import type { SearchableToken, TokenTier } from "./search-index";

export const UNIVERSE_CACHE_TTL_MS = 5 * 60_000;
const UNIVERSE_ENDPOINT = "/api/v1/tokens/universe?limit=1000";

export interface UniverseSearchToken extends SearchableToken {
  readonly tier: TokenTier;
  readonly verified?: boolean;
  readonly decimals?: number | null;
  readonly program?: "spl-token" | "token-2022" | null;
  readonly coingeckoId?: string | null;
  readonly change1hPct?: number | null;
  readonly change7dPct?: number | null;
  readonly marketCapUsd?: number | null;
  readonly volume24hUsd?: number | null;
  readonly high24hUsd?: number | null;
  readonly low24hUsd?: number | null;
  readonly sparkline7d?: readonly number[] | null;
  readonly hasPerp: boolean;
  readonly perpVenues: readonly string[];
  readonly maxPerpLeverage: number | null;
  readonly marketCapRank: number | null;
}

interface CacheEntry {
  readonly tokens: readonly UniverseSearchToken[];
  readonly fetchedAt: number;
}

let cached: CacheEntry | null = null;
let inflight: Promise<readonly UniverseSearchToken[] | null> | null = null;

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function leverageOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 2 ? value : null;
}

function decimalsOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 18
    ? value
    : null;
}

function sparklineOrNull(value: unknown): readonly number[] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const out: number[] = [];
  for (const pt of value) {
    if (typeof pt !== "number" || !Number.isFinite(pt) || pt <= 0) return null;
    out.push(pt);
  }
  return out;
}

function parseToken(raw: unknown): UniverseSearchToken | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const mint = typeof row["mint"] === "string" ? row["mint"].trim() : "";
  const symbol = typeof row["symbol"] === "string" ? row["symbol"].trim() : "";
  const name = typeof row["name"] === "string" ? row["name"].trim() : "";
  if (mint === "" || symbol === "" || name === "") return null;
  const tier: TokenTier = row["tier"] === "ecosystem" ? "ecosystem" : "reviewed";
  const logoUrl =
    typeof row["logoUrl"] === "string" && row["logoUrl"].trim() !== "" ? row["logoUrl"] : null;
  const coingeckoId =
    typeof row["coingeckoId"] === "string" && row["coingeckoId"].trim() !== ""
      ? row["coingeckoId"].trim()
      : null;
  const program =
    row["program"] === "token-2022"
      ? "token-2022"
      : row["program"] === "spl-token"
        ? "spl-token"
        : null;
  const perpVenues = Array.isArray(row["perpVenues"])
    ? row["perpVenues"].filter((v): v is string => typeof v === "string" && v !== "")
    : [];
  const hasPerp = row["hasPerp"] === true || perpVenues.length > 0;
  return {
    mint,
    symbol,
    name,
    logoUrl,
    decimals: decimalsOrNull(row["decimals"]),
    program,
    coingeckoId,
    priceUsd: finiteOrNull(row["priceUsd"]),
    change1hPct: finiteOrNull(row["change1hPct"]),
    change24hPct: finiteOrNull(row["change24hPct"]),
    change7dPct: finiteOrNull(row["change7dPct"]),
    marketCapUsd: finiteOrNull(row["marketCapUsd"]),
    volume24hUsd: finiteOrNull(row["volume24hUsd"]),
    high24hUsd: finiteOrNull(row["high24hUsd"]),
    low24hUsd: finiteOrNull(row["low24hUsd"]),
    sparkline7d: sparklineOrNull(row["sparkline7d"]),
    tier,
    ...(typeof row["verified"] === "boolean" ? { verified: row["verified"] } : {}),
    hasPerp,
    perpVenues,
    maxPerpLeverage: leverageOrNull(row["maxPerpLeverage"]),
    marketCapRank: finiteOrNull(row["marketCapRank"]),
  };
}

/** Parses `/api/v1/tokens/universe` payload defensively, dropping malformed entries. */
export function parseUniverseResponse(raw: unknown): readonly UniverseSearchToken[] | null {
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as Record<string, unknown>)["tokens"];
  if (!Array.isArray(list)) return null;
  const tokens: UniverseSearchToken[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const parsed = parseToken(item);
    if (parsed !== null && !seen.has(parsed.mint)) {
      seen.add(parsed.mint);
      tokens.push(parsed);
    }
  }
  return tokens;
}

export interface LoadSearchUniverseOptions {
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly signal?: AbortSignal;
}

/**
 * Lazily fetches the 200+ Solana token universe on first search open/focus and caches it in
 * module memory for 5 minutes. Deduplicates concurrent calls and fails closed on errors.
 */
export async function loadSearchUniverse(
  options: LoadSearchUniverseOptions = {},
): Promise<readonly UniverseSearchToken[] | null> {
  const now = options.now ?? (() => Date.now());
  if (cached !== null && now() - cached.fetchedAt < UNIVERSE_CACHE_TTL_MS) {
    return cached.tokens;
  }
  if (inflight !== null) return inflight;

  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const request = (async (): Promise<readonly UniverseSearchToken[] | null> => {
    try {
      // Never bind a single caller's unmount AbortSignal to the shared singleton inflight request.
      const response = await fetchFn(UNIVERSE_ENDPOINT, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) return cached?.tokens ?? null;
      const body: unknown = await response.json();
      const parsed = parseUniverseResponse(body);
      if (parsed === null) return cached?.tokens ?? null;
      cached = { tokens: parsed, fetchedAt: now() };
      return parsed;
    } catch {
      return cached?.tokens ?? null;
    } finally {
      inflight = null;
    }
  })();

  inflight = request;
  return request;
}

/** Merges curated reviewed tokens with lazily loaded Solana ecosystem tokens (deduped by mint). */
export function mergeUniverseTokens(
  reviewed: readonly SearchableToken[],
  universe: readonly UniverseSearchToken[] | null,
): SearchableToken[] {
  if (universe === null || universe.length === 0) {
    return reviewed.map((token) => ({
      ...token,
      tier: token.tier ?? "reviewed",
    }));
  }

  const byMint = new Map<string, UniverseSearchToken>();
  for (const entry of universe) byMint.set(entry.mint, entry);

  const merged: SearchableToken[] = [];
  const seen = new Set<string>();
  for (const token of reviewed) {
    seen.add(token.mint);
    const live = byMint.get(token.mint);
    merged.push({
      ...token,
      logoUrl: token.logoUrl ?? live?.logoUrl ?? null,
      priceUsd: token.priceUsd ?? live?.priceUsd ?? null,
      change24hPct: token.change24hPct ?? live?.change24hPct ?? null,
      tier: token.tier ?? "reviewed",
      hasPerp: token.hasPerp ?? live?.hasPerp ?? false,
      maxPerpLeverage: token.maxPerpLeverage ?? live?.maxPerpLeverage ?? null,
      ...(live?.perpVenues
        ? { perpVenues: live.perpVenues }
        : token.perpVenues
          ? { perpVenues: token.perpVenues }
          : {}),
    });
  }

  for (const entry of universe) {
    if (!seen.has(entry.mint)) {
      seen.add(entry.mint);
      merged.push(entry);
    }
  }
  return merged;
}

/** Clears the module-level universe cache (used in unit tests). */
export function resetSearchUniverseCache(): void {
  cached = null;
  inflight = null;
}
