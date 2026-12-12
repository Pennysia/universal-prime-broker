/**
 * CoinGecko Analyst Pro Solana pools megafilter loader:
 * - `/onchain/pools/megafilter?networks=solana&sort=h24_volume_usd_desc&page=1` (TTL 5m)
 * Returns top 20 deepest Solana DEX pools; memory-only cache (<= 24 h), single-flight,
 * failures are never cached and missing fields remain null (never 0).
 */
import { isAddress, type Mint, mint as toMint } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const POOLS_MEGAFILTER_TTL_MS = 5 * 60_000;
const MAX_POOLS = 20;
const NETWORK_PREFIX = "solana_";

export interface SolanaMegafilterPool {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly baseTokenMint: Mint | null;
}

export type MegafilterCallArg = CgPriority | AbortSignal | undefined;

export interface SolanaPoolsMegafilterLoader {
  load(arg?: MegafilterCallArg): Promise<CgResult<readonly SolanaMegafilterPool[]>>;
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

function parseSolanaRelMint(v: unknown): Mint | null {
  const id = str(rec(rec(v)?.["data"])?.["id"]);
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const addr = id.slice(NETWORK_PREFIX.length);
  return isAddress(addr) ? toMint(addr) : null;
}

function resolvePriority(arg: MegafilterCallArg): CgPriority {
  return arg === "interactive" || arg === "report" ? arg : "interactive";
}

function isAborted(arg: MegafilterCallArg): boolean {
  return typeof AbortSignal !== "undefined" && arg instanceof AbortSignal && arg.aborted;
}

export const solanaPoolsMegafilterRequest = (): CgCallRequest => ({
  host: "onchain",
  path: "/pools/megafilter",
  query: {
    networks: "solana",
    sort: "h24_volume_usd_desc",
    page: "1",
  },
  endpoint: "CG onchain/pools/megafilter",
});

/** Parses `/onchain/pools/megafilter` JSON:API response into up to 20 Solana DEX pools. */
export function parseSolanaPoolsMegafilter(json: unknown): SolanaMegafilterPool[] | null {
  const list = rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const out: SolanaMegafilterPool[] = [];
  for (const row of list) {
    if (out.length >= MAX_POOLS) break;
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
      fdvUsd: pos(attrs?.["fdv_usd"]),
      buys24h: nonNeg(tx24?.["buys"]),
      sells24h: nonNeg(tx24?.["sells"]),
      baseTokenMint: parseSolanaRelMint(rels?.["base_token"]),
    });
  }
  return out;
}

export function createSolanaPoolsMegafilterLoader(
  call: CgCall,
  clock: Clock,
): SolanaPoolsMegafilterLoader {
  const cache = createTtlCache<readonly SolanaMegafilterPool[]>(clock, 2);
  const flight = singleFlight<CgResult<readonly SolanaMegafilterPool[]>>();

  return {
    load(arg) {
      if (isAborted(arg)) {
        return Promise.resolve({ ok: false, reason: "unreachable", retryAt: null });
      }
      const hit = cache.get("singleton");
      if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
      const priority = resolvePriority(arg);
      return flight("singleton", async () => {
        const res = await call(solanaPoolsMegafilterRequest(), priority);
        if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
        const parsed = parseSolanaPoolsMegafilter(res.json);
        if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
        cache.set("singleton", parsed, POOLS_MEGAFILTER_TTL_MS);
        return { ok: true, value: parsed };
      });
    },
  };
}
