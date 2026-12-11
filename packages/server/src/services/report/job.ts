/**
 * The report job runner (design 4.3, 3.6): discovery → mint screen → refined estimate →
 * priceFill per swap, newest first, under the plan's budget. A budget refusal waits on
 * injected timers; a plan error stops the job; stop() or JOB_TIMEOUT_MS ends the job at once.
 * Each job caps its CoinGecko calls and releases PricingState once finished with 0 pending rows.
 */
import type { WalletTradeHint } from "@upb/coingecko/endpoints/wallet-trades";
import type { CgResult } from "@upb/coingecko/types";
import type { PricedFill } from "@upb/core/fill-row";
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError, type ErrorCode } from "@upb/core/model/errors";
import type { PlanId, ReportState, ReportView } from "@upb/core/model/report";
import type { Clock, Logger, Timers } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { ReportStore } from "../../apis";
import { JobStopped, pause, untilAborted } from "./abort";
import { discoverReport } from "./discover";
import { refinedCalls } from "./estimate";
import { createLegPricer, type LegPricer, type ReportCoinGecko } from "./price";
import { type OrdersLookup, orderStagesOf, UNSUPPORTED } from "./rows";
import { screenSwaps } from "./screen";
import { fillOf, type JobSpec, ownSwapsOf, type PricingState, viewPatch } from "./view";

export const MAX_WAITS_PER_FILL = 30;
export const JOB_TIMEOUT_MS = 15 * 60_000;
export const MAX_CG_CALLS_PER_REPORT: Readonly<Record<PlanId, number>> = {
  keyless: 100,
  demo: 225,
  analyst: 1_200,
};
export const DISCOVERY_RETRY_MS = 6_000;
const TRANSIENT_RPC = new Set(["rate_limited", "backing_off", "paced", "timeout", "unreachable"]);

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
  orders?: () => OrdersLookup | null;
  jobTimeoutMs?: number;
  maxCgCalls?: number;
}

export type JobEvent =
  | { kind: "running" }
  | { kind: "discovered"; swaps: number; estimateCalls: number }
  | { kind: "waiting"; nextPriceAt: UnixMs }
  | { kind: "priced"; done: number; total: number }
  | { kind: "finished"; state: ReportState; error: ErrorCode | null };

export interface RunningJob {
  readonly reportId: string;
  readonly done: Promise<void>;
  stop(): void;
  state(): PricingState | null;
  releaseState(): void;
  pricer(): LegPricer;
}

function stoppable(rpc: JobDeps["rpc"], signal: AbortSignal): JobDeps["rpc"] {
  return {
    getSignaturesForAddress: (a, p) =>
      untilAborted(signal, () => rpc.getSignaturesForAddress(a, p)),
    getTransactions: (sigs) => untilAborted(signal, () => rpc.getTransactions(sigs)),
    getMultipleAccounts: (addrs) => untilAborted(signal, () => rpc.getMultipleAccounts(addrs)),
  };
}

function capCoinGecko(base: ReportCoinGecko, maxCalls: number, signal: AbortSignal) {
  let calls = 0;
  const meter = <T>(fn: () => Promise<CgResult<T>>): Promise<CgResult<T>> => {
    if (signal.aborted || calls >= maxCalls) {
      return Promise.resolve({ ok: false, reason: "budget", retryAt: null });
    }
    calls += 1;
    return fn().then((res) => {
      if (!res.ok && res.reason === "budget") calls -= 1;
      return res;
    });
  };
  const { poolTrades, walletTrades } = base;
  const coingecko: ReportCoinGecko = {
    tokenPools: (mint, p) => meter(() => base.tokenPools(mint, p)),
    candles: (q, p) => meter(() => base.candles(q, p)),
    ...(poolTrades ? { poolTrades: (q, p) => meter(() => poolTrades(q, p)) } : {}),
    ...(walletTrades ? { walletTrades: (q, p) => meter(() => walletTrades(q, p)) } : {}),
  };
  return { coingecko, exhausted: () => calls >= maxCalls };
}

