/**
 * Helius-proxied atomic Jito bundle client (`sendBundle`, `simulateBundle`, `getBundleStatuses`).
 * Runs over the existing Helius RPC endpoint (no separate Jito UUID required) and enforces the
 * Solana/Jito hard cap of 1..5 signed transactions per atomic bundle.
 */
import { getBase64Decoder } from "@solana/kit";
import { ApiError } from "@upb/core/model/errors";
import type { RpcCaller } from "../rpc/batch";
import { arr, badResponse, isObj, obj, str } from "../rpc/fields";
import { firstSignature } from "../rpc/send";

export const MAX_BUNDLE_TXS = 5;

export interface BundleStatus {
  readonly bundleId: string;
  readonly transactions: readonly string[];
  readonly slot: bigint | null;
  readonly confirmationStatus: "processed" | "confirmed" | "finalized" | null;
  readonly failed: boolean;
}

export interface BundleSimResult {
  readonly ok: boolean;
  readonly summary: string | null;
}

function encodeWires(wires: readonly Uint8Array[], method: string): string[] {
  if (wires.length === 0 || wires.length > MAX_BUNDLE_TXS) {
    throw new RangeError(`${method}: expected 1..${MAX_BUNDLE_TXS} transactions`);
  }
  const b64 = getBase64Decoder();
  return wires.map((wire) => {
    // Validate every wire carries at least one signature before sending.
    firstSignature(wire);
    return b64.decode(wire);
  });
}

/** Pre-checks an atomic bundle via Helius `simulateBundle`; throws ApiError on transport failure. */
export async function simulateBundle(
  caller: RpcCaller,
  wires: readonly Uint8Array[],
): Promise<BundleSimResult> {
  const method = "simulateBundle";
  const encoded = encodeWires(wires, method);
  const raw = await caller.call(method, [{ encodedTransactions: encoded }]);
  const root = obj(raw, method, "result");
  const value = isObj(root["value"]) ? root["value"] : root;
  const summary = value["summary"];
  if (summary === "succeeded") return { ok: true, summary: "succeeded" };
  if (isObj(summary) && "failed" in summary) {
    return { ok: false, summary: JSON.stringify(summary["failed"]) };
  }
  const results = value["transactionResults"];
  if (Array.isArray(results)) {
    const failed = results.find((r) => isObj(r) && r["err"] !== null && r["err"] !== undefined);
    if (failed !== undefined) return { ok: false, summary: "transaction_reverted" };
    return { ok: true, summary: "succeeded" };
  }
  throw badResponse(method, "summary");
}

/** Submits 1..5 signed transactions atomically via Helius proxied `sendBundle`; returns `bundleId`. */
export async function sendBundle(caller: RpcCaller, wires: readonly Uint8Array[]): Promise<string> {
  const method = "sendBundle";
  const encoded = encodeWires(wires, method);
  const result = await caller.call(method, [encoded, { encoding: "base64" }]);
  const bundleId = str(result, method, "result");
  if (bundleId.trim().length === 0) throw badResponse(method, "bundleId");
  return bundleId;
}

/** Reads landing status for up to 5 bundle IDs via Helius `getBundleStatuses`. */
export async function getBundleStatuses(
  caller: RpcCaller,
  bundleIds: readonly string[],
): Promise<(BundleStatus | null)[]> {
  const method = "getBundleStatuses";
  if (bundleIds.length === 0) return [];
  if (bundleIds.length > MAX_BUNDLE_TXS) {
    throw new RangeError(`${method}: at most ${MAX_BUNDLE_TXS} bundleIds`);
  }
  const result = await caller.call(method, [[...bundleIds]]);
  const items = arr(isObj(result) ? result["value"] : undefined, method, "value");
  return items.map((item): BundleStatus | null => {
    if (item === null) return null;
    const row = obj(item, method, "status");
    const id = str(row["bundle_id"], method, "bundle_id");
    const txs = arr(row["transactions"], method, "transactions").map((t) =>
      str(t, method, "transaction"),
    );
    const slotRaw = row["slot"];
    const slot =
      typeof slotRaw === "bigint"
        ? slotRaw
        : typeof slotRaw === "number" && Number.isSafeInteger(slotRaw) && slotRaw >= 0
          ? BigInt(slotRaw)
          : null;
    const status = row["confirmation_status"];
    const confirmationStatus =
      status === "processed" || status === "confirmed" || status === "finalized" ? status : null;
    const err = row["err"];
    const failed = err !== null && err !== undefined && !(isObj(err) && "Ok" in err);
    return { bundleId: id, transactions: txs, slot, confirmationStatus, failed };
  });
}

/** True when an RPC rejected `sendBundle` because the endpoint does not support Jito bundles. */
export function isBundleUnsupportedError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.detail?.["code"] === -32601) return true;
  const reason = error.detail?.["reason"];
  return reason === "rpc_error" && /method not found|unsupported/i.test(error.message);
}
