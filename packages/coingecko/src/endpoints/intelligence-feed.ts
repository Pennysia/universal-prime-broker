/**
 * CoinGecko sectors, crypto news, and trending Solana pools loaders:
 * - `/coins/categories` (TTL 10m)
 * - `/news` (TTL 10m)
 * - `/networks/solana/trending_pools` (onchain host, TTL 3m)
 * Memory-only TTL cache (<= 24 h), single-flight; validates https:// links & CSP image hosts.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const CATEGORIES_TTL_MS = 10 * 60_000;
export const NEWS_TTL_MS = 10 * 60_000;
export const GUIDES_TTL_MS = 30 * 60_000;
export const TRENDING_POOLS_TTL_MS = 3 * 60_000;

const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";

export interface CategorySector {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly top3Logos: readonly string[];
}

export interface NewsArticle {
  readonly title: string;
  readonly url: string;
  readonly imageUrl: string | null;
  readonly sourceName: string | null;
  readonly author: string | null;
  readonly postedAt: UnixMs | null;
  readonly relatedCoinIds: readonly string[];
}

export interface TrendingSolanaPool {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly baseTokenMint: Mint | null;
}

export type CategoriesLoader = (
  priority: CgPriority,
) => Promise<CgResult<readonly CategorySector[]>>;
export type NewsLoader = (priority: CgPriority) => Promise<CgResult<readonly NewsArticle[]>>;
export type GuidesLoader = (priority: CgPriority) => Promise<CgResult<readonly NewsArticle[]>>;
export type TrendingPoolsLoader = (
  priority: CgPriority,
) => Promise<CgResult<readonly TrendingSolanaPool[]>>;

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

function httpsUrl(v: unknown): string | null {
  const raw = str(v);
  if (raw === null || !raw.startsWith("https://")) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function newsImageUrl(v: unknown): string | null {
  const safe = httpsUrl(v);
  if (safe === null) return null;
  return safe.startsWith(CG_ASSETS_PREFIX) || safe.startsWith(CG_IMAGE_PREFIX) ? safe : null;
}

function parseIsoMs(v: unknown): UnixMs | null {
  const raw = str(v);
  if (raw === null) return null;
  const ms = Date.parse(raw);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

function parseSolanaRelMint(v: unknown): Mint | null {
  const id = str(rec(rec(v)?.["data"])?.["id"]);
  if (id === null || !id.startsWith("solana_")) return null;
  const addr = id.slice("solana_".length);
  return isAddress(addr) ? toMint(addr) : null;
}

export const categoriesRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/coins/categories",
  query: { order: "market_cap_change_24h_desc" },
  endpoint: "CG coins/categories",
});

export const newsRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/news",
  query: {},
  endpoint: "CG news",
});

/** CoinGecko Learn editorial guides (`type=guides` requires `coin_id`; verified live 2026-12-13). */
export const guidesRequest = (coinId = "solana"): CgCallRequest => ({
  host: "coins",
  path: "/news",
  query: { coin_id: coinId, type: "guides", per_page: "12" },
  endpoint: "CG news/guides",
});

export const trendingPoolsRequest = (): CgCallRequest => ({
  host: "onchain",
  path: "/networks/solana/trending_pools",
  query: { page: "1" },
  endpoint: "CG solana/trending_pools",
});

export function parseCategories(json: unknown): CategorySector[] | null {
  if (!Array.isArray(json)) return null;
  const out: CategorySector[] = [];
  for (const row of json) {
    const c = rec(row);
    const id = str(c?.["id"]);
    const name = str(c?.["name"]);
    if (c === null || id === null || name === null) continue;
    const rawLogos = Array.isArray(c["top_3_coins"]) ? c["top_3_coins"] : [];
    const top3Logos = rawLogos
      .map((u) => str(u))
      .filter((u): u is string => u?.startsWith(CG_IMAGE_PREFIX) === true)
      .slice(0, 3);
    out.push({
      id,
      name,
      marketCapUsd: pos(c["market_cap"]),
      change24hPct: num(c["market_cap_change_24h"]),
      volume24hUsd: nonNeg(c["volume_24h"]),
      top3Logos,
    });
  }
  return out;
}

