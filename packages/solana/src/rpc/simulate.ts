/**
 * simulateTransaction for the build and submit checks (design 3.5, spikes F7-F9): sigVerify
 * false, replaceRecentBlockhash false, processed, inner instructions on, and the post-state of
 * the requested accounts in base64. The answer is normalised into a SimResult whose account
 * keys come from our own message (static) and the node's loadedAddresses (table keys), so
 * balances are keyed exactly like a landed transaction's. A missing fee stays null.
 *
 * A successful simulation must carry its token balances: without them every token change
 * (including the wallet's wSOL, which the SOL-spend bound counts) would read as zero, so an
 * answer that leaves them out is `simulation_unavailable` (reason `token_balances`), never "no
 * token moved". Only a failed simulation, whose error and logs are all we use, may omit them.
 */
import {
  type Address,
  getBase64Decoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { lamports } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { AmountUnsafeError, type JsonExact } from "../json";
import type { InstructionError, SimResult } from "../types";
import type { RpcCaller } from "./batch";
import { addr, arr, badResponse, isObj, obj, uint } from "./fields";
import { parseInner, parseLamports, parseLogs, parseTokenBalances } from "./parse-tx";
import { parseAccount } from "./reads";

const METHOD = "simulateTransaction";

/** The node's `err` as our InstructionError (custom code when it is one) or raw text. */
export function instructionErrorOf(err: JsonExact | undefined): SimResult["err"] {
  if (err === null || err === undefined) return null;
  const raw = JSON.stringify(err, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  if (isObj(err) && Array.isArray(err["InstructionError"])) {
    const [index, detail] = err["InstructionError"];
    if (typeof index === "number") {
      const custom =
        isObj(detail) && typeof detail["Custom"] === "number" ? detail["Custom"] : null;
      const out: InstructionError = { instructionIndex: index, custom, raw };
      return out;
    }
  }
  return { raw };
}

/** Static keys of our message, then the loaded writable and readonly keys the node reports. */
function accountKeysOf(wire: Uint8Array, value: Record<string, JsonExact>): Address[] {
  const message = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(wire).messageBytes,
  );
  const keys: Address[] = [...message.staticAccounts];
  const lookups = "addressTableLookups" in message ? (message.addressTableLookups ?? []) : [];
  const expected = lookups.reduce(
    (n, l) => n + l.writableIndexes.length + l.readonlyIndexes.length,
    0,
  );
  const loaded = value["loadedAddresses"];
  if (expected === 0 && (loaded === undefined || loaded === null)) return keys;
  const l = obj(loaded, METHOD, "loadedAddresses");
  const more = [
    ...arr(l["writable"], METHOD, "loaded.writable"),
    ...arr(l["readonly"], METHOD, "loaded.readonly"),
  ];
  if (more.length !== expected) throw badResponse(METHOD, "loadedAddresses");
  return [...keys, ...more.map((k) => addr(k, METHOD, "loadedAddress"))];
}

const absent = (value: JsonExact | undefined): boolean => value === undefined || value === null;

function unavailable(error: unknown): ApiError {
  const detail = error instanceof ApiError ? (error.detail ?? {}) : { reason: "amount_unsafe" };
  return new ApiError("simulation_unavailable", "Simulation is unavailable", {
    ...detail,
    method: METHOD,
  });
}

export async function simulateTransaction(
  caller: RpcCaller,
  wire: Uint8Array,
  accounts: readonly Address[],
): Promise<SimResult> {
  const config = {
    encoding: "base64",
    sigVerify: false,
    replaceRecentBlockhash: false,
    commitment: "processed",
    innerInstructions: true,
    accounts: { addresses: [...accounts], encoding: "base64" },
  };
  try {
    const result = await caller.call(METHOD, [getBase64Decoder().decode(wire), config]);
    const value = obj(isObj(result) ? result["value"] : undefined, METHOD, "value");
    const keys = accountKeysOf(wire, value);
    const failed = value["err"] !== null && value["err"] !== undefined;
    if (!failed && (absent(value["preTokenBalances"]) || absent(value["postTokenBalances"]))) {
      throw new ApiError("simulation_unavailable", "Simulation is unavailable", {
        reason: "token_balances",
      });
    }
    // A failed simulation may come without balances; its error and logs are what we use.
    const bare = failed && value["preBalances"] === undefined;
    const preLamports = bare ? [] : parseLamports(value["preBalances"], METHOD, "preBalances");
    const postLamports = bare ? [] : parseLamports(value["postBalances"], METHOD, "postBalances");
    if (!bare && (preLamports.length !== keys.length || postLamports.length !== keys.length)) {
      throw badResponse(METHOD, "balances");
    }
    const posts =
      value["accounts"] === null || value["accounts"] === undefined
        ? []
        : arr(value["accounts"], METHOD, "accounts");
    if (posts.length !== 0 && posts.length !== accounts.length)
      throw badResponse(METHOD, "accounts");
    const fee = value["fee"];
    const units = value["unitsConsumed"];
    return {
      err: instructionErrorOf(value["err"]),
      logs: parseLogs(value["logs"], METHOD),
      unitsConsumed:
        units === undefined || units === null ? null : uint(units, METHOD, "unitsConsumed"),
      balances: {
        accountKeys: keys,
        preLamports,
        postLamports,
        preTokens: parseTokenBalances(value["preTokenBalances"], METHOD),
        postTokens: parseTokenBalances(value["postTokenBalances"], METHOD),
        fee: fee === undefined || fee === null ? null : lamports(uint(fee, METHOD, "fee")),
      },
      accounts: accounts.map((a, i) => parseAccount(posts[i] ?? null, a, METHOD)),
      inner: parseInner(value["innerInstructions"], keys, METHOD),
    };
  } catch (error) {
    if (error instanceof ApiError || error instanceof AmountUnsafeError) throw unavailable(error);
    throw error;
  }
}