export function startJob(
  deps: JobDeps,
  spec: JobSpec,
  onEvent: (event: JobEvent) => void = () => {},
): RunningJob {
  const { clock, store, log } = deps;
  const control = new AbortController();
  const { signal } = control;
  let timedOut = false;
  const deadline = deps.timers.setTimeout(() => {
    timedOut = true;
    control.abort();
  }, deps.jobTimeoutMs ?? JOB_TIMEOUT_MS);
  const abortError = (): ErrorCode => (timedOut ? "deadline_exceeded" : "unavailable");

  const rpc = stoppable(deps.rpc, signal);
  const maxCalls = deps.maxCgCalls ?? MAX_CG_CALLS_PER_REPORT[spec.profile.id];
  const metered = capCoinGecko(deps.coingecko, maxCalls, signal);
  const pricer = createLegPricer({ coingecko: metered.coingecko, profile: spec.profile, clock });
  let state: PricingState | null = null;

  const write = (change: (view: ReportView) => ReportView, finishedAt: UnixMs | null = null) => {
    const next = store.update(spec.reportId, (r) => ({
      ...r,
      view: change(r.view),
      finishedAt: finishedAt ?? r.finishedAt,
    }));
    if (next === null) control.abort();
  };
  const publish = () => {
    if (state !== null) write((view) => ({ ...view, ...viewPatch(state as PricingState) }));
  };

  async function priceOne(s: PricingState, i: number): Promise<"ok" | "plan_error"> {
    const swap = s.swaps[i];
    if (swap === undefined) return "ok";
    if (swap.refused !== null || metered.exhausted()) {
      s.priced[i] =
        swap.refused !== null ? UNSUPPORTED : { reference: null, unpricedReason: "budget" };
      return "ok";
    }
    for (let waits = 0; ; waits += 1) {
      if (signal.aborted) return "ok";
      const outcome = await untilAborted(signal, () =>
        pricer.price(fillOf(swap), ownSwapsOf(s), signal),
      );
      if (outcome.kind === "plan_error") return "plan_error";
      if (outcome.kind === "priced") {
        const r = outcome.result;
        const ref = r.reference;
        s.priced[i] =
          ref === null
            ? { reference: null, unpricedReason: r.unpricedReason }
            : { reference: ref, unpricedReason: null, ownTradeInWindow: r.ownTradeInWindow };
        s.retryAt[i] = ref === null ? r.retryAt : null;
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

  async function listing(): Promise<WalletTradeHint[]> {
    const load = metered.coingecko.walletTrades;
    if (load === undefined || spec.profile.id !== "analyst") return [];
    const query = { wallet: spec.wallet, from: spec.window.from, to: spec.window.to };
    const result = await untilAborted(signal, () => load(query, "report"));
    if (result.ok) return result.value.hints;
    log.warn("report.listing_failed", { reason: result.reason });
    return [];
  }

  async function run(): Promise<{ state: ReportState; error: ErrorCode | null }> {
    write((view) => ({ ...view, state: "running" }));
    onEvent({ kind: "running" });
    const opts = {
      wallet: spec.wallet,
      window: spec.window,
      scanCap: spec.limits.scanCap,
      maxSwaps: spec.limits.maxSwaps,
    };
    const hints = await listing();
    if (signal.aborted) return { state: "failed", error: abortError() };
    const discovery = await discoverReport(rpc, opts, undefined, hints).catch(async (thrown) => {
      if (!transientRpc(thrown)) throw thrown;
      await pause(deps.timers, DISCOVERY_RETRY_MS, signal);
      if (signal.aborted) throw new JobStopped();
      return discoverReport(rpc, opts, undefined, hints);
    });
    if (signal.aborted) return { state: "failed", error: abortError() };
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
      anomalous: new Set(hints.filter((h) => h.anomalous).map((h) => h.txHash)),
    };
    publish();
    onEvent({ kind: "discovered", swaps: swaps.length, estimateCalls });
    for (let i = 0; i < swaps.length; i += 1) {
      if (signal.aborted) return { state: "failed", error: abortError() };
      if ((await priceOne(state, i)) === "plan_error") {
        const stopped: PricedFill = { reference: null, unpricedReason: "plan_error" };
        state.priced = state.priced.map((p, j) => p ?? (swaps[j]?.refused ? UNSUPPORTED : stopped));
        publish();
        return { state: "failed", error: "plan_error" };
      }
      if (signal.aborted) return { state: "failed", error: abortError() };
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
      if (thrown instanceof JobStopped) return { state: "failed" as const, error: abortError() };
      if (thrown instanceof ApiError) {
        const { reason, code } = thrown.detail ?? {};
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
      deps.timers.clearTimeout(deadline);
      let end = ended;
      if (state !== null) state.nextPriceAt = null;
      try {
        publish();
      } catch (thrown) {
        crashed(thrown);
        end = { state: "failed", error: "internal" };
      }
      write((view) => ({ ...view, state: end.state, error: end.error }), unixMs(clock.now()));
      if (pricer.downgraded()) log.warn("report.downgraded", { plan: spec.profile.id });
      const swapCount = state?.swaps.length ?? 0;
      const pending = state?.priced.some((p) => p?.unpricedReason === "pending") ?? false;
      if (end.state !== "done" || !pending) state = null;
      log.info("report.finished", {
        plan: spec.profile.id,
        state: end.state,
        error: end.error,
        swaps: swapCount,
        ms: Math.max(0, clock.now() - started),
      });
      onEvent({ kind: "finished", state: end.state, error: end.error });
    })
    .catch((thrown: unknown) => {
      deps.timers.clearTimeout(deadline);
      crashed(thrown);
    });

  return {
    reportId: spec.reportId,
    done,
    stop: () => control.abort(),
    state: () => state,
    releaseState: () => {
      state = null;
    },
    pricer: () => pricer,
  };
}
