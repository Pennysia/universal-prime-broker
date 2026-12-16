/**
 * CoinGecko Analyst+ on-chain categories & category pools loaders (memory-only <= 24 h):
 * - `GET [onchain]/categories` (TTL 30 m)
 * - `GET [onchain]/categories/{category_id}/pools` (TTL 5 m)
 * Single-flight dedup; failures are never cached; missing numeric fields remain null.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const ONCHAIN_CATEGORIES_TTL_MS = 30 * 60_000;
export const ONCHAIN_CATEGORY_POOLS_TTL_MS = 5 * 60_000;
const CATEGORY_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_CATEGORIES = 100;
const MAX_POOLS = 30;
const SOLANA_PREFIX = "solana_";

export interface OnchainCategory {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly txCount24h: number | null;
  readonly volumeChange1hPct: number | null;
  readonly volumeChange24hPct: number | null;
}

export interface OnchainCategoriesData {
  readonly categories: readonly OnchainCategory[];
  readonly observedAt: UnixMs;
}

export interface OnchainCategoryPool {
  readonly poolAddress: string;
  readonly name: string;
  readonly network: string | null;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change5mPct?: number | null;
  readonly change1hPct?: number | null;
  readonly change6hPct?: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly marketCapUsd?: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly buyers24h?: number | null;
  readonly sellers24h?: number | null;
  readonly poolCreatedAt?: string | null;
  readonly baseTokenMint: Mint | null;
  readonly quoteTokenMint?: Mint | null;
}

export interface OnchainCategoryPoolsData {
  readonly categoryId: string;
  readonly pools: readonly OnchainCategoryPool[];
  readonly observedAt: UnixMs;
}

export type OnchainCategoriesLoader = (
  priority?: CgPriority,
) => Promise<CgResult<OnchainCategoriesData>>;

export type OnchainCategoryPoolsLoader = (
  categoryId: string,
  priority?: CgPriority,
) => Promise<CgResult<OnchainCategoryPoolsData>>;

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

function parseSolanaMint(v: unknown): Mint | null {
  const id = str(rec(rec(v)?.["data"])?.["id"]);
  if (id === null || !id.startsWith(SOLANA_PREFIX)) return null;
  const addr = id.slice(SOLANA_PREFIX.length);
  return isAddress(addr) ? toMint(addr) : null;
}

export const onchainCategoriesRequest = (): CgCallRequest => ({
  host: "onchain",
  path: "/categories",
  query: { sort: "h24_volume_usd_desc" },
  endpoint: "CG onchain/categories",
});

export function onchainCategoryPoolsRequest(categoryId: string): CgCallRequest {
  const category_id = encodeURIComponent(categoryId);
  return {
    host: "onchain",
    path: `/categories/${category_id}/pools`,
    query: { sort: "h24_volume_usd_desc" },
    endpoint: "CG onchain/categories/{category_id}/pools",
  };
}

/** Parses `[onchain]/categories` JSON:API payload; null if malformed. */
export function parseOnchainCategories(
  json: unknown,
  observedAt: UnixMs,
): OnchainCategoriesData | null {
  const list = rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const categories: OnchainCategory[] = [];
  for (const row of list) {
    if (categories.length >= MAX_CATEGORIES) break;
    const item = rec(row);
    const id = str(item?.["id"]);
    const attrs = rec(item?.["attributes"]);
    const name = str(attrs?.["name"]);
    if (id === null || name === null) continue;
    const volChg = rec(attrs?.["volume_change_percentage"]);
    categories.push({
      id,
      name,
      description: str(attrs?.["description"]),
      volume24hUsd: nonNeg(attrs?.["h24_volume_usd"]),
      reserveUsd: nonNeg(attrs?.["reserve_in_usd"]),
      fdvUsd: nonNeg(attrs?.["fdv_usd"]),
      txCount24h: nonNeg(attrs?.["h24_tx_count"]),
      volumeChange1hPct: num(volChg?.["h1"]),
      volumeChange24hPct: num(volChg?.["h24"]),
    });
  }
  return { categories, observedAt };
}

