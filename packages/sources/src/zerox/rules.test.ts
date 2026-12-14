import { readFileSync } from "node:fs";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { lamports, type Mint, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  SENDER_TIP_ACCOUNTS,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { computeBudget } from "@upb/solana/tx/compute";
import { checkEffects } from "@upb/solana/tx/effects";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import { normaliseSim } from "@upb/solana/tx/sim";
import type { AccountInfo, Ix, SimResult, SwapParts } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseZeroxText } from "./parse";
import { SETTLER_SWAP_TAG, ZEROX_SETTLER_PROGRAM } from "./program";
import { ZEROX_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = address("11111111111111111111111111111112");
const TIP_ACCOUNT = SENDER_TIP_ACCOUNTS[0] as Address;
const AMOUNT = raw(100_000_000n);
const RENT = lamports(2_039_280n);
const FEE = lamports(15_000n);
const TIP = lamports(5_000n);

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: AMOUNT,
  slippageBps: 50,
  taker: TAKER,
};

const encoder = getAddressEncoder();

function tokenAcc(addr: Address, tokenMint: Mint, owner: Address, amount: bigint, extra = 0n) {
  const data = new Uint8Array(165);
  const view = new DataView(data.buffer);
  data.set(encoder.encode(tokenMint as string as Address), 0);
  data.set(encoder.encode(owner), 32);
  view.setBigUint64(64, amount, true);
  data[108] = 1;
  return {
    address: addr,
    lamports: lamports(RENT + extra),
    owner: TOKEN_PROGRAM,
    data,
    executable: false,
    space: 165n,
  } satisfies AccountInfo;
}

function sysAcc(addr: Address, held: bigint): AccountInfo {
  return {
    address: addr,
    lamports: lamports(held),
    owner: SYSTEM_PROGRAM,
    data: new Uint8Array(),
    executable: false,
    space: 0n,
  };
}

