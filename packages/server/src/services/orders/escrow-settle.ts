/**
 * Async on-chain escrow settlement (e.g. 1inch Fusion): once an order's create transaction
 * confirms, the input tokens sit in a deterministic escrow PDA until a resolver fills the
 * order or the maker/resolver cancels it. Each tick batches `getMultipleAccounts` over every
 * open escrow PDA; when an escrow closes (`null`), we inspect its closing transaction and
 * verify delivery via `deliveredBySwap` against the signed floor before marking it landed.
 */
import type { Clock, Logger } from "@upb/core/model/runtime";
import { deliveredBySwap } from "@upb/solana/balance/delivered";
import type { Address, Rpc } from "@upb/solana/types";
import type { OrderStore, StoredOrder } from "../../apis";
import { crashFields } from "../../infra/log";
import { isInFlight } from "./store";
import { applyEvent, type OrderEvent } from "./transition";

/** Max recent signatures fetched on a closed escrow PDA to locate its closing transaction. */
const MAX_CLOSING_SIGNATURES = 6;

export interface EscrowSettlerDeps {
  store: Pick<OrderStore, "update">;
  rpc: Pick<Rpc, "getTransactions"> &
    Partial<Pick<Rpc, "getMultipleAccounts" | "getSignaturesForAddress">>;
  clock: Clock;
  log: Logger;
  onLanded?(order: StoredOrder): void;
}

/** True once an escrow order's creation transaction confirmed and it is awaiting resolver fill. */
export function isAwaitingEscrowFill(order: StoredOrder): boolean {
  return (
    order.settlement?.kind === "escrow" &&
    (order.settlement.phase === "awaiting_fill" || order.settlement.phase === "expired_in_escrow")
  );
}

/** Escrow orders transition to `escrow_created` (still in-flight) when tx #1 confirms. */
export function mapConfirmedEvent(order: StoredOrder, event: OrderEvent): OrderEvent {
  if (event.kind === "confirmed" && order.settlement?.kind === "escrow") {
    return { kind: "escrow_created" };
  }
  return event;
}

async function resolveClosedEscrow(
  deps: EscrowSettlerDeps,
  order: StoredOrder,
  escrowAccount: Address,
): Promise<void> {
  const { rpc, store, clock, log } = deps;
  if (rpc.getSignaturesForAddress === undefined) return;
  const sigs = await rpc.getSignaturesForAddress(escrowAccount, { limit: MAX_CLOSING_SIGNATURES });
  const candidates = sigs.filter((s) => !s.failed && s.signature !== order.signature);
  if (candidates.length === 0) return;

  const txs = await rpc.getTransactions(candidates.map((c) => c.signature));
  const wallet = order.taker as string as Address;
  const buyMint = order.terms.minOut.mint;
  const minOut = order.terms.minOut.raw;

  let cancelSignature: string | null = null;
  for (const tx of txs) {
    if (tx == null || tx.failed) continue;
    const delivered = deliveredBySwap(tx, wallet, buyMint);
    if (delivered.ok && delivered.raw >= minOut) {
      const event: OrderEvent = { kind: "escrow_filled", fillSignature: tx.signature };
      const next = store.update(order.id, (o) =>
        isInFlight(o) ? applyEvent(o, event, clock.now()) : o,
      );
      log.info("settler.settled", { event: event.kind, state: next?.state ?? null });
      if (next?.state === "landed") deps.onLanded?.(next);
      return;
    }
    if (cancelSignature === null) cancelSignature = tx.signature;
  }

  if (cancelSignature !== null) {
    const event: OrderEvent = { kind: "escrow_cancelled", cancelSignature };
    const next = store.update(order.id, (o) =>
      isInFlight(o) ? applyEvent(o, event, clock.now()) : o,
    );
    log.info("settler.settled", { event: event.kind, state: next?.state ?? null });
  }
}

/** Polls all open escrow PDAs in one batched `getMultipleAccounts` call and settles closures. */
export async function settleEscrows(
  deps: EscrowSettlerDeps,
  orders: readonly StoredOrder[],
): Promise<void> {
  if (orders.length === 0) return;
  const { rpc, store, clock, log } = deps;
  if (rpc.getMultipleAccounts === undefined) return;

  const escrowAddresses = orders.map((o) => (o.settlement?.escrowAccount ?? "") as Address);
  const accounts = await rpc.getMultipleAccounts(escrowAddresses);
  const now = clock.now();

  for (let i = 0; i < orders.length; i += 1) {
    const order = orders[i];
    const settlement = order?.settlement;
    if (order === undefined || settlement?.kind !== "escrow") continue;

    const account = accounts[i] ?? null;
    if (account !== null) {
      if (now >= settlement.auctionExpiresAt && settlement.phase !== "expired_in_escrow") {
        store.update(order.id, (o) =>
          isInFlight(o) ? applyEvent(o, { kind: "escrow_auction_expired" }, clock.now()) : o,
        );
      }
      continue;
    }

    try {
      await resolveClosedEscrow(deps, order, settlement.escrowAccount as Address);
    } catch (thrown) {
      log.warn("settler.tick_failed", crashFields(thrown));
    }
  }
}
