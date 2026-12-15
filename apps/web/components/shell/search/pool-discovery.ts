/**
 * Lazy memory-only loaders for GlobalSearch:
 * - `/api/v1/market/verified-mints` (6h in-memory cache — never touches disk/storage)
 * - `/api/v1/market/pool-search?q=...` (60s in-memory cache for unlisted Solana mints/pools)
 */
import { formatCompact } from "../../../lib/market/catalog";
import type { SearchResultItem } from "./search-index";

export const VERIFIED_MINTS_ENDPOINT = "/api/v1/market/verified-mints";
export const VERIFIED_MINTS_CACHE_TTL_MS = 6 * 60 * 60_000;
export const POOL_SEARCH_ENDPOINT = "/api/v1/market/pool-search";
export const POOL_SEARCH_CACHE_TTL_MS = 60_000;
export const POOL_SEARCH_MIN_QUERY_LEN = 2;
export const POOL_SEARCH_LOCAL_THRESHOLD = 2;

const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_POOL_CACHE = 32;
const MAX_POOL_ITEMS = 6;

export interface SearchPoolHit {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly baseTokenMint: string | null;
  readonly quoteTokenMint: string | null;
  readonly reviewedSymbol: string | null;
}

export interface DiscoveryFetchOptions {
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly signal?: AbortSignal;
}

const nonEmptyStr = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

const finiteNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Defensively parses `/api/v1/market/verified-mints` into a Set of base58 Solana mints. */
export function parseVerifiedMintsResponse(raw: unknown): ReadonlySet<string> | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const out = new Set<string>();
  if (Array.isArray(obj["mints"])) {
    for (const item of obj["mints"]) {
      const m = nonEmptyStr(item);
      if (m !== null && SOLANA_ADDRESS_RE.test(m)) out.add(m);
    }
    return out;
  }
  if (Array.isArray(obj["tokens"])) {
    for (const row of obj["tokens"]) {
      if (typeof row !== "object" || row === null) continue;
      const addr = nonEmptyStr((row as Record<string, unknown>)["address"]);
      if (addr !== null && SOLANA_ADDRESS_RE.test(addr)) out.add(addr);
    }
    return out;
  }
  return null;
}

/** Defensively parses `/api/v1/market/pool-search` into Solana pool hits. */
export function parsePoolSearchResponse(raw: unknown): readonly SearchPoolHit[] | null {
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as Record<string, unknown>)["pools"];
  if (!Array.isArray(list)) return null;
  const pools: SearchPoolHit[] = [];
  const seen = new Set<string>();
  for (const row of list) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    const poolAddress = nonEmptyStr(r["poolAddress"]);
    const name = nonEmptyStr(r["name"]);
    if (poolAddress === null || name === null || seen.has(poolAddress)) continue;
    seen.add(poolAddress);
    pools.push({
      poolAddress,
      name,
      dex: nonEmptyStr(r["dex"]),
      priceUsd: finiteNum(r["priceUsd"]),
      change24hPct: finiteNum(r["change24hPct"]),
      volume24hUsd: finiteNum(r["volume24hUsd"]),
      reserveUsd: finiteNum(r["reserveUsd"]),
      baseTokenMint: nonEmptyStr(r["baseTokenMint"]),
      quoteTokenMint: nonEmptyStr(r["quoteTokenMint"]),
      reviewedSymbol: nonEmptyStr(r["reviewedSymbol"]),
    });
  }
  return pools;
}

/** True when GlobalSearch should lazily query `/api/v1/market/pool-search`. */
export function shouldFetchUnlistedPools(query: string, localTokenMatchCount: number): boolean {
  const trimmed = query.trim();
  if (trimmed.length < POOL_SEARCH_MIN_QUERY_LEN) return false;
  return localTokenMatchCount <= POOL_SEARCH_LOCAL_THRESHOLD || SOLANA_ADDRESS_RE.test(trimmed);
}

