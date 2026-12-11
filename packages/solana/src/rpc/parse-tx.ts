/**
 * Shared parsing of transaction metadata, for getTransaction (jsonParsed) and
 * simulateTransaction: account keys, lamport and token balances, and instructions in any of
 * the three shapes the RPC uses (parsed, partially decoded, compiled with indexes).
 */
import type { Address } from "@solana/kit";
import { type Lamports, lamports, mint, raw } from "@upb/core/model/amount";
import { AmountUnsafeError, type JsonExact } from "../json";
import type { ParsedIx, TokenBalance } from "../types";
import { addr, arr, badResponse, isObj, obj, small, str, uint } from "./fields";

/** Static keys then loaded writable then loaded readonly (the jsonParsed order). */
export function parseAccountKeys(
  message: JsonExact | undefined,
  meta: JsonExact | undefined,
  method: string,
): { keys: Address[]; signers: Address[] } {
  const list = arr(obj(message, method, "message")["accountKeys"], method, "accountKeys");
  const keys: Address[] = [];
  const signers: Address[] = [];
  for (const item of list) {
    if (typeof item === "string") {
      keys.push(addr(item, method, "accountKey"));
      continue;
    }
    const key = obj(item, method, "accountKey");
    const pubkey = addr(key["pubkey"], method, "pubkey");
    keys.push(pubkey);
    if (key["signer"] === true) signers.push(pubkey);
  }
  // Only the plain (non-parsed) encodings leave loaded keys out of accountKeys (spike F12:
  // jsonParsed meta may have no loadedAddresses at all).
  const loaded = isObj(meta) ? meta["loadedAddresses"] : undefined;
  if (list.every((item) => typeof item === "string") && isObj(loaded)) {
    for (const part of ["writable", "readonly"]) {
      for (const key of arr(loaded[part] ?? [], method, "loadedAddresses")) {
        keys.push(addr(key, method, "loadedAddress"));
      }
    }
  }
  return { keys, signers };
}

/** A core constructor's RangeError becomes a bad_response. */
function checked<T>(make: () => T, method: string, what: string): T {
  try {
    return make();
  } catch (error) {
    if (error instanceof AmountUnsafeError) throw error;
    throw badResponse(method, what);
  }
}

export function parseLamports(value: JsonExact | undefined, method: string, what: string) {
  return arr(value, method, what).map(
    (n): Lamports => checked(() => lamports(uint(n, method, what)), method, what),
  );
}

/**
 * Token balances; an absent list reads as none. That default is kept for getTransaction (the
 * oldest landed transactions carry no token balances) and for a failed simulation. simulateTransaction refuses a successful answer without them before it gets here.
 */
export function parseTokenBalances(value: JsonExact | undefined, method: string): TokenBalance[] {
  return arr(value ?? [], method, "tokenBalances").map((item) => {
    const row = obj(item, method, "tokenBalance");
    const amount = obj(row["uiTokenAmount"], method, "uiTokenAmount");
    const owner = row["owner"];
    const programId = row["programId"];
    return {
      accountIndex: small(row["accountIndex"], method, "accountIndex"),
      mint: checked(() => mint(str(row["mint"], method, "mint")), method, "mint"),
      owner: owner === undefined || owner === null ? null : addr(owner, method, "owner"),
      programId:
        programId === undefined || programId === null ? null : addr(programId, method, "programId"),
      amount: checked(() => raw(str(amount["amount"], method, "amount")), method, "amount"),
      decimals: small(amount["decimals"], method, "decimals"),
    };
  });
}

function keyAt(keys: readonly Address[], index: JsonExact | undefined, method: string): Address {
  const key = keys[small(index, method, "accountIndex")];
  if (key === undefined) throw badResponse(method, "accountIndex");
  return key;
}

export function parseInstruction(
  value: JsonExact | undefined,
  keys: readonly Address[],
  method: string,
): ParsedIx {
  const ix = obj(value, method, "instruction");
  const height = ix["stackHeight"];
  const stackHeight =
    height === undefined || height === null ? null : small(height, method, "stackHeight");
  const programId =
    ix["programId"] !== undefined
      ? addr(ix["programId"], method, "programId")
      : keyAt(keys, ix["programIdIndex"], method);
  const parsed = ix["parsed"];
  if (parsed !== undefined) {
    if (typeof parsed === "string") {
      return {
        programId,
        accounts: [],
        parsed: { type: "text", info: { text: parsed } },
        data: null,
        stackHeight,
      };
    }
    const p = obj(parsed, method, "parsed");
    const info = p["info"] ?? {};
    return {
      programId,
      accounts: [],
      parsed: {
        type: str(p["type"], method, "parsed.type"),
        info: obj(info, method, "parsed.info"),
      },
      data: null,
      stackHeight,
    };
  }
  const accounts = arr(ix["accounts"], method, "accounts").map((a) =>
    typeof a === "string" ? addr(a, method, "account") : keyAt(keys, a, method),
  );
  return { programId, accounts, parsed: null, data: str(ix["data"], method, "data"), stackHeight };
}

export function parseInner(
  value: JsonExact | undefined,
  keys: readonly Address[],
  method: string,
): { index: number; instructions: ParsedIx[] }[] {
  if (value === undefined || value === null) return [];
  return arr(value, method, "innerInstructions").map((group) => {
    const g = obj(group, method, "innerInstructions");
    return {
      index: small(g["index"], method, "inner.index"),
      instructions: arr(g["instructions"], method, "inner.instructions").map((ix) =>
        parseInstruction(ix, keys, method),
      ),
    };
  });
}

export function parseLogs(value: JsonExact | undefined, method: string): string[] {
  if (value === undefined || value === null) return [];
  return arr(value, method, "logMessages").map((line) => str(line, method, "logMessages"));
}
