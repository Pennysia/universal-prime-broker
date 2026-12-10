/**
 * The on-chain price fallback (design 4.1) for mints CoinGecko's aggregate does not price:
 * GeckoTerminal's simple token price, several addresses per call (we send 30). Prices arrive
 * as decimal strings and are parsed exactly. The response carries no time (spike F6), so
 * `observedAt` is null: shown "age unknown", never usable for a gate that needs an age.
 */
import type { Mint, Price, UnixMs } from "@upb/core/model/amount";
import type { Observed, SourceRef } from "@upb/core/model/observed";
import type { CgCall, CgCallRequest } from "../call";
import { parsePrice } from "../decimal";
import { ONCHAIN_PRICE_CHUNK } from "../plan";
import type { CgFailure, CgPriority, CgResult } from "../types";

export const ONCHAIN_PRICE_SOURCE: SourceRef = Object.freeze({
  id: "geckoterminal",
  endpoint: "GT simple token_price",
});

export function onchainPriceRequest(mints: readonly Mint[]): CgCallRequest {
  return {
    host: "onchain",
    path: `/simple/networks/solana/token_price/${mints.join(",")}`,
    query: {},
    endpoint: ONCHAIN_PRICE_SOURCE.endpoint,
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** `{data: {attributes: {token_prices: {<mint>: "1.23"}}}}`; null when the shape is wrong. */
export function parseOnchainPrice(
  json: unknown,
  mints: readonly Mint[],
  fetchedAt: UnixMs,
): Map<Mint, Observed<Price>> | null {
  const data = record(record(json)?.["data"]);
  const prices = record(record(data?.["attributes"])?.["token_prices"]);
  if (prices === null) return null;
  const out = new Map<Mint, Observed<Price>>();
  for (const mint of mints) {
    const parsed = parsePrice(prices[mint]);
    if (!parsed.ok) continue;
    out.set(mint, {
      value: { value: parsed.value, base: mint, quote: "usd" },
      source: ONCHAIN_PRICE_SOURCE,
      observedAt: null,
      fetchedAt,
    });
  }
  return out;
}

export interface OnchainPrices {
  prices: Map<Mint, Observed<Price>>;
  failed: Mint[];
}

/** Prices in chunks of 30; fails as a whole only when every chunk failed. */
export async function fetchOnchainPrices(
  call: CgCall,
  mints: readonly Mint[],
  priority: CgPriority,
): Promise<CgResult<OnchainPrices>> {
  const unique = [...new Set(mints)];
  const prices = new Map<Mint, Observed<Price>>();
  const failed: Mint[] = [];
  let lastFailure: { reason: CgFailure; retryAt: UnixMs | null } | null = null;
  let anyOk = false;
  for (let i = 0; i < unique.length; i += ONCHAIN_PRICE_CHUNK) {
    const chunk = unique.slice(i, i + ONCHAIN_PRICE_CHUNK);
    const result = await call(onchainPriceRequest(chunk), priority);
    const parsed = result.ok ? parseOnchainPrice(result.json, chunk, result.fetchedAt) : null;
    if (parsed === null) {
      failed.push(...chunk);
      lastFailure = result.ok
        ? { reason: "bad_response", retryAt: null }
        : { reason: result.reason, retryAt: result.retryAt };
      continue;
    }
    anyOk = true;
    for (const [mint, price] of parsed) prices.set(mint, price);
  }
  if (!anyOk && lastFailure !== null) return { ok: false, ...lastFailure };
  return { ok: true, value: { prices, failed } };
}
