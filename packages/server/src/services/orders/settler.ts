/**
 * The settler (design 3.5): one 2 s ticker while work remains. Batches getSignatureStatuses
 * and getBlockHeight, settles atomic/escrow orders, caps round-robin resends, checks the
 * ledger past lastValidBlockHeight, and runs SettlerWork off the settling pass.
 */
import { ApiError } from "@upb/core/model/errors";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { broadcast } from "@upb/solana/send/broadcast";
import type { Sender } from "@upb/solana/send/sender";
import type { Address, ParsedTx, Rpc } from "@upb/solana/types";
import type { OrderStore, StoredOrder } from "../../apis";
import { crashFields } from "../../infra/log";
import { isAwaitingEscrowFill, mapConfirmedEvent, settleEscrows } from "./escrow-settle";
import { isInFlight } from "./store";
import { NODE_UNHEALTHY_CODE } from "./submit/send";
import { applyEvent, type OrderEvent, readStatus } from "./transition";

export const SETTLE_INTERVAL_MS = 2_000;
/** Max unseen orders resent per 2 s tick; at most one uses Sender so its 1 req/s gate holds. */
export const MAX_RESENDS_PER_TICK = 2;
/** Wall-clock expiry fallback past expiresAt when RPC cannot confirm or read the ledger. */
export const MAX_IN_FLIGHT_PAST_EXPIRY_MS = 5 * 60 * 1000;

const PER_TX_LEDGER_REASONS = new Set([
  "amount_unsafe",
  "bad_response",
  "unsupported_version",
  "rpc_error",
]);

/** Only per-transaction parse/decode errors warrant single-signature isolation. */
function isPerTxLedgerError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  const reason = error.detail?.["reason"];
  if (typeof reason !== "string" || !PER_TX_LEDGER_REASONS.has(reason)) return false;
  return !(reason === "rpc_error" && error.detail?.["code"] === NODE_UNHEALTHY_CODE);
}

/** Other work the ticker keeps running for (receipts waiting for a price). */
export interface SettlerWork {
  pending(): boolean;
  run(): Promise<void>;
}

export interface SettlerDeps {
  store: Pick<OrderStore, "inFlight" | "update">;
  rpc: Pick<
    Rpc,
    "getSignatureStatuses" | "getBlockHeight" | "sendTransaction" | "getTransactions"
  > &
    Partial<Pick<Rpc, "getMultipleAccounts" | "getSignaturesForAddress">>;
  sender: Sender | null;
  /** The program of each top-level instruction of an order's message. */
  programAt(orderId: string): (index: number) => Address | null;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Called once per order that landed. */
  onLanded?(order: StoredOrder): void;
  work?: SettlerWork;
  /** Optional cap on resend bursts per tick (default MAX_RESENDS_PER_TICK). */
  maxResendsPerTick?: number;
  /** Optional wall-clock fallback past expiresAt (default MAX_IN_FLIGHT_PAST_EXPIRY_MS). */
  maxAgePastExpiryMs?: number;
}

export interface Settler {
  /** Starts the ticker if it is idle. */
  wake(): void;
  /** One settling pass (the ticker calls it; tests may too). */
  tick(): Promise<void>;
  /** The settling pass in progress, if any (never waits on background receipt work). */
  drain(): Promise<void>;
  /** The background work pass in progress, if any (for tests and shutdown). */
  drainWork(): Promise<void>;
  running(): boolean;
  stop(): Promise<void>;
}

