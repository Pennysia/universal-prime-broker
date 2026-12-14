/**
 * Per-token CoinGecko fundamentals & community sentiment from `/coins/{id}` (TTL 10m).
 * Strips HTML from descriptions (<= 320 chars), validates CSP logo URLs and Solana mints,
 * and caches strictly in memory (<= 24 h) with single-flight deduplication.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const COIN_PROFILE_TTL_MS = 10 * 60_000;
export const MAX_DESC_CHARS = 1600;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const TWITTER_HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/;
const TELEGRAM_HANDLE_RE = /^[A-Za-z0-9_]{3,64}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface CoinProfileLinks {
  readonly website: string | null;
  readonly whitepaper: string | null;
  readonly x: string | null;
  readonly telegram: string | null;
  readonly discord: string | null;
  readonly github: string | null;
  readonly reddit: string | null;
  readonly coingecko: string;
}

export interface CoinCommunityStats {
  readonly twitterFollowers: number | null;
  readonly telegramUsers: number | null;
  readonly redditSubscribers: number | null;
}

export interface CoinProfileData {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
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
  readonly solanaMint: Mint | null;
  readonly logoUrl: string | null;
  readonly description: string | null;
  readonly categories: readonly string[];
  readonly genesisDate: string | null;
  readonly watchlistUsers: number | null;
  readonly community: CoinCommunityStats;
  readonly links: CoinProfileLinks;
  readonly observedAt: UnixMs;
}

export type CoinProfileLoader = (
  coinId: string,
  priority: CgPriority,
) => Promise<CgResult<CoinProfileData>>;

export function coinProfileRequest(coinId: string): CgCallRequest {
  const id = encodeURIComponent(coinId);
  return {
    host: "coins",
    path: `/coins/${id}`,
    query: {
      localization: "false",
      tickers: "false",
      community_data: "true",
      developer_data: "false",
      sparkline: "false",
    },
    endpoint: "CG coins/{id}",
  };
}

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

/** Strips HTML tags, decodes common entities, and truncates cleanly at <= MAX_DESC_CHARS. */
export function sanitizeDescription(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const plain = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length === 0) return null;
  if (plain.length <= MAX_DESC_CHARS) return plain;
  const cut = plain.slice(0, MAX_DESC_CHARS - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 160 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function validHttpsUrl(raw: unknown, allowedHosts?: readonly string[]): string | null {
  const s = str(raw);
  if (s === null || !s.startsWith("https://")) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:") return null;
    if (allowedHosts !== undefined) {
      const host = parsed.hostname.toLowerCase();
      if (!allowedHosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function firstHttpsUrl(arr: unknown, allowedHosts?: readonly string[]): string | null {
  if (!Array.isArray(arr)) return null;
  for (const item of arr) {
    const href = validHttpsUrl(item, allowedHosts);
    if (href !== null) return href;
  }
  return null;
}

function parseCategories(arr: unknown): readonly string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const s = str(item);
    if (s === null || s.length > 64) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

function parseIsoDate(raw: unknown): string | null {
  const s = str(raw);
  if (s === null) return null;
  return Number.isFinite(Date.parse(s)) ? s : null;
}

function cgLogo(image: Record<string, unknown> | null): string | null {
  for (const key of ["large", "small", "thumb"]) {
    const url = str(image?.[key]);
    if (url?.startsWith(CG_IMAGE_PREFIX)) return url;
  }
  return null;
}

export function parseCoinProfile(json: unknown, observedAt: UnixMs): CoinProfileData | null {
  const body = rec(json);
  const id = str(body?.["id"]);
  const symbol = str(body?.["symbol"]);
  const name = str(body?.["name"]);
  if (body === null || id === null || symbol === null || name === null) return null;

  const md = rec(body["market_data"]);
  const cd = rec(body["community_data"]);
  const platforms = rec(body["platforms"]);
  const rawMint = str(platforms?.["solana"]);
  const solanaMint = rawMint !== null && isAddress(rawMint) ? toMint(rawMint) : null;

  const linksRec = rec(body["links"]);
  const twitterHandle = str(linksRec?.["twitter_screen_name"]);
  const x =
    twitterHandle !== null && TWITTER_HANDLE_RE.test(twitterHandle)
      ? `https://x.com/${twitterHandle}`
      : null;
  const telegramHandle = str(linksRec?.["telegram_channel_identifier"]);
  const telegram =
    telegramHandle !== null && TELEGRAM_HANDLE_RE.test(telegramHandle)
      ? `https://t.me/${telegramHandle}`
      : null;

  const rawGenesis = str(body["genesis_date"]);
  const genesisDate =
    rawGenesis !== null && ISO_DATE_RE.test(rawGenesis) && Number.isFinite(Date.parse(rawGenesis))
      ? rawGenesis
      : null;

  return {
    id,
    symbol: symbol.toUpperCase(),
    name,
    sentimentUpPct: nonNeg(body["sentiment_votes_up_percentage"]),
    sentimentDownPct: nonNeg(body["sentiment_votes_down_percentage"]),
    marketCapRank: pos(body["market_cap_rank"]),
    athUsd: pos(rec(md?.["ath"])?.["usd"]),
    athChangePct: num(rec(md?.["ath_change_percentage"])?.["usd"]),
    athDate: parseIsoDate(rec(md?.["ath_date"])?.["usd"]),
    atlUsd: pos(rec(md?.["atl"])?.["usd"]),
    atlChangePct: num(rec(md?.["atl_change_percentage"])?.["usd"]),
    atlDate: parseIsoDate(rec(md?.["atl_date"])?.["usd"]),
    circulatingSupply: nonNeg(md?.["circulating_supply"]),
    totalSupply: nonNeg(md?.["total_supply"]),
    maxSupply: nonNeg(md?.["max_supply"]),
    priceUsd: pos(rec(md?.["current_price"])?.["usd"]),
    change24hPct: num(md?.["price_change_percentage_24h"]),
    change7dPct: num(md?.["price_change_percentage_7d"]),
    change30dPct: num(md?.["price_change_percentage_30d"]),
    change1yPct: num(md?.["price_change_percentage_1y"]),
    marketCapUsd: nonNeg(rec(md?.["market_cap"])?.["usd"]),
    fdvUsd: nonNeg(rec(md?.["fully_diluted_valuation"])?.["usd"]),
    volume24hUsd: nonNeg(rec(md?.["total_volume"])?.["usd"]),
    solanaMint,
    logoUrl: cgLogo(rec(body["image"])),
    description: sanitizeDescription(rec(body["description"])?.["en"]),
    categories: parseCategories(body["categories"]),
    genesisDate,
    watchlistUsers: nonNeg(body["watchlist_portfolio_users"]),
    community: {
      twitterFollowers: nonNeg(cd?.["twitter_followers"]),
      telegramUsers: nonNeg(cd?.["telegram_channel_user_count"]),
      redditSubscribers: nonNeg(cd?.["reddit_subscribers"]),
    },
    links: {
      website: firstHttpsUrl(linksRec?.["homepage"]),
      whitepaper: validHttpsUrl(linksRec?.["whitepaper"]),
      x,
      telegram,
      discord: firstHttpsUrl(linksRec?.["chat_url"], ["discord.gg", "discord.com"]),
      github: firstHttpsUrl(rec(linksRec?.["repos_url"])?.["github"], ["github.com"]),
      reddit: validHttpsUrl(linksRec?.["subreddit_url"], ["reddit.com"]),
      coingecko: `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`,
    },
    observedAt,
  };
}

export function createCoinProfileLoader(call: CgCall, clock: Clock): CoinProfileLoader {
  const cache = createTtlCache<CoinProfileData>(clock, 200);
  const flight = singleFlight<CgResult<CoinProfileData>>();
  return (coinId, priority) => {
    const cleanId = coinId.trim().toLowerCase();
    if (!COIN_ID_RE.test(cleanId)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    const hit = cache.get(cleanId);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(cleanId, async () => {
      const res = await call(coinProfileRequest(cleanId), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseCoinProfile(res.json, clock.now());
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(cleanId, parsed, COIN_PROFILE_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
