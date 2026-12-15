/**
 * Strict upstream payload parsers for the launchpad new-token feed:
 * - GeckoTerminal `/networks/solana/new_pools` response normalization
 * - Optional tokens.xyz `/v2/variants` advisory enrichment
 */
import { priceE18FromDecimal, toDecimalString } from "@upb/core/decimal";
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import type { SwrCache } from "../../module";
import type { AdvisoryStatus } from "./gates";

const NETWORK_PREFIX = "solana_";
const TOKENS_XYZ_BATCH = 50;

export interface ParsedPoolRow {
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
}

function asObj(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function parseFiniteNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseIsoMs(v: unknown): UnixMs | null {
  if (typeof v !== "string") return null;
  const ms = Date.parse(v);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

function parsePriceUsd(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const parsed = priceE18FromDecimal(v.trim());
  return parsed.ok ? toDecimalString(parsed.value, 18) : null;
}

function relationId(rel: Record<string, unknown> | null, key: string): string | null {
  const id = asObj(asObj(rel?.[key])?.["data"])?.["id"];
  return typeof id === "string" ? id : null;
}

function extractMint(id: string | null): Mint | null {
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const addr = id.slice(NETWORK_PREFIX.length);
  return isAddress(addr) ? toMint(addr) : null;
}

/** Parses GeckoTerminal `/networks/solana/new_pools` response; null if structurally invalid. */
export function parseGeckoNewPools(body: unknown): ParsedPoolRow[] | null {
  const root = asObj(body);
  if (root === null || !Array.isArray(root["data"])) return null;

  const tokenMeta = new Map<string, { symbol: string; name: string }>();
  if (Array.isArray(root["included"])) {
    for (const inc of root["included"]) {
      const obj = asObj(inc);
      const id = obj?.["id"];
      const attrs = asObj(obj?.["attributes"]);
      if (obj?.["type"] === "token" && typeof id === "string" && attrs !== null) {
        const sym = typeof attrs["symbol"] === "string" ? attrs["symbol"].trim() : "";
        const name = typeof attrs["name"] === "string" ? attrs["name"].trim() : sym;
        if (sym !== "") tokenMeta.set(id, { symbol: sym.slice(0, 32), name: name.slice(0, 64) });
      }
    }
  }

  const seen = new Set<string>();
  const rows: ParsedPoolRow[] = [];
  for (const item of root["data"]) {
    const obj = asObj(item);
    const attrs = asObj(obj?.["attributes"]);
    const rels = asObj(obj?.["relationships"]);
    const poolAddress = attrs?.["address"];
    const baseTokenId = relationId(rels, "base_token");
    const mint = extractMint(baseTokenId);
    if (typeof poolAddress !== "string" || !isAddress(poolAddress) || mint === null) continue;
    if (seen.has(mint)) continue;
    seen.add(mint);

    const included = baseTokenId !== null ? tokenMeta.get(baseTokenId) : undefined;
    const poolName = typeof attrs?.["name"] === "string" ? attrs["name"] : "";
    const fallbackSym = poolName.split("/")[0]?.trim() || "UNKNOWN";
    const volObj = asObj(attrs?.["volume_usd"]);

    rows.push({
      mint,
      symbol: included?.symbol ?? fallbackSym.slice(0, 32),
      name: included?.name ?? fallbackSym.slice(0, 64),
      poolAddress,
      dex: relationId(rels, "dex"),
      priceUsd: parsePriceUsd(attrs?.["base_token_price_usd"]),
      liquidityUsd: parseFiniteNum(attrs?.["reserve_in_usd"]),
      volume24hUsd: parseFiniteNum(volObj?.["h24"]),
      fdvUsd: parseFiniteNum(attrs?.["fdv_usd"]),
      createdAt: parseIsoMs(attrs?.["pool_created_at"]),
    });
  }
  return rows;
}

/** Legacy keyless fallback when `cg.solanaNewPools()` is not injected. */
export async function fetchGeckoNewPoolsFallback(
  fetchFn: FetchFn,
  url: string,
  signal: AbortSignal,
): Promise<
  | { readonly ok: true; readonly rows: readonly ParsedPoolRow[] }
  | {
      readonly ok: false;
      readonly reason: "upstream_unavailable" | "rate_limited" | "bad_response";
    }
> {
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { accept: "application/json" }, signal });
  } catch {
    return { ok: false, reason: "upstream_unavailable" };
  }
  if (res.status === 429) return { ok: false, reason: "rate_limited" };
  if (!res.ok) return { ok: false, reason: "upstream_unavailable" };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, reason: "bad_response" };
  }
  const rows = parseGeckoNewPools(body);
  return rows === null ? { ok: false, reason: "bad_response" } : { ok: true, rows };
}

