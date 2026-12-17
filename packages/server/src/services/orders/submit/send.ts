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
import type { SanctumGateway } from "@upb/solana/send/gateway";
import type { Sender } from "@upb/solana/send/sender";
import type { Rpc } from "@upb/solana/types";
import type { StoredOrder } from "../../../apis";

export interface SendDeps {
  rpc: Pick<Rpc, "sendTransaction">;
  /** null when SENDER_URL=off. */
  sender: Sender | null;
  /** Optional Sanctum Gateway multi-rail failover when RPC & Sender both fail. */
  gateway?: SanctumGateway | null | undefined;
}

export type SendOutcome = "sent" | "refused";

/** Solana JSON-RPC SendTransactionPreflightFailure (-32002): also used for AlreadyProcessed. */
export const SEND_TX_FAILURE_CODE = -32002;
/** Solana JSON-RPC NodeUnhealthy (-32005): transient node lag, not a byte refusal. */
export const NODE_UNHEALTHY_CODE = -32005;

const ALREADY_PROCESSED = /already\s*processed|already been processed/i;

function isAlreadyProcessed(error: ApiError): boolean {
  if (error.detail?.["alreadyProcessed"] === true) return true;
  if (ALREADY_PROCESSED.test(error.message)) return true;
  if (error.detail === undefined) return false;
  for (const value of Object.values(error.detail)) {
    if (typeof value === "string" && ALREADY_PROCESSED.test(value)) return true;
  }
  return false;
}

/**
 * A node answered with a terminal error: it looked at the bytes and refused them.
 * AlreadyProcessed, transient -32005 (NodeUnhealthy / node behind), and bare -32002 (which
 * Solana nodes also return for AlreadyProcessed while the RPC transport strips node messages
 * unless `detail.alreadyProcessed === false`) are ambiguous and left to the settler rather
 * than failing terminally.
 */
function refusedByNode(error: ApiError): boolean {
  if (error.detail?.["reason"] !== "rpc_error") return false;
  const code = error.detail?.["code"];
  if (code === NODE_UNHEALTHY_CODE) return false;
  if (isAlreadyProcessed(error)) return false;
  if (code === SEND_TX_FAILURE_CODE && error.detail?.["alreadyProcessed"] !== false) return false;
  return true;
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
  options?: { readonly mevProtect?: boolean },
): Promise<{ outcome: SendOutcome; broadcast: Broadcast }> {
  const result = await broadcast(deps, wireOf(order), options);
  if (result.signature !== order.signature) {
    throw new RangeError("send: the stored bytes carry another signature");
  }
  return { outcome: sendOutcome(result), broadcast: result };
}
