import { type Address, address } from "@solana/kit";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { addr } from "../../balance/test-helpers";
import { SPL_ACCOUNT_RENT, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../../constants";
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
import { compileV0, type ResolvedTable } from "../compile";
import {
  checkPrivySponsoredTransaction,
  describeSponsorship,
  type PrivySponsorConfig,
} from "./privy-sponsor";
import { USDC_MINT } from "./types";

const FEE_PAYER_KP = testKeypair(11);
const USER_KP = testKeypair(22);
const EXTRA_KP = testKeypair(33);

const FEE_PAYER: Address = address(FEE_PAYER_KP.wallet);
const USER_WALLET: Address = address(USER_KP.wallet);
const EXTRA_SIGNER: Address = address(EXTRA_KP.wallet);
const ATTACKER: Address = addr(66);
const ROUTER: Address = addr(50);
const ROGUE_PROGRAM: Address = addr(51);
const BLOCKHASH: Address = addr(77);
const ALT_ADDR: Address = addr(88);

const BASE_CONFIG: PrivySponsorConfig = {
  enabled: true,
  feePayerAddress: FEE_PAYER,
  maxLamports: 100_000n,
  dailyLamports: 500_000n,
  perWalletDailyLamports: 150_000n,
  allowedPrograms: [ROUTER],
};

function swapIx(user: Address, extra: Ix["accounts"] = [], program: Address = ROUTER): Ix {
  return {
    programAddress: program,
    accounts: [{ address: user, role: "ws" }, ...extra],
    data: Uint8Array.of(1, 2, 3, 4),
  };
}

function tokenApproveIx(
  source: Address,
  delegate: Address,
  owner: Address,
  checked = false,
  program: Address = TOKEN_PROGRAM,
): Ix {
  return checked
    ? {
        programAddress: program,
        accounts: [
          { address: source, role: "w" },
          { address: address(USDC_MINT), role: "r" },
          { address: delegate, role: "r" },
          { address: owner, role: "rs" },
        ],
        data: Uint8Array.from([13, ...u64le(1_000_000n), 6]),
      }
    : {
        programAddress: program,
        accounts: [
          { address: source, role: "w" },
          { address: delegate, role: "r" },
          { address: owner, role: "rs" },
        ],
        data: Uint8Array.from([4, ...u64le(1_000_000n)]),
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

function tokenTransferIx(source: Address, dest: Address, owner: Address, amount: bigint): Ix {
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: source, role: "w" },
      { address: dest, role: "w" },
      { address: owner, role: "rs" },
    ],
    data: Uint8Array.from([3, ...u64le(amount)]),
  };
}

function compileMsg(
  payer: Address,
  instructions: readonly Ix[],
  tables: readonly ResolvedTable[] = [],
): Uint8Array {
  return compileV0({ payer, instructions, blockhash: BLOCKHASH, tables, keepStatic: [] }).message;
}

