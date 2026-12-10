import { address } from "@solana/kit";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import {
  ATA_PROGRAM,
  JITO_TIP_ACCOUNTS,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../constants";
import { parseTransaction } from "../rpc/transactions";
import type { ParsedIx } from "../types";
import { addr, mintOf, parsedIx, snapshot } from "./test-helpers";
import { feeTransfers, totalLamports } from "./transfers";

const WALLET = addr(1);
const WSOL_ATA = addr(2);
const TOKEN_ATA = addr(3);
const POOL = addr(4);
const BOT_FEE = addr(5);
const ROUTER = addr(6);
const JITO = JITO_TIP_ACCOUNTS[0] ?? addr(7);
const SOL = 1_000_000_000n;

const transfer = (to: typeof WALLET, lamports: bigint, height = 1) =>
  parsedIx(
    SYSTEM_PROGRAM,
    "transfer",
    { source: WALLET, destination: to, lamports: Number(lamports) },
    height,
  );

describe("feeTransfers", () => {
  it("a bot buy with a 1 % fee and a Jito tip: one third-party line, one tip, swap path untouched", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: 10n * SOL, post: 10n * SOL - SOL - SOL / 100n - 1_000_000n - 5_000n },
        { key: WSOL_ATA, pre: 0n, post: 0n },
        { key: TOKEN_ATA, pre: 2_039_280n, post: 2_039_280n },
        { key: POOL, pre: 50n * SOL, post: 51n * SOL },
        { key: BOT_FEE, pre: SOL, post: SOL + SOL / 100n },
        { key: JITO, pre: SOL, post: SOL + 1_000_000n },
      ],
      [{ index: 2, mint: mintOf(30), owner: WALLET, pre: 0n, post: 777n }],
    );
    const router: ParsedIx = {
      programId: ROUTER,
      accounts: [WALLET, POOL],
      parsed: null,
      data: "1",
      stackHeight: 1,
    };
    const top = [
      parsedIx(ATA_PROGRAM, "createIdempotent", {
        source: WALLET,
        account: WSOL_ATA,
        wallet: WALLET,
        mint: WSOL_MINT,
      }),
      transfer(WSOL_ATA, SOL),
      router,
      transfer(BOT_FEE, SOL / 100n),
      transfer(JITO, 1_000_000n),
      parsedIx(TOKEN_PROGRAM, "closeAccount", {
        account: WSOL_ATA,
        destination: WALLET,
        owner: WALLET,
      }),
    ];
    const inner = [{ index: 2, instructions: [transfer(POOL, SOL, 2)] }];
    const fees = feeTransfers(s, WALLET, top, inner);
    expect(fees).toEqual([
      { kind: "third_party", to: BOT_FEE, lamports: SOL / 100n, service: null },
      { kind: "tip", to: JITO, lamports: 1_000_000n, service: "Jito" },
    ]);
    expect(totalLamports(fees)).toBe(SOL / 100n + 1_000_000n);
  });

  it("counts a tip paid from inside a router, but no other inner transfer", () => {
    const s = snapshot([{ key: WALLET, pre: SOL, post: SOL }], []);
    const inner = [{ index: 0, instructions: [transfer(JITO, 50_000n, 2), transfer(POOL, 9n, 2)] }];
    const top: ParsedIx[] = [
      { programId: ROUTER, accounts: [], parsed: null, data: "1", stackHeight: 1 },
    ];
    expect(feeTransfers(s, WALLET, top, inner).map((t) => t.kind)).toEqual(["tip"]);
  });

  it("ignores transfers the wallet does not send", () => {
    const s = snapshot([{ key: WALLET, pre: SOL, post: SOL }], []);
    const other = parsedIx(SYSTEM_PROGRAM, "transfer", {
      source: POOL,
      destination: BOT_FEE,
      lamports: 5,
    });
    expect(feeTransfers(s, WALLET, [other], [])).toEqual([]);
  });

  it("reads the Sender tip in the captured version 1 sell", () => {
    const answer = loadFixture(
      new URL("../rpc/fixtures/", import.meta.url),
      "tx-router-sell-v1.capture-2026-12-11.json",
    ) as { result: { transaction: { signatures: string[] } } };
    const tx = parseTransaction(
      answer.result as never,
      answer.result.transaction.signatures[0] ?? "",
    );
    expect(feeTransfers(tx.balances, tx.feePayer, tx.instructions, tx.inner)).toEqual([
      {
        kind: "tip",
        to: address("4TQLFNWK8AovT1gFvda5jfw2oJeRMKEmw7aH6MGBJ3or"),
        lamports: 10_000n,
        service: "Helius Sender",
      },
    ]);
  });
});
