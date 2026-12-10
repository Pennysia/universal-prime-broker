/**
 * The report job runner (design 4.3, 3.6): discovery → mint screen → the refined estimate →
 * priceFill per swap, newest first, under the plan's budget. Rows are published as they are
 * priced. A budget refusal waits for its retry time ("next price in N s") on the injected
 * timers; a plan error stops the job and gives every swap not yet priced the reason
 * `plan_error`; stop() ends the job at once: a chain read in flight is no longer awaited, and
 * the job never starts another call after it.
 * An RPC failure fails the job with its catalogue code; rows already priced stay.
 */
import type { PricedFill } from "@upb/core/fill-row";
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError, type ErrorCode } from "@upb/core/model/errors";
import type { ReportState, ReportView } from "@upb/core/model/report";
import type { Clock, Logger, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { ReportStore } from "../../apis";
import { discoverReport } from "./discover";
import { refinedCalls } from "./estimate";
import { createLegPricer, type LegPricer, type ReportCoinGecko } from "./price";
import { type OrdersLookup, orderStagesOf, UNSUPPORTED } from "./rows";
import { screenSwaps } from "./screen";
import { fillOf, type JobSpec, ownSwapsOf, type PricingState, viewPatch } from "./view";

/** Budget waits one fill may sit through before its row gets `budget`. */
export const MAX_WAITS_PER_FILL = 30;
/** A transient RPC failure in discovery is retried once, after the RPC back-off (5 s). */
export const DISCOVERY_RETRY_MS = 6_000;
const TRANSIENT_RPC = new Set(["rate_limited", "backing_off", "paced", "timeout", "unreachable"]);

/** True for an RPC failure that a short wait can cure (a 429, a time-out). */
export function transientRpc(thrown: unknown): boolean {
  if (!(thrown instanceof ApiError)) return false;
  if (thrown.code === "budget_exhausted") return true;
  const reason = thrown.detail?.["reason"];
  return (
    thrown.code === "upstream_unavailable" &&
    typeof reason === "string" &&
    TRANSIENT_RPC.has(reason)
  );
}

export interface JobDeps {
  rpc: Pick<Rpc, "getSignaturesForAddress" | "getTransactions" | "getMultipleAccounts">;
  coingecko: ReportCoinGecko;
  store: ReportStore;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** The orders service, for via-UPB rows; null (or absent) while it is not available. */
  orders?: () => OrdersLookup | null;
}

export type JobEvent =
  | { kind: "running" }
  | { kind: "discovered"; swaps: number; estimateCalls: number }
  | { kind: "waiting"; nextPriceAt: UnixMs }
  | { kind: "priced"; done: number; total: number }
  | { kind: "finished"; state: ReportState; error: ErrorCode | null };

export interface RunningJob {
  readonly reportId: string;
  /** Settles when the job has stopped (it never rejects). */
  readonly done: Promise<void>;
  stop(): void;
  /** The pricing state once discovery is done (for re-pricing pending rows). */
  state(): PricingState | null;
  pricer(): LegPricer;
}

/** Resolves after `ms`, or at once when the signal aborts. */
export function pause(timers: Timers, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const onAbort = () => {
      timers.clearTimeout(handle);
      resolve();
    };
    const handle = timers.setTimeout(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      Math.max(0, ms),
    );
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Thrown into a chain read the job no longer waits for (stop() or eviction). */
export class JobStopped extends Error {
  override name = "JobStopped";
}

/** Runs `call` unless the signal has aborted, and stops waiting for it when it aborts. */
export function untilAborted<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new JobStopped());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new JobStopped());
    signal.addEventListener("abort", onAbort, { once: true });
    const settle = () => signal.removeEventListener("abort", onAbort);
    // The abandoned call still settles here, so its failure is never unhandled.
    Promise.resolve()
      .then(call)
      .then(
        (value) => {
          settle();
          resolve(value);
        },
        (thrown: unknown) => {
          settle();
          reject(thrown);
        },
      );
  });
}

/** The job's chain reads, each cut short by the signal. */
function stoppable(rpc: JobDeps["rpc"], signal: AbortSignal): JobDeps["rpc"] {
  return {
    getSignaturesForAddress: (address, page) =>
      untilAborted(signal, () => rpc.getSignaturesForAddress(address, page)),
    getTransactions: (signatures) => untilAborted(signal, () => rpc.getTransactions(signatures)),
    getMultipleAccounts: (addresses) =>
      untilAborted(signal, () => rpc.getMultipleAccounts(addresses)),
  };
}

