/**
 * The own-trade step-back (design 4.4 step 5, C4). If the wallet's own earlier swap on one of
 * the fill's mints lies in the reference window, the reference would partly measure the
 * wallet's own price impact. We step the cutoff back to before that swap and select again,
 * still within the maximum age measured from the fill. If that is not possible, the row is
 * flagged `own_trade_in_window` and the band window is widened to include the swap's move.
 */
import type { Mint, UnixMs } from "@upb/core/model/amount";
import { unixMs } from "@upb/core/model/amount";
import { INTERVAL_MS } from "../endpoints/ohlcv";
import type { CandleSeries } from "../types";
import { type Selection, selectReference } from "./select";

export interface OwnSwap {
  signature: string;
  blockTime: UnixMs;
  mints: readonly Mint[];
}

export interface FillForStepBack {
  signature: string;
  blockTime: UnixMs;
  mints: readonly Mint[];
}

export interface StepBack {
  selection: Selection;
  /** The own swap the reference stepped back before, if any. */
  steppedBackFrom: string | null;
  ownTradeInWindow: boolean;
}

const MAX_STEPS = 10;

function ownInWindow(
  fill: FillForStepBack,
  ownSwaps: readonly OwnSwap[],
  from: number,
  to: number,
): OwnSwap | null {
  let earliest: OwnSwap | null = null;
  for (const swap of ownSwaps) {
    if (swap.signature === fill.signature) continue;
    if (swap.blockTime < from || swap.blockTime >= to) continue;
    if (!swap.mints.some((m) => fill.mints.includes(m))) continue;
    if (earliest === null || swap.blockTime < earliest.blockTime) earliest = swap;
  }
  return earliest;
}

/** `deepPool`: the series' pool passed the reserve guard (decision 0006); passed to every pick. */
export function selectAvoidingOwnTrades(
  series: CandleSeries,
  fill: FillForStepBack,
  ownSwaps: readonly OwnSwap[],
  deepPool = false,
): StepBack {
  const first = selectReference(series, { blockTime: fill.blockTime, deepPool });
  if (!first.ok) return { selection: first, steppedBackFrom: null, ownTradeInWindow: false };

  let selection: Selection = first;
  let cutoff: UnixMs = fill.blockTime;
  let steppedBackFrom: string | null = null;
  let earliestOwn: OwnSwap | null = null;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (!selection.ok) break;
    const own = ownInWindow(fill, ownSwaps, selection.window.from, cutoff);
    if (own === null) return { selection, steppedBackFrom, ownTradeInWindow: false };
    earliestOwn = own;
    cutoff = own.blockTime;
    steppedBackFrom = own.signature;
    selection = selectReference(series, { blockTime: fill.blockTime, cutoff, deepPool });
  }

  // Could not step back within the maximum age: keep the reference before the fill, flag the
  // row and widen the band window so it includes the own swap's move.
  const interval = INTERVAL_MS[series.query.timeframe];
  const windowFrom = unixMs(Math.max(0, (earliestOwn?.blockTime ?? fill.blockTime) - interval));
  const widened = selectReference(series, { blockTime: fill.blockTime, windowFrom, deepPool });
  return { selection: widened, steppedBackFrom: null, ownTradeInWindow: true };
}
