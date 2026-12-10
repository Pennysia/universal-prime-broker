/**
 * Pending rows (design 4.4 step 4): a fill whose reference candle was not final yet (inside
 * INDEX_LAG) is shown as `pending`. While the report is viewed, a finished report re-prices
 * its pending rows once they are due: at the time priceFill said the candle becomes final, and
 * never sooner than INDEX_LAG after the previous try. One re-price runs at a time per report;
 * the view is answered at once and picks the new rows up on the next poll. A budget wait or a
 * plan error leaves the row pending for a later view; the report's state does not change.
 */
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import type { Clock, Logger } from "@upb/core/model/runtime";
import type { ReportStore } from "../../apis";
import type { LegPricer } from "./price";
import { fillOf, ownSwapsOf, type PricingState, viewPatch } from "./view";

export interface PendingSource {
  readonly reportId: string;
  state(): PricingState | null;
  pricer(): LegPricer;
}

export interface PendingRepricer {
  /** Starts a re-price when one is due and none is running; returns it, or null. */
  poke(): Promise<void> | null;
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

export function createPendingRepricer(
  deps: { store: ReportStore; clock: Clock; log: Logger },
  source: PendingSource,
): PendingRepricer {
  const { store, clock, log } = deps;
  const lastTry = new Map<number, number>();
  let flight: Promise<void> | null = null;

  async function run(state: PricingState, due: readonly number[]): Promise<void> {
    let changed = 0;
    for (const i of due) {
      const swap = state.swaps[i];
      if (swap === undefined) continue;
      lastTry.set(i, clock.now());
      const outcome = await source.pricer().price(fillOf(swap), ownSwapsOf(state.swaps));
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
    log.info("report.repriced", { tried: due.length, priced: changed });
  }

  return {
    poke() {
      if (flight !== null) return flight;
      const state = source.state();
      if (state === null || store.get(source.reportId)?.view.state !== "done") return null;
      const due = duePending(state, clock.now(), lastTry);
      if (due.length === 0) return null;
      flight = run(state, due)
        .catch((thrown: unknown) => {
          log.warn("report.reprice_failed", {
            errorClass: thrown instanceof Error ? thrown.name : "unknown",
          });
        })
        .finally(() => {
          flight = null;
        });
      return flight;
    },
  };
}
