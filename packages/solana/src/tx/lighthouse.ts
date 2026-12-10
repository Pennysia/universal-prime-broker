/**
 * Lighthouse v2.0.0 (immutable program, see constants.ts), encoded by hand from the program's
 * Borsh layout: the guard snapshots a token account's amount into a memory PDA before the swap,
 * asserts the change after it, then closes the memory and refunds its rent.
 *
 *   MemoryWrite  0  id u8, bump u8, write_offset CompactU64 (0), WriteType::AccountData (0)
 *                   {offset u16 LE = 64, length u16 LE = 8}
 *                   accounts: program r, system r, payer ws, memory w, source r
 *   AssertAccountDelta 4  log_level u8 (0 silent), AccountDeltaAssertion::Data (1)
 *                   {a_offset CompactU64 = 0, b_offset CompactU64 = 64,
 *                    DataValueDeltaAssertion::U64 (6) {value i128 LE, operator u8 = 4 (≥)}}
 *                   accounts: memory r (a, before), token account r (b, after)
 *                   passes when b.amount − a.amount ≥ value
 *   MemoryClose  1  id u8, bump u8; accounts: program r, payer ws, memory w
 *
 * Memory PDA seeds: ["memory", payer, [id]], with the canonical bump in the data.
 * Each encoder has a decoder that accepts exactly the bytes the encoder writes and nothing else.
 */
import { type Address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { LIGHTHOUSE_PROGRAM, SYSTEM_PROGRAM } from "../constants";
import type { Ix } from "../types";

export const LIGHTHOUSE_IX = { memoryWrite: 0, memoryClose: 1, assertAccountDelta: 4 } as const;
/** SPL Token / Token-2022 account: mint (32), owner (32), amount (u64 LE). */
export const TOKEN_AMOUNT_OFFSET = 64;
const U64_BYTES = 8;
const WRITE_ACCOUNT_DATA = 0;
const LOG_SILENT = 0;
const DELTA_DATA = 1;
const DELTA_U64 = 6;
/** IntegerOperator::GreaterThanOrEqual. */
export const OP_GTE = 4;

const U64_MAX = 2n ** 64n - 1n;
/** A u64 amount can change by at most ±(2^64 − 1); a bound outside that is a bug. */
const DELTA_MIN = -U64_MAX;
const DELTA_MAX = U64_MAX;

/** Memory ids: 0 guards the input account, 1 the output account. */
export type MemoryId = 0 | 1;

export interface Memory {
  id: MemoryId;
  address: Address;
  bump: number;
}

const encoder = getAddressEncoder();
const MEMORY_SEED = new TextEncoder().encode("memory");

export async function deriveMemory(payer: Address, id: MemoryId): Promise<Memory> {
  const [address, bump] = await getProgramDerivedAddress({
    programAddress: LIGHTHOUSE_PROGRAM,
    seeds: [MEMORY_SEED, encoder.encode(payer), Uint8Array.of(id)],
  });
  return { id, address, bump };
}

const WRITE_TAIL = [
  0, // write_offset 0 (CompactU64)
  WRITE_ACCOUNT_DATA,
  TOKEN_AMOUNT_OFFSET & 0xff,
  TOKEN_AMOUNT_OFFSET >> 8,
  U64_BYTES,
  0,
];
/** CompactU64 (LEB128) of 0 and of 64 are both one byte. */
const ASSERT_HEAD = [LIGHTHOUSE_IX.assertAccountDelta, LOG_SILENT, DELTA_DATA, 0, 64, DELTA_U64];
const ASSERT_LENGTH = ASSERT_HEAD.length + 16 + 1;

function i128le(value: bigint): number[] {
  let v = BigInt.asUintN(128, value);
  const out: number[] = [];
  for (let i = 0; i < 16; i += 1) {
    out.push(Number(v & 0xffn));
    v >>= 8n;
  }
  return out;
}

function readI128(data: Uint8Array, at: number): bigint {
  let v = 0n;
  for (let i = 15; i >= 0; i -= 1) v = (v << 8n) | BigInt(data[at + i] ?? 0);
  return BigInt.asIntN(128, v);
}

function sameBytes(data: Uint8Array, at: number, expected: readonly number[]): boolean {
  return expected.every((b, i) => data[at + i] === b);
}

/** Snapshot `source`'s token amount into `memory` (payer = the wallet). */
export function memoryWrite(payer: Address, memory: Memory, source: Address): Ix {
  return {
    programAddress: LIGHTHOUSE_PROGRAM,
    accounts: [
      { address: LIGHTHOUSE_PROGRAM, role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: payer, role: "ws" },
      { address: memory.address, role: "w" },
      { address: source, role: "r" },
    ],
    data: Uint8Array.from([LIGHTHOUSE_IX.memoryWrite, memory.id, memory.bump, ...WRITE_TAIL]),
  };
}

/** Fail unless `account`'s amount minus the snapshot in `memory` is ≥ `min` (may be negative). */
export function assertTokenDelta(memory: Address, account: Address, min: bigint): Ix {
  if (min < DELTA_MIN || min > DELTA_MAX) throw new RangeError("assertTokenDelta: out of range");
  return {
    programAddress: LIGHTHOUSE_PROGRAM,
    accounts: [
      { address: memory, role: "r" },
      { address: account, role: "r" },
    ],
    data: Uint8Array.from([...ASSERT_HEAD, ...i128le(min), OP_GTE]),
  };
}

export function memoryClose(payer: Address, memory: Memory): Ix {
  return {
    programAddress: LIGHTHOUSE_PROGRAM,
    accounts: [
      { address: LIGHTHOUSE_PROGRAM, role: "r" },
      { address: payer, role: "ws" },
      { address: memory.address, role: "w" },
    ],
    data: Uint8Array.of(LIGHTHOUSE_IX.memoryClose, memory.id, memory.bump),
  };
}

function idOf(byte: number | undefined): MemoryId | null {
  return byte === 0 || byte === 1 ? byte : null;
}

/** {id, bump} of a token-amount MemoryWrite exactly as we encode it; else null. */
export function readMemoryWrite(data: Uint8Array): { id: MemoryId; bump: number } | null {
  if (data.length !== 3 + WRITE_TAIL.length || data[0] !== LIGHTHOUSE_IX.memoryWrite) return null;
  const id = idOf(data[1]);
  const bump = data[2];
  if (id === null || bump === undefined || !sameBytes(data, 3, WRITE_TAIL)) return null;
  return { id, bump };
}

/** The bound of a token-amount AssertAccountDelta (≥) exactly as we encode it; else null. */
export function readAssertTokenDelta(data: Uint8Array): bigint | null {
  if (data.length !== ASSERT_LENGTH || !sameBytes(data, 0, ASSERT_HEAD)) return null;
  if (data[ASSERT_LENGTH - 1] !== OP_GTE) return null;
  const value = readI128(data, ASSERT_HEAD.length);
  return value < DELTA_MIN || value > DELTA_MAX ? null : value;
}

export function readMemoryClose(data: Uint8Array): { id: MemoryId; bump: number } | null {
  if (data.length !== 3 || data[0] !== LIGHTHOUSE_IX.memoryClose) return null;
  const id = idOf(data[1]);
  const bump = data[2];
  return id === null || bump === undefined ? null : { id, bump };
}
