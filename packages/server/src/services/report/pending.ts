/**
 * Pending rows (design 4.4 step 4): a fill whose reference candle was not final yet (inside
 * INDEX_LAG) is shown as `pending`. While the report is viewed, a finished report re-prices
 * its pending rows once they are due: at the time priceFill said the candle becomes final, and
 * never sooner than INDEX_LAG after the previous try. One re-price runs at a time per report,
 * and a shared concurrency limiter prevents polling many reports from stampeding CoinGecko.
 * A budget wait or a plan error leaves the row pending for a later view; the report's state
 * does not change. Once no pending rows remain, retained PricingState is released.
 */
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { Clock, Logger } from "@upb/core/model/runtime";
import type { ReportStore } from "../../apis";
import { JobStopped, untilAborted } from "./abort";
import type { LegPricer } from "./price";
import { fillOf, ownSwapsOf, type PricingState, viewPatch } from "./view";

/** Maximum concurrent pending-row reprice passes across all reports in one process. */
export const MAX_REPRICE_CONCURRENCY = 2;

export interface RepriceLimiter {
  /** Claims a concurrency slot if available, else false (caller retries on next poll). */
  tryAcquire(): boolean;
  release(): void;
  active(): number;
}

export function createRepriceLimiter(maxConcurrent = MAX_REPRICE_CONCURRENCY): RepriceLimiter {
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new RangeError("reprice limiter: maxConcurrent must be a positive integer");
  }
  let inFlight = 0;
  return {
    tryAcquire() {
      if (inFlight >= maxConcurrent) return false;
      inFlight += 1;
      return true;
    },
    release() {
      if (inFlight > 0) inFlight -= 1;
    },
    active: () => inFlight,
  };
}

export interface PendingSource {
  readonly reportId: string;
  state(): PricingState | null;
  pricer(): LegPricer;
  /** Optional hook to drop retained PricingState once 0 pending rows remain. */
  releaseState?(): void;
}

export interface PendingRepricer {
  /** Starts a re-price when one is due and a slot is free; returns it, or null. */
  poke(): Promise<void> | null;
  /** True while a re-price pass is currently in flight. */
  active(): boolean;
  /** Aborts any active re-price pass and waits for it to settle. */
  stop(): Promise<void>;
}

/** Indexes of pending rows that are due at `now`. */
export function duePending(
  state: PricingState,
  now: number,
  lastTry: ReadonlyMap<number, number>,
): number[] {
  const due: number[] = [];
  state.priced.forEach((p, i) => {
    if (p?.unpricedReason !== "pending") return;
    const finalAt = state.retryAt[i] ?? 0;
    const tried = lastTry.get(i);
    const dueAt = Math.max(finalAt, tried === undefined ? 0 : tried + INDEX_LAG_MS);
    if (now >= dueAt) due.push(i);
  });
  return due;
}

function hasPending(state: PricingState): boolean {
  return state.priced.some((p) => p?.unpricedReason === "pending");
}

export function createPendingRepricer(
  deps: { store: ReportStore; clock: Clock; log: Logger; limiter?: RepriceLimiter },
  source: PendingSource,
): PendingRepricer {
  const { store, clock, log, limiter } = deps;
  const lastTry = new Map<number, number>();
  const control = new AbortController();
  let stopped = false;
  let flight: Promise<void> | null = null;

  async function run(state: PricingState, due: readonly number[]): Promise<void> {
    let changed = 0;
    let tried = 0;
    for (const i of due) {
      if (control.signal.aborted) break;
      const swap = state.swaps[i];
      if (swap === undefined) continue;
      lastTry.set(i, clock.now());
      tried += 1;
      const outcome = await untilAborted(control.signal, () =>
        source.pricer().price(fillOf(swap), ownSwapsOf(state), control.signal),
      );
      if (control.signal.aborted) break;
      // The budget or the plan says not now: try again on a later view.
      if (outcome.kind !== "priced") break;
      const r = outcome.result;
      if (r.reference === null && r.unpricedReason === "pending") {
        state.retryAt[i] = r.retryAt;
        continue;
      }
      state.priced[i] =
        r.reference === null
          ? { reference: null, unpricedReason: r.unpricedReason }
          : { reference: r.reference, unpricedReason: null, ownTradeInWindow: r.ownTradeInWindow };
      state.retryAt[i] = r.reference === null ? r.retryAt : null;
      changed += 1;
    }
    if (changed > 0) {
      store.update(source.reportId, (report) => ({
        ...report,
        view: { ...report.view, ...viewPatch(state) },
      }));
    }
    if (!control.signal.aborted && !hasPending(state)) {
      source.releaseState?.();
    }
    log.info("report.repriced", { tried, priced: changed });
  }

  return {
    poke() {
      if (stopped) return null;
      if (flight !== null) return flight;
      const state = source.state();
      if (state === null || store.get(source.reportId)?.view.state !== "done") return null;
      if (!hasPending(state)) {
        source.releaseState?.();
        return null;
      }
      const due = duePending(state, clock.now(), lastTry);
      if (due.length === 0) return null;
      if (limiter !== undefined && !limiter.tryAcquire()) return null;
      flight = run(state, due)
        .catch((thrown: unknown) => {
          if (thrown instanceof JobStopped) return;
          log.warn("report.reprice_failed", {
            errorClass: thrown instanceof Error ? thrown.name : "unknown",
          });
        })
        .finally(() => {
          limiter?.release();
          flight = null;
        });
      return flight;
    },
    active: () => flight !== null,
    async stop() {
      stopped = true;
      control.abort();
      if (flight !== null) await flight;
    },
  };
}
