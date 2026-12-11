import type { Address } from "@solana/kit";
import { lamports, mint, raw } from "@upb/core/model/amount";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "../../constants";
import type { AccountInfo, Ix } from "../../types";
import { deriveAta } from "../ata";
import {
  createAtaIdempotent,
  setComputeUnitLimit,
  setComputeUnitPrice,
  systemTransfer,
  u64le,
} from "../builders";
import { compileV0 } from "../compile";
import { reasonOf } from "../refuse";
import { BLOCKHASH, systemAccount, tokenAccount } from "../testing";
import { buildWithdrawTx, transferCheckedIx } from "./build";
import { verifyTransferSimulation } from "./effects";
import { checkTransferPolicy } from "./policy";
import { makeTransferSim } from "./testing";
import {
  type ExpectedTransfer,
  TRANSFER_PRICE_MICROLAMPORTS,
  TRANSFER_SOL_COMPUTE_UNITS,
  TRANSFER_TOKEN_COMPUTE_UNITS,
  transferNetworkFee,
} from "./types";

const SENDER = testKeypair(11).wallet as string as Address;
const RECIPIENT = testKeypair(22).wallet as string as Address;
const ATTACKER = testKeypair(33).wallet as string as Address;
const USDC_MINT = mint(testKeypair(44).wallet);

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

