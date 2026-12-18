import { address } from "@solana/kit";
import { lamports, mint as toMint } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import {
  SPL_ACCOUNT_RENT,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../../constants";
import type { AccountInfo, Address, SimResult } from "../../types";
import { tokenAccount } from "../testing";
import {
  buildReclaimTx,
  MAX_RECLAIM_PER_TX,
  type ReclaimableTokenAccount,
  screenReclaimableAccount,
  verifyReclaimSimulation,
} from "./build";

const WALLET = address("11111111111111111111111111111112");
const OTHER = address("11111111111111111111111111111113");
const MINT_A = toMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const ATA_A = address("22222222222222222222222222222222222222222222");
const ATA_B = address("33333333333333333333333333333333333333333333");
const BLOCKHASH = "11111111111111111111111111111111";

function emptyAtaInfo(overrides?: {
  address?: Address;
  owner?: Address;
  amount?: bigint;
  frozen?: boolean;
  closeAuthority?: Address;
  program?: typeof TOKEN_PROGRAM | typeof TOKEN_2022_PROGRAM;
  mint?: typeof MINT_A;
  lamports?: bigint;
  extraBytes?: number;
}): AccountInfo {
  const program = overrides?.program ?? TOKEN_PROGRAM;
  const base = tokenAccount(
    overrides?.address ?? ATA_A,
    {
      mint: overrides?.mint ?? MINT_A,
      owner: overrides?.owner ?? WALLET,
      amount: overrides?.amount ?? 0n,
      ...(overrides?.frozen ? { frozen: true } : {}),
      ...(overrides?.closeAuthority !== undefined
        ? { closeAuthority: overrides.closeAuthority }
        : {}),
    },
    overrides?.lamports ?? SPL_ACCOUNT_RENT,
  );
  const data =
    overrides?.extraBytes && overrides.extraBytes > 0
      ? Uint8Array.from([...base.data, ...new Uint8Array(overrides.extraBytes)])
      : base.data;
  return {
    ...base,
    owner: program,
    data,
    space: BigInt(data.length),
    lamports: lamports(overrides?.lamports ?? SPL_ACCOUNT_RENT),
  };
}

describe("tx/reclaim", () => {
  it("screens empty SPL and base Token-2022 accounts and refuses unsafe accounts", () => {
    const okSpl = screenReclaimableAccount(emptyAtaInfo(), WALLET);
    expect(okSpl).toEqual({
      ata: ATA_A,
      mint: MINT_A,
      program: TOKEN_PROGRAM,
      lamports: SPL_ACCOUNT_RENT,
    });

    const okT22 = screenReclaimableAccount(emptyAtaInfo({ program: TOKEN_2022_PROGRAM }), WALLET);
    expect(okT22?.program).toBe(TOKEN_2022_PROGRAM);

    // Standard 170-byte Token-2022 ATA carrying ONLY ImmutableOwner (AccountType=2, type=7, len=0) is safe.
    const t22Base = emptyAtaInfo({ program: TOKEN_2022_PROGRAM });
    const immutableAtaData = Uint8Array.from([...t22Base.data, 2, 7, 0, 0, 0]);
    expect(
      screenReclaimableAccount(
        { ...t22Base, data: immutableAtaData, space: BigInt(immutableAtaData.length) },
        WALLET,
      )?.program,
    ).toBe(TOKEN_2022_PROGRAM);
    // Any other 5-byte TLV extension (e.g. TransferFeeAmount type=2) must still fail closed.
    const feeExtData = Uint8Array.from([...t22Base.data, 2, 2, 0, 0, 0]);
    expect(
      screenReclaimableAccount(
        { ...t22Base, data: feeExtData, space: BigInt(feeExtData.length) },
        WALLET,
      ),
    ).toBeNull();

    // Self closeAuthority is allowed; foreign closeAuthority is refused (Hard Rule #8).
    expect(
      screenReclaimableAccount(emptyAtaInfo({ closeAuthority: WALLET }), WALLET),
    ).not.toBeNull();
    expect(screenReclaimableAccount(emptyAtaInfo({ closeAuthority: OTHER }), WALLET)).toBeNull();

    // Non-zero balance, frozen, wrong owner, wSOL, zero rent, or Token-2022 TLV extensions are refused.
    expect(screenReclaimableAccount(emptyAtaInfo({ amount: 1n }), WALLET)).toBeNull();
    expect(screenReclaimableAccount(emptyAtaInfo({ frozen: true }), WALLET)).toBeNull();
    expect(screenReclaimableAccount(emptyAtaInfo({ owner: OTHER }), WALLET)).toBeNull();
    expect(screenReclaimableAccount(emptyAtaInfo({ mint: toMint(WSOL_MINT) }), WALLET)).toBeNull();
    expect(screenReclaimableAccount(emptyAtaInfo({ lamports: 0n }), WALLET)).toBeNull();
    expect(
      screenReclaimableAccount(
        emptyAtaInfo({ program: TOKEN_2022_PROGRAM, extraBytes: 12 }),
        WALLET,
      ),
    ).toBeNull();
    expect(screenReclaimableAccount(null, WALLET)).toBeNull();
  });

  it("builds exact-bytes v0 tx with net positive rent and refuses duplicates or >16 accounts", () => {
    const accA: ReclaimableTokenAccount = {
      ata: ATA_A,
      mint: MINT_A,
      program: TOKEN_PROGRAM,
      lamports: lamports(SPL_ACCOUNT_RENT),
    };
    const accounts: ReclaimableTokenAccount[] = [
      accA,
      {
        ata: ATA_B,
        mint: MINT_A,
        program: TOKEN_2022_PROGRAM,
        lamports: lamports(SPL_ACCOUNT_RENT),
      },
    ];
    const built = buildReclaimTx({ wallet: WALLET, blockhash: BLOCKHASH, accounts });
    expect(built.totalReclaimedLamports).toBe(SPL_ACCOUNT_RENT * 2n);
    expect(built.netReclaimedLamports).toBe(
      built.totalReclaimedLamports - built.estimatedFeeLamports,
    );
    expect(built.netReclaimedLamports).toBeGreaterThan(0n);
    // Unsigned wire starts with [0x01, 64 zero sig bytes, message...]
    expect(built.unsignedWire[0]).toBe(1);
    expect(built.unsignedWire.subarray(65)).toEqual(built.message);

    // Refuses empty, duplicate, too many, or dust rent below fee.
    expect(() => buildReclaimTx({ wallet: WALLET, blockhash: BLOCKHASH, accounts: [] })).toThrow();
    expect(() =>
      buildReclaimTx({
        wallet: WALLET,
        blockhash: BLOCKHASH,
        accounts: [accA, accA],
      }),
    ).toThrow();
    expect(() =>
      buildReclaimTx({
        wallet: WALLET,
        blockhash: BLOCKHASH,
        accounts: Array.from({ length: MAX_RECLAIM_PER_TX + 1 }, () => accA),
      }),
    ).toThrow();
    expect(() =>
      buildReclaimTx({
        wallet: WALLET,
        blockhash: BLOCKHASH,
        accounts: [{ ...accA, lamports: lamports(1_000n) }],
      }),
    ).toThrow();
  });

  it("verifies simulation closes every ATA and increases wallet lamports", () => {
    const pre = lamports(50_000_000n);
    const postWallet: AccountInfo = {
      address: WALLET,
      lamports: lamports(pre + SPL_ACCOUNT_RENT - 5_055n),
      owner: SYSTEM_PROGRAM,
      data: new Uint8Array(),
      executable: false,
      space: 0n,
    };
    const okSim: SimResult = {
      err: null,
      logs: [],
      unitsConsumed: 8_000n,
      balances: {
        accountKeys: [WALLET, ATA_A],
        preLamports: [pre, lamports(SPL_ACCOUNT_RENT)],
        postLamports: [postWallet.lamports, lamports(0n)],
        preTokens: [],
        postTokens: [],
        fee: lamports(5_055n),
      },
      accounts: [postWallet, null],
      inner: [],
    };
    expect(() => verifyReclaimSimulation(okSim, WALLET, [ATA_A], pre)).not.toThrow();

    // Fails closed on sim error, unclosed ATA, or non-increasing wallet balance.
    expect(() =>
      verifyReclaimSimulation({ ...okSim, err: { raw: "fail" } }, WALLET, [ATA_A], pre),
    ).toThrow();
    expect(() =>
      verifyReclaimSimulation(
        { ...okSim, accounts: [postWallet, emptyAtaInfo()] },
        WALLET,
        [ATA_A],
        pre,
      ),
    ).toThrow();
    expect(() =>
      verifyReclaimSimulation(
        { ...okSim, accounts: [{ ...postWallet, lamports: pre }, null] },
        WALLET,
        [ATA_A],
        pre,
      ),
    ).toThrow();
  });
});
