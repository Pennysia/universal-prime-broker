/**
 * Submit, the send (design 3.5, 5.4): our own serialization (the bytes claimSubmit stored:
 * the verified signature and the stored message) goes to Sender and the RPC at once, with
 * skipPreflight and no node retries; the settler owns every resend. Ambiguous is not failed:
 * only when every path we tried answered with a node error (it refused the bytes) is the send
 * refused. A timeout, a rate limit, a pacing skip or an unreachable node may still have
 * forwarded the bytes, or the settler's next resend will: the order is then `submitted`, and
 * its fate is read from the chain.
 */
import type { ApiError } from "@upb/core/model/errors";
import { type Broadcast, broadcast } from "@upb/solana/send/broadcast";
import type { Sender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import type { StoredOrder } from "../../../apis";

export interface SendDeps {
  rpc: Pick<Rpc, "sendTransaction">;
  /** null when SENDER_URL=off. */
  sender: Sender | null;
}

export type SendOutcome = "sent" | "refused";

/** A node answered with an error: it looked at the bytes and refused them. */
function refusedByNode(error: ApiError): boolean {
  return error.detail?.["reason"] === "rpc_error";
}

/** "refused" only when every path that was tried answered with a node error. */
export function sendOutcome(result: Broadcast): SendOutcome {
  if (result.accepted) return "sent";
  const outcomes = result.sender === null ? [result.rpc] : [result.rpc, result.sender];
  const refused = outcomes.every((o) => !o.ok && refusedByNode(o.error));
  return refused ? "refused" : "sent";
}

/** The bytes we send for a claimed order: ours, as stored at the claim. */
export function wireOf(order: StoredOrder): Uint8Array {
  if (order.signedWire === null) throw new RangeError("send: the order was never claimed");
  return order.signedWire;
}

export async function sendOwn(
  deps: SendDeps,
  order: StoredOrder,
): Promise<{ outcome: SendOutcome; broadcast: Broadcast }> {
  const result = await broadcast(deps, wireOf(order));
  if (result.signature !== order.signature) {
    throw new RangeError("send: the stored bytes carry another signature");
  }
  return { outcome: sendOutcome(result), broadcast: result };
}
