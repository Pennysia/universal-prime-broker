/**
 * Sending our own serialization (skipPreflight true, maxRetries 0: the settler owns retries)
 * and reading signature statuses in batches of 256. The signature the node returns must be
 * the one in our bytes.
 */
import { getBase58Decoder, getBase64Decoder } from "@solana/kit";
import type { JsonExact } from "../json";
import type { SignatureStatus } from "../types";
import type { RpcCaller } from "./batch";
import { arr, badResponse, isObj, obj, small, str, uint } from "./fields";
import { instructionErrorOf } from "./simulate";

/** The RPC's limit for getSignatureStatuses. */
export const MAX_STATUSES_PER_CALL = 256;

export const SEND_CONFIG = { encoding: "base64", skipPreflight: true, maxRetries: 0 } as const;

/** The fee payer's signature in a wire transaction (bytes 1..65 after a one-byte count). */
export function firstSignature(wire: Uint8Array): string {
  if (wire.length < 65 || wire[0] === 0) throw new RangeError("wire: no signature");
  return getBase58Decoder().decode(wire.subarray(1, 65));
}

export async function sendTransaction(caller: RpcCaller, wire: Uint8Array): Promise<string> {
  const method = "sendTransaction";
  const expected = firstSignature(wire);
  const signature = str(
    await caller.call(method, [getBase64Decoder().decode(wire), { ...SEND_CONFIG }]),
    method,
    "result",
  );
  if (signature !== expected) throw badResponse(method, "signature");
  return signature;
}

function statusOf(value: JsonExact, method: string): SignatureStatus | null {
  if (value === null) return null;
  const s = obj(value, method, "status");
  const level = s["confirmationStatus"];
  const confirmations = s["confirmations"];
  const err = instructionErrorOf(s["err"]);
  return {
    slot: uint(s["slot"], method, "slot"),
    confirmations:
      confirmations === null || confirmations === undefined
        ? null
        : small(confirmations, method, "confirmations"),
    failed: err !== null,
    err,
    confirmationStatus:
      level === "processed" || level === "confirmed" || level === "finalized" ? level : null,
  };
}

export async function getSignatureStatuses(
  caller: RpcCaller,
  signatures: readonly string[],
): Promise<(SignatureStatus | null)[]> {
  const method = "getSignatureStatuses";
  const out: (SignatureStatus | null)[] = [];
  for (let i = 0; i < signatures.length; i += MAX_STATUSES_PER_CALL) {
    const chunk = signatures.slice(i, i + MAX_STATUSES_PER_CALL);
    const result = await caller.call(method, [chunk, { searchTransactionHistory: false }]);
    const items = arr(isObj(result) ? result["value"] : undefined, method, "value");
    if (items.length !== chunk.length) throw badResponse(method, "value.length");
    out.push(...items.map((item) => statusOf(item, method)));
  }
  return out;
}