async function buildComposed(mutateSwap?: (swap: Ix) => Ix) {
  const mine = await takerAccounts(TAKER, SOL, USDC);
  if (mine === null) throw new Error("reviewed mints");
  const text = readFileSync(
    new URL("swap-instructions-sol-usdc.constructed.json", FIXTURES),
    "utf8",
  );
  const parsed = parseZeroxText(text, request, mine);
  if (!parsed.ok) throw new Error(parsed.reason);
  const floor = floorAfterSlippage(parsed.build.out, request.slippageBps);
  const swap = mutateSwap ? mutateSwap(parsed.build.swap) : parsed.build.swap;
  const parts: SwapParts = {
    swap,
    lookupTables: [],
    quotedOut: parsed.build.out,
    providerMin: parsed.build.providerMin,
    cuHint: 200_000,
    sourceAccount: mine.source,
    destinationAccount: mine.destination,
  };
  const budget = computeBudget(parts.cuHint, [10_000n]);
  const composed = await compose({
    wallet: mine.taker,
    sell: { mint: SOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount: AMOUNT,
    floor,
    parts,
    budget,
    tip: { account: TIP_ACCOUNT, lamports: TIP },
  });
  const message = compileV0({
    payer: mine.taker,
    instructions: composed.instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: staticPolicyKeys(composed.instructions, swap),
  }).message;
  const preState = new Map<Address, AccountInfo | null>();
  for (const w of writableAccounts(composed.instructions)) preState.set(w, null);
  preState.set(mine.taker, sysAcc(mine.taker, 10_000_000_000n));
  preState.set(TIP_ACCOUNT, sysAcc(TIP_ACCOUNT, 1_000_000_000n));
  return { composed, message, preState, floor, budget, mine, out: parsed.build.out };
}

describe("ZEROX_RULES", () => {
  it("declares Settler with tag 0x00 and provenance, and passes checkPolicy", async () => {
    expect(ZEROX_RULES).toHaveLength(1);
    const [rule] = ZEROX_RULES;
    expect(rule?.program).toBe(ZEROX_SETTLER_PROGRAM);
    expect(rule?.discriminators).toHaveLength(1);
    expect(rule?.discriminators[0]?.bytes).toEqual(SETTLER_SWAP_TAG);
    expect(rule?.discriminators[0]?.source).toMatch(/Sett1er.*2026-12-11/);

    const { composed, message, preState, floor } = await buildComposed();
    const info = checkPolicy({
      message,
      tables: [],
      rules: ZEROX_RULES,
      preState,
      accounts: composed.accounts,
      amount: AMOUNT,
      floor,
      tip: "required",
    });
    expect(info.swap.program).toBe(ZEROX_SETTLER_PROGRAM);
    expect(info.swap.discriminator.name).toBe("swap");
    // Input guard bounds the wSOL ATA delta to >= -AMOUNT (on-chain protection against wSOL sweep).
    expect(info.shape.asserts[1]?.account.address).toBe(composed.accounts.wsol);
    expect(info.shape.asserts[1]?.value).toBe(-AMOUNT);
  });

  it.each([
    ["tag 0x01", [0x01, 0, 0, 0]],
    ["tag 0x02", [0x02, 0, 0, 0]],
    ["tag 0xff", [0xff, 0, 0, 0]],
    ["empty data", []],
  ])("refuses a non-swap Settler discriminator (%s) in checkPolicy", async (_, bytes) => {
    const { composed, message, preState, floor } = await buildComposed((swap) => ({
      ...swap,
      data: Uint8Array.from(bytes),
    }));
    const error = await Promise.resolve()
      .then(() =>
        checkPolicy({
          message,
          tables: [],
          rules: ZEROX_RULES,
          preState,
          accounts: composed.accounts,
          amount: AMOUNT,
          floor,
          tip: "required",
        }),
      )
      .then(
        () => null,
        (e: unknown) => reasonOf(e),
      );
    expect(error).toBe("swap_discriminator");
  });

  it("allows selling SOL with a pre-existing wSOL balance, enforces the Lighthouse input guard for small sweeps (<= RENT), and refuses sweeps > RENT in checkEffects", async () => {
    const runWithPreWsol = async (preWsol: bigint) => {
      const { composed, message, preState, floor, budget, mine, out } = await buildComposed();
      preState.set(mine.source, tokenAcc(mine.source, WSOL_MINT, mine.taker, preWsol, preWsol));

      const info = checkPolicy({
        message,
        tables: [],
        rules: ZEROX_RULES,
        preState,
        accounts: composed.accounts,
        amount: AMOUNT,
        floor,
        tip: "required",
      });

      const simulateWith = (sweptWsol: bigint) => {
        const keys = info.decoded.keys.map((k) => k.address);
        const idx = (a: Address) => keys.indexOf(a);
        const preLamports = keys.map((k) => preState.get(k)?.lamports ?? lamports(0n));
        const postLamports = [...preLamports];
        // Wallet starts at 10 SOL, spends AMOUNT + FEE + TIP + output RENT, and recovers preWsol + wSOL RENT
        // minus any swept wSOL that did not return to the wallet.
        const walletPost =
          10_000_000_000n - AMOUNT - FEE - TIP - RENT + RENT + (preWsol - sweptWsol);
        postLamports[idx(mine.taker)] = lamports(walletPost);
        postLamports[idx(mine.source)] = lamports(0n);
        postLamports[idx(mine.destination)] = RENT;
        postLamports[idx(TIP_ACCOUNT)] = lamports(1_000_000_000n + TIP);

        const postMap = new Map<Address, AccountInfo | null>(preState);
        postMap.set(mine.taker, sysAcc(mine.taker, walletPost));
        postMap.set(mine.source, null);
        postMap.set(mine.destination, tokenAcc(mine.destination, USDC, mine.taker, out));
        postMap.set(TIP_ACCOUNT, sysAcc(TIP_ACCOUNT, 1_000_000_000n + TIP));

        const sim: SimResult = {
          err: null,
          logs: [],
          unitsConsumed: 120_000n,
          balances: {
            accountKeys: keys,
            preLamports,
            postLamports,
            preTokens: [
              {
                accountIndex: idx(mine.source),
                mint: WSOL_MINT,
                owner: mine.taker,
                programId: TOKEN_PROGRAM,
                amount: raw(preWsol),
                decimals: 9,
              },
            ],
            postTokens: [
              {
                accountIndex: idx(mine.destination),
                mint: USDC,
                owner: mine.taker,
                programId: TOKEN_PROGRAM,
                amount: out,
                decimals: 6,
              },
            ],
            fee: FEE,
          },
          accounts: info.writable.map((a) => postMap.get(a) ?? null),
          inner: [],
        };
        const normalised = normaliseSim(sim, info.writable, preState, budget.limit, mine.taker);
        return checkEffects(normalised, {
          accounts: composed.accounts,
          amount: AMOUNT,
          floor,
          tip: TIP,
          outputRent: RENT,
          instructions: composed.instructions,
        });
      };

      return { composed, info, out, simulateWith };
    };

    // Small pre-existing wSOL (<= RENT): closing the wSOL ATA refunds RENT, so checkEffects's
    // solBound has RENT headroom; Lighthouse's input delta guard (>= -AMOUNT on wsol) is what
    // stops a <= RENT sweep on-chain.
    const smallPreWsol = 550_840n;
    const small = await runWithPreWsol(smallPreWsol);
    expect(small.info.shape.asserts[1]?.account.address).toBe(small.composed.accounts.wsol);
    expect(small.info.shape.asserts[1]?.value).toBe(-AMOUNT);
    const smallOk = small.simulateWith(0n);
    expect(smallOk.delivered).toBe(small.out);
    expect(smallOk.solSpent).toBeLessThanOrEqual(smallOk.solBound);
    // Document the exact RENT slack in checkEffects when closing a pre-existing wSOL ATA.
    const smallSwept = small.simulateWith(smallPreWsol);
    expect(smallSwept.solBound - smallSwept.solSpent).toBe(RENT - smallPreWsol);

    // Large pre-existing wSOL (> RENT): checkEffects also refuses the sweep as sol_spend.
    const largePreWsol = 5_000_000n;
    const large = await runWithPreWsol(largePreWsol);
    expect(large.simulateWith(0n).delivered).toBe(large.out);
    let sweptReason: string | null = null;
    try {
      large.simulateWith(largePreWsol);
    } catch (error) {
      sweptReason = reasonOf(error);
    }
    expect(sweptReason).toBe("sol_spend");
  });
});
