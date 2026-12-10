/**
 * Submit, first half (design 3.5, AGENTS rule 4): exact bytes, then the claim.
 *
 *   load by id                              404 not_found
 *   not built: the same signed bytes again  → the order as it is (a repeat; nothing re-sent)
 *              anything else                 409 order_state
 *   ticket past expiresAt                    410 order_expired
 *   [1, signature, stored message] exactly   400 message_mismatch (count, length, any byte)
 *   ed25519 over the stored message          400 signature_invalid
 *   claimSubmit (compare-and-set)            writes the signature before anything is sent
 *
 * What is kept and later sent is our own serialization of the verified signature and the
 * stored message, never the client's buffer.
 */

import { base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { verifySigned } from "@upb/solana/tx/verify-signed";
import type { Address } from "@upb/solana/types";
import type { OrderStore, StoredOrder } from "../../../apis";

export type Verified =
  /** Already submitted with these very bytes: answer the order as it is now. */
  | { kind: "repeat"; order: StoredOrder }
  /** Claimed now: the order is `submitting` and `wire` is what we will send. */
  | { kind: "claimed"; order: StoredOrder; wire: Uint8Array };

export interface VerifyDeps {
  store: Pick<OrderStore, "get" | "claimSubmit">;
  clock: Clock;
}

function sameBytes(a: Uint8Array | null, b: Uint8Array): boolean {
  return a !== null && a.length === b.length && a.every((v, i) => v === b[i]);
}

const notFound = () => new ApiError("not_found", "No such order");
const expired = () => new ApiError("order_expired", "The ticket has expired");

/** A non-built order: the same bytes are a repeat; anything else is refused. */
function repeatOrRefuse(order: StoredOrder, signed: Uint8Array): Verified {
  if (sameBytes(order.signedWire, signed)) return { kind: "repeat", order };
  throw new ApiError("order_state", "The order was already submitted", { state: order.state });
}

export async function verifyAndClaim(
  deps: VerifyDeps,
  orderId: string,
  signed: Uint8Array,
): Promise<Verified> {
  const order = deps.store.get(orderId);
  if (order === null) throw notFound();
  if (order.state !== "built") return repeatOrRefuse(order, signed);
  if (deps.clock.now() >= order.expiresAt) throw expired();
  const signature = await verifySigned(signed, order.message, order.taker as string as Address);
  const wire = signedTransaction(signature, order.message);
  const claim = deps.store.claimSubmit(orderId, deps.clock.now(), base58Encode(signature), wire);
  if (claim.ok) return { kind: "claimed", order: claim.order, wire };
  if (claim.reason === "not_found") throw notFound();
  if (claim.reason === "expired") throw expired();
  // Another request claimed it while we verified: the same bytes are a repeat.
  if (claim.order === null) throw notFound();
  return repeatOrRefuse(claim.order, wire);
}
