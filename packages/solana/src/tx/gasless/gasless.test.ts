import { type Address, address } from "@solana/kit";
import { base58Encode } from "@upb/core/model/base58";
import type { FetchFn, Secret } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { addr } from "../../balance/test-helpers";
import { SPL_ACCOUNT_RENT, TOKEN_PROGRAM } from "../../constants";
import type { Ix } from "../../types";
import { deriveAta } from "../ata";
import {
  closeAccount,
  createAtaIdempotent,
  setComputeUnitLimit,
  setComputeUnitPrice,
  systemTransfer,
  u64le,
} from "../builders";
import { compileV0 } from "../compile";
import { GaslessBudgetTracker } from "./budget";
import { createKoraClient } from "./kora";
import { checkGaslessTransaction } from "./policy";
import { type GaslessConfig, USDC_MINT } from "./types";

const FEE_PAYER_KP = testKeypair(11);
const USER_KP = testKeypair(22);
const EXTRA_KP = testKeypair(33);

const FEE_PAYER: Address = address(FEE_PAYER_KP.wallet);
const USER_WALLET: Address = address(USER_KP.wallet);
const EXTRA_SIGNER: Address = address(EXTRA_KP.wallet);
const FEE_PAYMENT_OWNER: Address = addr(40);
const ATTACKER: Address = addr(66);
const ROUTER: Address = addr(50);
const BLOCKHASH: Address = addr(77);

const BASE_CONFIG: GaslessConfig = {
  enabled: true,
  koraUrl: "https://kora.example.test",
  feePayerAddress: FEE_PAYER,
  feePaymentOwner: FEE_PAYMENT_OWNER,
  maxFeeRaw: 1_000_000n, // 1.00 USDC
  maxLamports: 100_000n,
  dailyLamports: 250_000n,
  perWalletDailyLamports: 150_000n,
};

function tokenTransferCheckedIx(
  source: Address,
  destination: Address,
  owner: Address,
  amount: bigint,
  mintAddr: Address = address(USDC_MINT),
): Ix {
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: source, role: "w" },
      { address: mintAddr, role: "r" },
      { address: destination, role: "w" },
      { address: owner, role: "rs" },
    ],
    data: Uint8Array.from([12, ...u64le(amount), 6]),
  };
}

function tokenApproveIx(source: Address, delegate: Address, owner: Address, amount: bigint): Ix {
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: source, role: "w" },
      { address: delegate, role: "r" },
      { address: owner, role: "rs" },
    ],
    data: Uint8Array.from([4, ...u64le(amount)]),
  };
}

function tokenSetAuthorityIx(account: Address, owner: Address, newOwner: Address): Ix {
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: account, role: "w" },
      { address: owner, role: "rs" },
      { address: newOwner, role: "r" },
    ],
    data: Uint8Array.from([6, 2, 1, ...new Uint8Array(32).fill(9)]),
  };
}
function swapIx(user: Address, extra: Ix["accounts"] = []): Ix {
  return {
    programAddress: ROUTER,
    accounts: [{ address: user, role: "ws" }, ...extra],
    data: Uint8Array.of(1, 2, 3, 4),
  };
}
function packWireTx(message: Uint8Array, sigs: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(1 + sigs.length * 64 + message.length);
  out[0] = sigs.length;
  for (const [i, s] of sigs.entries()) out.set(s, 1 + i * 64);
  out.set(message, 1 + sigs.length * 64);
  return out;
}

function compileMsg(payer: Address, instructions: readonly Ix[]): Uint8Array {
  return compileV0({ payer, instructions, blockhash: BLOCKHASH, tables: [], keepStatic: [] })
    .message;
}

