/**
 * Runs one order at a time for the trade screen (framework-free, for useSyncExternalStore):
 * drives runOrder and keeps its latest event, aborts on dismiss or unmount, and after the order
 * lands keeps reading it until the receipt is there and its market-before-fill reference is no
 * longer pending (the server re-prices it once the candle is final).
 */
import type { ApiClient } from "@upb/core/contract/client";
import type { OrderView } from "@upb/core/model/order";
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { Signer } from "../wallet/store";
import { type OrderEvent, type OrderIntent, runOrder } from "./run-order";

export const RECEIPT_POLL = {
  /** While the landed order has no receipt yet. */
  missingMs: 3_000,
  /** While the receipt's reference is pending (the candle is final about 2 min after it ends). */
  pendingMs: 15_000,
  maxReads: 40,
} as const;

export interface OrderRunnerDeps {
  api: Pick<ApiClient, "build" | "submit" | "order">;
  clock: Clock;
  timers: Pick<Timers, "setTimeout" | "clearTimeout">;
  /** When true, pauses after on-chain simulation so the user reviews simulated output before signing. */
  requireConfirm?: boolean;
}

export interface OrderRunner {
  get(): OrderEvent | null;
  subscribe(listener: () => void): () => void;
  /** Starts an order; resolves when the flow ends (done, failed or aborted). */
  start(intent: OrderIntent, signer: Signer): Promise<void>;
  /** Confirms the simulated ticket during `review` so signing begins. */
  confirmSign(): void;
  /** Stops following and clears the event. */
  dismiss(): void;
}

/** True while the landed order still lacks its receipt or the receipt's reference. */
export function receiptOutstanding(order: OrderView): boolean {
  return order.receipt === null || order.receipt.row.unpricedReason === "pending";
}

/**
 * A sleep that rejects when `signal` aborts. Its abort listener is removed when the timer fires,
 * so polling for a whole confirmation leaves none behind on the order's signal.
 */
export function abortableSleep(timers: Pick<Timers, "setTimeout" | "clearTimeout">) {
  return (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        timers.clearTimeout(handle);
        reject(new DOMException("aborted", "AbortError"));
      };
      const handle = timers.setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });
}

export function createOrderRunner(deps: OrderRunnerDeps): OrderRunner {
  let event: OrderEvent | null = null;
  let controller: AbortController | null = null;
  let timer: TimerHandle | null = null;
  let resolveConfirm: ((approved: boolean) => void) | null = null;
  const listeners = new Set<() => void>();
  const set = (next: OrderEvent | null) => {
    event = next;
    for (const listener of listeners) listener();
  };

  const settleConfirm = (approved: boolean) => {
    const fn = resolveConfirm;
    resolveConfirm = null;
    fn?.(approved);
  };

  const followReceipt = (signal: AbortSignal, reads: number) => {
    const current = event;
    if (current?.phase !== "done" || !receiptOutstanding(current.order)) return;
    if (reads >= RECEIPT_POLL.maxReads || signal.aborted) return;
    const wait = current.order.receipt === null ? RECEIPT_POLL.missingMs : RECEIPT_POLL.pendingMs;
    timer = deps.timers.setTimeout(() => {
      timer = null;
      deps.api.order(current.order.orderId, { signal }).then(
        (order) => {
          if (signal.aborted || event !== current) return;
          if (order.state === "landed") set({ ...current, order });
          followReceipt(signal, reads + 1);
        },
        () => {
          if (!signal.aborted && event === current) followReceipt(signal, reads + 1);
        },
      );
    }, wait);
  };

  const stop = () => {
    settleConfirm(false);
    controller?.abort();
    controller = null;
    if (timer !== null) deps.timers.clearTimeout(timer);
    timer = null;
  };

  const waitConfirm = (_ticket: unknown, signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      if (signal.aborted) {
        resolve(false);
        return;
      }
      const onAbort = () => settleConfirm(false);
      signal.addEventListener("abort", onAbort, { once: true });
      resolveConfirm = (approved) => {
        signal.removeEventListener("abort", onAbort);
        resolve(approved);
      };
    });

  return {
    get: () => event,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start(intent, signer) {
      stop();
      const own = new AbortController();
      controller = own;
      const flow = runOrder(
        {
          api: deps.api,
          signer,
          clock: deps.clock,
          sleep: abortableSleep(deps.timers),
          ...(deps.requireConfirm === true ? { confirm: waitConfirm } : {}),
        },
        intent,
        own.signal,
      );
      for await (const next of flow) {
        if (own.signal.aborted) return;
        set(next);
      }
      if (!own.signal.aborted) followReceipt(own.signal, 0);
    },
    confirmSign() {
      settleConfirm(true);
    },
    dismiss() {
      stop();
      set(null);
    },
  };
}
