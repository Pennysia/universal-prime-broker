import { lamports } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { addr, u64le } from "../balance/test-helpers";
import { ADDRESS_LOOKUP_TABLE_PROGRAM, SYSTEM_PROGRAM } from "../constants";
import type { AccountInfo } from "../types";
import { decodeLookupTable, fetchLookupTables } from "./alt";

/** Bytes of a lookup table: meta then keys addr(10..10+n). */
function tableBytes(
  n: number,
  options: { authority?: boolean; deactivation?: bigint } = {},
): number[] {
  const meta = [
    1,
    0,
    0,
    0,
    ...u64le(options.deactivation ?? 2n ** 64n - 1n),
    ...u64le(400_000_000n),
    3,
    options.authority ? 1 : 0,
    ...new Array(32).fill(options.authority ? 7 : 0),
    0,
    0,
  ];
  const keys = Array.from({ length: n }, (_, i) => new Array(32).fill(10 + i)).flat();
  return [...meta, ...keys];
}

function account(data: number[], owner = ADDRESS_LOOKUP_TABLE_PROGRAM): AccountInfo {
  return {
    address: addr(99),
    lamports: lamports(1n),
    owner,
    data: Uint8Array.from(data),
    executable: false,
    space: BigInt(data.length),
  };
}

describe("decodeLookupTable", () => {
  it("reads the meta and the keys from byte 56", () => {
    expect(tableBytes(0)).toHaveLength(56);
    expect(decodeLookupTable(account(tableBytes(3, { authority: true })))).toEqual({
      address: addr(99),
      addresses: [addr(10), addr(11), addr(12)],
      authority: addr(7),
      deactivated: false,
      lastExtendedSlot: 400_000_000n,
    });
    expect(decodeLookupTable(account(tableBytes(1, { deactivation: 5n })))?.deactivated).toBe(true);
  });

  it("refuses another owner, a wrong type, a ragged length and a missing account", () => {
    expect(decodeLookupTable(account(tableBytes(1), SYSTEM_PROGRAM))).toBeNull();
    const wrongType = tableBytes(1);
    wrongType[0] = 0;
    expect(decodeLookupTable(account(wrongType))).toBeNull();
    expect(decodeLookupTable(account([...tableBytes(1), 1]))).toBeNull();
    expect(decodeLookupTable(null)).toBeNull();
  });
});

describe("fetchLookupTables", () => {
  it("reads all tables with one call and keeps order", async () => {
    const calls: number[] = [];
    const tables = await fetchLookupTables(
      {
        getMultipleAccounts: async (list) => {
          calls.push(list.length);
          return list.map((a, i) => (i === 0 ? null : { ...account(tableBytes(2)), address: a }));
        },
      },
      [addr(50), addr(51)],
    );
    expect(calls).toEqual([2]);
    expect(tables[0]).toBeNull();
    expect(tables[1]?.address).toBe(addr(51));
    expect(tables[1]?.addresses).toEqual([addr(10), addr(11)]);
  });
});
