/**
 * On-chain top token holders via Solana JSON-RPC (`getTokenSupply` + `getTokenLargestAccounts`).
 * Uses exact `bigint` arithmetic for all supply and percentage calculations (`top10Pct`),
 * fails closed on RPC or payload errors, and caches results in memory via SWR (<= 24 h).
 */
import { isAddress, MAX_DECIMALS, type Mint } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, SecretUrl, Timers } from "@upb/core/model/runtime";
import type { SwrCacheFactory } from "../../module";
import { asRecord, DEFAULT_UPSTREAM_TIMEOUT_MS, fetchJsonWithTimeout } from "./http";
import type { TokenHolderInfo, TokenHoldersResponse } from "./types";

export const HOLDERS_FRESH_MS = 15 * 60_000;
export const HOLDERS_STALE_MS = 2 * 60 * 60_000;
const TOP_HOLDER_COUNT = 10;
const UNSIGNED_INT = /^\d+$/;

function rpcValue(body: unknown): unknown {
  const obj = asRecord(body);
  if (obj === null || "error" in obj) return undefined;
  return asRecord(obj["result"])?.["value"];
}

function parseRawBigInt(value: unknown): bigint | null {
  if (typeof value !== "string" || !UNSIGNED_INT.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

/** Parses `getTokenSupply` JSON-RPC result; returns null if malformed or RPC returned an error. */
export function parseTokenSupply(body: unknown): { amount: bigint; decimals: number } | null {
  const value = asRecord(rpcValue(body));
  if (value === null) return null;
  const amount = parseRawBigInt(value["amount"]);
  const decimals = value["decimals"];
  if (
    amount === null ||
    typeof decimals !== "number" ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > MAX_DECIMALS
  ) {
    return null;
  }
  return { amount, decimals };
}

export interface RawLargestAccount {
  address: string;
  amount: bigint;
}

/** Parses `getTokenLargestAccounts` JSON-RPC result; returns null if malformed or errored. */
export function parseLargestAccounts(body: unknown): RawLargestAccount[] | null {
  const value = rpcValue(body);
  if (!Array.isArray(value)) return null;
  const out: RawLargestAccount[] = [];
  for (const item of value) {
    const obj = asRecord(item);
    if (obj === null) return null;
    const address = obj["address"];
    const amount = parseRawBigInt(obj["amount"]);
    if (typeof address !== "string" || !isAddress(address) || amount === null) return null;
    out.push({ address, amount });
  }
  return out;
}

/**
 * Computes `amount` as a percentage of `supply` with two decimal places using exact `bigint`
 * basis-point arithmetic (floor-rounded, clamped to 100.00%). Returns 0 when supply <= 0n.
 */
export function sharePct(amount: bigint, supply: bigint): number {
  if (supply <= 0n || amount <= 0n) return 0;
  const bps = (amount * 10_000n) / supply;
  const clamped = bps > 10_000n ? 10_000n : bps;
  return Number(clamped) / 100;
}

export interface HoldersLoaderDeps {
  rpcUrl: SecretUrl;
  fetch: FetchFn;
  cache: SwrCacheFactory;
  clock: Clock;
  timers: Timers;
  timeoutMs?: number;
}

export interface HoldersLoader {
  load(mint: Mint, signal?: AbortSignal): Promise<TokenHoldersResponse>;
}

export function createHoldersLoader(deps: HoldersLoaderDeps): HoldersLoader {
  const { rpcUrl, fetch, clock, timers } = deps;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;

  const swr = deps.cache.create<TokenHoldersResponse>("market.holders", {
    freshMs: HOLDERS_FRESH_MS,
    staleMs: HOLDERS_STALE_MS,
    maxEntries: 500,
  });

  async function rpcCall(method: string, params: unknown[], signal: AbortSignal): Promise<unknown> {
    const res = await fetchJsonWithTimeout({
      fetch,
      timers,
      url: rpcUrl.reveal().href,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      timeoutMs,
      signal,
    });
    if (!res.ok) {
      throw new ApiError("upstream_unavailable", "solana rpc unavailable", { reason: res.reason });
    }
    const obj = asRecord(res.json);
    if (obj === null || "error" in obj) {
      throw new ApiError("upstream_unavailable", "solana rpc returned error", {
        reason: "rpc_error",
      });
    }
    return res.json;
  }

  return {
    async load(mint, signal) {
      return swr.get(mint, async (cacheSignal) => {
        const combined =
          signal === undefined ? cacheSignal : AbortSignal.any([signal, cacheSignal]);
        const [supplyBody, largestBody] = await Promise.all([
          rpcCall("getTokenSupply", [mint], combined),
          rpcCall("getTokenLargestAccounts", [mint], combined),
        ]);

        const supply = parseTokenSupply(supplyBody);
        if (supply === null) {
          throw new ApiError("upstream_unavailable", "malformed token supply", {
            reason: "bad_response",
          });
        }
        const accounts = parseLargestAccounts(largestBody);
        if (accounts === null) {
          throw new ApiError("upstream_unavailable", "malformed largest accounts", {
            reason: "bad_response",
          });
        }

        const sorted = [...accounts].sort((a, b) =>
          b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0,
        );
        const top = sorted.slice(0, TOP_HOLDER_COUNT);
        const topSum = top.reduce((acc, item) => acc + item.amount, 0n);

        if (supply.amount === 0n && topSum > 0n) {
          throw new ApiError("upstream_unavailable", "inconsistent zero supply", {
            reason: "bad_response",
          });
        }

        const holders: TokenHolderInfo[] = top.map((item) => ({
          address: item.address,
          amountRaw: item.amount.toString(),
          pct: sharePct(item.amount, supply.amount),
        }));

        return {
          mint,
          supplyRaw: supply.amount.toString(),
          decimals: supply.decimals,
          holders,
          top10Pct: sharePct(topSum, supply.amount),
          observedAt: clock.now(),
          source: "solana_rpc",
        };
      });
    },
  };
}
