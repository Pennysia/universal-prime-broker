import type { Address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  SENDER_TIP_ACCOUNTS,
  SPL_ACCOUNT_RENT,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../constants";
import type { BalanceSnapshot, Ix, ParsedIx } from "../types";
import { deliveredBySwap, type SwapEvidence } from "./delivered";
import { ixToParsed } from "./known-ix";
import { addr, mintOf, parsedIx, snapshot, u64le } from "./test-helpers";

const WALLET = addr(1);
const WSOL_ATA = addr(2);
const USDC_ATA = addr(3);
const POOL = addr(4);
const ROUTER = addr(6);
const SPONSOR = addr(8);
const TIP = SENDER_TIP_ACCOUNTS[0] ?? addr(9);
const USDC = mintOf(10);
const SOL = 1_000_000_000n;
const RENT = SPL_ACCOUNT_RENT;
const FEE = 7_000n;

/** Sell 150 USDC for exactly 1 SOL into a wSOL account that already held 2 SOL, then close it. */
function solBuyBalances(fee: bigint | null, payer: Address = WALLET): BalanceSnapshot {
  const walletFee = payer === WALLET ? FEE : 0n;
  const accounts = [
    { key: WALLET, pre: 10n * SOL, post: 10n * SOL + 3n * SOL + RENT - walletFee - 5_000n },
    { key: WSOL_ATA, pre: 2n * SOL + RENT, post: 0n },
    { key: USDC_ATA, pre: RENT, post: RENT },
    { key: POOL, pre: 90n * SOL, post: 89n * SOL },
    { key: TIP, pre: SOL, post: SOL + 5_000n },
  ];
  if (payer !== WALLET) accounts.unshift({ key: payer, pre: SOL, post: SOL - FEE });
  const at = (key: Address) => accounts.findIndex((a) => a.key === key);
  return snapshot(
    accounts,
    [
      { index: at(WSOL_ATA), mint: WSOL_MINT, owner: WALLET, pre: 2n * SOL, decimals: 9 },
      { index: at(USDC_ATA), mint: USDC, owner: WALLET, pre: 200_000_000n, post: 50_000_000n },
    ],
    fee,
  );
}

const routerIx: ParsedIx = {
  programId: ROUTER,
  accounts: [WALLET, POOL],
  parsed: null,
  data: "2",
  stackHeight: 1,
};

/** The landed transaction as getTransaction(jsonParsed) shows it. */
function landed(balances: BalanceSnapshot): SwapEvidence {
  return {
    balances,
    instructions: [
      routerIx,
      parsedIx(TOKEN_PROGRAM, "closeAccount", {
        account: WSOL_ATA,
        destination: WALLET,
        owner: WALLET,
      }),
      parsedIx(SYSTEM_PROGRAM, "transfer", { source: WALLET, destination: TIP, lamports: 5_000 }),
    ],
    inner: [],
  };
}

/** The same swap as we compose it: our own instructions, decoded from raw bytes. */
function simulated(balances: BalanceSnapshot): SwapEvidence {
  const ours: Ix[] = [
    {
      programAddress: ROUTER,
      accounts: [
        { address: WALLET, role: "ws" },
        { address: POOL, role: "w" },
      ],
      data: Uint8Array.of(1),
    },
    {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: WSOL_ATA, role: "w" },
        { address: WALLET, role: "w" },
        { address: WALLET, role: "rs" },
      ],
      data: Uint8Array.of(9),
    },
    {
      programAddress: SYSTEM_PROGRAM,
      accounts: [
        { address: WALLET, role: "ws" },
        { address: TIP, role: "w" },
      ],
      data: Uint8Array.from([2, 0, 0, 0, ...u64le(5_000n)]),
    },
  ];
  return { balances, instructions: ours.map((ix) => ixToParsed(ix)), inner: [] };
}

describe("deliveredBySwap", () => {
  it("gives the same SOL for the simulation and the landed transaction", () => {
    const balances = solBuyBalances(FEE);
    expect(deliveredBySwap(landed(balances), WALLET, WSOL_MINT)).toEqual({ ok: true, raw: SOL });
    expect(deliveredBySwap(simulated(balances), WALLET, WSOL_MINT)).toEqual({ ok: true, raw: SOL });
  });

  it("gives the same token amount for both", () => {
    const balances = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL - FEE },
        { key: USDC_ATA, pre: RENT, post: RENT },
      ],
      [{ index: 1, mint: USDC, owner: WALLET, pre: 1n, post: 150_000_001n }],
      FEE,
    );
    for (const evidence of [landed(balances), simulated(balances)]) {
      expect(deliveredBySwap(evidence, WALLET, USDC)).toEqual({ ok: true, raw: 150_000_000n });
    }
  });

  it("does not add a fee another account paid (sponsored)", () => {
    const balances = solBuyBalances(FEE, SPONSOR);
    expect(deliveredBySwap(landed(balances), WALLET, WSOL_MINT)).toEqual({ ok: true, raw: SOL });
  });

  it("refuses to guess a missing fee for SOL; a sold mint is not delivered", () => {
    const balances = solBuyBalances(null);
    expect(deliveredBySwap(landed(balances), WALLET, WSOL_MINT)).toEqual({
      ok: false,
      reason: "fee_missing",
    });
    expect(deliveredBySwap(landed(balances), WALLET, USDC)).toEqual({
      ok: false,
      reason: "not_delivered",
    });
  });
});
