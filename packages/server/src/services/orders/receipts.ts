/**
 * Receipt work for the settler's background worker (SettlerWork): each landed order is read
 * once it lands, retried with exponential backoff while the node has no transaction yet or the
 * wallet's own swaps before it are not all listed (at most MAX_READS; an earlier receipt is
 * kept meanwhile), and priced again when its reference was `pending` (index lag) or refused by
 * the CoinGecko budget, at the time readReceipt gives (at most MAX_REPRICES). Each job runs
 * when due; nothing here touches an order that has a final receipt. Bounded: at most MAX_JOBS
 * jobs, oldest dropped first (that order keeps its last receipt).
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock, Logger } from "@upb/core/model/runtime";
import type { OrderStore, StoredOrder } from "../../apis";
import { crashFields } from "../../infra/log";
import { type ReceiptDeps, readReceipt } from "./receipt";
import { resolveReceiptPoolVolumeSharePct, type ScorecardCache } from "./scorecard";
import type { SettlerWork } from "./settler";

export const MAX_READS = 15;
export const MAX_REPRICES = 5;
export const MAX_JOBS = 500;
/** Exponential backoff for receipt read retries: 2 s, 4 s, 8 s, ..., capped at 60 s. */
export const READ_BACKOFF_BASE_MS = 2_000;
export const READ_BACKOFF_MAX_MS = 60_000;

export function readBackoffMs(reads: number): number {
  return Math.min(READ_BACKOFF_MAX_MS, READ_BACKOFF_BASE_MS * 2 ** Math.max(0, reads - 1));
}

interface Job {
  orderId: string;
  dueAt: UnixMs;
  reads: number;
  reprices: number;
}

export interface ReceiptQueue extends SettlerWork {
  landed(order: StoredOrder): void;
  size(): number;
  /** The receipt pass in progress, if any. */
  drain(): Promise<void>;
}

export function createReceiptQueue(
  deps: ReceiptDeps & {
    store: Pick<OrderStore, "get" | "update">;
    clock: Clock;
    log: Logger;
    scorecards?: ScorecardCache;
  },
): ReceiptQueue {
  const { store, clock, log, scorecards } = deps;
  const jobs = new Map<string, Job>();
  let active: Promise<void> | null = null;

  const handle = async (job: Job) => {
    const order = store.get(job.orderId);
    if (order === null) {
      jobs.delete(job.orderId);
      return;
    }
    const outcome = await readReceipt(deps, order);
    if (outcome.kind === "retry") {
      job.reads += 1;
      if (job.reads >= MAX_READS) {
        jobs.delete(job.orderId);
        log.warn("order.receipt_unread", { reads: job.reads });
      } else {
        job.dueAt = unixMs(clock.now() + readBackoffMs(job.reads));
      }
      return;
    }
    if (outcome.kind === "unreadable") {
      jobs.delete(job.orderId);
      log.error("order.receipt_refused", { reason: outcome.reason });
      return;
    }
    store.update(order.id, (o) => ({ ...o, receipt: outcome.receipt }));
    if (scorecards !== undefined && outcome.receipt.row.reference !== null) {
      const sharePct = await resolveReceiptPoolVolumeSharePct(
        deps.coingecko,
        outcome.receipt.row,
        clock.now(),
      );
      scorecards.set(order.id, sharePct, outcome.receipt.row.reference.price.fetchedAt);
    }
    const { repriceAt } = outcome;
    if (repriceAt === null || job.reprices >= MAX_REPRICES) {
      jobs.delete(job.orderId);
      return;
    }
    job.reprices += 1;
    job.dueAt = repriceAt;
  };

  const pass = async () => {
    const now = clock.now();
    for (const job of [...jobs.values()]) {
      if (job.dueAt > now) continue;
      try {
        await handle(job);
      } catch (thrown) {
        // An RPC failure: try again after backoff, counted as a read.
        job.reads += 1;
        if (job.reads >= MAX_READS) {
          jobs.delete(job.orderId);
        } else {
          job.dueAt = unixMs(clock.now() + readBackoffMs(job.reads));
        }
        log.warn("order.receipt_failed", crashFields(thrown));
      }
    }
  };

  return {
    landed(order) {
      if (jobs.has(order.id)) return;
      while (jobs.size >= MAX_JOBS) {
        const oldest = jobs.keys().next();
        if (oldest.done === true) break;
        jobs.delete(oldest.value);
      }
      jobs.set(order.id, { orderId: order.id, dueAt: clock.now(), reads: 0, reprices: 0 });
    },
    pending: () => jobs.size > 0,
    size: () => jobs.size,
    drain: () => active ?? Promise.resolve(),
    run() {
      if (active !== null) return active;
      active = pass().finally(() => {
        active = null;
      });
      return active;
    },
  };
}
