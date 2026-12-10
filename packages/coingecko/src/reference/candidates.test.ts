import { type Mint, mint } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import type { PoolInfo } from "../types";
import { candidatePools, holdsBoth, pairPools } from "./candidates";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const addr = (i: number) => base58Encode(new Uint8Array(32).fill(100 + i));
const pool = (i: number, base: Mint, quote: Mint): PoolInfo => ({
  address: addr(i),
  dex: "dex",
  base,
  quote,
  reserveUsd: null,
});

// JUP's pools as ranked by GeckoTerminal.
const P0 = pool(0, JUP, SOL);
const P1 = pool(1, JUP, USDC);
const P2 = pool(2, SOL, JUP);
const P3 = pool(3, JUP, USDC);
const P4 = pool(4, JUP, SOL);
const JUP_POOLS = [P0, P1, P2, P3, P4];

describe("candidatePools", () => {
  it.each([
    [
      "no tx match, no pin: top 3",
      [],
      null,
      [
        [P0, "top"],
        [P1, "top"],
        [P2, "top"],
      ],
    ],
    [
      "pool in the swap's keys first",
      [addr(4), "other"],
      null,
      [
        [P4, "in_tx"],
        [P0, "top"],
        [P1, "top"],
        [P2, "top"],
      ],
    ],
    [
      "then the pinned pool",
      [addr(4)],
      addr(3),
      [
        [P4, "in_tx"],
        [P3, "pinned"],
        [P0, "top"],
        [P1, "top"],
        [P2, "top"],
      ],
    ],
    [
      "a pinned pool already in the swap is listed once",
      [addr(1)],
      addr(1),
      [
        [P1, "in_tx"],
        [P0, "top"],
        [P2, "top"],
      ],
    ],
  ] as const)("%s", (_name, keys, pinned, expected) => {
    const got = candidatePools(JUP, JUP_POOLS, keys, pinned);
    expect(got.map((c) => [c.pool, c.origin])).toEqual(expected);
  });

  it("keeps a pinned pool the list does not show, without pool info", () => {
    const got = candidatePools(JUP, JUP_POOLS, [], addr(9));
    expect(got[0]).toEqual({ address: addr(9), origin: "pinned", pool: null });
  });

  it("ignores listed pools that do not hold the mint", () => {
    const got = candidatePools(USDC, [P0, P1], [addr(0)], null);
    expect(got.map((c) => c.address)).toEqual([addr(1)]);
  });
});

describe("pairPools", () => {
  const SOL_POOLS = [pool(10, SOL, USDC), P2, P0];

  it("finds pools holding both mints from either list, in the swap first", () => {
    const got = pairPools(JUP, SOL, JUP_POOLS, SOL_POOLS, [addr(4)], [null, null]);
    expect(got.map((c) => [c.address, c.origin])).toEqual([
      [addr(4), "in_tx"],
      [addr(0), "top"],
      [addr(2), "top"],
    ]);
    expect(got.every((c) => c.pool !== null && holdsBoth(c.pool, JUP, SOL))).toBe(true);
  });

  it("admits a pinned pool only when a list shows it holds both mints", () => {
    const got = pairPools(JUP, SOL, JUP_POOLS, SOL_POOLS, [], [addr(4), addr(1)]);
    expect(got.map((c) => [c.address, c.origin])).toEqual([
      [addr(4), "pinned"],
      [addr(0), "top"],
      [addr(2), "top"],
    ]);
  });

  it("finds no pair when no pool holds both", () => {
    expect(pairPools(USDC, SOL, [P1, P3], [pool(11, SOL, JUP)], [], [null])).toEqual([]);
    expect(holdsBoth(P0, JUP, JUP)).toBe(false);
  });
});
