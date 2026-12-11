/**
 * The in-memory ReportStore (design 2.4, J4): a bounded map with a 24 h TTL and optional
 * periodic sweep. Reports hold CoinGecko-derived values in their rows, so they live only in
 * memory and are evicted within 24 hours of both creation and the earliest CoinGecko
 * `fetchedAt` carried by any row (ADR 0004); a persistent adapter must store the reference
 * evidence only, and must pass the same conformance suite (store-suite.ts). A finished report
 * for the same (wallet, plan) is reused for REUSE_MS instead of spending the budget again.
 */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { PlanId, ReportView } from "@upb/core/model/report";
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { ReportStore, StoredReport } from "../../apis";

/** Reports (and the CoinGecko values in them) are evicted within 24 hours. */
export const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
/** A finished report for the same (wallet, plan) is served again for this long. */
export const REUSE_MS = 10 * 60 * 1000;
export const MAX_REPORTS = 1000;
export const SWEEP_EVERY_MS = 60_000;

export interface MemoryStoreOptions {
  clock: Clock;
  /** Optional timers for periodic background expiry sweeps. */
  timers?: Timers;
  maxEntries?: number;
  ttlMs?: number;
  sweepEveryMs?: number;
}

export interface MemoryReportStore extends ReportStore {
  /** Drops every expired report now. */
  sweep(): void;
  /** Stops the periodic sweep timer, if running. */
  stop(): void;
  /** Count of entries currently held in memory. */
  size(): number;
}

/** Only a report that finished cleanly may be served again. */
export function reusable(report: StoredReport): boolean {
  return report.finishedAt !== null && report.view.state === "done";
}

/** Earliest CoinGecko observation fetch time carried by any row, or null when none. */
export function earliestFetchedAt(view: ReportView): number | null {
  let earliest: number | null = null;
  const note = (at: number | undefined) => {
    if (at !== undefined && (earliest === null || at < earliest)) earliest = at;
  };
  for (const row of view.rows) {
    note(row.reference?.price.fetchedAt);
    note(row.reference?.buyUsd?.fetchedAt);
    note(row.stages.quoteMarket?.fetchedAt);
  }
  return earliest;
}

/** Reports expire at ttlMs from creation, never past 24 h from any CoinGecko fetchedAt. */
export function reportExpiresAt(report: StoredReport, ttlMs: number): number {
  const base = report.view.createdAt + ttlMs;
  const fetched = earliestFetchedAt(report.view);
  if (fetched === null) return base;
  return Math.min(base, fetched + Math.min(ttlMs, REPORT_TTL_MS));
}

export function createMemoryReportStore(options: MemoryStoreOptions): MemoryReportStore {
  const { clock } = options;
  const maxEntries = options.maxEntries ?? MAX_REPORTS;
  const ttlMs = Math.min(options.ttlMs ?? REPORT_TTL_MS, REPORT_TTL_MS);
  const sweepEveryMs = options.sweepEveryMs ?? SWEEP_EVERY_MS;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError("report store: maxEntries must be a positive integer");
  }
  if (!Number.isSafeInteger(sweepEveryMs) || sweepEveryMs < 1) {
    throw new RangeError("report store: sweepEveryMs must be a positive integer");
  }
  // Insertion order is creation order, so the first entry is always the oldest.
  const reports = new Map<string, StoredReport>();

  const expired = (report: StoredReport, now: number) => now >= reportExpiresAt(report, ttlMs);

  const sweep = (now: number) => {
    for (const [id, report] of reports) {
      if (expired(report, now)) reports.delete(id);
    }
  };

  let sweeper: TimerHandle | null =
    options.timers === undefined
      ? null
      : options.timers.setInterval(() => sweep(clock.now()), sweepEveryMs);

  const live = (id: string): StoredReport | null => {
    const report = reports.get(id);
    if (report === undefined) return null;
    if (expired(report, clock.now())) {
      reports.delete(id);
      return null;
    }
    return report;
  };

  return {
    put(report) {
      const id = report.view.reportId;
      const now = clock.now();
      sweep(now);
      if (expired(report, now)) {
        reports.delete(id);
        return;
      }
      if (!reports.has(id)) {
        while (reports.size >= maxEntries) {
          const oldest = reports.keys().next();
          if (oldest.done === true) break;
          reports.delete(oldest.value);
        }
      }
      reports.set(id, report);
    },
    get: live,
    findRecent(wallet: Wallet, plan: PlanId, now: UnixMs, maxAgeMs: number) {
      let best: StoredReport | null = null;
      const clockNow = clock.now();
      for (const [id, report] of reports) {
        if (expired(report, clockNow)) {
          reports.delete(id);
          continue;
        }
        if (report.view.wallet !== wallet || report.plan !== plan || !reusable(report)) continue;
        const finishedAt = report.finishedAt ?? 0;
        if (now - finishedAt > maxAgeMs || finishedAt > now) continue;
        if (best === null || finishedAt > (best.finishedAt ?? 0)) best = report;
      }
      return best;
    },
    update(id, change) {
      const current = live(id);
      if (current === null) return null;
      const next = change(current);
      if (next.view.reportId !== id) {
        throw new RangeError("report store: an update may not change the report id");
      }
      if (expired(next, clock.now())) {
        reports.delete(id);
        return null;
      }
      reports.set(id, next);
      return next;
    },
    sweep: () => sweep(clock.now()),
    stop() {
      if (sweeper !== null && options.timers !== undefined) {
        options.timers.clearInterval(sweeper);
      }
      sweeper = null;
    },
    size: () => reports.size,
  };
}
