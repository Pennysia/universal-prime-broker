/**
 * The order flow, framework-free (design 6.3): an async generator that builds, asks the wallet
 * to SIGN (never to send), submits the signed bytes, and follows the order until it lands,
 * fails or expires. The component only renders the latest event. A ticket that is not the
 * clicked offer's order (ticket-check.ts) never reaches the wallet, an expired ticket is never
 * submitted, a failed status read is retried and never ends the flow, and every failure says
 * which step it was and whether anything was sent.
 */
import type { ApiClient } from "@upb/core/contract/client";
import { type AnyErrorCode, errorCodeOf } from "@upb/core/contract/errors";
import type { ExecutionMode } from "@upb/core/contract/order";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import type { Wallet } from "@upb/core/model/amount";
import type { BuildTicket, FailureReason, OrderView } from "@upb/core/model/order";
import type { Clock } from "@upb/core/model/runtime";
import { errorCopy, type Sent } from "../ui/errors";
import { type Signer, WalletError, type WalletErrorCode } from "../wallet/store";
import { type ChosenOffer, ticketMismatch } from "./ticket-check";

export const ORDER_POLL = {
  /** Between status reads while the order is in flight. */
  intervalMs: 2_000,
  /** After the 1st, 2nd, … failed read in a row. */
  backoffMs: [2_000, 4_000, 8_000],
  /** Failed reads in a row before the flow stops following (the order itself goes on). */
  maxFailures: 15,
} as const;

export interface OrderIntent {
  quoteId: string;
  offerId: string;
  taker: Wallet;
  /** The offer the user clicked: the ticket must match it before the wallet sees it. */
  offer: ChosenOffer;
  /** Optional Helius execution lane (`standard` SWQOS or `mev_protect` Sender Max). */
  executionMode?: ExecutionMode;
}

export type OrderFailure =
  | { step: "build" | "submit" | "confirm"; kind: "api"; code: AnyErrorCode }
  | { step: "sign"; kind: "wallet"; code: WalletErrorCode }
  | { step: "confirm"; kind: "order"; reason: FailureReason | "expired" };

export type OrderEvent =
  | { phase: "building" }
  | { phase: "review"; ticket: BuildTicket }
  | { phase: "signing"; ticket: BuildTicket }
  | { phase: "submitting"; ticket: BuildTicket }
  | { phase: "confirming"; ticket: BuildTicket; order: OrderView | null }
  | { phase: "done"; ticket: BuildTicket; order: OrderView }
  | {
      phase: "failed";
      failure: OrderFailure;
      /** "no": nothing left this app; "unknown": it may have been sent; "yes": it was sent. */
      sent: Sent | "yes";
      ticket: BuildTicket | null;
      order: OrderView | null;
    };

export interface OrderDeps {
  api: Pick<ApiClient, "build" | "submit" | "order">;
  signer: Signer;
  clock: Clock;
  /** Resolves after `ms`; rejects when `signal` aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Optional explicit user confirmation after simulation before opening the wallet signer. */
  confirm?: (ticket: BuildTicket, signal: AbortSignal) => Promise<boolean>;
}

const codeOf = (error: unknown): AnyErrorCode => errorCodeOf(error) ?? "internal";

const settled = (order: OrderView) =>
  order.state === "landed" || order.state === "failed" || order.state === "expired";

/**
 * The server shows a built order as "expired" once its own clock passes the ticket's expiry, and
 * a claim then always fails; the claim writes the signature first, so none means none was sent.
 */
const neverClaimed = (order: OrderView) =>
  order.state === "expired" && order.signature === null && order.submittedAt === null;

/** The terminal event for a settled order. */
function outcome(ticket: BuildTicket, order: OrderView): OrderEvent {
  if (order.state === "landed") return { phase: "done", ticket, order };
  const reason = order.state === "expired" ? "expired" : (order.failure ?? "chain_error");
  const sent =
    reason === "refused_before_send" ? "no" : order.signature === null ? "unknown" : "yes";
  return {
    phase: "failed",
    failure: { step: "confirm", kind: "order", reason },
    sent,
    ticket,
    order,
  };
}

