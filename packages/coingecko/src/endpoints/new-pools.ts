/**
 * Pro/Demo/Keyless-aware Solana new pools loader:
 * - `GET [onchain]/networks/solana/new_pools?include=base_token,dex` (TTL 60 s)
 * Routed through the budgeted CoinGecko client so Pro/Demo keys hit CoinGecko's on-chain host
 * and keyless falls back to GeckoTerminal. Memory-only cache (<= 24 h), single-flight.
 */
import { priceE18FromDecimal, toDecimalString } from "@upb/core/decimal";
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const NEW_POOLS_TTL_MS = 60_000;
const NETWORK_PREFIX = "solana_";

export interface SolanaNewPool {
  readonly mint: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly poolAddress: string;
  readonly dex: string | null;
  readonly priceUsd: string | null;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly fdvUsd: number | null;
  readonly createdAt: UnixMs | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
}

export type NewPoolsLoader = (
  priority?: CgPriority,
  page?: number,
) => Promise<CgResult<readonly SolanaNewPool[]>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const nonNeg = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function parseIsoMs(v: unknown): UnixMs | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

function parsePriceUsd(v: unknown): string | null {
  const raw = typeof v === "number" && Number.isFinite(v) ? String(v) : str(v);
  if (raw === null) return null;
  const parsed = priceE18FromDecimal(raw);
  return parsed.ok ? toDecimalString(parsed.value, 18) : null;
}

function relationId(rel: Record<string, unknown> | null, key: string): string | null {
  return str(rec(rec(rel?.[key])?.["data"])?.["id"]);
}

function extractMint(id: string | null): Mint | null {
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const addr = id.slice(NETWORK_PREFIX.length);
  return isAddress(addr) ? toMint(addr) : null;
}

export function newPoolsRequest(page = 1): CgCallRequest {
  if (!Number.isInteger(page) || page < 1 || page > 10) {
    throw new RangeError("newPools: page must be 1..10");
  }
  return {
    host: "onchain",
    path: "/networks/solana/new_pools",
    query: {
      include: "base_token,dex",
      ...(page > 1 ? { page: String(page) } : {}),
    },
    endpoint: "CG solana/new_pools",
  };
}

/** Parses `[onchain]/networks/solana/new_pools` response; null if structurally invalid. */
export function parseNewPools(json: unknown): SolanaNewPool[] | null {
  const root = rec(json);
  const data = root?.["data"];
  if (!Array.isArray(data)) return null;

  const tokenMeta = new Map<string, { symbol: string; name: string }>();
  if (Array.isArray(root?.["included"])) {
    for (const inc of root["included"]) {
      const obj = rec(inc);
      const id = str(obj?.["id"]);
      const attrs = rec(obj?.["attributes"]);
      if (obj?.["type"] === "token" && id !== null && attrs !== null) {
        const sym = str(attrs["symbol"]);
        const name = str(attrs["name"]) ?? sym;
        if (sym !== null && name !== null) {
          tokenMeta.set(id, { symbol: sym.slice(0, 32), name: name.slice(0, 64) });
        }
      }
    }
  }

  const seen = new Set<string>();
  const rows: SolanaNewPool[] = [];
  for (const item of data) {
    const obj = rec(item);
    const attrs = rec(obj?.["attributes"]);
    const rels = rec(obj?.["relationships"]);
    const poolAddress = str(attrs?.["address"]);
    const baseTokenId = relationId(rels, "base_token");
    const mint = extractMint(baseTokenId);
    if (poolAddress === null || !isAddress(poolAddress) || mint === null) continue;
    if (seen.has(mint)) continue;
    seen.add(mint);

    const included = baseTokenId !== null ? tokenMeta.get(baseTokenId) : undefined;
    const poolName = str(attrs?.["name"]) ?? "";
    const fallbackSym = poolName.split("/")[0]?.trim() || "UNKNOWN";
    const vol = rec(attrs?.["volume_usd"]);
    const tx24 = rec(rec(attrs?.["transactions"])?.["h24"]);

    rows.push({
      mint,
      symbol: included?.symbol ?? fallbackSym.slice(0, 32),
      name: included?.name ?? fallbackSym.slice(0, 64),
      poolAddress,
      dex: relationId(rels, "dex"),
      priceUsd: parsePriceUsd(attrs?.["base_token_price_usd"]),
      liquidityUsd: nonNeg(attrs?.["reserve_in_usd"]),
      volume24hUsd: nonNeg(vol?.["h24"]),
      fdvUsd: nonNeg(attrs?.["fdv_usd"]),
      createdAt: parseIsoMs(attrs?.["pool_created_at"]),
      buys24h: nonNeg(tx24?.["buys"]),
      sells24h: nonNeg(tx24?.["sells"]),
    });
  }
  return rows;
}

export function createNewPoolsLoader(call: CgCall, clock: Clock): NewPoolsLoader {
  const cache = createTtlCache<readonly SolanaNewPool[]>(clock, 16);
  const flight = singleFlight<CgResult<readonly SolanaNewPool[]>>();
  return (priority = "interactive", page = 1) => {
    if (!Number.isInteger(page) || page < 1 || page > 10) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const key = `p:${page}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const res = await call(newPoolsRequest(page), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseNewPools(res.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, NEW_POOLS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
