/**
 * Batched getTransaction: jsonParsed, maxSupportedTransactionVersion 1 (recent Jupiter
 * transactions are version 1, spike F12), confirmed. The parser never requires
 * loadedAddresses: jsonParsed account keys already include table-loaded keys.
 */
import { lamports, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { AmountUnsafeError, type JsonExact } from "../json";
import type { ParsedTx } from "../types";
import type { RpcCaller } from "./batch";
import { arr, badResponse, blockTimeMs, obj, str, uint } from "./fields";
import {
  parseAccountKeys,
  parseInner,
  parseInstruction,
  parseLamports,
  parseLogs,
  parseTokenBalances,
} from "./parse-tx";

const METHOD = "getTransaction";

export const GET_TRANSACTION_CONFIG = {
  encoding: "jsonParsed",
  maxSupportedTransactionVersion: 1,
  commitment: "confirmed",
} as const;

function versionOf(value: JsonExact | undefined): ParsedTx["version"] {
  if (value === "legacy" || value === undefined) return "legacy";
  if (value === 0 || value === 1) return value;
  throw badResponse(METHOD, "version");
}

/**
 * One getTransaction result as a ParsedTx. Throws a bad_response ApiError on a malformed
 * answer or another signature, and AmountUnsafeError when an amount could not be read exactly.
 */
export function parseTransaction(result: JsonExact, signature: string): ParsedTx {
  const tx = obj(result, METHOD, "result");
  const meta = obj(tx["meta"], METHOD, "meta");
  const transaction = obj(tx["transaction"], METHOD, "transaction");
  const signatures = arr(transaction["signatures"], METHOD, "signatures");
  if (str(signatures[0], METHOD, "signatures") !== signature)
    throw badResponse(METHOD, "signature");
  const message = obj(transaction["message"], METHOD, "message");
  const { keys, signers } = parseAccountKeys(message, meta, METHOD);
  const feePayer = keys[0];
  if (feePayer === undefined) throw badResponse(METHOD, "accountKeys");
  const preLamports = parseLamports(meta["preBalances"], METHOD, "preBalances");
  const postLamports = parseLamports(meta["postBalances"], METHOD, "postBalances");
  if (preLamports.length !== keys.length || postLamports.length !== keys.length) {
    throw badResponse(METHOD, "balances");
  }
  const fee = meta["fee"];
  const time = blockTimeMs(tx["blockTime"], METHOD);
  return {
    signature,
    slot: uint(tx["slot"], METHOD, "slot"),
    blockTime: time === null ? null : unixMs(time),
    version: versionOf(tx["version"]),
    failed: meta["err"] !== null && meta["err"] !== undefined,
    feePayer,
    signers,
    balances: {
      accountKeys: keys,
      preLamports,
      postLamports,
      preTokens: parseTokenBalances(meta["preTokenBalances"], METHOD),
      postTokens: parseTokenBalances(meta["postTokenBalances"], METHOD),
      fee: fee === undefined || fee === null ? null : lamports(uint(fee, METHOD, "fee")),
    },
    instructions: arr(message["instructions"], METHOD, "instructions").map((ix) =>
      parseInstruction(ix, keys, METHOD),
    ),
    inner: parseInner(meta["innerInstructions"], keys, METHOD),
    logs: parseLogs(meta["logMessages"], METHOD),
  };
}

/** An item the RPC answered whose amounts could not be read exactly (no JSON source access). */
export const AMOUNT_UNSAFE = "amount_unsafe";

/** Each transaction, null when the node does not have it, or AMOUNT_UNSAFE. Order preserved. */
export async function fetchTransactions(
  caller: RpcCaller,
  signatures: readonly string[],
): Promise<(ParsedTx | null | typeof AMOUNT_UNSAFE)[]> {
  const items = await caller.batch(
    METHOD,
    signatures.map((signature) => [signature, { ...GET_TRANSACTION_CONFIG }]),
  );
  return items.map((item, i) => {
    if (!item.ok) throw item.error;
    if (item.result === null) return null;
    try {
      return parseTransaction(item.result, signatures[i] ?? "");
    } catch (error) {
      if (error instanceof AmountUnsafeError) return AMOUNT_UNSAFE;
      throw error;
    }
  });
}

/** The Rpc method: any unreadable amount fails the call (the report path uses fetchTransactions). */
export async function getTransactions(
  caller: RpcCaller,
  signatures: readonly string[],
): Promise<(ParsedTx | null)[]> {
  const out = await fetchTransactions(caller, signatures);
  return out.map((tx, i) => {
    if (tx !== AMOUNT_UNSAFE) return tx;
    throw new ApiError("upstream_unavailable", "Solana RPC gave an amount we cannot read exactly", {
      method: METHOD,
      reason: AMOUNT_UNSAFE,
      signature: signatures[i] ?? null,
    });
  });
}
