import { type Mint, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import type { PoolInfo } from "../types";
import { candidatePools, candidatesFor, holdsBoth, pairPools, usdValuePools } from "./candidates";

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

describe("usdValuePools", () => {
  // USDC's listing as seen live on 2026-12-11: pools against unreviewed tokens first.
  const FAKE = mint("H9SRWUjAP9ig638yCWmYXD93HicWsJMzcdrtVvWuz7Zw");
  const F0 = pool(10, FAKE, USDC);
  const F1 = pool(11, FAKE, USDC);
  const F2 = pool(12, FAKE, USDC);
  const F3 = pool(13, FAKE, USDC);
  const SOL_USDC = pool(14, SOL, USDC);
  const JUP_USDC = pool(15, JUP, USDC);
  const listing = [F0, F1, F2, F3, SOL_USDC, JUP_USDC];
  const asCandidates = (pools: PoolInfo[]) =>
    pools.map((p) => ({ address: p.address, origin: "top" as const, pool: p }));

  it("tries pools against reviewed tokens first, then the sell leg's candidates, at most 3", () => {
    const got = usdValuePools(USDC, listing, asCandidates([F0, F1, F2]));
    expect(got.map((c) => c.address)).toEqual([SOL_USDC.address, JUP_USDC.address, F0.address]);
  });

  it("keeps the sell leg's candidates when no pool pairs the mint with a reviewed token", () => {
    const got = usdValuePools(USDC, [F0, F1, F2, F3], asCandidates([F0, F1, F2]));
    expect(got.map((c) => c.address)).toEqual([F0.address, F1.address, F2.address]);
  });

  it("does not list a candidate twice", () => {
    const got = usdValuePools(USDC, [SOL_USDC], asCandidates([SOL_USDC, F0]));
    expect(got.map((c) => c.address)).toEqual([SOL_USDC.address, F0.address]);
  });
});

describe("candidatesFor: the derived dollar value's pools", () => {
  const FAKE = mint("H9SRWUjAP9ig638yCWmYXD93HicWsJMzcdrtVvWuz7Zw");
  const deep = (p: PoolInfo): PoolInfo => ({ ...p, reserveUsd: "5000000" });
  const thin = (p: PoolInfo): PoolInfo => ({ ...p, reserveUsd: "500" });

  it("lists the sold mint's deep pools against reviewed tokens first", () => {
    const fakes = [10, 11, 12].map((i) => deep(pool(i, FAKE, USDC)));
    const solUsdc = deep(pool(14, SOL, USDC));
    const thinJup = thin(pool(15, JUP, USDC));
    const got = candidatesFor(
      {
        fill: {
          signature: "s",
          wallet: wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"),
          blockTime: unixMs(1_796_904_000_000),
          sell: { mint: USDC, raw: raw(1_000_000n), decimals: 6 },
          buy: { mint: FAKE, raw: raw(1_000_000n), decimals: 6 },
          accountKeys: [],
        },
        ownSwaps: [],
        pinnedPools: new Map(),
      },
      { sell: [...fakes, thinJup, solUsdc], buy: [] },
    );
    expect(got.sell.map((c) => c.address)).toEqual(fakes.map((p) => p.address));
    // The thin JUP/USDC pool fails the reserve guard even though JUP is reviewed.
    expect(got.sellUsd?.map((c) => c.address)).toEqual([
      solUsdc.address,
      fakes[0]?.address,
      fakes[1]?.address,
    ]);
  });
});