describe("Privy native gas sponsorship policy (checkPrivySponsoredTransaction)", () => {
  it("accepts a valid Privy-sponsored swap v0 transaction with zero USDC repayment", () => {
    const msg = compileMsg(FEE_PAYER, [
      setComputeUnitLimit(200_000),
      setComputeUnitPrice(50_000n), // 10_000 priority + 10_000 base = 20_000 lamports
      swapIx(USER_WALLET),
    ]);

    const res = checkPrivySponsoredTransaction(msg, BASE_CONFIG, USER_WALLET);
    expect(res).toEqual({
      ok: true,
      feePayer: FEE_PAYER,
      wallet: USER_WALLET,
      repaymentDestination: FEE_PAYER,
      repaymentRaw: 0n,
      estimatedLamports: 20_000n,
    });
  });

  it("refuses foreign signers, wrong fee payer, and fee payer inside a lookup table", () => {
    const extraSignerMsg = compileMsg(FEE_PAYER, [
      swapIx(USER_WALLET, [{ address: EXTRA_SIGNER, role: "rs" }]),
    ]);
    expect(checkPrivySponsoredTransaction(extraSignerMsg, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "unexpected_signers",
    });

    const wrongPayerMsg = compileMsg(EXTRA_SIGNER, [swapIx(USER_WALLET)]);
    expect(checkPrivySponsoredTransaction(wrongPayerMsg, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "fee_payer_mismatch",
    });

    const table: ResolvedTable = {
      address: ALT_ADDR,
      addresses: [ATTACKER],
      deactivated: false,
    };
    const altMsg = compileMsg(
      FEE_PAYER,
      [swapIx(USER_WALLET, [{ address: ATTACKER, role: "r" }])],
      [table],
    );
    expect(checkPrivySponsoredTransaction(altMsg, BASE_CONFIG, USER_WALLET, [table]).ok).toBe(true);
    // If the resolved table entry contains the fee payer address, policy refuses it.
    const poisonedTable: ResolvedTable = {
      address: ALT_ADDR,
      addresses: [FEE_PAYER],
      deactivated: false,
    };
    expect(
      checkPrivySponsoredTransaction(altMsg, BASE_CONFIG, USER_WALLET, [poisonedTable]),
    ).toMatchObject({ ok: false, reason: "fee_payer_in_lookup_table" });
    expect(
      checkPrivySponsoredTransaction(
        compileMsg(FEE_PAYER, [swapIx(USER_WALLET)]),
        { ...BASE_CONFIG, feePayerAddress: USER_WALLET },
        USER_WALLET,
      ),
    ).toMatchObject({ ok: false, reason: "fee_payer_is_wallet" });
  });

  it("refuses fee-payer drain via System, Token, or router program instructions", async () => {
    const userUsdc = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const feeUsdc = await deriveAta(FEE_PAYER, USDC_MINT, TOKEN_PROGRAM);

    const sysDrain = compileMsg(FEE_PAYER, [
      systemTransfer(FEE_PAYER, ATTACKER, 1_000n),
      swapIx(USER_WALLET),
    ]);
    expect(checkPrivySponsoredTransaction(sysDrain, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "fee_payer_drain",
    });

    const tokDrain = compileMsg(FEE_PAYER, [
      tokenTransferIx(feeUsdc, userUsdc, FEE_PAYER, 100n),
      swapIx(USER_WALLET),
    ]);
    expect(checkPrivySponsoredTransaction(tokDrain, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "fee_payer_drain",
    });

    const progTouch = compileMsg(FEE_PAYER, [
      swapIx(USER_WALLET, [{ address: FEE_PAYER, role: "r" }]),
    ]);
    expect(checkPrivySponsoredTransaction(progTouch, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "fee_payer_in_program_ix",
    });
  });

  it("enforces Privy rent-refund protection on CloseAccount for SPL Token and Token-2022", async () => {
    const userAta = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);
    const rentCfg: PrivySponsorConfig = {
      ...BASE_CONFIG,
      maxLamports: SPL_ACCOUNT_RENT + 50_000n,
      allowAtaRentLamports: SPL_ACCOUNT_RENT,
    };

    // Exploit: fee payer funds ATA rent, then CloseAccount diverts rent to user wallet (after or before).
    const stealToWallet = compileMsg(FEE_PAYER, [
      createAtaIdempotent({
        payer: FEE_PAYER,
        ata: userAta,
        owner: USER_WALLET,
        mint: USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      swapIx(USER_WALLET),
      closeAccount(userAta, USER_WALLET, USER_WALLET, TOKEN_PROGRAM),
    ]);
    expect(checkPrivySponsoredTransaction(stealToWallet, rentCfg, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "unauthorized_close_authority",
    });

    const stealBeforeCreate = compileMsg(FEE_PAYER, [
      closeAccount(userAta, USER_WALLET, USER_WALLET, TOKEN_2022_PROGRAM),
      createAtaIdempotent({
        payer: FEE_PAYER,
        ata: userAta,
        owner: USER_WALLET,
        mint: USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
    ]);
    expect(checkPrivySponsoredTransaction(stealBeforeCreate, rentCfg, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "unauthorized_close_authority",
    });

    // Safe: fee payer funds ATA rent and CloseAccount refunds rent back to fee payer.
    const refundToFeePayer = compileMsg(FEE_PAYER, [
      createAtaIdempotent({
        payer: FEE_PAYER,
        ata: userAta,
        owner: USER_WALLET,
        mint: USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      swapIx(USER_WALLET),
      closeAccount(userAta, FEE_PAYER, USER_WALLET, TOKEN_PROGRAM),
    ]);
    expect(checkPrivySponsoredTransaction(refundToFeePayer, rentCfg, USER_WALLET)).toMatchObject({
      ok: true,
      repaymentRaw: 0n,
      estimatedLamports: 10_000n + SPL_ACCOUNT_RENT,
    });

    // Without fee-payer ATA rent: closing to attacker fails, closing to wallet succeeds.
    const closeToAttacker = compileMsg(FEE_PAYER, [
      closeAccount(userAta, ATTACKER, USER_WALLET, TOKEN_PROGRAM),
    ]);
    expect(checkPrivySponsoredTransaction(closeToAttacker, BASE_CONFIG, USER_WALLET)).toMatchObject(
      { ok: false, reason: "unauthorized_close_authority" },
    );

    const closeToWallet = compileMsg(FEE_PAYER, [
      closeAccount(userAta, USER_WALLET, USER_WALLET, TOKEN_PROGRAM),
    ]);
    expect(checkPrivySponsoredTransaction(closeToWallet, BASE_CONFIG, USER_WALLET).ok).toBe(true);
  });

  it("refuses Approve, ApproveChecked, SetAuthority, and non-allowlisted programs", async () => {
    const userAta = await deriveAta(USER_WALLET, USDC_MINT, TOKEN_PROGRAM);

    const approve = compileMsg(FEE_PAYER, [tokenApproveIx(userAta, ATTACKER, USER_WALLET, false)]);
    expect(checkPrivySponsoredTransaction(approve, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "unauthorized_delegate",
    });

    const approveChecked = compileMsg(FEE_PAYER, [
      tokenApproveIx(userAta, ATTACKER, USER_WALLET, true, TOKEN_2022_PROGRAM),
    ]);
    expect(checkPrivySponsoredTransaction(approveChecked, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "unauthorized_delegate",
    });

    const setAuth = compileMsg(FEE_PAYER, [tokenSetAuthorityIx(userAta, USER_WALLET, ATTACKER)]);
    expect(checkPrivySponsoredTransaction(setAuth, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "unauthorized_authority_change",
    });

    const rogue = compileMsg(FEE_PAYER, [swapIx(USER_WALLET, [], ROGUE_PROGRAM)]);
    expect(checkPrivySponsoredTransaction(rogue, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "disallowed_program",
    });
  });

  it("refuses lamport cap breaches, disabled sponsorship, and invalid config", () => {
    const expensive = compileMsg(FEE_PAYER, [
      setComputeUnitLimit(400_000),
      setComputeUnitPrice(500_000n), // 200_000 priority + 10_000 base > 100_000 cap
      swapIx(USER_WALLET),
    ]);
    expect(checkPrivySponsoredTransaction(expensive, BASE_CONFIG, USER_WALLET)).toMatchObject({
      ok: false,
      reason: "lamports_exceed_cap",
    });

    const simple = compileMsg(FEE_PAYER, [swapIx(USER_WALLET)]);
    expect(
      checkPrivySponsoredTransaction(simple, { ...BASE_CONFIG, enabled: false }, USER_WALLET),
    ).toMatchObject({ ok: false, reason: "gasless_disabled" });
    expect(
      checkPrivySponsoredTransaction(simple, { ...BASE_CONFIG, maxLamports: 0n }, USER_WALLET),
    ).toMatchObject({ ok: false, reason: "invalid_config" });
  });
});

describe("describeSponsorship", () => {
  it("prefers Privy native sponsorship over Kora and fails closed to none when unconfigured", () => {
    expect(
      describeSponsorship({
        enabled: true,
        privySponsorEnabled: true,
        feePayerAddress: EXTRA_SIGNER,
        privyFeePayerAddress: FEE_PAYER,
        dailyLamports: 5_000_000n,
        perWalletDailyLamports: 250_000n,
      }),
    ).toEqual({
      mode: "privy",
      enabled: true,
      feePayer: FEE_PAYER,
      dailyCapLamports: "5000000",
      perWalletCapLamports: "250000",
    });

    expect(
      describeSponsorship({
        enabled: true,
        privySponsorEnabled: false,
        feePayerAddress: EXTRA_SIGNER,
        privyFeePayerAddress: null,
        dailyLamports: 2_000_000n,
        perWalletDailyLamports: null,
      }),
    ).toEqual({
      mode: "kora",
      enabled: true,
      feePayer: EXTRA_SIGNER,
      dailyCapLamports: "2000000",
      perWalletCapLamports: null,
    });

    expect(
      describeSponsorship({
        enabled: false,
        privySponsorEnabled: true,
        feePayerAddress: null,
        privyFeePayerAddress: null,
        dailyLamports: 1_000_000n,
        perWalletDailyLamports: 100_000n,
      }),
    ).toEqual({
      mode: "none",
      enabled: false,
      feePayer: null,
      dailyCapLamports: null,
      perWalletCapLamports: null,
    });
  });
});
