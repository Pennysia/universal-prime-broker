/**
 * CoinGecko Solana token list loader (Demo+):
 * - `GET /token_lists/solana/all.json` (TTL 6 h, strictly memory-only — never written to disk)
 * Single-flight dedup; failures are never cached; validates Solana base58 mints and CG image URLs.
 */
import { isAddress, type Mint, mint as toMint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const TOKEN_LIST_TTL_MS = 6 * 60 * 60_000;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";

export interface SolanaTokenListEntry {
  readonly address: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly logoUrl: string | null;
}

export interface SolanaTokenListData {
  readonly tokens: readonly SolanaTokenListEntry[];
  readonly byMint: ReadonlyMap<Mint, SolanaTokenListEntry>;
  readonly timestamp: UnixMs | null;
  readonly observedAt: UnixMs;
}

export type SolanaTokenListLoader = (
  priority?: CgPriority,
) => Promise<CgResult<SolanaTokenListData>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

function cgLogoUrl(v: unknown): string | null {
  const u = str(v);
  if (u === null) return null;
  return u.startsWith(CG_IMAGE_PREFIX) || u.startsWith(CG_ASSETS_PREFIX) ? u : null;
}

function parseIsoMs(v: unknown): UnixMs | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
}

export const solanaTokenListRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/token_lists/solana/all.json",
  query: {},
  endpoint: "CG token_lists/solana/all.json",
});

/** Parses `/token_lists/solana/all.json`; returns null if malformed. */
export function parseSolanaTokenList(
  json: unknown,
  observedAt: UnixMs,
): SolanaTokenListData | null {
  const root = rec(json);
  const rawTokens = root?.["tokens"];
  if (!Array.isArray(rawTokens)) return null;

  const byMint = new Map<Mint, SolanaTokenListEntry>();
  const tokens: SolanaTokenListEntry[] = [];
  for (const row of rawTokens) {
    const item = rec(row);
    const rawAddr = str(item?.["address"]);
    const symbol = str(item?.["symbol"]);
    const name = str(item?.["name"]);
    const decimals = item?.["decimals"];
    if (
      item === null ||
      rawAddr === null ||
      !isAddress(rawAddr) ||
      symbol === null ||
      name === null ||
      typeof decimals !== "number" ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > 18
    ) {
      continue;
    }
    const address = toMint(rawAddr);
    if (byMint.has(address)) continue;
    const entry: SolanaTokenListEntry = {
      address,
      symbol: symbol.slice(0, 32),
      name: name.slice(0, 128),
      decimals,
      logoUrl: cgLogoUrl(item["logoURI"]),
    };
    byMint.set(address, entry);
    tokens.push(entry);
  }
  return {
    tokens,
    byMint,
    timestamp: parseIsoMs(root?.["timestamp"]),
    observedAt,
  };
}

export function createSolanaTokenListLoader(call: CgCall, clock: Clock): SolanaTokenListLoader {
  const cache = createTtlCache<SolanaTokenListData>(clock, 2);
  const flight = singleFlight<CgResult<SolanaTokenListData>>();
  return (priority = "interactive") => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(solanaTokenListRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseSolanaTokenList(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, TOKEN_LIST_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
