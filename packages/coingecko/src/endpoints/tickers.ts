/**
 * CoinGecko coin tickers & 2% orderbook depth loader (Demo+):
 * - `GET /coins/{id}/tickers?include_exchange_logo=true&depth=true` (TTL 3 m)
 * Ignores deprecated `trust_score`; caches strictly in memory (<= 24 h) with single-flight dedup.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const COIN_TICKERS_TTL_MS = 3 * 60_000;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";
const MAX_TICKERS = 50;

export interface CoinTickerEntry {
  readonly exchangeName: string;
  readonly exchangeId: string | null;
  readonly exchangeLogo: string | null;
  readonly base: string;
  readonly target: string;
  readonly pair: string;
  readonly lastUsd: number | null;
  readonly volumeUsd: number | null;
  readonly bidAskSpreadPct: number | null;
  readonly costToMoveUpUsd: number | null;
  readonly costToMoveDownUsd: number | null;
  readonly isAnomaly: boolean;
  readonly isStale: boolean;
  readonly tradeUrl: string | null;
  readonly lastTradedAt: UnixMs | null;
}

export interface CoinTickersData {
  readonly coinId: string;
  readonly tickers: readonly CoinTickerEntry[];
  readonly observedAt: UnixMs;
}

export type CoinTickersLoader = (
  coinId: string,
  priority?: CgPriority,
) => Promise<CgResult<CoinTickersData>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const nonNeg = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const pos = (v: unknown): number | null => {
  const n = nonNeg(v);
  return n !== null && n > 0 ? n : null;
};

function httpsUrl(v: unknown): string | null {
  const raw = str(v);
  if (raw === null || !raw.startsWith("https://")) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function cgLogoUrl(v: unknown): string | null {
  const safe = httpsUrl(v);
  if (safe === null) return null;
  return safe.startsWith(CG_IMAGE_PREFIX) || safe.startsWith(CG_ASSETS_PREFIX) ? safe : null;
}

function parseIsoMs(v: unknown): UnixMs | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
}

export function coinTickersRequest(coinId: string): CgCallRequest {
  const id = encodeURIComponent(coinId);
  return {
    host: "coins",
    path: `/coins/${id}/tickers`,
    query: {
      include_exchange_logo: "true",
      depth: "true",
    },
    endpoint: "CG coins/{id}/tickers",
  };
}

/** Parses `/coins/{id}/tickers`; ignores deprecated `trust_score`, null if malformed. */
export function parseCoinTickers(
  coinId: string,
  json: unknown,
  observedAt: UnixMs,
): CoinTickersData | null {
  const rawList = rec(json)?.["tickers"];
  if (!Array.isArray(rawList)) return null;

  const tickers: CoinTickerEntry[] = [];
  for (const row of rawList) {
    const item = rec(row);
    const market = rec(item?.["market"]);
    const exchangeName = str(market?.["name"]);
    const base = str(item?.["base"]);
    const target = str(item?.["target"]);
    if (item === null || exchangeName === null || base === null || target === null) continue;
    const convLast = rec(item["converted_last"]);
    const convVol = rec(item["converted_volume"]);
    tickers.push({
      exchangeName,
      exchangeId: str(market?.["identifier"]),
      exchangeLogo: cgLogoUrl(market?.["logo"]),
      base,
      target,
      pair: `${base}/${target}`,
      lastUsd: pos(convLast?.["usd"]),
      volumeUsd: nonNeg(convVol?.["usd"]),
      bidAskSpreadPct: nonNeg(item["bid_ask_spread_percentage"]),
      costToMoveUpUsd: nonNeg(item["cost_to_move_up_usd"]),
      costToMoveDownUsd: nonNeg(item["cost_to_move_down_usd"]),
      isAnomaly: item["is_anomaly"] === true,
      isStale: item["is_stale"] === true,
      tradeUrl: httpsUrl(item["trade_url"]),
      lastTradedAt: parseIsoMs(item["last_traded_at"]),
    });
  }
  tickers.sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1));
  return { coinId, tickers: tickers.slice(0, MAX_TICKERS), observedAt };
}

export function createCoinTickersLoader(call: CgCall, clock: Clock): CoinTickersLoader {
  const cache = createTtlCache<CoinTickersData>(clock, 200);
  const flight = singleFlight<CgResult<CoinTickersData>>();
  return (coinId, priority = "interactive") => {
    const cleanId = coinId.trim().toLowerCase();
    if (!COIN_ID_RE.test(cleanId)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    const hit = cache.get(cleanId);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(cleanId, async () => {
      const res = await call(coinTickersRequest(cleanId), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseCoinTickers(cleanId, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(cleanId, parsed, COIN_TICKERS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