export function createSettler(deps: SettlerDeps): Settler {
  const { store, rpc, clock, log, timers } = deps;
  const maxResends = Math.max(1, deps.maxResendsPerTick ?? MAX_RESENDS_PER_TICK);
  const maxAgePastExpiryMs = deps.maxAgePastExpiryMs ?? MAX_IN_FLIGHT_PAST_EXPIRY_MS;
  let handle: TimerHandle | null = null;
  let current: Promise<void> | null = null;
  let workCurrent: Promise<void> | null = null;
  let stopped = false;
  /** Orders whose previous read already saw the height past their last valid height. */
  const finalReads = new Set<string>();
  /** Monotonic sequence of last resend and last Sender call per order for fair rotation. */
  const resendOrder = new Map<string, number>();
  const senderOrder = new Map<string, number>();
  let resendSeq = 0;

  const idle = () =>
    store.inFlight().length === 0 && deps.work?.pending() !== true && workCurrent === null;

  const halt = () => {
    if (handle !== null) timers.clearInterval(handle);
    handle = null;
  };

  const pruneTracking = (inFlight: readonly StoredOrder[]) => {
    const active = new Set(inFlight.map((o) => o.id));
    for (const id of finalReads) if (!active.has(id)) finalReads.delete(id);
    for (const id of resendOrder.keys()) if (!active.has(id)) resendOrder.delete(id);
    for (const id of senderOrder.keys()) if (!active.has(id)) senderOrder.delete(id);
  };

  const pastMaxAge = (order: StoredOrder, now: number) =>
    now - order.expiresAt >= maxAgePastExpiryMs;

  /** Checks expiring orders against the ledger; past max age expires even if ledger fails. */
  const fromLedger = async (
    decided: readonly { order: StoredOrder; event: OrderEvent }[],
    now: number,
  ): Promise<(OrderEvent | null)[]> => {
    const expiring = decided.filter((d) => d.event.kind === "expired_unconfirmed");
    if (expiring.length === 0) return decided.map((d) => d.event);
    const ledger = new Map<string, ParsedTx | null>();
    try {
      const found = await rpc.getTransactions(expiring.map((d) => d.order.signature ?? ""));
      expiring.forEach((d, i) => {
        ledger.set(d.order.id, found[i] ?? null);
      });
    } catch (thrown) {
      if (expiring.length === 1 || !isPerTxLedgerError(thrown)) {
        log.warn("settler.ledger_failed", crashFields(thrown));
      } else {
        for (const d of expiring) {
          try {
            const [tx] = await rpc.getTransactions([d.order.signature ?? ""]);
            ledger.set(d.order.id, tx ?? null);
          } catch (singleThrown) {
            log.warn("settler.ledger_failed", crashFields(singleThrown));
            if (!isPerTxLedgerError(singleThrown)) break;
          }
        }
      }
    }
    return decided.map(({ order, event }) => {
      if (event.kind !== "expired_unconfirmed") return event;
      if (!ledger.has(order.id)) return pastMaxAge(order, now) ? event : null;
      const tx = ledger.get(order.id) ?? null;
      if (tx === null) return event;
      return tx.failed ? { kind: "chain_failed", reason: "chain_error" } : { kind: "confirmed" };
    });
  };

  const applyDecided = async (
    decided: readonly { order: StoredOrder; event: OrderEvent }[],
    now: number,
  ) => {
    if (decided.length === 0) return;
    const events = await fromLedger(decided, now);
    decided.forEach(({ order }, i) => {
      const rawEvent = events[i];
      if (rawEvent == null) return;
      const event = mapConfirmedEvent(order, rawEvent);
      finalReads.delete(order.id);
      resendOrder.delete(order.id);
      senderOrder.delete(order.id);
      const next = store.update(order.id, (o) =>
        isInFlight(o) ? applyEvent(o, event, clock.now()) : o,
      );
      log.info("settler.settled", { event: event.kind, state: next?.state ?? null });
      if (next?.state === "landed") deps.onLanded?.(next);
    });
  };

  const resendBatch = async (candidates: readonly StoredOrder[]) => {
    if (candidates.length === 0) return;
    const batch = [...candidates]
      .sort((a, b) => (resendOrder.get(a.id) ?? 0) - (resendOrder.get(b.id) ?? 0))
      .slice(0, maxResends);
    // At most one resend per tick hits Sender, rotated by its own sequence so multiples of maxResends never starve.
    const senderTarget =
      deps.sender === null
        ? null
        : batch.reduce((best, o) =>
            (senderOrder.get(o.id) ?? 0) < (senderOrder.get(best.id) ?? 0) ? o : best,
          );
    if (senderTarget !== null) {
      resendSeq += 1;
      senderOrder.set(senderTarget.id, resendSeq);
    }
    await Promise.all(
      batch.map((order) => {
        resendSeq += 1;
        resendOrder.set(order.id, resendSeq);
        if (order.signedWire === null) return Promise.resolve();
        const sink = order.id === senderTarget?.id ? deps : { rpc: deps.rpc, sender: null };
        return broadcast(sink, order.signedWire);
      }),
    );
  };

  const settle = async (orders: readonly StoredOrder[]) => {
    const now = clock.now();
    const signatures = orders.map((o) => o.signature ?? "");
    const [statusesRes, heightRes] = await Promise.allSettled([
      rpc.getSignatureStatuses(signatures),
      rpc.getBlockHeight(),
    ]);
    if (statusesRes.status === "rejected") {
      log.warn("settler.tick_failed", crashFields(statusesRes.reason));
      const stuck = orders
        .filter((order) => pastMaxAge(order, now))
        .map((order) => ({ order, event: { kind: "expired_unconfirmed" } as OrderEvent }));
      await applyDecided(stuck, now);
      return;
    }
    const statuses = statusesRes.value;
    const height = heightRes.status === "fulfilled" ? heightRes.value : null;
    if (heightRes.status === "rejected")
      log.warn("settler.tick_failed", crashFields(heightRes.reason));
    const resend: StoredOrder[] = [];
    const decided: { order: StoredOrder; event: OrderEvent }[] = [];
    const expire: OrderEvent = { kind: "expired_unconfirmed" };
    orders.forEach((order, i) => {
      const status = statuses[i] ?? null;
      if (status === null && height === null) {
        if (pastMaxAge(order, now)) decided.push({ order, event: expire });
        return;
      }
      const outcome = readStatus({
        status,
        height: height ?? 0n,
        lastValidBlockHeight: order.lastValidBlockHeight,
        finalRead: finalReads.has(order.id),
        programAt: deps.programAt(order.id),
      });
      if (outcome.kind === "event") decided.push({ order, event: outcome.event });
      else if (pastMaxAge(order, now)) decided.push({ order, event: expire });
      else if (outcome.kind === "final_read") finalReads.add(order.id);
      else if (outcome.resend && order.state === "submitted" && order.signedWire !== null) {
        resend.push(order);
      }
    });
    await applyDecided(decided, now);
    await resendBatch(resend);
  };

  /** Runs receipt work on its own promise so it never head-of-line blocks settle passes. */
  const kickWork = () => {
    if (stopped || workCurrent !== null || deps.work?.pending() !== true) return;
    workCurrent = deps.work
      .run()
      .catch((thrown) => {
        log.warn("settler.tick_failed", crashFields(thrown));
      })
      .finally(() => {
        workCurrent = null;
        if (idle()) halt();
      });
  };

  const pass = async () => {
    const inFlight = store.inFlight();
    pruneTracking(inFlight);
    const orders = inFlight.filter((o) => o.signature !== null);
    const txPending = orders.filter((o) => !isAwaitingEscrowFill(o));
    const escrowPending = orders.filter(isAwaitingEscrowFill);
    try {
      if (txPending.length > 0) await settle(txPending);
      if (escrowPending.length > 0) await settleEscrows(deps, escrowPending);
    } catch (thrown) {
      log.warn("settler.tick_failed", crashFields(thrown));
    }
    kickWork();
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
      stopped = false;
      if (handle !== null) return;
      handle = timers.setInterval(() => {
        void tick();
      }, SETTLE_INTERVAL_MS);
    },
    tick,
    drain: () => current ?? Promise.resolve(),
    drainWork: () => workCurrent ?? Promise.resolve(),
    running: () => handle !== null,
    async stop() {
      stopped = true;
      halt();
      await Promise.all([current ?? Promise.resolve(), workCurrent ?? Promise.resolve()]);
    },
  };
}
