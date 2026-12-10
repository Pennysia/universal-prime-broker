/**
 * Small reads: latest blockhash (confirmed), block height, slot, accounts (base64, ≤ 100 per
 * call) and the rent-exempt minimum, cached per size for the life of the client (rent is a
 * cluster constant).
 */
import type { Address } from "@solana/kit";
import { type Lamports, lamports } from "@upb/core/model/amount";
import type { JsonExact } from "../json";
import type { AccountInfo, Blockhash } from "../types";
import type { RpcCaller } from "./batch";
import { addr, arr, badResponse, isObj, obj, str, uint } from "./fields";

/** The RPC's limit for getMultipleAccounts. */
export const MAX_ACCOUNTS_PER_CALL = 100;
const CONFIRMED = { commitment: "confirmed" } as const;

/** One account from a base64 `getMultipleAccounts` / `simulateTransaction` entry. */
export function parseAccount(
  value: JsonExact | undefined,
  at: Address,
  method: string,
): AccountInfo | null {
  if (value === null || value === undefined) return null;
  const a = obj(value, method, "account");
  const data = arr(a["data"], method, "data");
  if (data[1] !== "base64") throw badResponse(method, "data.encoding");
  const bytes = new Uint8Array(Buffer.from(str(data[0], method, "data"), "base64"));
  const space = a["space"];
  return {
    address: at,
    lamports: lamports(uint(a["lamports"], method, "lamports")),
    owner: addr(a["owner"], method, "owner"),
    data: bytes,
    executable: a["executable"] === true,
    space:
      space === undefined || space === null ? BigInt(bytes.length) : uint(space, method, "space"),
  };
}

export interface Reads {
  getLatestBlockhash(): Promise<Blockhash>;
  getBlockHeight(): Promise<bigint>;
  getSlot(): Promise<bigint>;
  getMultipleAccounts(addresses: readonly Address[]): Promise<(AccountInfo | null)[]>;
  getMinimumBalanceForRentExemption(size: number): Promise<Lamports>;
}

export function createReads(caller: RpcCaller): Reads {
  const rent = new Map<number, Promise<Lamports>>();
  return {
    async getLatestBlockhash() {
      const method = "getLatestBlockhash";
      const result = obj(await caller.call(method, [CONFIRMED]), method, "result");
      const context = obj(result["context"], method, "context");
      const value = obj(result["value"], method, "value");
      return {
        blockhash: str(value["blockhash"], method, "blockhash"),
        lastValidBlockHeight: uint(value["lastValidBlockHeight"], method, "lastValidBlockHeight"),
        contextSlot: uint(context["slot"], method, "slot"),
      };
    },
    async getBlockHeight() {
      return uint(await caller.call("getBlockHeight", [CONFIRMED]), "getBlockHeight", "result");
    },
    async getSlot() {
      return uint(await caller.call("getSlot", [CONFIRMED]), "getSlot", "result");
    },
    async getMultipleAccounts(addresses) {
      const method = "getMultipleAccounts";
      const out: (AccountInfo | null)[] = [];
      for (let i = 0; i < addresses.length; i += MAX_ACCOUNTS_PER_CALL) {
        const chunk = addresses.slice(i, i + MAX_ACCOUNTS_PER_CALL);
        const result = await caller.call(method, [chunk, { encoding: "base64", ...CONFIRMED }]);
        const value = isObj(result) ? result["value"] : undefined;
        const items = arr(value, method, "value");
        if (items.length !== chunk.length) throw badResponse(method, "value.length");
        items.forEach((item, j) => {
          out.push(parseAccount(item, chunk[j] as Address, method));
        });
      }
      return out;
    },
    getMinimumBalanceForRentExemption(size) {
      if (!Number.isSafeInteger(size) || size < 0) throw new RangeError(`rent: bad size ${size}`);
      const method = "getMinimumBalanceForRentExemption";
      let hit = rent.get(size);
      if (hit === undefined) {
        hit = caller.call(method, [size]).then((r) => lamports(uint(r, method, "result")));
        // Failures are not cached.
        hit.catch(() => rent.delete(size));
        rent.set(size, hit);
      }
      return hit;
    },
  };
}
