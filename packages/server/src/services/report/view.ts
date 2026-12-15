/**
 * The pricing state of one report job and the view it publishes: rows in swap order (newest
 * first) for every swap priced or given a reason so far, the summary once discovery is done,
 * and the progress line. Kept in memory by the job (never in the store: it holds the parsed
 * swaps needed to re-price pending rows).
 */
import type { FillWithSlot } from "@upb/coingecko/reference/prior-trade";
import type { PlanProfile, PriceFillInput, PriceFillResult } from "@upb/coingecko/types";
import type { OrderStages, PricedFill } from "@upb/core/fill-row";
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { ReportView } from "@upb/core/model/report";
import type { ReportDiscovery } from "./discover";
import type { ReportLimits } from "./request";
import { rowFor, solUsdObservations } from "./rows";
import type { ScreenedSwap } from "./screen";
import { reportSummary } from "./summary";

export interface JobSpec {
  reportId: string;
  wallet: Wallet;
  profile: PlanProfile;
  /** The plan's limits with the swap limit already shrunk to the day budget. */
  limits: ReportLimits;
  window: { from: UnixMs; to: UnixMs };
  /** The up-front estimate returned with the report id. */
  estimateCalls: number;
}

export interface PricingState {
  spec: JobSpec;
  discovery: ReportDiscovery;
  swaps: ScreenedSwap[];
  /** Per swap: its pricing, or null while it waits for its turn. */
  priced: (PricedFill | null)[];
  /** Per swap: when a pending reference should be final (from priceFill), else null. */
  retryAt: (UnixMs | null)[];
  /** Per swap: in-memory trade % of matched OHLCV candle USD volume, never persisted to disk. */
  poolShare?: (number | null)[];
  estimateCalls: number;
  nextPriceAt: UnixMs | null;
  /** The stages of the order a swap was made through (via-UPB rows), looked up per view. */
  orderStages?: (swap: ScreenedSwap) => OrderStages | null;
  /** Signatures the wallet-trade listing marks anomalous (Analyst), shown as a row flag. */
  anomalous?: ReadonlySet<string>;
}

/** The fill to price, with its slot (the prior-trade method only uses earlier slots). */
export function fillOf(s: ScreenedSwap): FillWithSlot {
  const { swap, blockTime, candidates } = s.found;
  return {
    signature: swap.signature,
    slot: swap.slot,
    wallet: swap.wallet as string as Wallet,
    blockTime,
    sell: { mint: s.sell.mint, raw: s.sell.raw, decimals: s.sell.decimals },
    buy: { mint: s.buy.mint, raw: s.buy.raw, decimals: s.buy.decimals },
    accountKeys: [...candidates],
  };
}

/**
 * The wallet's own swaps for the step-back: every dated swap discovery found, including those
 * over the swap limit and those whose mints could not be read (not only the rows priced).
 */
export function ownSwapsOf(state: Pick<PricingState, "discovery">): PriceFillInput["ownSwaps"] {
  return state.discovery.own;
}

/** Records one priced fill outcome and its in-memory pool volume share into `state`. */
export function recordPricedFill(
  state: PricingState,
  index: number,
  result: PriceFillResult,
  poolVolumeSharePct: number | null = null,
): void {
  const ref = result.reference;
  state.priced[index] =
    ref === null
      ? { reference: null, unpricedReason: result.unpricedReason }
      : { reference: ref, unpricedReason: null, ownTradeInWindow: result.ownTradeInWindow };
  state.retryAt[index] = ref === null ? result.retryAt : null;
  if (state.poolShare === undefined) state.poolShare = state.swaps.map(() => null);
  state.poolShare[index] = ref === null ? null : poolVolumeSharePct;
}

/** Rows, summary and progress for the current state. */
export function viewPatch(state: PricingState): Pick<ReportView, "rows" | "summary" | "progress"> {
  const solUsd = solUsdObservations(state.priced);
  const rows = state.swaps.flatMap((s, i) => {
    const priced = state.priced[i] ?? null;
    if (priced === null) return [];
    const stages = state.orderStages?.(s) ?? null;
    const anomalous = state.anomalous?.has(s.found.swap.signature) ?? false;
    const row = rowFor(s, priced, solUsd, stages, anomalous);
    const share = state.poolShare?.[i];
    return [share === undefined ? row : { ...row, poolVolumeSharePct: share }];
  });
  return {
    rows,
    summary: reportSummary({
      rows,
      discovery: state.discovery,
      plan: state.spec.profile.id,
      window: state.spec.window,
      limits: { maxSwaps: state.spec.limits.maxSwaps, days: state.spec.limits.days },
    }),
    progress: {
      done: rows.length,
      total: state.swaps.length,
      estimateCalls: state.estimateCalls,
      nextPriceAt: state.nextPriceAt,
    },
  };
}

/** The view a report starts with, before its job runs. */
export function queuedView(spec: JobSpec, createdAt: UnixMs): ReportView {
  return {
    reportId: spec.reportId,
    wallet: spec.wallet,
    plan: spec.profile.id,
    state: "queued",
    progress: { done: 0, total: null, estimateCalls: spec.estimateCalls, nextPriceAt: null },
    rows: [],
    summary: null,
    error: null,
    createdAt,
  };
}