export function startJob(
  deps: JobDeps,
  spec: JobSpec,
  onEvent: (event: JobEvent) => void = () => {},
): RunningJob {
  const { clock, store, log } = deps;
  const control = new AbortController();
  const { signal } = control;
  const rpc = stoppable(deps.rpc, signal);
  const pricer = createLegPricer({ coingecko: deps.coingecko, profile: spec.profile, clock });
  let state: PricingState | null = null;

  const write = (change: (view: ReportView) => ReportView, finishedAt: UnixMs | null = null) => {
    const next = store.update(spec.reportId, (r) => ({
      ...r,
      view: change(r.view),
      finishedAt: finishedAt ?? r.finishedAt,
    }));
    // The report is gone (evicted): nothing left to work for.
    if (next === null) control.abort();
  };
  const publish = () => {
    if (state !== null) write((view) => ({ ...view, ...viewPatch(state as PricingState) }));
  };

  async function priceOne(s: PricingState, i: number): Promise<"ok" | "plan_error"> {
    const swap = s.swaps[i];
    if (swap === undefined) return "ok";
    if (swap.refused !== null) {
      s.priced[i] = UNSUPPORTED;
      return "ok";
    }
    for (let waits = 0; ; waits += 1) {
      if (signal.aborted) return "ok";
      const outcome = await pricer.price(fillOf(swap), ownSwapsOf(s));
      if (outcome.kind === "plan_error") return "plan_error";
      if (outcome.kind === "priced") {
        const r = outcome.result;
        s.priced[i] =
          r.reference === null
            ? { reference: null, unpricedReason: r.unpricedReason }
            : {
                reference: r.reference,
                unpricedReason: null,
                ownTradeInWindow: r.ownTradeInWindow,
              };
        s.retryAt[i] = r.reference === null ? r.retryAt : null;
        return "ok";
      }
      if (waits >= MAX_WAITS_PER_FILL) {
        s.priced[i] = { reference: null, unpricedReason: "budget" };
        return "ok";
      }
      s.nextPriceAt = outcome.retryAt;
      publish();
      onEvent({ kind: "waiting", nextPriceAt: outcome.retryAt });
      await pause(deps.timers, outcome.retryAt - clock.now(), signal);
      s.nextPriceAt = null;
    }
  }

  async function run(): Promise<{ state: ReportState; error: ErrorCode | null }> {
    write((view) => ({ ...view, state: "running" }));
    onEvent({ kind: "running" });
    const options = {
      wallet: spec.wallet,
      window: spec.window,
      scanCap: spec.limits.scanCap,
      maxSwaps: spec.limits.maxSwaps,
    };
    const discovery = await discoverReport(rpc, options).catch(async (thrown: unknown) => {
      if (!transientRpc(thrown)) throw thrown;
      await pause(deps.timers, DISCOVERY_RETRY_MS, signal);
      if (signal.aborted) throw new JobStopped();
      return discoverReport(rpc, options);
    });
    if (signal.aborted) return { state: "failed", error: "unavailable" };
    const screening = await screenSwaps(rpc, discovery.swaps);
    const swaps = screening.swaps;
    const estimateCalls = refinedCalls(
      swaps
        .filter((s) => s.refused === null)
        .map((s) => ({ sell: s.sell.mint, buy: s.buy.mint, blockTime: s.found.blockTime })),
      pricer.profile(),
      clock.now(),
    );
    state = {
      spec,
      // A swap whose mint cannot be read gets no row: it is not counted as a swap found.
      discovery: {
        ...discovery,
        swaps: swaps.map((s) => s.found),
        missing: discovery.missing + screening.unreadable,
      },
      swaps,
      priced: swaps.map(() => null),
      retryAt: swaps.map(() => null),
      estimateCalls,
      nextPriceAt: null,
      orderStages: (s) => orderStagesOf(deps.orders?.() ?? null, s),
    };
    publish();
    onEvent({ kind: "discovered", swaps: swaps.length, estimateCalls });
    for (let i = 0; i < swaps.length; i += 1) {
      if (signal.aborted) return { state: "failed", error: "unavailable" };
      if ((await priceOne(state, i)) === "plan_error") {
        const stopped: PricedFill = { reference: null, unpricedReason: "plan_error" };
        state.priced = state.priced.map((p, j) => p ?? (swaps[j]?.refused ? UNSUPPORTED : stopped));
        publish();
        return { state: "failed", error: "plan_error" };
      }
      if (signal.aborted) return { state: "failed", error: "unavailable" };
      publish();
      onEvent({ kind: "priced", done: i + 1, total: swaps.length });
    }
    return { state: "done", error: null };
  }

  const crashed = (thrown: unknown) =>
    log.error("report.crash", { errorClass: thrown instanceof Error ? thrown.name : "unknown" });
  const started = clock.now();
  const done = run()
    .catch((thrown: unknown) => {
      if (thrown instanceof JobStopped)
        return { state: "failed" as const, error: "unavailable" as const };
      if (thrown instanceof ApiError) {
        const reason = thrown.detail?.["reason"];
        const code = thrown.detail?.["code"];
        log.warn("report.failed", {
          error: thrown.code,
          reason: typeof reason === "string" ? reason : null,
          upstreamCode: typeof code === "number" ? code : null,
        });
        return { state: "failed" as const, error: thrown.code };
      }
      crashed(thrown);
      return { state: "failed" as const, error: "internal" as const };
    })
    .then((ended) => {
      let end = ended;
      if (state !== null) state.nextPriceAt = null;
      try {
        publish();
      } catch (thrown) {
        // A row that cannot be built (a unit mismatch): the rows already published stay.
        crashed(thrown);
        end = { state: "failed", error: "internal" };
      }
      write((view) => ({ ...view, state: end.state, error: end.error }), unixMs(clock.now()));
      if (pricer.downgraded()) log.warn("report.downgraded", { plan: spec.profile.id });
      log.info("report.finished", {
        plan: spec.profile.id,
        state: end.state,
        error: end.error,
        swaps: state?.swaps.length ?? 0,
        ms: Math.max(0, clock.now() - started),
      });
      onEvent({ kind: "finished", state: end.state, error: end.error });
    })
    // `done` never rejects: a store that cannot be written is logged, not thrown at the caller.
    .catch(crashed);

  return {
    reportId: spec.reportId,
    done,
    stop: () => control.abort(),
    state: () => state,
    pricer: () => pricer,
  };
}
