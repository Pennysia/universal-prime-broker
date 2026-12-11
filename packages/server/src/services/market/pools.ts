/**
 * Token liquidity pools and recent pool trades fetched from GeckoTerminal on-chain endpoints
 * with strict validation, deterministic timeouts, and in-memory SWR caching (<= 24 h).
 * Fails closed on malformed payloads or upstream errors; never caches failures.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import { isAddress, type Mint, type TokenInfo, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { SwrCacheFactory } from "../../module";
import {
  asNonEmptyString,
  asRecord,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  fetchJsonWithTimeout,
  parseFiniteNumber,
  parseNonNegNumber,
  parsePosNumber,
  resolveOnchainEndpoint,
} from "./http";
import type {
  TokenPoolInfo,
  TokenPoolsResponse,
  TokenTradeInfo,
  TokenTradesResponse,
} from "./types";

export const POOLS_FRESH_MS = 5 * 60_000;
export const POOLS_STALE_MS = 60 * 60_000;
export const TRADES_FRESH_MS = 60_000;
export const TRADES_STALE_MS = 15 * 60_000;

const NETWORK_PREFIX = "solana_";
const MAX_POOLS = 10;
const MAX_TRADES = 50;
const DECIMAL_AMOUNT = /^\d+(?:\.\d+)?$/;

function relationId(rel: Record<string, unknown> | null, name: string): string | null {
  return asNonEmptyString(asRecord(asRecord(rel?.[name])?.["data"])?.["id"]);
}

function stripNetwork(id: string | null): string | null {
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const addr = id.slice(NETWORK_PREFIX.length);
  return isAddress(addr) ? addr : null;
}

/** Splits GeckoTerminal pool names like "SOL / USDC 0.04%" into base and quote symbols. */
function parsePairSymbols(name: string | null): { base: string | null; quote: string | null } {
  if (name === null) return { base: null, quote: null };
  const slash = name.indexOf("/");
  if (slash === -1) return { base: null, quote: null };
  const base = name.slice(0, slash).trim();
  const quote = name
    .slice(slash + 1)
    .trim()
    .replace(/\s+\d+(?:\.\d+)?%$/, "")
    .trim();
  return {
    base: base.length > 0 ? base.slice(0, 24) : null,
    quote: quote.length > 0 ? quote.slice(0, 24) : null,
  };
}

/**
 * Parses GeckoTerminal `/tokens/{mint}/pools` strictly. Returns null when the outer envelope
 * is not `{ data: [...] }`. Pools missing a valid address or dex id are skipped.
 */
export function parseTokenPools(
  json: unknown,
  mint: Mint,
  symbolByMint: ReadonlyMap<string, string> = new Map(),
  max = MAX_POOLS,
): TokenPoolInfo[] | null {
  const data = asRecord(json)?.["data"];
  if (!Array.isArray(data)) return null;

  const pools: TokenPoolInfo[] = [];
  for (const item of data) {
    const obj = asRecord(item);
    const attrs = asRecord(obj?.["attributes"]);
    const rel = asRecord(obj?.["relationships"]);
    if (attrs === null) continue;

    const address = asNonEmptyString(attrs["address"]);
    const dex = relationId(rel, "dex");
    if (address === null || !isAddress(address) || dex === null) continue;

    const baseMint = stripNetwork(relationId(rel, "base_token"));
    const quoteMint = stripNetwork(relationId(rel, "quote_token"));
    const pair = parsePairSymbols(asNonEmptyString(attrs["name"]));
    const priceKey =
      quoteMint === mint && baseMint !== mint ? "quote_token_price_usd" : "base_token_price_usd";

    pools.push({
      address,
      dex,
      baseSymbol: pair.base ?? (baseMint === null ? null : (symbolByMint.get(baseMint) ?? null)),
      quoteSymbol:
        pair.quote ?? (quoteMint === null ? null : (symbolByMint.get(quoteMint) ?? null)),
      priceUsd: parsePosNumber(attrs[priceKey]),
      reserveUsd: parseNonNegNumber(attrs["reserve_in_usd"]),
      volume24hUsd: parseNonNegNumber(asRecord(attrs["volume_usd"])?.["h24"]),
      priceChange24hPct: parseFiniteNumber(asRecord(attrs["price_change_percentage"])?.["h24"]),
    });
  }

  pools.sort((a, b) => {
    const volDiff = (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1);
    return volDiff !== 0 ? volDiff : (b.reserveUsd ?? -1) - (a.reserveUsd ?? -1);
  });
  return pools.slice(0, max);
}

/**
 * Parses GeckoTerminal `/pools/{pool}/trades` strictly for trades involving `mint`.
 * Returns null if the response envelope or any item lacks valid attributes. Skips anomalous
 * trades and derives `priceUsd` strictly from reported USD volume and token amount.
 */
