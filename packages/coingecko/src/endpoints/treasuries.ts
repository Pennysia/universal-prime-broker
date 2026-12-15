/**
 * CoinGecko Demo+ public treasury holdings loader (memory-only cache <= 24 h):
 * - `GET /{entity}/public_treasury/{coin_id}` (TTL 2 h)
 * Supports entities ("companies" | "governments") and coins ("solana" | "bitcoin" | "ethereum").
 * Single-flight dedup; failures are never cached; missing numeric fields stay null.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const PUBLIC_TREASURIES_TTL_MS = 2 * 60 * 60_000;
export const TREASURY_ENTITIES = ["companies", "governments"] as const;
export const TREASURY_COINS = ["solana", "bitcoin", "ethereum"] as const;

export type TreasuryEntity = (typeof TREASURY_ENTITIES)[number];
export type TreasuryCoin = (typeof TREASURY_COINS)[number];

const ENTITY_SET: ReadonlySet<string> = new Set(TREASURY_ENTITIES);
const COIN_SET: ReadonlySet<string> = new Set(TREASURY_COINS);
const MAX_HOLDERS = 100;

export interface TreasuryHolder {
  readonly name: string;
  readonly symbol: string | null;
  readonly country: string | null;
  readonly totalHoldings: number | null;
  readonly entryValueUsd: number | null;
  readonly currentValueUsd: number | null;
  readonly pctOfTotalSupply: number | null;
}

export interface PublicTreasuryData {
  readonly entity: TreasuryEntity;
  readonly coinId: TreasuryCoin;
  readonly totalHoldings: number | null;
  readonly totalValueUsd: number | null;
  readonly marketCapDominancePct: number | null;
  readonly holders: readonly TreasuryHolder[];
  readonly observedAt: UnixMs;
}

export type PublicTreasuriesLoader = (
  entity: TreasuryEntity,
  coinId: TreasuryCoin,
  priority?: CgPriority,
) => Promise<CgResult<PublicTreasuryData>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const nonNeg = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function publicTreasuriesRequest(
  entity: TreasuryEntity,
  coinId: TreasuryCoin,
): CgCallRequest {
  const coin_id = encodeURIComponent(coinId);
  return {
    host: "coins",
    path: `/${entity}/public_treasury/${coin_id}`,
    query: {},
    endpoint: "CG {entity}/public_treasury/{coin_id}",
  };
}

/** Parses `/{entity}/public_treasury/{coin_id}`; returns null when malformed. */
export function parsePublicTreasuries(
  entity: TreasuryEntity,
  coinId: TreasuryCoin,
  json: unknown,
  observedAt: UnixMs,
): PublicTreasuryData | null {
  const root = rec(json);
  if (root === null) return null;
  const rawList = root["companies"] ?? root["governments"];
  if (!Array.isArray(rawList)) return null;

  const holders: TreasuryHolder[] = [];
  for (const row of rawList) {
    if (holders.length >= MAX_HOLDERS) break;
    const item = rec(row);
    const name = str(item?.["name"]);
    if (item === null || name === null) continue;
    holders.push({
      name,
      symbol: str(item["symbol"]),
      country: str(item["country"]),
      totalHoldings: nonNeg(item["total_holdings"]),
      entryValueUsd: nonNeg(item["total_entry_value_usd"]),
      currentValueUsd: nonNeg(item["total_current_value_usd"]),
      pctOfTotalSupply: nonNeg(item["percentage_of_total_supply"]),
    });
  }
  return {
    entity,
    coinId,
    totalHoldings: nonNeg(root["total_holdings"]),
    totalValueUsd: nonNeg(root["total_value_usd"]),
    marketCapDominancePct: nonNeg(root["market_cap_dominance"]),
    holders,
    observedAt,
  };
}

export function createPublicTreasuriesLoader(call: CgCall, clock: Clock): PublicTreasuriesLoader {
  const cache = createTtlCache<PublicTreasuryData>(clock, 16);
  const flight = singleFlight<CgResult<PublicTreasuryData>>();
  return (entity, coinId, priority = "interactive") => {
    if (!ENTITY_SET.has(entity) || !COIN_SET.has(coinId)) {
      return Promise.resolve({ ok: false, reason: "not_found", retryAt: null });
    }
    const key = `${entity}:${coinId}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight(key, async () => {
      const res = await call(publicTreasuriesRequest(entity, coinId), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parsePublicTreasuries(entity, coinId, res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, PUBLIC_TREASURIES_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