export function parseNews(json: unknown): NewsArticle[] | null {
  const list = Array.isArray(json) ? json : rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const out: NewsArticle[] = [];
  for (const row of list) {
    if (out.length >= 12) break;
    const item = rec(row);
    const title = str(item?.["title"]);
    const url = httpsUrl(item?.["url"]);
    if (item === null || title === null || url === null) continue;
    const relatedRaw = Array.isArray(item["related_coin_ids"]) ? item["related_coin_ids"] : [];
    const relatedCoinIds = relatedRaw
      .map((v) => str(v))
      .filter((v): v is string => v !== null)
      .slice(0, 8);
    out.push({
      title,
      url,
      imageUrl: newsImageUrl(item["image"]) ?? newsImageUrl(item["thumb_2x"]),
      sourceName: str(item["source_name"]),
      author: str(item["author"]),
      postedAt: parseIsoMs(item["posted_at"]),
      relatedCoinIds,
    });
  }
  return out;
}

export function parseTrendingPools(json: unknown): TrendingSolanaPool[] | null {
  const list = rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const out: TrendingSolanaPool[] = [];
  for (const row of list) {
    if (out.length >= 15) break;
    const item = rec(row);
    const attrs = rec(item?.["attributes"]);
    const rels = rec(item?.["relationships"]);
    const poolAddress = str(attrs?.["address"]);
    const name = str(attrs?.["name"]);
    if (poolAddress === null || !isAddress(poolAddress) || name === null) continue;
    const chg = rec(attrs?.["price_change_percentage"]);
    const vol = rec(attrs?.["volume_usd"]);
    const tx24 = rec(rec(attrs?.["transactions"])?.["h24"]);
    const dex = str(rec(rec(rels?.["dex"])?.["data"])?.["id"]);
    out.push({
      poolAddress,
      name,
      dex,
      priceUsd: pos(attrs?.["base_token_price_usd"]),
      change24hPct: num(chg?.["h24"]),
      volume24hUsd: nonNeg(vol?.["h24"]),
      reserveUsd: nonNeg(attrs?.["reserve_in_usd"]),
      buys24h: nonNeg(tx24?.["buys"]),
      sells24h: nonNeg(tx24?.["sells"]),
      baseTokenMint: parseSolanaRelMint(rels?.["base_token"]),
    });
  }
  return out;
}

function makeCachedLoader<T>(
  call: CgCall,
  clock: Clock,
  ttlMs: number,
  req: () => CgCallRequest,
  parse: (json: unknown) => T | null,
): (priority: CgPriority) => Promise<CgResult<T>> {
  const cache = createTtlCache<T>(clock, 2);
  const flight = singleFlight<CgResult<T>>();
  return (priority) => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(req(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parse(res.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, ttlMs);
      return { ok: true, value: parsed };
    });
  };
}

export const createCategoriesLoader = (call: CgCall, clock: Clock): CategoriesLoader =>
  makeCachedLoader(call, clock, CATEGORIES_TTL_MS, categoriesRequest, parseCategories);

export const createNewsLoader = (call: CgCall, clock: Clock): NewsLoader =>
  makeCachedLoader(call, clock, NEWS_TTL_MS, newsRequest, parseNews);

export const createGuidesLoader = (call: CgCall, clock: Clock): GuidesLoader =>
  makeCachedLoader(call, clock, GUIDES_TTL_MS, () => guidesRequest("solana"), parseNews);

export const createTrendingPoolsLoader = (call: CgCall, clock: Clock): TrendingPoolsLoader =>
  makeCachedLoader(call, clock, TRENDING_POOLS_TTL_MS, trendingPoolsRequest, parseTrendingPools);
