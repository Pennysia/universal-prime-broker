/**
 * CoinGecko Demo+ Solana on-chain pool discovery loaders (memory-only cache <= 24 h):
 * - `GET [onchain]/search/pools?query=...&network=solana` (TTL 2 m)
 * - `GET [onchain]/networks/solana/pools?page=...` (TTL 2 m; Demo+ fallback for top pools)
 * Single-flight dedup; failures are never cached; missing numeric fields stay null.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const POOL_SEARCH_TTL_MS = 2 * 60_000;
export const TOP_POOLS_TTL_MS = 2 * 60_000;
const NETWORK_PREFIX = "solana_";
const MAX_POOLS = 20;
const MAX_QUERY_LEN = 100;
const MAX_PAGE = 10;

export interface SolanaPoolSearchItem {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly poolCreatedAt: UnixMs | null;
  readonly baseTokenMint: Mint | null;
  readonly quoteTokenMint: Mint | null;
}

export interface SolanaPoolListData {
  readonly pools: readonly SolanaPoolSearchItem[];
  readonly observedAt: UnixMs;
}

export type SolanaSearchPoolsLoader = (
  query: string,
  priority?: CgPriority,
) => Promise<CgResult<SolanaPoolListData>>;

export type SolanaTopPoolsLoader = (
  page?: number,
  priority?: CgPriority,
) => Promise<CgResult<SolanaPoolListData>>;

export type SolanaNetworkPoolsLoader = SolanaTopPoolsLoader;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

function parseSolanaRelMint(v: unknown): Mint | null {
  const id = str(rec(rec(v)?.["data"])?.["id"]);
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const addr = id.slice(NETWORK_PREFIX.length);
  return isAddress(addr) ? toMint(addr) : null;
}

function parseIsoMs(v: unknown): UnixMs | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
}

export function solanaSearchPoolsRequest(query: string): CgCallRequest {
  const clean = query.trim();
  if (clean.length === 0 || clean.length > MAX_QUERY_LEN) {
    throw new RangeError("solanaSearchPools: query must be 1..100 characters");
  }
  return {
    host: "onchain",
    path: "/search/pools",
    query: { query: clean, network: "solana" },
    endpoint: "CG onchain/search/pools",
  };
}

export function solanaTopPoolsRequest(page = 1): CgCallRequest {
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
    throw new RangeError("solanaTopPools: page must be 1..10");
  }
  return {
    host: "onchain",
    path: "/networks/solana/pools",
    query: { page: String(page) },
    endpoint: "CG onchain/networks/solana/pools",
  };
}

/** Parses JSON:API pool list from `/search/pools` or `/networks/solana/pools`. */
export function parseSolanaPoolList(json: unknown, observedAt: UnixMs): SolanaPoolListData | null {
  const list = rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const pools: SolanaPoolSearchItem[] = [];
  for (const row of list) {
    if (pools.length >= MAX_POOLS) break;
    const item = rec(row);
    const attrs = rec(item?.["attributes"]);
    const rels = rec(item?.["relationships"]);
    const poolAddress = str(attrs?.["address"]);
    const name = str(attrs?.["name"]);
    if (poolAddress === null || !isAddress(poolAddress) || name === null) continue;
    const chg = rec(attrs?.["price_change_percentage"]);
    const vol = rec(attrs?.["volume_usd"]);
    const tx24 = rec(rec(attrs?.["transactions"])?.["h24"]);
    pools.push({
      poolAddress,
      name,
      dex: str(rec(rec(rels?.["dex"])?.["data"])?.["id"]),
      priceUsd: pos(attrs?.["base_token_price_usd"]),
      change1hPct: num(chg?.["h1"]),
      change24hPct: num(chg?.["h24"]),
      volume24hUsd: nonNeg(vol?.["h24"]),
      reserveUsd: nonNeg(attrs?.["reserve_in_usd"]),
      fdvUsd: pos(attrs?.["fdv_usd"]),
      marketCapUsd: pos(attrs?.["market_cap_usd"]),
      buys24h: nonNeg(tx24?.["buys"]),
      sells24h: nonNeg(tx24?.["sells"]),
      poolCreatedAt: parseIsoMs(attrs?.["pool_created_at"]),
      baseTokenMint: parseSolanaRelMint(rels?.["base_token"]),
      quoteTokenMint: parseSolanaRelMint(rels?.["quote_token"]),
    });
  }
  return { pools, observedAt };
}

export function createSolanaSearchPoolsLoader(call: CgCall, clock: Clock): SolanaSearchPoolsLoader {
  const cache = createTtlCache<SolanaPoolListData>(clock, 64);
  const flight = singleFlight<CgResult<SolanaPoolListData>>();
  return (query, priority = "interactive") => {
    const clean = query.trim();
    if (clean.length === 0 || clean.length > MAX_QUERY_LEN) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const key = clean.toLowerCase();
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const res = await call(solanaSearchPoolsRequest(clean), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseSolanaPoolList(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, POOL_SEARCH_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createSolanaTopPoolsLoader(call: CgCall, clock: Clock): SolanaTopPoolsLoader {
  const cache = createTtlCache<SolanaPoolListData>(clock, 16);
  const flight = singleFlight<CgResult<SolanaPoolListData>>();
  return (page = 1, priority = "interactive") => {
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const key = `p:${page}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const res = await call(solanaTopPoolsRequest(page), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseSolanaPoolList(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, TOP_POOLS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
