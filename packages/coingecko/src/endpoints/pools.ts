/**
 * A mint's top pools (design 4.1): GeckoTerminal's /tokens/{mint}/pools, page 1 (up to 20,
 * ranked by liquidity and volume). Each pool keeps its address, dex, base/quote mints (ids
 * arrive as "solana_<mint>") and its reserve in USD as exact decimal text, null when absent or
 * malformed (never 0: decision 0006 refuses a pool whose reserve is unknown). Answers are
 * cached for an hour, failures never.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import { isAddress, type Mint, mint as toMint, type UsdE18 } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult, PoolInfo } from "../types";

export const POOLS_TTL_MS = 60 * 60_000;
const NETWORK_PREFIX = "solana_";

export function poolsRequest(mint: Mint): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/pools`,
    query: { page: "1" },
    endpoint: "GT token pools",
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The id of a relationship, e.g. relationships.base_token.data.id. */
function relationId(relationships: Record<string, unknown> | null, name: string): string | null {
  const id = record(record(relationships?.[name])?.["data"])?.["id"];
  return typeof id === "string" ? id : null;
}

function mintOf(id: string | null): Mint | null {
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const address = id.slice(NETWORK_PREFIX.length);
  return isAddress(address) ? toMint(address) : null;
}

const USD_SCALE = 18;

/** `reserve_in_usd` in USD × 1e18, exact (digits past 18 decimals dropped); null if unreadable. */
function reserveE18(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const parsed = parseDecimal(value, USD_SCALE, "truncate");
  return parsed.ok ? parsed.value : null;
}

/** A pool's reserve in USD × 1e18, or null when GeckoTerminal did not give a readable one. */
export function poolReserveUsd(pool: Pick<PoolInfo, "reserveUsd">): UsdE18 | null {
  return pool.reserveUsd === null ? null : (reserveE18(pool.reserveUsd) as UsdE18 | null);
}

/** Null when the body is not `{data: [...]}`; pools with unreadable fields are skipped. */
export function parsePools(json: unknown): PoolInfo[] | null {
  const data = record(json)?.["data"];
  if (!Array.isArray(data)) return null;
  const out: PoolInfo[] = [];
  for (const item of data) {
    const attributes = record(record(item)?.["attributes"]);
    const relationships = record(record(item)?.["relationships"]);
    const address = attributes?.["address"];
    const base = mintOf(relationId(relationships, "base_token"));
    const quote = mintOf(relationId(relationships, "quote_token"));
    const dex = relationId(relationships, "dex");
    if (typeof address !== "string" || !isAddress(address)) continue;
    if (base === null || quote === null || dex === null) continue;
    const reserve = reserveE18(attributes?.["reserve_in_usd"]);
    out.push({
      address,
      dex,
      base,
      quote,
      reserveUsd: reserve === null ? null : toDecimalString(reserve, USD_SCALE),
    });
  }
  return out;
}

export type PoolsLoader = (mint: Mint, priority: CgPriority) => Promise<CgResult<PoolInfo[]>>;

/** Cached for an hour, single-flight per mint. A 404 (unknown mint) is "no pools". */
export function createPoolsLoader(call: CgCall, clock: Clock): PoolsLoader {
  const cache = createTtlCache<PoolInfo[]>(clock, 2_000);
  const flight = singleFlight<CgResult<PoolInfo[]>>();
  return (mint, priority) => {
    const hit = cache.get(mint);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(mint, async () => {
      const result = await call(poolsRequest(mint), priority);
      if (!result.ok) {
        if (result.reason !== "not_found") return result;
        cache.set(mint, [], POOLS_TTL_MS);
        return { ok: true, value: [] };
      }
      const pools = parsePools(result.json);
      if (pools === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(mint, pools, POOLS_TTL_MS);
      return { ok: true, value: pools };
    });
  };
}
