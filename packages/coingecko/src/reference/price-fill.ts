/**
 * priceFill: the one function that prices a fill (design 4.4, D5). The report and the order
 * receipt both call it, so a receipt and its report row can never disagree. `buyUsd` in the
 * result exists only to value the cost in dollars. Reports store only ReferenceEvidence
 * identifiers (ADR 0004); `repriceFromEvidence` refetches exactly those pools with the same
 * `token=` and timeframe, so the same evidence gives the same result, and a budget refusal
 * stays a budget refusal instead of drifting to a different pool.
 */
import type { ReferenceEvidence } from "@upb/core/model/report";
import type { PriceFillInput, PriceFillResult } from "../types";
import type { Candidate } from "./candidates";
import type { LegContext } from "./legs";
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

const only = (address: string | undefined): Candidate[] =>
  address === undefined ? [] : [{ address, origin: "pinned", pool: null }];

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
  const ctx: LegContext = {
    input,
    candles: deps.candles,
    priority: deps.priority ?? "report",
    now: deps.clock.now(),
  };
  const outcome = await priceByMethod(ctx, evidence.method, {
    pair: pair ? only(evidence.pools[0]) : [],
    sell: usd ? only(evidence.pools[0]) : [],
    buy: usd ? only(evidence.pools[1]) : [],
  });
  if ("done" in outcome) return outcome.done;
  if ("reason" in outcome) return unpriced(outcome.reason);
  return { reference: outcome.reference, unpricedReason: null, ownTradeInWindow: outcome.own };
}
