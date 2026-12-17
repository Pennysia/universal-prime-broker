/**
 * POST /api/v1/orders/:id/submit, end to end (design 3.5):
 *
 *   verifyAndClaim   exact bytes + ed25519 → claimSubmit (signature written before any send)
 *   recheckSigned    simulate the signed bytes, same effects check; refusal → failed, not sent
 *                    (bytes already on chain → nothing sent; the settler reads the chain)
 *   sendOwn          our own serialization to Sender and the RPC
 *   → submitted (or failed{send_refused} when every node refused), and the settler is woken
 *
 * A repeat of the same signed bytes answers the order as it is now and sends nothing. The
 * settler may already have settled a `submitting` order from the chain by the time the send
 * returns; that state is kept.
 */
import { ApiError } from "@upb/core/model/errors";
import type { Logger } from "@upb/core/model/runtime";
import { SENDER_MAX_MIN_TIP_LAMPORTS } from "@upb/solana/constants";
import type { StoredOrder } from "../../../apis";
import { applyEvent } from "../transition";
import { type SendDeps, sendOwn } from "./send";
import { type RecheckDeps, recheckSigned } from "./simulate";
import { type VerifyDeps, verifyAndClaim } from "./verify";

export interface SubmitDeps {
  store: VerifyDeps["store"] & RecheckDeps["store"];
  rpc: RecheckDeps["rpc"] & SendDeps["rpc"];
  sender: SendDeps["sender"];
  gateway?: SendDeps["gateway"];
  contexts: RecheckDeps["contexts"];
  clock: VerifyDeps["clock"];
  log: Logger;
  /** Called once an order may be on its way to the chain (wakes the settler). */
  onSent(): void;
}

function cancelledBeforeSend(): ApiError {
  return new ApiError("deadline_exceeded", "The submit request was cancelled; nothing was sent", {
    sent: false,
  });
}

function abortClaimed(deps: SubmitDeps, orderId: string): StoredOrder {
  const next = deps.store.update(orderId, (current) =>
    current.state === "submitting"
      ? applyEvent(current, { kind: "refused_before_send" }, deps.clock.now())
      : current,
  );
  // Settled from the chain while we were aborting: keep the chain's decision.
  if (next !== null && next.failure !== "refused_before_send") {
    deps.log.info("order.on_chain", { state: next.state });
    deps.onSent();
    return next;
  }
  throw cancelledBeforeSend();
}

export async function submitOrder(
  deps: SubmitDeps,
  orderId: string,
  signed: Uint8Array,
  signal?: AbortSignal,
): Promise<StoredOrder> {
  if (signal?.aborted) throw cancelledBeforeSend();
  const verified = await verifyAndClaim(deps, orderId, signed);
  if (verified.kind === "repeat") return verified.order;
  const claimed = verified.order;
  if (signal?.aborted) return abortClaimed(deps, orderId);
  const checked = await recheckSigned(deps, claimed, verified.wire);
  if (checked.kind === "on_chain") {
    const current = deps.store.get(orderId) ?? claimed;
    deps.log.info("order.on_chain", { state: current.state });
    deps.onSent();
    return current;
  }
  if (signal?.aborted) return abortClaimed(deps, orderId);
  // Re-check state after recheckSigned so we never broadcast after settlement or eviction.
  const latest = deps.store.get(orderId);
  if (latest === null) {
    throw new ApiError("order_expired", "The order is no longer active; nothing was sent", {
      sent: false,
    });
  }
  if (latest.state !== "submitting") return latest;
  const mevProtect = (deps.contexts.get(orderId)?.tip ?? 0n) >= SENDER_MAX_MIN_TIP_LAMPORTS;
  const { outcome, broadcast } = await sendOwn(deps, latest, { mevProtect });
  const event =
    outcome === "sent" ? ({ kind: "sent" } as const) : ({ kind: "send_refused" } as const);
  const next = deps.store.update(orderId, (current) =>
    current.state === "submitting" ? applyEvent(current, event, deps.clock.now()) : current,
  );
  deps.log.info("order.sent", {
    outcome,
    rpc: broadcast.rpc.ok,
    sender: broadcast.sender === null ? null : broadcast.sender.ok,
  });
  if (outcome === "sent") deps.onSent();
  return next ?? latest;
}
