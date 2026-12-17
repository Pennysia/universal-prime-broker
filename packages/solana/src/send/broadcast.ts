/**
 * The one send path's last step (design 3.5, 5.4): the same bytes to Sender and to the RPC at
 * once. It never throws: a refusal or a timeout does not prove the transaction was not
 * forwarded (ambiguous is not failed), so the caller gets each outcome and the signature to
 * track, and the settler decides by status.
 */
import { ApiError } from "@upb/core/model/errors";
import { firstSignature } from "../rpc/send";
import type { Rpc } from "../types";
import type { Sender } from "./sender";

export type SendOutcome = { ok: true } | { ok: false; error: ApiError };

export interface Broadcast {
  /** The fee payer's signature in the bytes, whatever the outcomes. */
  signature: string;
  /** True when at least one path accepted the bytes. */
  accepted: boolean;
  rpc: SendOutcome;
  /** null when Sender is off. */
  sender: SendOutcome | null;
}

async function outcome(send: Promise<string>): Promise<SendOutcome> {
  try {
    await send;
    return { ok: true };
  } catch (error) {
    const e =
      error instanceof ApiError
        ? error
        : new ApiError("upstream_unavailable", "Send failed", { reason: "internal" });
    return { ok: false, error: e };
  }
}

export async function broadcast(
  deps: { rpc: Pick<Rpc, "sendTransaction">; sender: Sender | null },
  wire: Uint8Array,
  options?: { readonly mevProtect?: boolean },
): Promise<Broadcast> {
  const signature = firstSignature(wire);
  const sendViaSender =
    deps.sender === null
      ? Promise.resolve(null)
      : outcome(
          options?.mevProtect === true && deps.sender.sendMax !== undefined
            ? deps.sender.sendMax(wire)
            : deps.sender.send(wire),
        );
  const [sender, rpc] = await Promise.all([sendViaSender, outcome(deps.rpc.sendTransaction(wire))]);
  return { signature, accepted: rpc.ok || sender?.ok === true, rpc, sender };
}
