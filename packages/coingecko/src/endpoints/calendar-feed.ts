/**
 * CoinGecko Pro calendar & catalyst loaders:
 * - `/news?coin_id=<id>&per_page=20` (per-token news catalysts, TTL 10m)
 * - `/news?per_page=20&page=1..2` (broad market news feed, TTL 10m)
 * - `/coins/list/new` (latest 200 CoinGecko coin listings with `activated_at`, TTL 15m)
 * Strictly in-memory TTL caches (<= 24 h), single-flight deduplication, https:// & CSP URL validation.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";
import type { NewsArticle } from "./intelligence-feed";

export const COIN_NEWS_TTL_MS = 10 * 60_000;
export const MARKET_NEWS_TTL_MS = 10 * 60_000;
export const NEW_COINS_LIST_TTL_MS = 15 * 60_000;

const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";

export interface NewCoinListing {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly activatedAt: UnixMs;
}

export type CoinNewsLoader = (
  coinId: string,
  priority: CgPriority,
) => Promise<CgResult<readonly NewsArticle[]>>;

export type MarketNewsFeedLoader = (
  priority: CgPriority,
) => Promise<CgResult<readonly NewsArticle[]>>;

export type NewCoinsListLoader = (
  priority: CgPriority,
) => Promise<CgResult<readonly NewCoinListing[]>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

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

export function coinNewsRequest(coinId: string, page = 1): CgCallRequest {
  return {
    host: "coins",
    path: "/news",
    query: { coin_id: coinId, per_page: "20", page: String(page) },
    endpoint: "CG news/coin",
  };
}

export function marketNewsPageRequest(page: number): CgCallRequest {
  return {
    host: "coins",
    path: "/news",
    query: { per_page: "20", page: String(page) },
    endpoint: "CG news/page",
  };
}

export function newCoinsListRequest(): CgCallRequest {
  return {
    host: "coins",
    path: "/coins/list/new",
    query: {},
    endpoint: "CG coins/list/new",
  };
}

export function parseNewsBatch(json: unknown, maxItems = 20): NewsArticle[] | null {
  const list = Array.isArray(json) ? json : rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const out: NewsArticle[] = [];
  for (const row of list) {
    if (out.length >= maxItems) break;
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

export function parseNewCoinsList(json: unknown): NewCoinListing[] | null {
  if (!Array.isArray(json)) return null;
  const out: NewCoinListing[] = [];
  for (const row of json) {
    if (out.length >= 200) break;
    const item = rec(row);
    const id = str(item?.["id"]);
    const symbol = str(item?.["symbol"]);
    const name = str(item?.["name"]);
    const rawSec = item?.["activated_at"];
    const sec = typeof rawSec === "number" && Number.isFinite(rawSec) ? rawSec : null;
    if (id === null || symbol === null || name === null || sec === null || sec <= 0) continue;
    const ms = Math.round(sec * 1_000);
    if (!Number.isSafeInteger(ms)) continue;
    out.push({ id, symbol: symbol.toUpperCase(), name, activatedAt: unixMs(ms) });
  }
  return out;
}

export function createCoinNewsLoader(call: CgCall, clock: Clock): CoinNewsLoader {
  const cache = createTtlCache<readonly NewsArticle[]>(clock, 48);
  const flight = singleFlight<CgResult<readonly NewsArticle[]>>();
  return (coinId, priority) => {
    const clean = coinId.trim().toLowerCase();
    if (!COIN_ID_RE.test(clean)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    const hit = cache.get(clean);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(clean, async () => {
      const res = await call(coinNewsRequest(clean, 1), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseNewsBatch(res.json, 20);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(clean, parsed, COIN_NEWS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createMarketNewsFeedLoader(call: CgCall, clock: Clock): MarketNewsFeedLoader {
  const cache = createTtlCache<readonly NewsArticle[]>(clock, 2);
  const flight = singleFlight<CgResult<readonly NewsArticle[]>>();
  return (priority) => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const [p1, p2] = await Promise.all([
        call(marketNewsPageRequest(1), priority),
        call(marketNewsPageRequest(2), priority),
      ]);
      if (!p1.ok && !p2.ok) {
        return { ok: false, reason: p1.reason, retryAt: p1.retryAt };
      }
      const combined: NewsArticle[] = [];
      const seen = new Set<string>();
      for (const res of [p1, p2]) {
        if (!res.ok) continue;
        const batch = parseNewsBatch(res.json, 20);
        if (batch === null) continue;
        for (const item of batch) {
          if (seen.has(item.url)) continue;
          seen.add(item.url);
          combined.push(item);
        }
      }
      if (combined.length === 0) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", combined, MARKET_NEWS_TTL_MS);
      return { ok: true, value: combined };
    });
  };
}

export function createNewCoinsListLoader(call: CgCall, clock: Clock): NewCoinsListLoader {
  const cache = createTtlCache<readonly NewCoinListing[]>(clock, 2);
  const flight = singleFlight<CgResult<readonly NewCoinListing[]>>();
  return (priority) => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(newCoinsListRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseNewCoinsList(res.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, NEW_COINS_LIST_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