export function parsePoolTrades(
  json: unknown,
  mint: Mint,
  poolAddress: string,
  max = MAX_TRADES,
): TokenTradeInfo[] | null {
  const data = asRecord(json)?.["data"];
  if (!Array.isArray(data)) return null;

  const trades: TokenTradeInfo[] = [];
  for (const item of data) {
    const attrs = asRecord(asRecord(item)?.["attributes"]);
    if (attrs === null) return null;
    if (attrs["is_anomalous"] === true) continue;

    const fromMint = asNonEmptyString(attrs["from_token_address"]);
    const toMint = asNonEmptyString(attrs["to_token_address"]);
    if (fromMint === null || toMint === null || !isAddress(fromMint) || !isAddress(toMint)) {
      continue;
    }

    const side: "buy" | "sell" | null = fromMint === mint ? "sell" : toMint === mint ? "buy" : null;
    const txHash = asNonEmptyString(attrs["tx_hash"]);
    const timestamp = asNonEmptyString(attrs["block_timestamp"]);
    const fromAmount = asNonEmptyString(attrs["from_token_amount"]);
    const toAmount = asNonEmptyString(attrs["to_token_amount"]);
    if (
      side === null ||
      txHash === null ||
      timestamp === null ||
      fromAmount === null ||
      toAmount === null ||
      !DECIMAL_AMOUNT.test(fromAmount) ||
      !DECIMAL_AMOUNT.test(toAmount)
    ) {
      continue;
    }

    const parsedMs = Date.parse(timestamp);
    if (!Number.isFinite(parsedMs) || parsedMs <= 0) continue;

    const volumeUsd = parseNonNegNumber(attrs["volume_in_usd"]);
    const tokenQty = parsePosNumber(side === "sell" ? fromAmount : toAmount);
    const derived =
      volumeUsd !== null && volumeUsd > 0 && tokenQty !== null ? volumeUsd / tokenQty : null;

    trades.push({
      txHash,
      blockTime: unixMs(Math.floor(parsedMs / 1000) * 1000),
      side,
      volumeUsd,
      priceUsd: derived !== null && Number.isFinite(derived) ? derived : null,
      fromAmount,
      toAmount,
      poolAddress,
    });
  }

  trades.sort((a, b) => b.blockTime - a.blockTime);
  return trades.slice(0, max);
}

export interface PoolsServiceDeps {
  coingecko: Pick<CoinGecko, "plan">;
  coingeckoKey?: Secret | null;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  tokens?: readonly TokenInfo[];
  timeoutMs?: number;
}

export interface PoolsService {
  pools(mint: Mint, signal?: AbortSignal): Promise<TokenPoolsResponse>;
  trades(mint: Mint, signal?: AbortSignal): Promise<TokenTradesResponse>;
}

function upstreamError(message: string, reason: string): ApiError {
  return new ApiError("upstream_unavailable", message, { reason });
}

export function createPoolsService(deps: PoolsServiceDeps): PoolsService {
  const { coingecko, coingeckoKey, fetch, clock, timers } = deps;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;

  const symbolByMint = new Map<string, string>();
  const pinnedByMint = new Map<string, string>();
  for (const token of deps.tokens ?? REVIEWED_TOKENS) {
    symbolByMint.set(token.mint, token.symbol);
    if (token.referencePool !== null && isAddress(token.referencePool)) {
      pinnedByMint.set(token.mint, token.referencePool);
    }
  }

  const poolsCache = deps.cache.create<TokenPoolsResponse>("market.pools", {
    freshMs: POOLS_FRESH_MS,
    staleMs: POOLS_STALE_MS,
    maxEntries: 500,
  });
  const tradesCache = deps.cache.create<TokenTradesResponse>("market.trades", {
    freshMs: TRADES_FRESH_MS,
    staleMs: TRADES_STALE_MS,
    maxEntries: 500,
  });

  async function fetchOnchain(path: string, signal: AbortSignal) {
    const endpoint = resolveOnchainEndpoint(coingecko, coingeckoKey);
    return fetchJsonWithTimeout({
      fetch,
      timers,
      url: `${endpoint.baseUrl}${path}`,
      headers: endpoint.headers,
      timeoutMs,
      signal,
    });
  }

  async function loadPools(mint: Mint, signal?: AbortSignal): Promise<TokenPoolsResponse> {
    return poolsCache.get(mint, async (cacheSignal) => {
      const combined = signal === undefined ? cacheSignal : AbortSignal.any([signal, cacheSignal]);
      const res = await fetchOnchain(
        `/networks/solana/tokens/${mint}/pools?page=1&sort=h24_volume_usd_desc`,
        combined,
      );
      if (!res.ok) {
        if (res.reason === "not_found") {
          return { mint, pools: [], source: "geckoterminal", observedAt: clock.now() };
        }
        throw upstreamError("token pools unavailable", res.reason);
      }
      const pools = parseTokenPools(res.json, mint, symbolByMint);
      if (pools === null) throw upstreamError("malformed pools response", "bad_response");
      return { mint, pools, source: "geckoterminal", observedAt: clock.now() };
    });
  }

  return {
    pools: loadPools,
    async trades(mint, signal) {
      return tradesCache.get(mint, async (cacheSignal) => {
        const combined =
          signal === undefined ? cacheSignal : AbortSignal.any([signal, cacheSignal]);
        let poolAddress = pinnedByMint.get(mint) ?? null;
        if (poolAddress === null) {
          poolAddress = (await loadPools(mint, combined)).pools[0]?.address ?? null;
        }
        if (poolAddress === null) {
          return {
            mint,
            poolAddress: null,
            trades: [],
            source: "geckoterminal",
            observedAt: clock.now(),
          };
        }
        const res = await fetchOnchain(`/networks/solana/pools/${poolAddress}/trades`, combined);
        if (!res.ok) throw upstreamError("pool trades unavailable", res.reason);
        const trades = parsePoolTrades(res.json, mint, poolAddress);
        if (trades === null) throw upstreamError("malformed trades response", "bad_response");
        return { mint, poolAddress, trades, source: "geckoterminal", observedAt: clock.now() };
      });
    },
  };
}