/** Bounded memory-only SWR cache (evicts <= maxCacheAgeMs; zero disk storage). */
export function createLocalSwrCache<V>(
  clock: Clock,
  freshMs: number,
  staleMs: number,
  maxCacheAgeMs: number,
): SwrCache<V> {
  const maxAge = Math.min(maxCacheAgeMs, freshMs + staleMs);
  const store = new Map<string, { value: V; storedAt: number }>();
  const flights = new Map<string, Promise<V>>();
  return {
    async get(key, load) {
      const hit = store.get(key);
      const now = clock.now();
      if (hit !== undefined && now - hit.storedAt < maxAge) {
        if (now - hit.storedAt >= freshMs && !flights.has(key)) {
          const refresh = load(new AbortController().signal)
            .then((value) => {
              store.set(key, { value, storedAt: clock.now() });
              return value;
            })
            .catch(() => hit.value)
            .finally(() => flights.delete(key));
          flights.set(key, refresh);
        }
        return hit.value;
      }
      store.delete(key);
      const pending = flights.get(key);
      if (pending !== undefined) return pending;
      const run = load(new AbortController().signal)
        .then((value) => {
          store.set(key, { value, storedAt: clock.now() });
          return value;
        })
        .finally(() => flights.delete(key));
      flights.set(key, run);
      return run;
    },
    peek(key) {
      const hit = store.get(key);
      return hit === undefined || clock.now() - hit.storedAt >= maxAge ? undefined : hit.value;
    },
    delete(key) {
      store.delete(key);
      flights.delete(key);
    },
  };
}

/** Fetches optional token advisories from tokens.xyz in batches of 50 mints. */
export async function fetchTokensXyzAdvisories(
  mints: readonly Mint[],
  options: { fetchFn: FetchFn; apiKey: Secret; baseUrl: string; signal: AbortSignal },
): Promise<Map<Mint, AdvisoryStatus>> {
  const out = new Map<Mint, AdvisoryStatus>();
  for (let i = 0; i < mints.length; i += TOKENS_XYZ_BATCH) {
    const chunk = mints.slice(i, i + TOKENS_XYZ_BATCH);
    const keys = chunk.map((m) => `solana:${m}`).join(",");
    const res = await options.fetchFn(`${options.baseUrl}?keys=${encodeURIComponent(keys)}`, {
      headers: { accept: "application/json", "x-api-key": options.apiKey.reveal() },
      signal: options.signal,
    });
    if (!res.ok) continue;
    const json = asObj(await res.json());
    const variants = json?.["variants"];
    if (!Array.isArray(variants)) continue;
    for (const entry of variants) {
      const v = asObj(entry);
      const addr = v?.["address"];
      if (typeof addr !== "string" || !isAddress(addr)) continue;
      const advisory = v?.["advisory"];
      if (advisory === null) {
        out.set(toMint(addr), "none");
      } else {
        const status = asObj(advisory)?.["status"];
        if (status === "caution" || status === "compromised" || status === "blocked") {
          out.set(toMint(addr), status);
        } else {
          out.set(toMint(addr), "blocked");
        }
      }
    }
  }
  return out;
}