/** Maps Solana pool search hits to clickable `/t/[mint]` search result rows (deduped by mint). */
export function poolHitsToSearchItems(
  pools: readonly SearchPoolHit[],
  existingMints?: ReadonlySet<string>,
): readonly SearchResultItem[] {
  const items: SearchResultItem[] = [];
  const seenMints = new Set<string>();
  for (const pool of pools) {
    if (items.length >= MAX_POOL_ITEMS) break;
    const mint = pool.baseTokenMint;
    if (mint === null || seenMints.has(mint)) continue;
    if (existingMints?.has(mint)) continue;
    seenMints.add(mint);
    const meta: string[] = [];
    if (pool.dex !== null) meta.push(pool.dex.replace(/[-_]+/g, " "));
    if (pool.reserveUsd !== null) meta.push(`Liq ${formatCompact(pool.reserveUsd)}`);
    if (pool.volume24hUsd !== null) meta.push(`Vol ${formatCompact(pool.volume24hUsd)}`);
    items.push({
      id: `pool-${pool.poolAddress}`,
      kind: "pool",
      label: pool.name,
      sublabel: meta.join(" · ") || `${mint.slice(0, 4)}…${mint.slice(-4)}`,
      href: `/t/${encodeURIComponent(mint)}`,
      badge: pool.dex ?? "Pool",
      score: 500 - items.length,
      pool: {
        poolAddress: pool.poolAddress,
        dex: pool.dex,
        priceUsd: pool.priceUsd,
        change24hPct: pool.change24hPct,
        reserveUsd: pool.reserveUsd,
        volume24hUsd: pool.volume24hUsd,
        baseTokenMint: mint,
      },
    });
  }
  return items;
}

/* ----------------------------- memory-only caches (never disk) ----------------------------- */

let verifiedCache: { readonly mints: ReadonlySet<string>; readonly fetchedAt: number } | null =
  null;
let verifiedInflight: Promise<ReadonlySet<string> | null> | null = null;

export async function loadVerifiedMints(
  options: DiscoveryFetchOptions = {},
): Promise<ReadonlySet<string> | null> {
  const now = options.now ?? (() => Date.now());
  if (verifiedCache !== null && now() - verifiedCache.fetchedAt < VERIFIED_MINTS_CACHE_TTL_MS) {
    return verifiedCache.mints;
  }
  if (verifiedInflight !== null) return verifiedInflight;

  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const req = (async (): Promise<ReadonlySet<string> | null> => {
    try {
      const res = await fetchFn(VERIFIED_MINTS_ENDPOINT, {
        headers: { accept: "application/json" },
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!res.ok) return verifiedCache?.mints ?? null;
      const body: unknown = await res.json();
      const parsed = parseVerifiedMintsResponse(body);
      if (parsed === null) return verifiedCache?.mints ?? null;
      if (parsed.size > 0) verifiedCache = { mints: parsed, fetchedAt: now() };
      return parsed;
    } catch {
      return verifiedCache?.mints ?? null;
    } finally {
      verifiedInflight = null;
    }
  })();

  verifiedInflight = req;
  return req;
}

export function resetVerifiedMintsCache(): void {
  verifiedCache = null;
  verifiedInflight = null;
}

const poolCache = new Map<
  string,
  { readonly pools: readonly SearchPoolHit[]; readonly fetchedAt: number }
>();

export async function searchUnlistedPools(
  query: string,
  options: DiscoveryFetchOptions = {},
): Promise<readonly SearchPoolHit[] | null> {
  const clean = query.trim();
  if (clean.length < POOL_SEARCH_MIN_QUERY_LEN) return [];
  const now = options.now ?? (() => Date.now());
  const key = clean.toLowerCase();
  const hit = poolCache.get(key);
  if (hit !== undefined && now() - hit.fetchedAt < POOL_SEARCH_CACHE_TTL_MS) {
    return hit.pools;
  }
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  try {
    const res = await fetchFn(`${POOL_SEARCH_ENDPOINT}?q=${encodeURIComponent(clean)}`, {
      headers: { accept: "application/json" },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const parsed = parsePoolSearchResponse(body);
    if (parsed === null) return null;
    if (poolCache.size >= MAX_POOL_CACHE) {
      const firstKey = poolCache.keys().next().value;
      if (firstKey !== undefined) poolCache.delete(firstKey);
    }
    poolCache.set(key, { pools: parsed, fetchedAt: now() });
    return parsed;
  } catch {
    return null;
  }
}

export function resetPoolSearchCache(): void {
  poolCache.clear();
}
