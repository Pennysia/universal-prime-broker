/**
 * Address lookup tables: fetched with one getMultipleAccounts and decoded from their bytes, so
 * the composer and the policy resolve table keys from the chain, never from a provider.
 * Layout (address-lookup-table program, LookupTableMeta): u32 type (1 = table), u64
 * deactivation slot, u64 last extended slot, u8 start index, Option<Pubkey> authority,
 * u16 padding; addresses from byte 56, 32 bytes each.
 */
import { type Address, getAddressDecoder } from "@solana/kit";
import { ADDRESS_LOOKUP_TABLE_PROGRAM } from "../constants";
import type { AccountInfo } from "../types";
import type { Reads } from "./reads";

export const LOOKUP_TABLE_META_SIZE = 56;
const U64_MAX = 2n ** 64n - 1n;

export interface LookupTable {
  address: Address;
  addresses: Address[];
  authority: Address | null;
  /** True once deactivation has started (the table may stop resolving soon). */
  deactivated: boolean;
  lastExtendedSlot: bigint;
}

const addressDecoder = getAddressDecoder();

/** Decodes one table account; null when it is not a well-formed lookup table. */
export function decodeLookupTable(account: AccountInfo | null): LookupTable | null {
  if (account === null || account.owner !== ADDRESS_LOOKUP_TABLE_PROGRAM) return null;
  const data = account.data;
  if (data.length < LOOKUP_TABLE_META_SIZE || (data.length - LOOKUP_TABLE_META_SIZE) % 32 !== 0) {
    return null;
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== 1) return null;
  const tag = data[21];
  if (tag !== 0 && tag !== 1) return null;
  const addresses: Address[] = [];
  for (let at = LOOKUP_TABLE_META_SIZE; at < data.length; at += 32) {
    addresses.push(addressDecoder.decode(data.subarray(at, at + 32)));
  }
  return {
    address: account.address,
    addresses,
    authority: tag === 1 ? addressDecoder.decode(data.subarray(22, 54)) : null,
    deactivated: view.getBigUint64(4, true) !== U64_MAX,
    lastExtendedSlot: view.getBigUint64(12, true),
  };
}

/** Each table in order; null for one that is missing or malformed. */
export async function fetchLookupTables(
  reads: Pick<Reads, "getMultipleAccounts">,
  tables: readonly Address[],
): Promise<(LookupTable | null)[]> {
  const accounts = await reads.getMultipleAccounts(tables);
  return accounts.map((account) => decodeLookupTable(account));
}
