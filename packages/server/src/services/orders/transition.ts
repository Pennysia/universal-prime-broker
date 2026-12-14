/**
 * The one order state machine (design 3.5). Every state change goes through `transition`; the
 * settler and the submit path only ever apply events to it, so there is one table to review:
 *
 *   built ──claim──▶ submitting ──sent──▶ submitted ──confirmed──▶ landed
 *     │                 ├──refused_before_send──▶ failed   ├──chain_failed──▶ failed
 *     └──ticket_expired──▶ expired └──send_refused──▶ failed └──expired_unconfirmed──▶ expired
 *
 * A `submitting` order already carries its signature and may have reached the network (the
 * process can stop between the claim and the send), so it settles from the chain exactly like
 * a `submitted` one. Ambiguous is never failed: only a confirmed error fails an order, and an
 * order expires only after its last valid block height has passed AND one more status read
 * found nothing (`readStatus` asks for that read). Landed, failed and expired are final.
 */

import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { FailureReason, OrderSettlement, OrderState } from "@upb/core/model/order";
import { classifyError, failureReason } from "@upb/solana/tx/failure";
import type { Address, SignatureStatus } from "@upb/solana/types";
import type { StoredOrder } from "../../apis";

export type ChainFailure = Extract<
  FailureReason,
  "min_not_met" | "insufficient_funds" | "chain_error"
>;

export type OrderEvent =
  | { kind: "claim" }
  | { kind: "ticket_expired" }
  | { kind: "refused_before_send" }
  | { kind: "sent" }
  | { kind: "send_refused" }
  | { kind: "confirmed" }
  | { kind: "escrow_created" }
  | { kind: "escrow_auction_expired" }
  | { kind: "escrow_filled"; fillSignature: string }
  | { kind: "escrow_cancelled"; cancelSignature?: string | null }
  | { kind: "chain_failed"; reason: ChainFailure }
  | { kind: "expired_unconfirmed" };

export type EventKind = OrderEvent["kind"];

export type Transition =
  | { ok: true; state: OrderState; failure: FailureReason | null }
  | { ok: false };

const to = (state: OrderState, failure: FailureReason | null = null): Transition => ({
  ok: true,
  state,
  failure,
});

const REFUSED: Transition = { ok: false };

/** The whole table: anything not listed is refused. */
export function transition(state: OrderState, event: OrderEvent): Transition {
  switch (state) {
    case "built":
      if (event.kind === "claim") return to("submitting");
      if (event.kind === "ticket_expired") return to("expired");
      return REFUSED;
    case "submitting":
      if (event.kind === "refused_before_send") return to("failed", "refused_before_send");
      if (event.kind === "sent") return to("submitted");
      if (event.kind === "send_refused") return to("failed", "send_refused");
      return settle(event);
    case "submitted":
      return settle(event);
    case "landed":
    case "failed":
    case "expired":
      return REFUSED;
  }
}

/** What the chain can decide for an order that may have been sent. */
function settle(event: OrderEvent): Transition {
  if (event.kind === "confirmed") return to("landed");
  if (event.kind === "escrow_created") return to("submitted");
  if (event.kind === "escrow_auction_expired") return to("submitted");
  if (event.kind === "escrow_filled") return to("landed");
  if (event.kind === "escrow_cancelled") return to("failed", "escrow_cancelled");
  if (event.kind === "chain_failed") return to("failed", event.reason);
  if (event.kind === "expired_unconfirmed") return to("expired");
  return REFUSED;
}

/** Updates escrow settlement phase and fill signature on escrow lifecycle transitions. */
function nextSettlement(
  current: OrderSettlement | undefined,
  event: OrderEvent,
): OrderSettlement | undefined {
  if (current === undefined) return undefined;
  switch (event.kind) {
    case "escrow_created":
      return { ...current, phase: "awaiting_fill" };
    case "escrow_auction_expired":
      return { ...current, phase: "expired_in_escrow" };
    case "escrow_filled":
      return { ...current, phase: "filled", fillSignature: event.fillSignature };
    case "escrow_cancelled":
      return { ...current, phase: "cancelled", fillSignature: event.cancelSignature ?? null };
    default:
      return current;
  }
}

export function isFinal(state: OrderState): boolean {
  return state === "landed" || state === "failed" || state === "expired";
}

/**
 * The order after `event` at `now`, or `order_state` when the table refuses it. `sent` stamps
 * submittedAt; reaching a final state stamps settledAt.
 */
export function applyEvent(order: StoredOrder, event: OrderEvent, now: UnixMs): StoredOrder {
  const next = transition(order.state, event);
  if (!next.ok) {
    throw new ApiError("order_state", "The order cannot change that way", {
      state: order.state,
      event: event.kind,
    });
  }
  const settlement = nextSettlement(order.settlement, event);
  const expiresAt =
    event.kind === "escrow_created" && settlement !== undefined
      ? unixMs(Math.max(order.expiresAt, settlement.auctionExpiresAt + 120_000))
      : order.expiresAt;
  return {
    ...order,
    state: next.state,
    failure: next.failure,
    expiresAt,
    submittedAt: event.kind === "sent" ? now : order.submittedAt,
    settledAt: isFinal(next.state) ? now : order.settledAt,
    ...(settlement !== undefined ? { settlement } : {}),
  };
}

export interface StatusRead {
  /** The order's status from one getSignatureStatuses read; null when the node has none. */
  status: SignatureStatus | null;
  /** From the same tick's getBlockHeight. */
  height: bigint;
  lastValidBlockHeight: bigint;
  /** True when the previous read already saw the height past lastValidBlockHeight. */
  finalRead: boolean;
  /** The program of a top-level instruction of the stored message. */
  programAt: (index: number) => Address | null;
}

export type StatusOutcome =
  /** The chain decided. */
  | { kind: "event"; event: OrderEvent }
  /** Not decided: resend the same bytes when `resend` (never seen, still valid). */
  | { kind: "pending"; resend: boolean }
  /** Past the last valid height with nothing confirmed: read once more before expiring. */
  | { kind: "final_read" };

/** What one status read means for an order that may have been sent (L8). */
export function readStatus(read: StatusRead): StatusOutcome {
  const { status, height, lastValidBlockHeight } = read;
  if (status !== null) {
    const level = status.confirmationStatus;
    if (level === "confirmed" || level === "finalized") {
      if (status.err === null) return { kind: "event", event: { kind: "confirmed" } };
      const reason = failureReason(classifyError(status.err, read.programAt));
      return { kind: "event", event: { kind: "chain_failed", reason } };
    }
    // Seen but not confirmed (processed, possibly on a fork): wait, never fail or resend.
    return { kind: "pending", resend: false };
  }
  if (height <= lastValidBlockHeight) return { kind: "pending", resend: true };
  if (!read.finalRead) return { kind: "final_read" };
  return { kind: "event", event: { kind: "expired_unconfirmed" } };
}
