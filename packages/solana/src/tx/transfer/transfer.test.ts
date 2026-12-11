import type { Address } from "@solana/kit";
import { lamports, mint, raw } from "@upb/core/model/amount";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import {
  SPL_ACCOUNT_RENT,
  TOKEN_2022_ACCOUNT_RENT,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../../constants";
import type { AccountInfo } from "../../types";
import { reasonOf } from "../refuse";
import { BLOCKHASH, systemAccount, tokenAccount } from "../testing";
import { buildWithdrawTx } from "./build";
import { verifyTransferSimulation } from "./effects";
import { checkTransferPolicy } from "./policy";
import { makeMintAccount, makeTransferSim } from "./testing";
import { RENT_EXEMPT_EMPTY_LAMPORTS, transferNetworkFee } from "./types";

const SENDER = testKeypair(11).wallet as string as Address;
const RECIPIENT = testKeypair(22).wallet as string as Address;
const USDC_MINT = mint(testKeypair(44).wallet);
const T22_MINT = mint(testKeypair(55).wallet);

async function expectRefusal(fn: () => unknown | Promise<unknown>, reason: string) {
  let caught: unknown = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).not.toBeNull();
  expect(reasonOf(caught)).toBe(reason);
}

describe("transfer builder + policy + effects", () => {
  it("builds, policy-checks, and simulates a native SOL withdraw", async () => {
    const amount = raw(1_000_000_000n);
    const built = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: WSOL_MINT,
      amount,
      blockhash: BLOCKHASH,
      token: null,
      senderLamports: lamports(5_000_000_000n),
    });
    const policy = await checkTransferPolicy(built.message, built.expected);
    expect(policy.fee).toBe(transferNetworkFee(false));
    expect(policy.writable).toEqual([SENDER, RECIPIENT]);

    const pre = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 5_000_000_000n)],
      [RECIPIENT, systemAccount(RECIPIENT, 1_000_000n)],
    ]);
    const post = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 5_000_000_000n - amount - policy.fee)],
      [RECIPIENT, systemAccount(RECIPIENT, 1_000_000n + amount)],
    ]);
    const sim = makeTransferSim(built.message, pre, post, built.writable, policy.fee);
    const effects = verifyTransferSimulation(sim, built.expected, {
      requested: built.writable,
      preState: pre,
    });
    expect(effects.recipientAmountDelta).toBe(amount);
    expect(effects.senderSolDelta).toBe(-(amount + policy.fee));
  });

  it("enforces SOL rent reserve and allows explicit drain-to-zero", async () => {
    const fee = transferNetworkFee(false);
    const balance = lamports(2_000_000n);
    await expectRefusal(
      () =>
        buildWithdrawTx({
          wallet: SENDER,
          recipient: RECIPIENT,
          mint: WSOL_MINT,
          amount: raw(balance - fee - 500_000n),
          blockhash: BLOCKHASH,
          token: null,
          senderLamports: balance,
        }),
      "below_rent_reserve",
    );
    await expectRefusal(
      () =>
        buildWithdrawTx({
          wallet: SENDER,
          recipient: RECIPIENT,
          mint: WSOL_MINT,
          amount: raw(balance - fee),
          blockhash: BLOCKHASH,
          token: null,
          senderLamports: balance,
        }),
      "below_rent_reserve",
    );
    const drain = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: WSOL_MINT,
      amount: raw(balance - fee),
      blockhash: BLOCKHASH,
      token: null,
      senderLamports: balance,
      allowDrainToZero: true,
    });
    await checkTransferPolicy(drain.message, drain.expected);
    const exact = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: WSOL_MINT,
      amount: raw(balance - fee - RENT_EXEMPT_EMPTY_LAMPORTS),
      blockhash: BLOCKHASH,
      token: null,
      senderLamports: balance,
    });
    await checkTransferPolicy(exact.message, exact.expected);
  });

  it("builds, policy-checks, and simulates SPL withdraw with recipient ATA creation", async () => {
    const amount = raw(250_000_000n);
    const mintAcc = makeMintAccount(USDC_MINT as string as Address, TOKEN_PROGRAM, 6);
    const built = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: USDC_MINT,
      amount,
      blockhash: BLOCKHASH,
      token: { program: "spl-token", decimals: 6, createRecipientAta: true, mintAccount: mintAcc },
      senderLamports: lamports(10_000_000n),
    });
    const policy = await checkTransferPolicy(built, built.expected);
    const src = built.expected.token?.sourceAta as Address;
    const dst = built.expected.token?.destinationAta as Address;

    const pre = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 10_000_000n)],
      [src, tokenAccount(src, { mint: USDC_MINT, owner: SENDER, amount: 500_000_000n })],
      [dst, null],
    ]);
    const post = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 10_000_000n - policy.fee - SPL_ACCOUNT_RENT)],
      [src, tokenAccount(src, { mint: USDC_MINT, owner: SENDER, amount: 250_000_000n })],
      [dst, tokenAccount(dst, { mint: USDC_MINT, owner: RECIPIENT, amount }, SPL_ACCOUNT_RENT)],
    ]);
    const sim = makeTransferSim(built.message, pre, post, built.writable, policy.fee, {
      unitsConsumed: 38_000n,
    });
    const effects = verifyTransferSimulation(sim, built.expected, {
      requested: built.writable,
      preState: pre,
    });
    expect(effects.recipientAmountDelta).toBe(amount);
    expect(effects.senderSolDelta).toBe(-(policy.fee + SPL_ACCOUNT_RENT));
  });

  it("supports Token-2022 safe extensions and refuses unsafe extensions", async () => {
    const safeMint = makeMintAccount(T22_MINT as string as Address, TOKEN_2022_PROGRAM, 6, [
      { id: 18, body: new Uint8Array(64) },
    ]);
    const built = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: T22_MINT,
      amount: raw(100n),
      blockhash: BLOCKHASH,
      token: {
        program: "token-2022",
        decimals: 6,
        createRecipientAta: false,
        mintAccount: safeMint,
      },
      senderLamports: lamports(5_000_000n),
    });
    const policy = await checkTransferPolicy(built, built.expected);
    const src = built.expected.token?.sourceAta as Address;
    const dst = built.expected.token?.destinationAta as Address;
    const pre = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 5_000_000n)],
      [
        src,
        tokenAccount(
          src,
          { mint: T22_MINT, owner: SENDER, amount: 500n, t22: true },
          TOKEN_2022_ACCOUNT_RENT,
        ),
      ],
      [
        dst,
        tokenAccount(
          dst,
          { mint: T22_MINT, owner: RECIPIENT, amount: 10n, t22: true },
          TOKEN_2022_ACCOUNT_RENT,
        ),
      ],
    ]);
    const post = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 5_000_000n - policy.fee)],
      [
        src,
        tokenAccount(
          src,
          { mint: T22_MINT, owner: SENDER, amount: 400n, t22: true },
          TOKEN_2022_ACCOUNT_RENT,
        ),
      ],
      [
        dst,
        tokenAccount(
          dst,
          { mint: T22_MINT, owner: RECIPIENT, amount: 110n, t22: true },
          TOKEN_2022_ACCOUNT_RENT,
        ),
      ],
    ]);
    const sim = makeTransferSim(built.message, pre, post, built.writable, policy.fee);
    expect(
      verifyTransferSimulation(sim, built.expected, { requested: built.writable, preState: pre })
        .recipientAmountDelta,
    ).toBe(100n);

    for (const id of [1, 9, 12, 14, 26, 999]) {
      const badMint = makeMintAccount(T22_MINT as string as Address, TOKEN_2022_PROGRAM, 6, [
        { id, body: new Uint8Array(64) },
      ]);
      await expectRefusal(
        () =>
          buildWithdrawTx({
            wallet: SENDER,
            recipient: RECIPIENT,
            mint: T22_MINT,
            amount: raw(100n),
            blockhash: BLOCKHASH,
            token: {
              program: "token-2022",
              decimals: 6,
              createRecipientAta: false,
              mintAccount: badMint,
            },
          }),
        "unsupported_mint",
      );
    }
  });
});
