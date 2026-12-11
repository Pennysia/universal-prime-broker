/**
 * USD prices by mint from CoinGecko's aggregate (design 4.1): a token is priced by its own
 * contract address, so a bridged token is never priced as its underlying. `observedAt` is the
 * source's `last_updated_at`. A mint CoinGecko does not answer for is absent from the result,
 * never 0, and is left to the on-chain fallback.
 */
import type { Mint, Price, UnixMs } from "@upb/core/model/amount";
import { unixMs } from "@upb/core/model/amount";
import type { Observed, SourceRef } from "@upb/core/model/observed";
import type { CgCall, CgCallRequest } from "../call";
import { parsePrice } from "../decimal";
import type { CgFailure, CgPriority, CgResult } from "../types";

export const SIMPLE_PRICE_SOURCE: SourceRef = Object.freeze({
  id: "coingecko",
  endpoint: "CG simple token_price",
});

/** CoinGecko error_code for exceeding the per-request address count (docs/spikes F1). */
const ADDRESS_LIMIT_ERROR_CODE = 10012;

export function simplePriceRequest(mints: readonly Mint[]): CgCallRequest {
  return {
    host: "coins",
    path: "/simple/token_price/solana",
    query: {
      contract_addresses: mints.join(","),
      vs_currencies: "usd",
      include_last_updated_at: "true",
    },
    endpoint: SIMPLE_PRICE_SOURCE.endpoint,
  };
}

/** Null when the body is not an object keyed by address. */
export function parseSimplePrice(
  json: unknown,
  mints: readonly Mint[],
  fetchedAt: UnixMs,
): Map<Mint, Observed<Price>> | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const body = json as Record<string, unknown>;
  const out = new Map<Mint, Observed<Price>>();
  for (const mint of mints) {
    const entry = body[mint];
    if (typeof entry !== "object" || entry === null) continue;
    const fields = entry as Record<string, unknown>;
    const parsed = parsePrice(fields["usd"]);
    if (!parsed.ok) continue;
    const updated = fields["last_updated_at"];
    const observedAt =
      typeof updated === "number" && Number.isSafeInteger(updated) && updated > 0
        ? unixMs(updated * 1000)
        : null;
    out.set(mint, {
      value: { value: parsed.value, base: mint, quote: "usd" },
      source: SIMPLE_PRICE_SOURCE,
      observedAt,
      fetchedAt,
    });
  }
  return out;
}

export interface SimplePrices {
  prices: Map<Mint, Observed<Price>>;
  /** Mints whose call failed (not the same as "CoinGecko has no price"). */
  failed: Mint[];
}

/**
 * Prices for `mints`, `perCall` addresses per call. If a multi-address call hits CoinGecko's
 * address-count limit (error_code 10012), each of its mints is asked alone; any other
 * `plan_error` (such as 401/403 auth or plan refusal) fails fast without splitting or calling
 * further chunks. Fails as a whole only when every call failed.
 */
export async function fetchSimplePrices(
  call: CgCall,
  mints: readonly Mint[],
  perCall: number,
  priority: CgPriority,
): Promise<CgResult<SimplePrices>> {
  const unique = [...new Set(mints)];
  const chunks: Mint[][] = [];
  for (let i = 0; i < unique.length; i += Math.max(1, perCall)) {
    chunks.push(unique.slice(i, i + Math.max(1, perCall)));
  }
  const prices = new Map<Mint, Observed<Price>>();
  const failed: Mint[] = [];
  let lastFailure: { reason: CgFailure; retryAt: UnixMs | null } | null = null;
  let anyOk = false;
  while (chunks.length > 0) {
    const chunk = chunks.shift() ?? [];
    const result = await call(simplePriceRequest(chunk), priority);
    if (!result.ok) {
      if (
        result.reason === "plan_error" &&
        result.errorCode === ADDRESS_LIMIT_ERROR_CODE &&
        chunk.length > 1
      ) {
        chunks.unshift(...chunk.map((m) => [m]));
        continue;
      }
      failed.push(...chunk);
      lastFailure = { reason: result.reason, retryAt: result.retryAt };
      if (result.reason === "plan_error") {
        for (const rest of chunks) failed.push(...rest);
        break;
      }
      continue;
    }
    const parsed = parseSimplePrice(result.json, chunk, result.fetchedAt);
    if (parsed === null) {
      failed.push(...chunk);
      lastFailure = { reason: "bad_response", retryAt: null };
      continue;
    }
    anyOk = true;
    for (const [mint, price] of parsed) prices.set(mint, price);
  }
  if (!anyOk && lastFailure !== null) return { ok: false, ...lastFailure };
  return { ok: true, value: { prices, failed } };
}
