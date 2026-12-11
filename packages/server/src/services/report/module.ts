/**
 * The report module (design 2.4): routes, the ReportApi, and the in-process job registry.
 * start(wallet) answers at once: a wallet's running report, or a finished one for the same
 * (wallet, plan) from the last 10 minutes, is served again; otherwise the plan must be
 * resolved, the day budget must pay for at least one swap, admission must allow a new job,
 * and a job starts in the background. get(id) answers the stored view and lets a finished
 * report re-price its pending rows under bounded concurrency. stop() cancels and awaits both
 * active jobs and active repricers and clears the periodic sweep timer.
 */

import type { UnixMs, Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { TimerHandle } from "@upb/core/model/runtime";
import type { AppModule, ModuleContext } from "../../module";
import { createAdmission } from "./admission";
import { upfrontEstimate } from "./estimate";
import { type RunningJob, startJob } from "./job";
import { createPendingRepricer, createRepriceLimiter, type PendingRepricer } from "./pending";
import { limitsFor, reportWindow, resolvedProfile } from "./request";
import { type ReportRouteApi, reportRoutes } from "./routes";
import { type MemoryReportStore, REUSE_MS, SWEEP_EVERY_MS } from "./store";
import { queuedView } from "./view";

interface Entry {
  job: RunningJob;
  wallet: Wallet;
  repricer: PendingRepricer;
  finished: boolean;
}

/** 128 random bits as base64url (22 characters): unguessable, fits IdSchema. */
export function newReportId(random: ModuleContext["random"]): string {
  return Buffer.from(random(16)).toString("base64url");
}

export function createReportService(ctx: ModuleContext): {
  api: ReportRouteApi;
  start(): void;
  stop(): Promise<void>;
} {
  const { clock, log, coingecko, rpc, timers } = ctx;
  const store = ctx.stores.reports;
  const memStore = store as Partial<MemoryReportStore>;
  const admission = createAdmission(clock);
  const repriceLimiter = createRepriceLimiter();
  const entries = new Map<string, Entry>();
  let sweeper: TimerHandle | null = null;
  // Resolved lazily (never during create): the orders service may not be wired yet.
  const orders = () => {
    try {
      return ctx.services.get("orders");
    } catch {
      return null;
    }
  };
  const deps = { rpc, coingecko, store, clock, timers, log, orders };

  const canDelete = (id: string, entry: Entry) =>
    entries.get(id) === entry && entry.finished && !entry.repricer.active();

  const evict = (id: string, entry: Entry) => {
    void entry.repricer.stop();
    if (!entry.finished) {
      entry.job.stop();
      void entry.job.done.then(() => {
        if (canDelete(id, entry)) entries.delete(id);
      });
      return;
    }
    if (entry.repricer.active()) {
      void entry.repricer.stop().then(() => {
        if (canDelete(id, entry)) entries.delete(id);
      });
      return;
    }
    entries.delete(id);
  };

  const prune = () => {
    for (const [id, entry] of entries) {
      if (store.get(id) === null) {
        evict(id, entry);
      } else if (entry.finished && entry.job.state() === null && !entry.repricer.active()) {
        entries.delete(id);
      }
    }
  };
  const runningFor = (wallet: Wallet): Entry | null => {
    for (const entry of entries.values()) {
      if (!entry.finished && entry.wallet === wallet) return entry;
    }
    return null;
  };
  const running = () => [...entries.values()].filter((e) => !e.finished).length;

  async function start(wallet: Wallet, now: UnixMs, client?: string) {
    const profile = resolvedProfile(coingecko.plan());
    const busy = runningFor(wallet);
    const existing =
      (busy === null ? null : store.get(busy.job.reportId)) ??
      store.findRecent(wallet, profile.id, now, REUSE_MS);
    if (existing !== null) {
      return {
        reportId: existing.view.reportId,
        estimateCalls: existing.view.progress.estimateCalls,
      };
    }
    prune();
    const limits = limitsFor(profile);
    const estimate = upfrontEstimate(profile, limits, coingecko.counters());
    if (estimate.swaps === 0) {
      throw new ApiError("budget_exhausted", "the CoinGecko day budget is spent", {
        scope: "day",
      });
    }
    const admitted = admission.admit(profile.id, running(), client);
    if (!admitted.ok) {
      throw new ApiError("rate_limited", "no report slot is free", {
        scope: admitted.scope,
        retryAfterS: admitted.retryAfterS,
      });
    }
    const spec = {
      reportId: newReportId(ctx.random),
      wallet,
      profile,
      limits: { ...limits, maxSwaps: estimate.swaps },
      window: reportWindow(now, limits),
      estimateCalls: estimate.calls,
    };
    store.put({ view: queuedView(spec, now), plan: profile.id, finishedAt: null });
    prune();
    log.info("report.started", { plan: profile.id, maxSwaps: estimate.swaps });
    const job = startJob(deps, spec);
    const entry: Entry = {
      job,
      wallet,
      repricer: createPendingRepricer({ store, clock, log, limiter: repriceLimiter }, job),
      finished: false,
    };
    entries.set(spec.reportId, entry);
    void job.done.then(() => {
      entry.finished = true;
      if (
        (job.state() === null || store.get(spec.reportId) === null) &&
        canDelete(spec.reportId, entry)
      ) {
        entries.delete(spec.reportId);
      }
    });
    return { reportId: spec.reportId, estimateCalls: estimate.calls };
  }

  return {
    api: {
      get(reportId) {
        const stored = store.get(reportId);
        if (stored === null) {
          const entry = entries.get(reportId);
          if (entry !== undefined) evict(reportId, entry);
          return null;
        }
        const entry = entries.get(reportId);
        if (entry !== undefined) {
          if (entry.finished && entry.job.state() === null && !entry.repricer.active()) {
            entries.delete(reportId);
          } else {
            const flight = entry.repricer.poke();
            if (flight !== null) {
              void flight.finally(() => {
                if (
                  canDelete(reportId, entry) &&
                  (entry.job.state() === null || store.get(reportId) === null)
                ) {
                  entries.delete(reportId);
                }
              });
            }
          }
        }
        return stored.view;
      },
      start,
    },
    start() {
      if (sweeper === null) {
        sweeper = timers.setInterval(() => {
          memStore.sweep?.();
          prune();
        }, SWEEP_EVERY_MS);
      }
    },
    async stop() {
      if (sweeper !== null) timers.clearInterval(sweeper);
      sweeper = null;
      memStore.stop?.();
      const current = [...entries.values()];
      for (const e of current) e.job.stop();
      await Promise.all([
        ...current.map((e) => e.job.done),
        ...current.map((e) => e.repricer.stop()),
      ]);
      entries.clear();
    },
  };
}

/** The fill report jobs (design 3.6, 4.3-4.4). */
export const reportModule: AppModule<"report"> = {
  id: "report",
  create: (ctx) => {
    const service = createReportService(ctx);
    return {
      routes: reportRoutes(service.api),
      api: service.api,
      start: async () => service.start(),
      stop: () => service.stop(),
    };
  },
};
