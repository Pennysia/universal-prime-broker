/**
 * The in-memory ReportStore (design 2.4, J4): a bounded map with a 24 h TTL. Reports hold
 * CoinGecko-derived values in their rows, so they live only in memory and are evicted within
 * 24 hours (ADR 0004); a persistent adapter must store the reference evidence only, and must
 * pass the same conformance suite (store-suite.ts). A finished report for the same
 * (wallet, plan) is reused for REUSE_MS instead of spending the budget again.
 */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { PlanId } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";
import type { ReportStore, StoredReport } from "../../apis";

/** Reports (and the CoinGecko values in them) are evicted within 24 hours. */
export const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
/** A finished report for the same (wallet, plan) is served again for this long. */
export const REUSE_MS = 10 * 60 * 1000;
export const MAX_REPORTS = 1000;

export interface MemoryStoreOptions {
  clock: Clock;
  maxEntries?: number;
  ttlMs?: number;
}

/** Only a report that finished cleanly may be served again. */
export function reusable(report: StoredReport): boolean {
  return report.finishedAt !== null && report.view.state === "done";
}

export function createMemoryReportStore(options: MemoryStoreOptions): ReportStore {
  const { clock } = options;
  const maxEntries = options.maxEntries ?? MAX_REPORTS;
  const ttlMs = options.ttlMs ?? REPORT_TTL_MS;
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError("report store: maxEntries must be a positive integer");
  }
  // Insertion order is creation order, so the first entry is always the oldest.
  const reports = new Map<string, StoredReport>();

  const expired = (report: StoredReport, now: number) => now - report.view.createdAt >= ttlMs;

  const sweep = (now: number) => {
    for (const [id, report] of reports) {
      if (expired(report, now)) reports.delete(id);
    }
  };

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
      sweep(clock.now());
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
      for (const report of reports.values()) {
        if (expired(report, clock.now())) continue;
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
      reports.set(id, next);
      return next;
    },
  };
}