/** Parses `[onchain]/categories/{category_id}/pools` JSON:API payload; null if malformed. */
export function parseOnchainCategoryPools(
  categoryId: string,
  json: unknown,
  observedAt: UnixMs,
): OnchainCategoryPoolsData | null {
  const list = rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const pools: OnchainCategoryPool[] = [];
  for (const row of list) {
    if (pools.length >= MAX_POOLS) break;
    const item = rec(row);
    const attrs = rec(item?.["attributes"]);
    const rels = rec(item?.["relationships"]);
    const poolAddress = str(attrs?.["address"]);
    const name = str(attrs?.["name"]);
    if (poolAddress === null || name === null) continue;
    const chg = rec(attrs?.["price_change_percentage"]);
    const vol = rec(attrs?.["volume_usd"]);
    const tx24 = rec(rec(attrs?.["transactions"])?.["h24"]);
    const itemId = str(item?.["id"]);
    const relNet = str(rec(rec(rels?.["network"])?.["data"])?.["id"]);
    const prefixNet = itemId?.includes("_") ? (itemId.split("_")[0] ?? null) : null;
    const rawCreated = str(attrs?.["pool_created_at"]);
    const poolCreatedAt =
      rawCreated !== null && Number.isFinite(Date.parse(rawCreated)) ? rawCreated : null;
    pools.push({
      poolAddress,
      name,
      network: relNet ?? prefixNet,
      dex: str(rec(rec(rels?.["dex"])?.["data"])?.["id"]),
      priceUsd: pos(attrs?.["base_token_price_usd"]),
      change5mPct: num(chg?.["m5"]),
      change1hPct: num(chg?.["h1"]),
      change6hPct: num(chg?.["h6"]),
      change24hPct: num(chg?.["h24"]),
      volume24hUsd: nonNeg(vol?.["h24"]) ?? nonNeg(attrs?.["h24_volume_usd"]),
      reserveUsd: nonNeg(attrs?.["reserve_in_usd"]),
      fdvUsd: pos(attrs?.["fdv_usd"]),
      marketCapUsd: pos(attrs?.["market_cap_usd"]),
      buys24h: nonNeg(tx24?.["buys"]),
      sells24h: nonNeg(tx24?.["sells"]),
      buyers24h: nonNeg(tx24?.["buyers"]),
      sellers24h: nonNeg(tx24?.["sellers"]),
      poolCreatedAt,
      baseTokenMint: parseSolanaMint(rels?.["base_token"]),
      quoteTokenMint: parseSolanaMint(rels?.["quote_token"]),
    });
  }
  return { categoryId, pools, observedAt };
}

export function createOnchainCategoriesLoader(call: CgCall, clock: Clock): OnchainCategoriesLoader {
  const cache = createTtlCache<OnchainCategoriesData>(clock, 2);
  const flight = singleFlight<CgResult<OnchainCategoriesData>>();
  return (priority = "interactive") => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(onchainCategoriesRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseOnchainCategories(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, ONCHAIN_CATEGORIES_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createOnchainCategoryPoolsLoader(
  call: CgCall,
  clock: Clock,
): OnchainCategoryPoolsLoader {
  const cache = createTtlCache<OnchainCategoryPoolsData>(clock, 64);
  const flight = singleFlight<CgResult<OnchainCategoryPoolsData>>();
  return (categoryId, priority = "interactive") => {
    const clean = categoryId.trim().toLowerCase();
    if (!CATEGORY_ID_RE.test(clean)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    const hit = cache.get(clean);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(clean, async () => {
      const res = await call(onchainCategoryPoolsRequest(clean), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseOnchainCategoryPools(clean, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(clean, parsed, ONCHAIN_CATEGORY_POOLS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