describe("transfer attack tests", () => {
  it("refuses off-curve recipient (PDA), zero amount, and self-transfer", async () => {
    const pda = await deriveAta(RECIPIENT, USDC_MINT, TOKEN_PROGRAM);
    await expectRefusal(
      () =>
        buildWithdrawTx({
          wallet: SENDER,
          recipient: pda,
          mint: WSOL_MINT,
          amount: raw(1000n),
          blockhash: BLOCKHASH,
          token: null,
        }),
      "invalid_recipient",
    );
    await expectRefusal(
      () =>
        buildWithdrawTx({
          wallet: SENDER,
          recipient: RECIPIENT,
          mint: WSOL_MINT,
          amount: raw(0n),
          blockhash: BLOCKHASH,
          token: null,
        }),
      "invalid_amount",
    );
    await expectRefusal(
      () =>
        buildWithdrawTx({
          wallet: SENDER,
          recipient: SENDER,
          mint: WSOL_MINT,
          amount: raw(1000n),
          blockhash: BLOCKHASH,
          token: null,
        }),
      "self_transfer",
    );
  });

  it("refuses wrong recipient and inflated amount in policy", async () => {
    const expected: ExpectedTransfer = {
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: WSOL_MINT,
      amount: raw(1_000_000n),
      token: null,
      computeUnitLimit: TRANSFER_SOL_COMPUTE_UNITS,
      computeUnitPrice: TRANSFER_PRICE_MICROLAMPORTS,
    };
    const wrongRecipient = await buildWithdrawTx({
      wallet: SENDER,
      recipient: ATTACKER,
      mint: WSOL_MINT,
      amount: raw(1_000_000n),
      blockhash: BLOCKHASH,
      token: null,
    });
    await expectRefusal(
      () => checkTransferPolicy(wrongRecipient.message, expected),
      "unexpected_transfer_accounts",
    );

    const inflated = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: WSOL_MINT,
      amount: raw(9_000_000n),
      blockhash: BLOCKHASH,
      token: null,
    });
    await expectRefusal(() => checkTransferPolicy(inflated.message, expected), "amount_mismatch");
  });

  it("refuses extra hidden instruction and delegate / CloseAccount / SetAuthority injection", async () => {
    const built = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: USDC_MINT,
      amount: raw(500n),
      blockhash: BLOCKHASH,
      token: { program: "spl-token", decimals: 6, createRecipientAta: false },
    });
    const src = built.expected.token?.sourceAta as Address;

    const withHidden = compileV0({
      payer: SENDER,
      instructions: [...built.instructions, systemTransfer(SENDER, ATTACKER, 999_999n)],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    }).message;
    await expectRefusal(
      () => checkTransferPolicy(withHidden, built.expected),
      "unexpected_instruction_count",
    );

    const approveIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: src, role: "w" },
        { address: ATTACKER, role: "r" },
        { address: SENDER, role: "rs" },
      ],
      data: Uint8Array.from([4, ...u64le(999_999_999n)]),
    };
    const withApprove = compileV0({
      payer: SENDER,
      instructions: [
        setComputeUnitLimit(TRANSFER_TOKEN_COMPUTE_UNITS),
        setComputeUnitPrice(TRANSFER_PRICE_MICROLAMPORTS),
        approveIx,
      ],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    }).message;
    await expectRefusal(
      () => checkTransferPolicy(withApprove, built.expected),
      "forbidden_token_instruction",
    );

    const closeIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: src, role: "w" },
        { address: ATTACKER, role: "w" },
        { address: SENDER, role: "rs" },
      ],
      data: Uint8Array.of(9),
    };
    const withClose = compileV0({
      payer: SENDER,
      instructions: [...built.instructions, closeIx],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    }).message;
    await expectRefusal(
      () => checkTransferPolicy(withClose, built.expected),
      "forbidden_token_instruction",
    );

    const setAuthIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: src, role: "w" },
        { address: SENDER, role: "rs" },
      ],
      data: Uint8Array.of(6, 2, 0),
    };
    const withSetAuth = compileV0({
      payer: SENDER,
      instructions: [...built.instructions, setAuthIx],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    }).message;
    await expectRefusal(
      () => checkTransferPolicy(withSetAuth, built.expected),
      "forbidden_token_instruction",
    );
  });

  it("refuses foreign signer and wrong ATA create owner", async () => {
    const built = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: WSOL_MINT,
      amount: raw(50_000n),
      blockhash: BLOCKHASH,
      token: null,
    });
    const foreignSignerMsg = compileV0({
      payer: SENDER,
      instructions: [
        setComputeUnitLimit(TRANSFER_SOL_COMPUTE_UNITS),
        setComputeUnitPrice(TRANSFER_PRICE_MICROLAMPORTS),
        {
          programAddress: SYSTEM_PROGRAM,
          accounts: [
            { address: SENDER, role: "ws" },
            { address: RECIPIENT, role: "ws" },
          ],
          data: Uint8Array.from([2, 0, 0, 0, ...u64le(50_000n)]),
        },
      ],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    }).message;
    await expectRefusal(
      () => checkTransferPolicy(foreignSignerMsg, built.expected),
      "foreign_signer",
    );

    const tokenBuilt = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: USDC_MINT,
      amount: raw(100n),
      blockhash: BLOCKHASH,
      token: { program: "spl-token", decimals: 6, createRecipientAta: true },
    });
    const src = tokenBuilt.expected.token?.sourceAta as Address;
    const attackerAta = await deriveAta(ATTACKER, USDC_MINT, TOKEN_PROGRAM);
    const badAtaMsg = compileV0({
      payer: SENDER,
      instructions: [
        setComputeUnitLimit(TRANSFER_TOKEN_COMPUTE_UNITS),
        setComputeUnitPrice(TRANSFER_PRICE_MICROLAMPORTS),
        createAtaIdempotent({
          payer: SENDER,
          ata: attackerAta,
          owner: ATTACKER,
          mint: USDC_MINT,
          tokenProgram: TOKEN_PROGRAM,
        }),
        transferCheckedIx({
          source: src,
          mint: USDC_MINT,
          destination: attackerAta,
          owner: SENDER,
          amount: raw(100n),
          decimals: 6,
          tokenProgram: TOKEN_PROGRAM,
        }),
      ],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    }).message;
    await expectRefusal(
      () => checkTransferPolicy(badAtaMsg, tokenBuilt.expected),
      "unexpected_ata_accounts",
    );
  });

  it("refuses simulation attacks: delegate, closeAuthority, reassign, overspend, short credit, missing fee", async () => {
    const built = await buildWithdrawTx({
      wallet: SENDER,
      recipient: RECIPIENT,
      mint: USDC_MINT,
      amount: raw(100n),
      blockhash: BLOCKHASH,
      token: { program: "spl-token", decimals: 6, createRecipientAta: false },
    });
    const fee = transferNetworkFee(true);
    const src = built.expected.token?.sourceAta as Address;
    const dst = built.expected.token?.destinationAta as Address;

    const basePre = new Map<Address, AccountInfo | null>([
      [SENDER, systemAccount(SENDER, 5_000_000n)],
      [src, tokenAccount(src, { mint: USDC_MINT, owner: SENDER, amount: 500n })],
      [dst, tokenAccount(dst, { mint: USDC_MINT, owner: RECIPIENT, amount: 50n })],
    ]);
    const makePost = (mutate: (m: Map<Address, AccountInfo | null>) => void) => {
      const m = new Map<Address, AccountInfo | null>([
        [SENDER, systemAccount(SENDER, 5_000_000n - fee)],
        [src, tokenAccount(src, { mint: USDC_MINT, owner: SENDER, amount: 400n })],
        [dst, tokenAccount(dst, { mint: USDC_MINT, owner: RECIPIENT, amount: 150n })],
      ]);
      mutate(m);
      return m;
    };

    const cases: [string, (m: Map<Address, AccountInfo | null>) => void, bigint | null][] = [
      [
        "delegate_injected",
        (m) =>
          m.set(
            src,
            tokenAccount(src, {
              mint: USDC_MINT,
              owner: SENDER,
              amount: 400n,
              delegate: ATTACKER,
              delegatedAmount: 400n,
            }),
          ),
        fee,
      ],
      [
        "close_authority_changed",
        (m) =>
          m.set(
            src,
            tokenAccount(src, {
              mint: USDC_MINT,
              owner: SENDER,
              amount: 400n,
              closeAuthority: ATTACKER,
            }),
          ),
        fee,
      ],
      [
        "owner_changed",
        (m) =>
          m.set(SENDER, {
            address: SENDER,
            lamports: lamports(5_000_000n - fee),
            owner: TOKEN_PROGRAM,
            data: new Uint8Array(),
            executable: false,
            space: 0n,
          }),
        fee,
      ],
      [
        "sol_overspent",
        (m) => m.set(SENDER, systemAccount(SENDER, 5_000_000n - fee - 10_000n)),
        fee,
      ],
      [
        "recipient_delta_mismatch",
        (m) => m.set(dst, tokenAccount(dst, { mint: USDC_MINT, owner: RECIPIENT, amount: 140n })),
        fee,
      ],
      ["fee_missing", () => {}, null],
    ];

    for (const [expectedReason, mutate, simFee] of cases) {
      const post = makePost(mutate);
      await expectRefusal(
        () =>
          verifyTransferSimulation(
            makeTransferSim(built.message, basePre, post, built.writable, simFee),
            built.expected,
            { requested: built.writable, preState: basePre },
          ),
        expectedReason,
      );
    }
  });
});
