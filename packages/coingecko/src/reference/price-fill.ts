/**
 * priceFill: the one function that prices a fill (design 4.4, D5). The report and the order
 * receipt both call it, so a receipt and its report row can never disagree. `buyUsd` in the
 * result exists only to value the cost in dollars. Reports store only ReferenceEvidence
 * identifiers (ADR 0004); `repriceFromEvidence` refetches exactly those pools with the same
 * `token=` and timeframe, so the same evidence gives the same result, and a budget refusal
 * stays a budget refusal instead of drifting to a different pool. The reserve guard of
 * decision 0006 still applies: a stored pool that is no longer deep enough is `thin_pool`.
 * A `buyUsd` derived from the sold token's candle (usd-value.ts) is not reproduced: the evidence
 * does not record that pool, so re-pricing gives the same reference with `buyUsd` null, never a
 * value from another pool.
 */
import type { Mint } from "@upb/core/model/amount";
import type { ReferenceEvidence } from "@upb/core/model/report";
import type { CgPriority, PoolInfo, PriceFillInput, PriceFillResult } from "../types";
import { type Candidate, deepEnough } from "./candidates";
import { type LegContext, reasonOf } from "./legs";
import { priceByMethod, type ReferenceDeps, resolveReference } from "./resolve";

export type PriceFillDeps = ReferenceDeps;

const unpriced = (reason: Extract<PriceFillResult, { reference: null }>["unpricedReason"]) =>
  ({ reference: null, unpricedReason: reason, retryAt: null }) as const;

export async function priceFill(
  input: PriceFillInput,
  deps: PriceFillDeps,
): Promise<PriceFillResult> {
  const { sell, buy } = input.fill;
  if (sell.raw === 0n || buy.raw === 0n) return unpriced("amount_unsafe");
  return resolveReference(input, deps);
}

type Unpriced = Extract<PriceFillResult, { reference: null }>;

/** The stored pool as the mints' listings show it now, if deep enough; else why not. */
async function deepPool(
  address: string,
  mints: readonly Mint[],
  deps: PriceFillDeps,
  priority: CgPriority,
): Promise<{ pool: PoolInfo } | { done: Unpriced }> {
  for (const mint of mints) {
    const loaded = await deps.pools(mint, priority);
    if (!loaded.ok && loaded.reason !== "not_found") {
      const reason = reasonOf(loaded.reason);
      return { done: { reference: null, unpricedReason: reason, retryAt: loaded.retryAt } };
    }
    const pool = loaded.ok ? loaded.value.find((p) => p.address === address) : undefined;
    if (pool !== undefined) return deepEnough(pool) ? { pool } : { done: unpriced("thin_pool") };
  }
  // Unlisted means an unknown reserve, which fails like a thin one.
  return { done: unpriced("thin_pool") };
}

/** Re-prices a fill from stored evidence: the same pools, token= and timeframe, nothing else. */
export async function repriceFromEvidence(
  input: PriceFillInput,
  evidence: ReferenceEvidence,
  deps: PriceFillDeps,
): Promise<PriceFillResult> {
  const { sell, buy } = input.fill;
  if (sell.raw === 0n || buy.raw === 0n) return unpriced("amount_unsafe");
  const pair = evidence.method === "pair_1s" || evidence.method === "pair_1m";
  const usd = evidence.method === "usd_1s" || evidence.method === "usd_1m";
  const sound = pair
    ? evidence.pools.length === 1 && evidence.tokenParam[0] === sell.mint
    : usd &&
      evidence.pools.length === 2 &&
      evidence.tokenParam[0] === sell.mint &&
      evidence.tokenParam[1] === buy.mint;
  // Evidence that does not describe this fill (or a method we cannot refetch) is refused.
  if (!sound) return unpriced("bad_response");
  const priority = deps.priority ?? "report";
  const stored: Candidate[] = [];
  for (const [i, address] of evidence.pools.entries()) {
    // A pair pool may be listed under either mint; a USD leg's pool under its own.
    const mints = pair ? [sell.mint, buy.mint] : [i === 0 ? sell.mint : buy.mint];
    const checked = await deepPool(address, mints, deps, priority);
    if ("done" in checked) return checked.done;
    stored.push({ address, origin: "pinned", pool: checked.pool });
  }
  const ctx: LegContext = { input, candles: deps.candles, priority, now: deps.clock.now() };
  const outcome = await priceByMethod(ctx, evidence.method, {
    pair: pair ? stored.slice(0, 1) : [],
    sell: usd ? stored.slice(0, 1) : [],
    buy: usd ? stored.slice(1, 2) : [],
  });
  if ("done" in outcome) return outcome.done;
  if ("reason" in outcome) return unpriced(outcome.reason);
  return { reference: outcome.reference, unpricedReason: null, ownTradeInWindow: outcome.own };
}
