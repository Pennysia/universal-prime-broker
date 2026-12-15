/**
 * Solana ecosystem token universe loaders from CoinGecko:
 * - `/coins/list?include_platform=true` (TTL 6h) -> `byCoinId` and `byMint` Solana maps
 * - `/coins/markets?category=solana-ecosystem&per_page=250` (pages 1–2, TTL 10m) -> up to 500 live Solana coins
 * Strictly in-memory TTL cache (<= 24 h), single-flight; validates base58 Solana mints & CSP logos.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const COIN_LIST_TTL_MS = 6 * 60 * 60_000;
export const ECOSYSTEM_TTL_MS = 10 * 60_000;

const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const MAX_SPARKLINE_POINTS = 500;

export interface SolanaCoinMeta {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
}

export interface SolanaPlatformIndex {
  readonly byCoinId: ReadonlyMap<string, Mint>;
  readonly byMint: ReadonlyMap<Mint, SolanaCoinMeta>;
  readonly observedAt: UnixMs;
}

export interface EcosystemCoin {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly marketCapRank: number | null;
  readonly volume24hUsd: number | null;
  readonly high24hUsd: number | null;
  readonly low24hUsd: number | null;
  readonly sparkline7d: readonly number[] | null;
  readonly observedAt: UnixMs | null;
}

export type SolanaPlatformIndexLoader = (
  priority: CgPriority,
) => Promise<CgResult<SolanaPlatformIndex>>;

export type SolanaEcosystemLoader = (
  priority: CgPriority,
) => Promise<CgResult<readonly EcosystemCoin[]>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

function parseSparkline(v: unknown): number[] | null {
  const prices = rec(v)?.["price"];
  if (!Array.isArray(prices) || prices.length < 2 || prices.length > MAX_SPARKLINE_POINTS) {
    return null;
  }
  const out: number[] = [];
  for (const pt of prices) {
    if (typeof pt !== "number" || !Number.isFinite(pt) || pt <= 0) return null;
    out.push(pt);
  }
  return out;
}

function parseIsoMs(v: unknown): UnixMs | null {
  const raw = str(v);
  if (raw === null) return null;
  const ms = Date.parse(raw);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

export const coinsListRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/coins/list",
  query: { include_platform: "true" },
  endpoint: "CG coins/list",
});

const ECOSYSTEM_PAGE_SIZE = 250;
const ECOSYSTEM_MAX_PAGES = 2;

export const solanaEcosystemRequest = (page = 1): CgCallRequest => ({
  host: "coins",
  path: "/coins/markets",
  query: {
    vs_currency: "usd",
    category: "solana-ecosystem",
    order: "market_cap_desc",
    per_page: String(ECOSYSTEM_PAGE_SIZE),
    page: String(page),
    sparkline: "true",
    price_change_percentage: "1h,24h,7d",
  },
  endpoint: `CG coins/markets solana-ecosystem p${page}`,
});

/** Extracts strictly valid base58 Solana mints from `/coins/list?include_platform=true`. */
export function parseSolanaPlatformIndex(
  json: unknown,
  observedAt: UnixMs,
): SolanaPlatformIndex | null {
  if (!Array.isArray(json)) return null;
  const byCoinId = new Map<string, Mint>();
  const byMint = new Map<Mint, SolanaCoinMeta>();
  for (const row of json) {
    const c = rec(row);
    const id = str(c?.["id"]);
    const symbol = str(c?.["symbol"]);
    const name = str(c?.["name"]);
    const rawSol = str(rec(c?.["platforms"])?.["solana"]);
    if (id === null || symbol === null || name === null || rawSol === null || !isAddress(rawSol)) {
      continue;
    }
    const addr = toMint(rawSol);
    byCoinId.set(id, addr);
    if (!byMint.has(addr)) {
      byMint.set(addr, { id, symbol: symbol.toUpperCase(), name });
    }
  }
  return { byCoinId, byMint, observedAt };
}

/** Parses top 200 live Solana ecosystem coins from `/coins/markets?category=solana-ecosystem`. */
export function parseSolanaEcosystem(json: unknown): EcosystemCoin[] | null {
  if (!Array.isArray(json)) return null;
  const out: EcosystemCoin[] = [];
  for (const row of json) {
    const c = rec(row);
    const id = str(c?.["id"]);
    const symbol = str(c?.["symbol"]);
    const name = str(c?.["name"]);
    if (c === null || id === null || symbol === null || name === null) continue;
    const rawLogo = str(c["image"]);
    const logoUrl = rawLogo?.startsWith(CG_IMAGE_PREFIX) ? rawLogo : null;
    out.push({
      id,
      symbol: symbol.toUpperCase(),
      name,
      logoUrl,
      priceUsd: pos(c["current_price"]),
      change1hPct: num(c["price_change_percentage_1h_in_currency"]),
      change24hPct:
        num(c["price_change_percentage_24h_in_currency"]) ?? num(c["price_change_percentage_24h"]),
      change7dPct: num(c["price_change_percentage_7d_in_currency"]),
      marketCapUsd: nonNeg(c["market_cap"]),
      marketCapRank: pos(c["market_cap_rank"]),
      volume24hUsd: nonNeg(c["total_volume"]),
      high24hUsd: pos(c["high_24h"]),
      low24hUsd: pos(c["low_24h"]),
      sparkline7d: parseSparkline(c["sparkline_in_7d"]),
      observedAt: parseIsoMs(c["last_updated"]),
    });
  }
  return out;
}

export function createSolanaPlatformIndexLoader(
  call: CgCall,
  clock: Clock,
): SolanaPlatformIndexLoader {
  const cache = createTtlCache<SolanaPlatformIndex>(clock, 2);
  const flight = singleFlight<CgResult<SolanaPlatformIndex>>();
  return (priority) => {
    const hit = cache.get("solana-platforms");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("solana-platforms", async () => {
      const res = await call(coinsListRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseSolanaPlatformIndex(res.json, clock.now());
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("solana-platforms", parsed, COIN_LIST_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}

export function createSolanaEcosystemLoader(call: CgCall, clock: Clock): SolanaEcosystemLoader {
  const cache = createTtlCache<readonly EcosystemCoin[]>(clock, 2);
  const flight = singleFlight<CgResult<readonly EcosystemCoin[]>>();
  return (priority) => {
    const hit = cache.get("solana-ecosystem");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("solana-ecosystem", async () => {
      const first = await call(solanaEcosystemRequest(1), priority);
      if (!first.ok) return { ok: false, reason: first.reason, retryAt: first.retryAt };
      const page1 = parseSolanaEcosystem(first.json);
      if (page1 === null) return { ok: false, reason: "bad_response", retryAt: null };
      const merged: EcosystemCoin[] = [...page1];
      const seen = new Set(page1.map((c) => c.id));
      // Fetch subsequent pages only when the previous page was saturated (up to 500 coins).
      if (page1.length >= ECOSYSTEM_PAGE_SIZE) {
        for (let page = 2; page <= ECOSYSTEM_MAX_PAGES; page += 1) {
          const next = await call(solanaEcosystemRequest(page), priority);
          if (!next.ok) break;
          const items = parseSolanaEcosystem(next.json);
          if (items === null || items.length === 0) break;
          for (const coin of items) {
            if (!seen.has(coin.id)) {
              seen.add(coin.id);
              merged.push(coin);
            }
          }
          if (items.length < ECOSYSTEM_PAGE_SIZE) break;
        }
      }
      cache.set("solana-ecosystem", merged, ECOSYSTEM_TTL_MS);
      return { ok: true, value: merged };
    });
  };
}
