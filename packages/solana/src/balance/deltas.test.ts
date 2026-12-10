import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { SPL_ACCOUNT_RENT, WSOL_MINT } from "../constants";
import { parseTransaction } from "../rpc/transactions";
import { lamportDelta, ownerDeltas, tokenDeltas } from "./deltas";
import { addr, mintOf, snapshot } from "./test-helpers";

const WALLET = addr(1);
const WSOL_ATA = addr(2);
const USDC_ATA = addr(3);
const POOL = addr(4);
const USDC = mintOf(10);
const RENT = SPL_ACCOUNT_RENT;
const SOL = 1_000_000_000n;

describe("tokenDeltas", () => {
  it("counts a missing side as zero, by account index", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: 5n * SOL, post: 5n * SOL },
        { key: USDC_ATA, pre: 0n, post: RENT },
        { key: POOL, pre: RENT, post: RENT },
      ],
      [
        { index: 1, mint: USDC, owner: WALLET, post: 7_000_000n },
        { index: 2, mint: USDC, owner: POOL, pre: 9_000_000n, post: 2_000_000n },
      ],
    );
    expect(tokenDeltas(s).map((d) => [d.index, d.delta, d.pre])).toEqual([
      [1, 7_000_000n, null],
      [2, -7_000_000n, 9_000_000n],
    ]);
    expect(lamportDelta(s, 1)).toBe(RENT);
  });
});

describe("ownerDeltas", () => {
  it("wSOL created and closed in the transaction: SOL out, token in", () => {
    // Sell 1 SOL: wrap into a new wSOL ATA, swap, close it. The ATA has no token balance
    // before or after; its rent comes back in the same transaction.
    const s = snapshot(
      [
        { key: WALLET, pre: 10n * SOL, post: 9n * SOL - 5_000n },
        { key: WSOL_ATA, pre: 0n, post: 0n },
        { key: USDC_ATA, pre: RENT, post: RENT },
      ],
      [{ index: 2, mint: USDC, owner: WALLET, pre: 1_000_000n, post: 151_000_000n }],
    );
    expect(ownerDeltas(s, WALLET)).toEqual(
      new Map([
        [USDC, 150_000_000n],
        [WSOL_MINT, -(SOL + 5_000n)],
      ]),
    );
  });

  it("a pre-existing wSOL account closed: only the change counts, rent comes back", () => {
    // The wallet held 2 wSOL, sold 150 USDC for 1 SOL into that account, and the cleanup
    // closed it: lamports +2 SOL (old wSOL) +1 SOL (bought) +rent −fee; wSOL −2 SOL.
    const s = snapshot(
      [
        { key: WALLET, pre: 10n * SOL, post: 13n * SOL + RENT - 5_000n },
        { key: WSOL_ATA, pre: 2n * SOL + RENT, post: 0n },
        { key: USDC_ATA, pre: RENT, post: RENT },
      ],
      [
        { index: 1, mint: WSOL_MINT, owner: WALLET, pre: 2n * SOL },
        { index: 2, mint: USDC, owner: WALLET, pre: 200_000_000n, post: 50_000_000n },
      ],
    );
    expect(ownerDeltas(s, WALLET)).toEqual(
      new Map([
        [WSOL_MINT, SOL + RENT - 5_000n],
        [USDC, -150_000_000n],
      ]),
    );
  });

  it("the input account closed: its whole balance counts as sold", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL + RENT - 5_000n },
        { key: USDC_ATA, pre: RENT, post: 0n },
      ],
      [{ index: 1, mint: USDC, owner: WALLET, pre: 42_000_000n }],
    );
    expect(ownerDeltas(s, WALLET).get(USDC)).toBe(-42_000_000n);
    expect(ownerDeltas(s, WALLET).get(WSOL_MINT)).toBe(RENT - 5_000n);
  });

  it("only counts accounts the owner holds, and leaves out unchanged mints", () => {
    const s = snapshot(
      [{ key: WALLET, pre: SOL, post: SOL }],
      [
        { index: 0, mint: USDC, owner: POOL, pre: 1n, post: 9n },
        { index: 1, mint: mintOf(11), owner: WALLET, pre: 5n, post: 5n },
      ],
    );
    expect(ownerDeltas(s, WALLET).size).toBe(0);
  });

  it("reads a real Jupiter buy: SOL out, one token in", () => {
    const answer = loadFixture(
      new URL("../rpc/fixtures/", import.meta.url),
      "tx-jupiter-buy-v0.capture-2026-12-11.json",
    ) as { result: { transaction: { signatures: string[] } } };
    const tx = parseTransaction(
      answer.result as never,
      answer.result.transaction.signatures[0] ?? "",
    );
    const deltas = ownerDeltas(tx.balances, tx.feePayer);
    expect(deltas.size).toBe(2);
    expect((deltas.get(WSOL_MINT) ?? 0n) < 0n).toBe(true);
    const [bought] = [...deltas].filter(([m]) => m !== WSOL_MINT);
    expect((bought?.[1] ?? 0n) > 0n).toBe(true);
  });
});
