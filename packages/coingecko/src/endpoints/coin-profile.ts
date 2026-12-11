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
const MAX_DESC_CHARS = 320;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const TWITTER_HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/;

export interface CoinProfileLinks {
  readonly website: string | null;
  readonly x: string | null;
  readonly coingecko: string;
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
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly marketCapUsd: number | null;
  readonly fdvUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly solanaMint: Mint | null;
  readonly logoUrl: string | null;
  readonly description: string | null;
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

/** Strips HTML tags, decodes common entities, and truncates cleanly at <= 320 chars. */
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

function firstHttpsUrl(arr: unknown): string | null {
  if (!Array.isArray(arr)) return null;
  for (const item of arr) {
    const raw = str(item);
    if (raw === null || !raw.startsWith("https://")) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:") return parsed.href;
    } catch {}
  }
  return null;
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
  const platforms = rec(body["platforms"]);
  const rawMint = str(platforms?.["solana"]);
  const solanaMint = rawMint !== null && isAddress(rawMint) ? toMint(rawMint) : null;

  const linksRec = rec(body["links"]);
  const twitterHandle = str(linksRec?.["twitter_screen_name"]);
  const x =
    twitterHandle !== null && TWITTER_HANDLE_RE.test(twitterHandle)
      ? `https://x.com/${twitterHandle}`
      : null;

  const athDateRaw = str(rec(md?.["ath_date"])?.["usd"]);
  const athDate =
    athDateRaw !== null && Number.isFinite(Date.parse(athDateRaw)) ? athDateRaw : null;

  return {
    id,
    symbol: symbol.toUpperCase(),
    name,
    sentimentUpPct: nonNeg(body["sentiment_votes_up_percentage"]),
    sentimentDownPct: nonNeg(body["sentiment_votes_down_percentage"]),
    marketCapRank: pos(body["market_cap_rank"]),
    athUsd: pos(rec(md?.["ath"])?.["usd"]),
    athChangePct: num(rec(md?.["ath_change_percentage"])?.["usd"]),
    athDate,
    atlUsd: pos(rec(md?.["atl"])?.["usd"]),
    atlChangePct: num(rec(md?.["atl_change_percentage"])?.["usd"]),
    circulatingSupply: nonNeg(md?.["circulating_supply"]),
    totalSupply: nonNeg(md?.["total_supply"]),
    maxSupply: nonNeg(md?.["max_supply"]),
    priceUsd: pos(rec(md?.["current_price"])?.["usd"]),
    change24hPct: num(md?.["price_change_percentage_24h"]),
    marketCapUsd: nonNeg(rec(md?.["market_cap"])?.["usd"]),
    fdvUsd: nonNeg(rec(md?.["fully_diluted_valuation"])?.["usd"]),
    volume24hUsd: nonNeg(rec(md?.["total_volume"])?.["usd"]),
    solanaMint,
    logoUrl: cgLogo(rec(body["image"])),
    description: sanitizeDescription(rec(body["description"])?.["en"]),
    links: {
      website: firstHttpsUrl(linksRec?.["homepage"]),
      x,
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
