import { type Address, address, getAddressEncoder } from "@solana/kit";
import { lamports, mint } from "@upb/core/model/amount";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, ParsedTx } from "@upb/solana/types";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import {
  candidatesFrom,
  decodeTokenAccount,
  isWalletAddress,
  MIN_STAND_IN_LAMPORTS,
  refuseStandIn,
  type StandInCheck,
} from "./discover";

const encoder = getAddressEncoder();
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const WALLET = address("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
/** The Jupiter event authority: a program-derived address, off the curve. */
const PDA = address("D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf");

function tokenAccount(
  owner: Address,
  amount: bigint,
  options: { state?: number; delegate?: boolean; mintAddress?: string } = {},
): AccountInfo {
  const data = new Uint8Array(165);
  data.set(encoder.encode(address(options.mintAddress ?? USDC)), 0);
  data.set(encoder.encode(owner), 32);
  const view = new DataView(data.buffer);
  view.setBigUint64(64, amount, true);
  view.setUint32(72, options.delegate ? 1 : 0, true);
  data[108] = options.state ?? 1;
  return {
    address: OTHER,
    lamports: lamports(2_039_280n),
    owner: TOKEN_PROGRAM,
    data,
    executable: false,
    space: 165n,
  };
}

const systemWallet = (sol: bigint): AccountInfo => ({
  address: WALLET,
  lamports: lamports(sol),
  owner: SYSTEM_PROGRAM,
  data: new Uint8Array(0),
  executable: false,
  space: 0n,
});

const good = (): StandInCheck => ({
  wallet: systemWallet(MIN_STAND_IN_LAMPORTS),
  tokenAccount: tokenAccount(WALLET, 5_000_000n),
  otherAccounts: [null, tokenAccount(WALLET, 0n)],
});

describe("decodeTokenAccount", () => {
  it("reads mint, owner, amount, delegate and state", () => {
    expect(decodeTokenAccount(tokenAccount(WALLET, 7n, { state: 2, delegate: true }))).toEqual({
      mint: USDC,
      owner: WALLET,
      amount: 7n,
      hasDelegate: true,
      state: "frozen",
    });
  });

  it("refuses short data, an unknown state and a non-token owner", () => {
    const account = tokenAccount(WALLET, 1n);
    expect(decodeTokenAccount({ ...account, data: account.data.subarray(0, 100) })).toBeNull();
    expect(decodeTokenAccount(tokenAccount(WALLET, 1n, { state: 3 }))).toBeNull();
    expect(decodeTokenAccount({ ...account, owner: SYSTEM_PROGRAM })).toBeNull();
    expect(decodeTokenAccount(null)).toBeNull();
  });
});

describe("refuseStandIn", () => {
  it("keeps a System wallet holding the token in a clean ATA", () => {
    expect(refuseStandIn(WALLET, USDC, 1_000_000n, good(), false)).toBeNull();
  });

  it.each<[string, (c: StandInCheck) => StandInCheck, string]>([
    [
      "a program-owned wallet",
      (c) => ({ ...c, wallet: { ...systemWallet(10n ** 9n), owner: TOKEN_PROGRAM } }),
      "not_a_wallet",
    ],
    [
      "a wallet with data",
      (c) => ({ ...c, wallet: { ...systemWallet(10n ** 9n), data: new Uint8Array(1) } }),
      "not_a_wallet",
    ],
    ["a missing wallet", (c) => ({ ...c, wallet: null }), "not_a_wallet"],
    [
      "too little SOL",
      (c) => ({ ...c, wallet: systemWallet(MIN_STAND_IN_LAMPORTS - 1n) }),
      "low_sol",
    ],
    ["no ATA", (c) => ({ ...c, tokenAccount: null }), "no_token_account"],
    [
      "an ATA of someone else",
      (c) => ({ ...c, tokenAccount: tokenAccount(OTHER, 5_000_000n) }),
      "not_owner",
    ],
    [
      "an ATA of another mint",
      (c) => ({ ...c, tokenAccount: tokenAccount(WALLET, 5_000_000n, { mintAddress: OTHER }) }),
      "not_owner",
    ],
    [
      "a frozen ATA",
      (c) => ({ ...c, tokenAccount: tokenAccount(WALLET, 5_000_000n, { state: 2 }) }),
      "frozen",
    ],
    [
      "a frozen ATA for another mint",
      (c) => ({ ...c, otherAccounts: [tokenAccount(WALLET, 1n, { state: 2 })] }),
      "frozen",
    ],
    [
      "a delegate",
      (c) => ({ ...c, tokenAccount: tokenAccount(WALLET, 5_000_000n, { delegate: true }) }),
      "delegate",
    ],
    [
      "a small balance",
      (c) => ({ ...c, tokenAccount: tokenAccount(WALLET, 999_999n) }),
      "low_balance",
    ],
  ])("refuses %s", (_, change, reason) => {
    expect(refuseStandIn(WALLET, USDC, 1_000_000n, change(good()), false)).toBe(reason);
  });

  it("asks a SOL stand-in for the amount on top of fees, and no ATA", () => {
    const check = {
      wallet: systemWallet(MIN_STAND_IN_LAMPORTS + 10n ** 9n),
      tokenAccount: null,
      otherAccounts: [],
    };
    expect(refuseStandIn(WALLET, USDC, 10n ** 9n, check, true)).toBeNull();
    expect(refuseStandIn(WALLET, USDC, 10n ** 9n + 1n, check, true)).toBe("low_sol");
  });

  it("refuses an off-curve address", () => {
    expect(isWalletAddress(PDA)).toBe(false);
    expect(isWalletAddress(WALLET)).toBe(true);
    expect(refuseStandIn(PDA, USDC, 1n, good(), false)).toBe("not_a_wallet");
  });
});

describe("candidatesFrom", () => {
  const tx = (signers: Address[], holders: [Address, bigint][], failed = false): ParsedTx =>
    ({
      signers,
      failed,
      balances: {
        postTokens: holders.map(([owner, amount], i) => ({
          accountIndex: i,
          mint: USDC,
          owner,
          programId: TOKEN_PROGRAM,
          amount,
          decimals: 6,
        })),
      },
    }) as unknown as ParsedTx;

  it("keeps signers that hold the mint, largest first, once each", () => {
    const SECOND = address(testKeypair(3).wallet);
    const txs = [
      tx(
        [WALLET],
        [
          [WALLET, 5n],
          [PDA, 99n],
        ],
      ),
      tx([SECOND], [[SECOND, 9n]]),
      tx([OTHER], [[OTHER, 50n]]),
      tx([WALLET], [[WALLET, 7n]]),
      tx([PDA], [[PDA, 100n]]),
      tx([SECOND], [[SECOND, 1_000n]], true),
      null,
    ];
    expect(candidatesFrom(txs, USDC)).toEqual([SECOND, WALLET]);
  });
});