export async function* runOrder(
  deps: OrderDeps,
  intent: OrderIntent,
  signal: AbortSignal,
): AsyncGenerator<OrderEvent, void, undefined> {
  const { api, signer, clock } = deps;
  if (signer.address !== intent.taker) {
    yield {
      phase: "failed",
      failure: { step: "sign", kind: "wallet", code: "not_connected" },
      sent: "no",
      ticket: null,
      order: null,
    };
    return;
  }

  yield { phase: "building" };
  let ticket: BuildTicket;
  try {
    const { quoteId, offerId, taker, executionMode } = intent;
    ticket = await api.build(
      {
        quoteId,
        offerId,
        taker,
        ...(executionMode === undefined ? {} : { executionMode }),
      },
      { signal },
    );
  } catch (error) {
    if (signal.aborted) return;
    yield {
      phase: "failed",
      failure: { step: "build", kind: "api", code: codeOf(error) },
      sent: "no",
      ticket: null,
      order: null,
    };
    return;
  }
  const unsigned = decodeBase64(ticket.transaction);
  if (
    intent.offer.id !== intent.offerId ||
    unsigned === null ||
    ticketMismatch(ticket, intent.offer, intent.taker, unsigned) !== null
  ) {
    // Not the clicked offer's order: never shown to the wallet, and its terms are not shown.
    yield {
      phase: "failed",
      failure: { step: "build", kind: "api", code: "invalid_response" },
      sent: "no",
      ticket: null,
      order: null,
    };
    return;
  }

  if (deps.confirm !== undefined) {
    yield { phase: "review", ticket };
    const approved = await deps.confirm(ticket, signal);
    if (signal.aborted || !approved) return;
    if (clock.now() >= ticket.expiresAt) {
      yield {
        phase: "failed",
        failure: { step: "sign", kind: "wallet", code: "expired" },
        sent: "no",
        ticket,
        order: null,
      };
      return;
    }
  }

  yield { phase: "signing", ticket };
  let signed: Uint8Array;
  try {
    signed = await signer.signTransaction(unsigned, ticket.expiresAt);
  } catch (error) {
    if (signal.aborted) return;
    const code = error instanceof WalletError ? error.code : "failed";
    yield {
      phase: "failed",
      failure: { step: "sign", kind: "wallet", code },
      sent: "no",
      ticket,
      order: null,
    };
    return;
  }
  if (signal.aborted) return;
  // Never submit a stale ticket: the server would refuse it, and the wallet already timed out.
  if (clock.now() >= ticket.expiresAt) {
    yield {
      phase: "failed",
      failure: { step: "sign", kind: "wallet", code: "expired" },
      sent: "no",
      ticket,
      order: null,
    };
    return;
  }

  yield { phase: "submitting", ticket };
  let order: OrderView | null = null;
  try {
    order = await api.submit(
      ticket.orderId,
      { signedTransaction: encodeBase64(signed) },
      { signal },
    );
  } catch (error) {
    if (signal.aborted) return;
    const code = codeOf(error);
    const copy = errorCopy(code, "submit");
    if (copy.sent === "no") {
      yield {
        phase: "failed",
        failure: { step: "submit", kind: "api", code },
        sent: "no",
        ticket,
        order: null,
      };
      return;
    }
    // It may have been sent: follow the order instead of guessing.
  }

  let failures = 0;
  for (;;) {
    if (signal.aborted) return;
    // Only the server's own "expired" for a ticket it never claimed means nothing was sent: a
    // "built" read is never judged by this browser's clock, since a held submit may still land
    // before the server's expiry.
    if (order !== null && neverClaimed(order)) {
      yield {
        phase: "failed",
        failure: { step: "submit", kind: "api", code: "order_expired" },
        sent: "no",
        ticket,
        order,
      };
      return;
    }
    if (order !== null && settled(order)) {
      yield outcome(ticket, order);
      return;
    }
    yield { phase: "confirming", ticket, order };
    const wait =
      failures === 0
        ? ORDER_POLL.intervalMs
        : (ORDER_POLL.backoffMs[Math.min(failures, ORDER_POLL.backoffMs.length) - 1] ??
          ORDER_POLL.intervalMs);
    try {
      await deps.sleep(wait, signal);
      order = await api.order(ticket.orderId, { signal });
      failures = 0;
    } catch (error) {
      if (signal.aborted) return;
      failures += 1;
      if (failures >= ORDER_POLL.maxFailures) {
        yield {
          phase: "failed",
          failure: { step: "confirm", kind: "api", code: codeOf(error) },
          sent: "unknown",
          ticket,
          order,
        };
        return;
      }
    }
  }
}
