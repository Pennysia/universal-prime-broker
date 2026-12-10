/**
 * The settler (design 3.5): ONE ticker for every order in flight, every 2 s, only while there
 * is work. Each tick makes one batched getSignatureStatuses (≤ 256 per call) and one
 * getBlockHeight for all orders, then per order (readStatus, transition.ts):
 * - confirmed → landed (receipt work follows); a confirmed error → failed, classified;
 * - unseen and still valid → resend the SAME stored bytes to Sender and the RPC (never re-sign;
 *   a `submitting` order is being sent by its submit request and is not resent);
 * - past lastValidBlockHeight → one more status read on the next tick, then expired (L8). The
 *   status read sees only the node's recent cache, so before expiring an order its
 *   transaction is looked up in the ledger (getTransactions): one that landed early, while
 *   every read failed, is still settled from the chain (a failed one as chain_error).
 * A tick that cannot read the chain changes nothing; the next tick tries again. Ticks never
 * overlap. When nothing is in flight and no receipt is due, the ticker stops; submit wakes it.
 */
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { broadcast } from "@upb/solana/send/broadcast";
import type { Sender } from "@upb/solana/send/sender";
import type { Address, ParsedTx, Rpc } from "@upb/solana/types";
import type { OrderStore, StoredOrder } from "../../apis";
import { crashFields } from "../../infra/log";
import { isInFlight } from "./store";
import { applyEvent, type OrderEvent, readStatus } from "./transition";

export const SETTLE_INTERVAL_MS = 2_000;

/** Other work the ticker keeps running for (receipts waiting for a price). */
export interface SettlerWork {
  pending(): boolean;
  run(): Promise<void>;
}

export interface SettlerDeps {
  store: Pick<OrderStore, "inFlight" | "update">;
  rpc: Pick<Rpc, "getSignatureStatuses" | "getBlockHeight" | "sendTransaction" | "getTransactions">;
  sender: Sender | null;
  /** The program of each top-level instruction of an order's message. */
  programAt(orderId: string): (index: number) => Address | null;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Called once per order that landed. */
  onLanded?(order: StoredOrder): void;
  work?: SettlerWork;
}

export interface Settler {
  /** Starts the ticker if it is idle. */
  wake(): void;
  /** One settling pass (the ticker calls it; tests may too). */
  tick(): Promise<void>;
  /** The pass in progress, if any (tests await it after advancing fake timers). */
  drain(): Promise<void>;
  running(): boolean;
  stop(): Promise<void>;
}

export function createSettler(deps: SettlerDeps): Settler {
  const { store, rpc, clock, log, timers } = deps;
  let handle: TimerHandle | null = null;
  let current: Promise<void> | null = null;
  /** Orders whose previous read already saw the height past their last valid height. */
  const finalReads = new Set<string>();

  const idle = () => store.inFlight().length === 0 && deps.work?.pending() !== true;

  const halt = () => {
    if (handle !== null) timers.clearInterval(handle);
    handle = null;
  };

  const settle = async (orders: readonly StoredOrder[]) => {
    const signatures = orders.map((o) => o.signature ?? "");
    const [statuses, height] = await Promise.all([
      rpc.getSignatureStatuses(signatures),
      rpc.getBlockHeight(),
    ]);
    const resend: Uint8Array[] = [];
    const decided: { order: StoredOrder; event: OrderEvent }[] = [];
    orders.forEach((order, i) => {
      const outcome = readStatus({
        status: statuses[i] ?? null,
        height,
        lastValidBlockHeight: order.lastValidBlockHeight,
        finalRead: finalReads.has(order.id),
        programAt: deps.programAt(order.id),
      });
      if (outcome.kind === "final_read") {
        finalReads.add(order.id);
        return;
      }
      if (outcome.kind === "pending") {
        if (outcome.resend && order.state === "submitted" && order.signedWire !== null) {
          resend.push(order.signedWire);
        }
        return;
      }
      decided.push({ order, event: outcome.event });
    });
    const events = await fromLedger(decided);
    decided.forEach(({ order }, i) => {
      const event = events[i];
      if (event == null) return;
      finalReads.delete(order.id);
      const next = store.update(order.id, (o) =>
        isInFlight(o) ? applyEvent(o, event, clock.now()) : o,
      );
      log.info("settler.settled", { event: event.kind, state: next?.state ?? null });
      if (next?.state === "landed") deps.onLanded?.(next);
    });
    await Promise.all(resend.map((wire) => broadcast(deps, wire)));
  };

  /**
   * Each decided event, with every expiry checked against the ledger first; null (decide
   * nothing this tick) for an expiry whose ledger lookup failed.
   */
  const fromLedger = async (
    decided: readonly { order: StoredOrder; event: OrderEvent }[],
  ): Promise<(OrderEvent | null)[]> => {
    const expiring = decided.filter((d) => d.event.kind === "expired_unconfirmed");
    if (expiring.length === 0) return decided.map((d) => d.event);
    let found: (ParsedTx | null)[] | null = null;
    try {
      found = await rpc.getTransactions(expiring.map((d) => d.order.signature ?? ""));
    } catch (thrown) {
      log.warn("settler.ledger_failed", crashFields(thrown));
    }
    const ledger = new Map<string, ParsedTx | null>();
    expiring.forEach((d, i) => {
      if (found !== null) ledger.set(d.order.id, found[i] ?? null);
    });
    return decided.map(({ order, event }) => {
      if (event.kind !== "expired_unconfirmed") return event;
      if (!ledger.has(order.id)) return null;
      const tx = ledger.get(order.id) ?? null;
      if (tx === null) return event;
      return tx.failed ? { kind: "chain_failed", reason: "chain_error" } : { kind: "confirmed" };
    });
  };

  const pass = async () => {
    const orders = store.inFlight().filter((o) => o.signature !== null);
    try {
      if (orders.length > 0) await settle(orders);
      if (deps.work?.pending() === true) await deps.work.run();
    } catch (thrown) {
      log.warn("settler.tick_failed", crashFields(thrown));
    }
    if (idle()) halt();
  };

  const tick = (): Promise<void> => {
    if (current !== null) return current;
    current = pass().finally(() => {
      current = null;
    });
    return current;
  };

  return {
    wake() {
      if (handle !== null) return;
      handle = timers.setInterval(() => {
        void tick();
      }, SETTLE_INTERVAL_MS);
    },
    tick,
    drain: () => current ?? Promise.resolve(),
    running: () => handle !== null,
    async stop() {
      halt();
      await (current ?? Promise.resolve());
    },
  };
}