describe("gasless policy (checkGaslessTransaction)", () => {
  it("accepts a valid Kora-sponsored swap with canonical USDC repayment", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(FEE_PAYER, [
      setComputeUnitLimit(200_000),
      setComputeUnitPrice(50_000n), // 10_000 lamports priority + 10_000 base = 20_000 <= 100_000
      swapIx(USER_WALLET),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 250_000n),
    ]);

    const res = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 500_000n,
      allowedPrograms: [ROUTER],
    });
    expect(res).toEqual({
      ok: true,
      feePayer: FEE_PAYER,
      wallet: USER_WALLET,
      repaymentDestination: feeUsdc,
      repaymentRaw: 250_000n,
      estimatedLamports: 20_000n,
    });
  });

  it("allows authorized ATA rent funded by fee payer up to authorizedRentLamports", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(FEE_PAYER, [
      createAtaIdempotent({
        payer: FEE_PAYER,
        ata: userUsdc,
        owner: USER_WALLET,
        mint: USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);

    const denied = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 500_000n,
    });
    expect(denied).toMatchObject({ ok: false, reason: "unauthorized_fee_payer_rent" });

    const allowed = await checkGaslessTransaction(
      msg,
      { ...BASE_CONFIG, maxLamports: SPL_ACCOUNT_RENT + 20_000n },
      {
        wallet: USER_WALLET,
        repaymentAta: feeUsdc,
        maxRepaymentRaw: 500_000n,
        authorizedRentLamports: SPL_ACCOUNT_RENT,
      },
    );
    expect(allowed.ok).toBe(true);
  });

  it("ATTACK: refuses mismatched fee payer at accountKeys[0]", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(ATTACKER, [
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    const res = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 500_000n,
    });
    expect(res).toMatchObject({ ok: false, reason: "fee_payer_mismatch" });
  });

  it("ATTACK: refuses fee-payer SOL drain via SystemProgram Transfer", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(FEE_PAYER, [
      systemTransfer(FEE_PAYER, ATTACKER, 50_000_000n),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    const res = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 500_000n,
    });
    expect(res).toMatchObject({ ok: false, reason: "fee_payer_drain" });
  });

  it("ATTACK: refuses passing fee payer into a swap/program instruction", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(FEE_PAYER, [
      swapIx(USER_WALLET, [{ address: FEE_PAYER, role: "ws" }]),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    const res = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 500_000n,
    });
    expect(res).toMatchObject({ ok: false, reason: "fee_payer_in_program_ix" });
  });

  it("ATTACK: refuses wrong repayment destination (attacker ATA)", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const attackerUsdc = await deriveAta(ATTACKER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(FEE_PAYER, [
      tokenTransferCheckedIx(userUsdc, attackerUsdc, USER_WALLET, 100_000n),
    ]);
    const res = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 500_000n,
    });
    expect(res).toMatchObject({ ok: false, reason: "wrong_repayment_destination" });
  });

  it("ATTACK: refuses excessive USDC repayment > maxFeeRaw", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const msg = compileMsg(FEE_PAYER, [
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 1_000_001n),
    ]);
    const res = await checkGaslessTransaction(msg, BASE_CONFIG, {
      wallet: USER_WALLET,
      repaymentAta: feeUsdc,
      maxRepaymentRaw: 1_000_000n,
    });
    expect(res).toMatchObject({ ok: false, reason: "repayment_exceeds_max_fee" });
  });

  it("ATTACK: refuses standing token Approve, SetAuthority, and CloseAccount to attacker", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);

    const approveMsg = compileMsg(FEE_PAYER, [
      tokenApproveIx(userUsdc, ATTACKER, USER_WALLET, 999_999_999n),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    expect(
      await checkGaslessTransaction(approveMsg, BASE_CONFIG, {
        wallet: USER_WALLET,
        repaymentAta: feeUsdc,
        maxRepaymentRaw: 500_000n,
      }),
    ).toMatchObject({ ok: false, reason: "unauthorized_delegate" });

    const setAuthMsg = compileMsg(FEE_PAYER, [
      tokenSetAuthorityIx(userUsdc, USER_WALLET, ATTACKER),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    expect(
      await checkGaslessTransaction(setAuthMsg, BASE_CONFIG, {
        wallet: USER_WALLET,
        repaymentAta: feeUsdc,
        maxRepaymentRaw: 500_000n,
      }),
    ).toMatchObject({ ok: false, reason: "unauthorized_authority_change" });

    const closeMsg = compileMsg(FEE_PAYER, [
      closeAccount(userUsdc, ATTACKER, USER_WALLET, TOKEN_PROGRAM),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    expect(
      await checkGaslessTransaction(closeMsg, BASE_CONFIG, {
        wallet: USER_WALLET,
        repaymentAta: feeUsdc,
        maxRepaymentRaw: 500_000n,
      }),
    ).toMatchObject({ ok: false, reason: "unauthorized_close_authority" });
  });

  it("ATTACK: refuses extra signers and excessive priority fee lamports", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);

    const extraSignerMsg = compileMsg(FEE_PAYER, [
      swapIx(USER_WALLET, [{ address: EXTRA_SIGNER, role: "rs" }]),
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    expect(
      await checkGaslessTransaction(extraSignerMsg, BASE_CONFIG, {
        wallet: USER_WALLET,
        repaymentAta: feeUsdc,
        maxRepaymentRaw: 500_000n,
      }),
    ).toMatchObject({ ok: false, reason: "unexpected_signers" });

    const hugeFeeMsg = compileMsg(FEE_PAYER, [
      setComputeUnitLimit(1_000_000),
      setComputeUnitPrice(500_000n), // 500_000 lamports > maxLamports 100_000
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    expect(
      await checkGaslessTransaction(hugeFeeMsg, BASE_CONFIG, {
        wallet: USER_WALLET,
        repaymentAta: feeUsdc,
        maxRepaymentRaw: 500_000n,
      }),
    ).toMatchObject({ ok: false, reason: "lamports_exceed_cap" });
  });
});

describe("GaslessBudgetTracker", () => {
  it("enforces per-tx, per-wallet daily, and global daily bigint lamport caps with UTC rollover", () => {
    const clock = fixedClock(Date.UTC(2026, 11, 10, 23, 0, 0));
    const tracker = new GaslessBudgetTracker(BASE_CONFIG);

    // Per-tx cap breach (> 100_000n)
    expect(tracker.reserve(USER_WALLET, 100_001n, clock.now())).toMatchObject({
      ok: false,
      reason: "tx_cap_exceeded",
    });

    // Per-wallet daily cap exhaustion (150_000n)
    expect(tracker.reserve(USER_WALLET, 90_000n, clock.now()).ok).toBe(true);
    expect(tracker.reserve(USER_WALLET, 60_000n, clock.now()).ok).toBe(true);
    expect(tracker.reserve(USER_WALLET, 1n, clock.now())).toMatchObject({
      ok: false,
      reason: "wallet_daily_cap_exceeded",
    });

    // Global daily cap exhaustion (250_000n; 150_000n spent so 100_000n remains)
    expect(tracker.reserve(EXTRA_SIGNER, 100_000n, clock.now()).ok).toBe(true);
    expect(tracker.reserve(ATTACKER, 1n, clock.now())).toMatchObject({
      ok: false,
      reason: "global_daily_cap_exceeded",
    });
    expect(tracker.state(clock.now()).globalRemainingLamports).toBe(0n);

    // Release restores budget
    tracker.release(EXTRA_SIGNER, 40_000n, clock.now());
    expect(tracker.state(clock.now()).globalRemainingLamports).toBe(40_000n);

    // UTC midnight rollover resets daily counters
    clock.advance(2 * 60 * 60 * 1000);
    expect(tracker.state(clock.now()).globalSpentLamports).toBe(0n);
    expect(tracker.reserve(USER_WALLET, 100_000n, clock.now()).ok).toBe(true);
  });
});

describe("KoraClient", () => {
  const secretKey: Secret = {
    reveal: () => "kora-secret-value-never-logged",
    toString: () => "***",
    toJSON: () => "***",
  };

  async function buildUserSignedWire(): Promise<{
    message: Uint8Array;
    userSig: Uint8Array;
    txB64: string;
  }> {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const message = compileMsg(FEE_PAYER, [
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 100_000n),
    ]);
    const userSig = USER_KP.sign(message);
    const wire = packWireTx(message, [new Uint8Array(64), userSig]);
    return { message, userSig, txB64: Buffer.from(wire).toString("base64") };
  }

  it("verifies Ed25519 co-signature and exact message bytes in signTransactionAsFeePayer", async () => {
    const { message, userSig, txB64 } = await buildUserSignedWire();
    const feeSig = FEE_PAYER_KP.sign(message);
    const coSigned = Buffer.from(packWireTx(message, [feeSig, userSig])).toString("base64");

    let sentApiKey: string | null = null;
    const transport: FetchFn = async (_input, init) => {
      const h = init?.headers as Record<string, string> | undefined;
      sentApiKey = h?.["x-api-key"] ?? null;
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { signed_transaction: coSigned, signer_pubkey: FEE_PAYER },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const client = createKoraClient({
      config: { ...BASE_CONFIG, koraApiKey: secretKey },
      transport,
    });
    const res = await client.signTransactionAsFeePayer(txB64);
    expect(sentApiKey).toBe("kora-secret-value-never-logged");
    expect(res).toEqual({
      ok: true,
      signedTransaction: coSigned,
      signerPubkey: FEE_PAYER,
    });
  });

  it("refuses rogue Kora altering message bytes or returning a forged signature, without logging secrets", async () => {
    const { message, userSig, txB64 } = await buildUserSignedWire();
    const log = captureLog();

    // 1. Rogue node swaps the message for one with a higher repayment and signs it.
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYMENT_OWNER, USDC_MINT, TOKEN_PROGRAM);
    const tamperedMsg = compileMsg(FEE_PAYER, [
      tokenTransferCheckedIx(userUsdc, feeUsdc, USER_WALLET, 999_999n),
    ]);
    const rogueTx = Buffer.from(
      packWireTx(tamperedMsg, [FEE_PAYER_KP.sign(tamperedMsg), userSig]),
    ).toString("base64");

    const rogueClient = createKoraClient({
      config: { ...BASE_CONFIG, koraApiKey: secretKey },
      transport: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { signed_transaction: rogueTx, signer_pubkey: FEE_PAYER },
          }),
          { status: 200 },
        ),
      log,
    });
    expect(await rogueClient.signTransactionAsFeePayer(txB64)).toMatchObject({
      ok: false,
      reason: "message_mismatch",
    });

    // 2. Forged signature over valid message.
    const forgedTx = Buffer.from(
      packWireTx(message, [new Uint8Array(64).fill(7), userSig]),
    ).toString("base64");
    const forgedClient = createKoraClient({
      config: { ...BASE_CONFIG, koraApiKey: secretKey },
      transport: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { signed_transaction: forgedTx, signer_pubkey: FEE_PAYER },
          }),
          { status: 200 },
        ),
      log,
    });
    expect(await forgedClient.signTransactionAsFeePayer(txB64)).toMatchObject({
      ok: false,
      reason: "invalid_signature",
    });

    // 3. HTTP error never leaks secret in logs or error detail.
    const errClient = createKoraClient({
      config: { ...BASE_CONFIG, koraApiKey: secretKey },
      transport: async () => new Response("server exploded", { status: 502 }),
      log,
    });
    const errRes = await errClient.signTransactionAsFeePayer(txB64);
    expect(errRes).toMatchObject({ ok: false, reason: "http_error" });
    expect(JSON.stringify(log.entries)).not.toContain("kora-secret-value-never-logged");
  });

  it("supports signAndSendSponsored and validates returned signature", async () => {
    const { message, userSig, txB64 } = await buildUserSignedWire();
    const feeSig = FEE_PAYER_KP.sign(message);
    const sigStr = base58Encode(feeSig);
    const coSigned = Buffer.from(packWireTx(message, [feeSig, userSig])).toString("base64");

    const client = createKoraClient({
      config: BASE_CONFIG,
      transport: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { signature: sigStr, signed_transaction: coSigned },
          }),
          { status: 200 },
        ),
    });

    const res = await client.signAndSendSponsored(txB64);
    expect(res).toEqual({ ok: true, signature: sigStr, signedTransaction: coSigned });
  });
});
