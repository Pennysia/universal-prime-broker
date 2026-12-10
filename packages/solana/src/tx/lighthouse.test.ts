import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { LIGHTHOUSE_PROGRAM, SYSTEM_PROGRAM } from "../constants";
import {
  assertTokenDelta,
  deriveMemory,
  memoryClose,
  memoryWrite,
  readAssertTokenDelta,
  readMemoryClose,
  readMemoryWrite,
} from "./lighthouse";

const PAYER = address("4xbeoxDPTUeiaAvt5afxNtLHPYqUW7Xb3X4sK8sMvCqQ");
const SOURCE = address("He8qKNLhP1ufZn1nJVs9TUKQXfuTS7Xhzrf1YH8BpAjB");

/**
 * Memory PDAs for PAYER, computed independently with @solana/web3.js findProgramAddressSync
 * over ["memory", payer, [id]] on 2026-12-11.
 */
const MEMORY = {
  0: { address: "GoV44aGyE6J5TvZFqCZbVdX4NRFuJLiCVJjftKq9QYsx", bump: 253 },
  1: { address: "Datzpxag4Jz572n93MDmzmpkc3DnZJPWUptnYsCk7R5n", bump: 254 },
} as const;

const bytes = (data: Uint8Array) => Array.from(data);

describe("deriveMemory", () => {
  it.each([0, 1] as const)("id %i", async (id) => {
    const memory = await deriveMemory(PAYER, id);
    expect(memory).toEqual({ id, address: MEMORY[id].address, bump: MEMORY[id].bump });
  });
});

describe("golden bytes", () => {
  it.each([0, 1] as const)("MemoryWrite id %i", async (id) => {
    const memory = await deriveMemory(PAYER, id);
    const ix = memoryWrite(PAYER, memory, SOURCE);
    expect(ix.programAddress).toBe(LIGHTHOUSE_PROGRAM);
    expect(bytes(ix.data)).toEqual([0, id, MEMORY[id].bump, 0, 0, 64, 0, 8, 0]);
    expect(ix.accounts).toEqual([
      { address: LIGHTHOUSE_PROGRAM, role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: PAYER, role: "ws" },
      { address: MEMORY[id].address, role: "w" },
      { address: SOURCE, role: "r" },
    ]);
  });

  it.each([0, 1] as const)("MemoryClose id %i", async (id) => {
    const memory = await deriveMemory(PAYER, id);
    const ix = memoryClose(PAYER, memory);
    expect(bytes(ix.data)).toEqual([1, id, MEMORY[id].bump]);
    expect(ix.accounts).toEqual([
      { address: LIGHTHOUSE_PROGRAM, role: "r" },
      { address: PAYER, role: "ws" },
      { address: MEMORY[id].address, role: "w" },
    ]);
  });

  it("AssertAccountDelta, output floor (mem 1, ≥ +1,000,000)", async () => {
    const memory = await deriveMemory(PAYER, 1);
    const ix = assertTokenDelta(memory.address, SOURCE, 1_000_000n);
    expect(bytes(ix.data)).toEqual([
      4, 0, 1, 0, 64, 6, 0x40, 0x42, 0x0f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4,
    ]);
    expect(ix.accounts).toEqual([
      { address: MEMORY[1].address, role: "r" },
      { address: SOURCE, role: "r" },
    ]);
  });

  it("AssertAccountDelta, input bound (mem 0, ≥ −5,000,000,000)", async () => {
    const memory = await deriveMemory(PAYER, 0);
    const ix = assertTokenDelta(memory.address, SOURCE, -5_000_000_000n);
    // i128 LE of −0x12A05F200: two's complement, sign-extended with 0xff.
    expect(bytes(ix.data)).toEqual([
      4, 0, 1, 0, 64, 6, 0x00, 0x0e, 0xfa, 0xd5, 0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff, 0xff, 0xff, 0xff, 4,
    ]);
  });

  it("refuses a bound no u64 delta can reach", () => {
    expect(() => assertTokenDelta(PAYER, SOURCE, 2n ** 64n)).toThrow(RangeError);
    expect(() => assertTokenDelta(PAYER, SOURCE, -(2n ** 64n))).toThrow(RangeError);
  });
});

describe("decoders accept only our own encoding", () => {
  it("round-trips", async () => {
    const memory = await deriveMemory(PAYER, 1);
    expect(readMemoryWrite(memoryWrite(PAYER, memory, SOURCE).data)).toEqual({ id: 1, bump: 254 });
    expect(readMemoryClose(memoryClose(PAYER, memory).data)).toEqual({ id: 1, bump: 254 });
    for (const value of [1n, -1n, 0n, 2n ** 64n - 1n, -(2n ** 64n - 1n)]) {
      expect(readAssertTokenDelta(assertTokenDelta(PAYER, SOURCE, value).data)).toBe(value);
    }
  });

  it.each([
    ["write: another id", [0, 2, 254, 0, 0, 64, 0, 8, 0]],
    ["write: another offset", [0, 1, 254, 0, 0, 0, 0, 8, 0]],
    ["write: AccountInfoField", [0, 1, 254, 0, 1, 1]],
    ["write: trailing byte", [0, 1, 254, 0, 0, 64, 0, 8, 0, 0]],
    ["write: truncated", [0, 1, 254, 0, 0, 64, 0, 8]],
  ])("%s", (_name, data) => {
    expect(readMemoryWrite(Uint8Array.from(data))).toBeNull();
  });

  it.each([
    ["assert: ≤ instead of ≥", 5],
    ["assert: = instead of ≥", 0],
  ])("%s", (_name, op) => {
    const data = assertTokenDelta(PAYER, SOURCE, 10n).data.slice();
    data[22] = op;
    expect(readAssertTokenDelta(data)).toBeNull();
  });

  it("assert: another delta type, offset or length", () => {
    const base = assertTokenDelta(PAYER, SOURCE, 10n).data;
    for (const [at, value] of [
      [5, 7],
      [4, 72],
      [2, 0],
    ] as const) {
      const data = base.slice();
      data[at] = value;
      expect(readAssertTokenDelta(data)).toBeNull();
    }
    expect(readAssertTokenDelta(base.subarray(0, 22))).toBeNull();
    expect(readAssertTokenDelta(Uint8Array.from([...base, 0]))).toBeNull();
  });

  it("assert: a bound outside ±(2^64 − 1)", () => {
    const above = assertTokenDelta(PAYER, SOURCE, 0n).data.slice();
    above[14] = 1; // 2^64
    expect(readAssertTokenDelta(above)).toBeNull();
    const below = assertTokenDelta(PAYER, SOURCE, -1n).data.slice();
    below.fill(0, 6, 14); // −2^64
    expect(readAssertTokenDelta(below)).toBeNull();
  });

  it("close: wrong tag, id or length", () => {
    expect(readMemoryClose(Uint8Array.of(0, 1, 254))).toBeNull();
    expect(readMemoryClose(Uint8Array.of(1, 3, 254))).toBeNull();
    expect(readMemoryClose(Uint8Array.of(1, 1))).toBeNull();
  });
});
