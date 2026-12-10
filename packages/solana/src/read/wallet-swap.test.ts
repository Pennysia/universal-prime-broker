import { address } from "@solana/kit";
import { mint, unixMs } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { addr, mintOf, snapshot } from "../balance/test-helpers";
import { SPL_ACCOUNT_RENT, WSOL_MINT } from "../constants";
import { parseTransaction } from "../rpc/transactions";
import type { BalanceSnapshot, ParsedTx } from "../types";
import { parseWalletSwap } from "./wallet-swap";

const DIR = new URL("../rpc/fixtures/", import.meta.url);
function captured(name: string): ParsedTx {
  const a = loadFixture(DIR, name) as { result: { transaction: { signatures: string[] } } };
  return parseTransaction(a.result as never, a.result.transaction.signatures[0] ?? "");
}

const WALLET = addr(1);
const ATA_A = addr(2);
const ATA_B = addr(3);
const SPONSOR = addr(8);
const A = mintOf(10);
const B = mintOf(11);
const SOL = 1_000_000_000n;

function tx(balances: BalanceSnapshot, signers = [WALLET], failed = false): ParsedTx {
  return {
    signature: "sig",
    slot: 1n,
    blockTime: unixMs(1_765_000_000_000),
    version: 0,
    failed,
    feePayer: balances.accountKeys[0] ?? WALLET,
    signers,
    balances,
    instructions: [],
    inner: [],
    logs: [],
  };
}

describe("parseWalletSwap", () => {
  it("reads a captured Jupiter buy: SOL in the swap path, the token out, fee lines", () => {
    const t = captured("tx-jupiter-buy-v0.capture-2026-12-11.json");
    const result = parseWalletSwap(t, t.feePayer);
    if (!result.ok) throw new Error(result.skip);
    // Exactly the lamports wrapped into the wSOL account for the swap.
    expect(result.swap.sell).toEqual({ mint: WSOL_MINT, raw: 1_207_384n, decimals: 9 });
    expect(result.swap.buy).toEqual({
      mint: mint("D7MyAD7k3AqJpg4uxjUcmL51EDHrEsJxkjUynsxcpump"),
      raw: 1_355_270_571n,
      decimals: 6,
    });
    expect(result.swap.fees.map((f) => [f.kind, f.amount.raw, f.payer])).toEqual([
      ["base", 5_000n, "wallet"],
      ["priority", 1_393n, "wallet"],
    ]);
    expect(result.swap.sponsored).toBe(false);
  });

  it("reads a captured version 1 sell: SOL out of the swap gross of fee and tip", () => {
    const t = captured("tx-router-sell-v1.capture-2026-12-11.json");
    const result = parseWalletSwap(t, t.feePayer);
    if (!result.ok) throw new Error(result.skip);
    expect(result.swap.buy).toEqual({ mint: WSOL_MINT, raw: 12_334_451_930n, decimals: 9 });
    expect(result.swap.sell.raw).toBe(6_677_368_087_013n);
    expect(result.swap.fees.find((f) => f.kind === "tip")).toMatchObject({
      to: address("4TQLFNWK8AovT1gFvda5jfw2oJeRMKEmw7aH6MGBJ3or"),
      amount: { raw: 10_000n },
    });
  });

  it("a sponsored transaction: the fee is listed as paid by another account", () => {
    const balances = snapshot(
      [
        { key: SPONSOR, pre: SOL, post: SOL - 5_000n },
        { key: WALLET, pre: SOL, post: SOL },
        { key: ATA_A, pre: SPL_ACCOUNT_RENT, post: SPL_ACCOUNT_RENT },
        { key: ATA_B, pre: SPL_ACCOUNT_RENT, post: SPL_ACCOUNT_RENT },
      ],
      [
        { index: 2, mint: A, owner: WALLET, pre: 100n, post: 0n },
        { index: 3, mint: B, owner: WALLET, pre: 0n, post: 7n },
      ],
    );
    const result = parseWalletSwap(tx(balances, [SPONSOR, WALLET]), WALLET);
    if (!result.ok) throw new Error(result.skip);
    expect(result.swap.sell.raw).toBe(100n);
    expect(result.swap.buy.raw).toBe(7n);
    expect(result.swap.sponsored).toBe(true);
    expect(result.swap.fees).toEqual([
      expect.objectContaining({
        kind: "base",
        payer: "other",
        amount: { mint: WSOL_MINT, raw: 5_000n },
      }),
    ]);
  });

  it("skips a transfer, a multi-leg transaction, no change, a failed one and a non-signer", () => {
    const send = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL - 5_000n },
        { key: ATA_A, pre: SPL_ACCOUNT_RENT, post: SPL_ACCOUNT_RENT },
      ],
      [{ index: 1, mint: A, owner: WALLET, pre: 100n, post: 40n }],
    );
    expect(parseWalletSwap(tx(send), WALLET)).toEqual({ ok: false, skip: "transfer" });
    const multi = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL / 2n - 5_000n },
        { key: ATA_A, pre: SPL_ACCOUNT_RENT, post: SPL_ACCOUNT_RENT },
        { key: ATA_B, pre: SPL_ACCOUNT_RENT, post: SPL_ACCOUNT_RENT },
      ],
      [
        { index: 1, mint: A, owner: WALLET, pre: 0n, post: 5n },
        { index: 2, mint: B, owner: WALLET, pre: 0n, post: 9n },
      ],
    );
    expect(parseWalletSwap(tx(multi), WALLET)).toEqual({ ok: false, skip: "multi_leg" });
    const idle = snapshot([{ key: WALLET, pre: SOL, post: SOL - 5_000n }], []);
    expect(parseWalletSwap(tx(idle), WALLET)).toEqual({ ok: false, skip: "no_change" });
    expect(parseWalletSwap(tx(multi, [WALLET], true), WALLET)).toEqual({
      ok: false,
      skip: "failed_tx",
    });
    expect(parseWalletSwap(tx(multi, [SPONSOR]), WALLET)).toEqual({
      ok: false,
      skip: "not_signer",
    });
  });

  it("will not read the SOL leg when the wallet paid a fee the node did not report", () => {
    const balances = snapshot([{ key: WALLET, pre: SOL, post: SOL - 5_000n }], [], null);
    expect(parseWalletSwap(tx(balances), WALLET)).toEqual({ ok: false, skip: "amount_unsafe" });
  });
});
