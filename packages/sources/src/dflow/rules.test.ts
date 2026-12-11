import { readFileSync } from "node:fs";
import { type Address, address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { lamports, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { SENDER_TIP_ACCOUNTS, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { computeBudget } from "@upb/solana/tx/compute";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix, SwapParts } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseDflowQuoteText, parseDflowSwapInstructionsText } from "./parse";
import {
  DFLOW_CLOSE_EMPTY_TOKEN_ACCOUNT,
  DFLOW_CREATE_REFERRAL_ATA,
  DFLOW_INIT_MARKET_LEDGER,
  DFLOW_PROGRAM,
  DFLOW_SWAP,
  DFLOW_SWAP_WITH_DESTINATION,
  DFLOW_SWAP_WITH_DESTINATION_NATIVE,
  DFLOW_SWAP2,
  DFLOW_SWAP2_WITH_DESTINATION,
  DFLOW_SWAP2_WITH_DESTINATION_NATIVE,
  DFLOW_TRANSFER_FEE,
  DFLOW_TRANSFER_SOL,
  DFLOW_TRANSFER_TO_SPONSOR,
  DFLOW_UNWRAP_SOL,
  DFLOW_WITHDRAW_FEES,
  DFLOW_WRAP_SOL,
} from "./program";
import { DFLOW_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = address("11111111111111111111111111111112");
const TIP_ACCOUNT = SENDER_TIP_ACCOUNTS[0] as Address;
const AMOUNT = raw(100_000_000n);
const TIP = lamports(5_000n);

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: AMOUNT,
  slippageBps: 50,
  taker: TAKER,
};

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
  const quoted = parseDflowQuoteText(
    readFileSync(new URL("quote-sol-usdc.constructed.json", FIXTURES), "utf8"),
    request,
  );
  if (!quoted.ok) throw new Error(quoted.reason);
  const built = parseDflowSwapInstructionsText(
    readFileSync(new URL("swap-instructions-sol-usdc.constructed.json", FIXTURES), "utf8"),
    request,
    mine,
    quoted.quote,
  );
  if (!built.ok) throw new Error(built.reason);

  const floor = floorAfterSlippage(quoted.quote.out, request.slippageBps);
  const swap = mutateSwap ? mutateSwap(built.instructions.swap) : built.instructions.swap;
  const parts: SwapParts = {
    swap,
    lookupTables: [],
    quotedOut: quoted.quote.out,
    providerMin: quoted.quote.providerMin,
    cuHint: null,
    sourceAccount: mine.source,
    destinationAccount: mine.destination,
  };
  const composed = await compose({
    wallet: mine.taker,
    sell: { mint: SOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount: AMOUNT,
    floor,
    parts,
    budget: computeBudget(parts.cuHint, [10_000n]),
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
  return { composed, message, preState, floor };
}

describe("DFLOW_RULES", () => {
  it("declares DFlow Aggregator v4 with swap and swap2 provenance and passes checkPolicy", async () => {
    expect(DFLOW_RULES).toHaveLength(1);
    const [rule] = DFLOW_RULES;
    expect(rule?.program).toBe(DFLOW_PROGRAM);
    expect(rule?.discriminators.map((d) => [d.name, d.bytes])).toEqual([
      ["swap", DFLOW_SWAP],
      ["swap2", DFLOW_SWAP2],
    ]);
    for (const disc of rule?.discriminators ?? []) {
      expect(disc.source).toMatch(/Cp2dCjxCWdktak2JiSrh87X6sz31EnDVKoTGtsHJvhYq.*2026-12-11/);
    }

    const v2 = await buildComposed();
    const info2 = checkPolicy({
      message: v2.message,
      tables: [],
      rules: DFLOW_RULES,
      preState: v2.preState,
      accounts: v2.composed.accounts,
      amount: AMOUNT,
      floor: v2.floor,
      tip: "required",
    });
    expect(info2.swap.program).toBe(DFLOW_PROGRAM);
    expect(info2.swap.discriminator.name).toBe("swap2");

    const v1 = await buildComposed((swap) => {
      const data = new Uint8Array(swap.data);
      data.set(DFLOW_SWAP, 0);
      return { ...swap, data };
    });
    const info1 = checkPolicy({
      message: v1.message,
      tables: [],
      rules: DFLOW_RULES,
      preState: v1.preState,
      accounts: v1.composed.accounts,
      amount: AMOUNT,
      floor: v1.floor,
      tip: "required",
    });
    expect(info1.swap.discriminator.name).toBe("swap");
  });

  it.each([
    ["swap_with_destination", DFLOW_SWAP_WITH_DESTINATION],
    ["swap2_with_destination", DFLOW_SWAP2_WITH_DESTINATION],
    ["swap_with_destination_native", DFLOW_SWAP_WITH_DESTINATION_NATIVE],
    ["swap2_with_destination_native", DFLOW_SWAP2_WITH_DESTINATION_NATIVE],
    ["wrap_sol", DFLOW_WRAP_SOL],
    ["unwrap_sol", DFLOW_UNWRAP_SOL],
    ["transfer_fee", DFLOW_TRANSFER_FEE],
    ["transfer_sol", DFLOW_TRANSFER_SOL],
    ["transfer_to_sponsor", DFLOW_TRANSFER_TO_SPONSOR],
    ["create_referral_token_account_idempotent", DFLOW_CREATE_REFERRAL_ATA],
    ["withdraw_fees", DFLOW_WITHDRAW_FEES],
    ["close_empty_token_account", DFLOW_CLOSE_EMPTY_TOKEN_ACCOUNT],
    ["init_market_ledger_idempotent", DFLOW_INIT_MARKET_LEDGER],
    ["empty data", new Uint8Array()],
  ])("refuses non-swap discriminator (%s) on DFLOW_PROGRAM in checkPolicy", async (_, disc) => {
    const { composed, message, preState, floor } = await buildComposed((swap) => ({
      ...swap,
      data: disc.length === 0 ? new Uint8Array() : new Uint8Array([...disc, 0, 0, 0, 0]),
    }));
    const reason = await Promise.resolve()
      .then(() =>
        checkPolicy({
          message,
          tables: [],
          rules: DFLOW_RULES,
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
    expect(reason).toBe("swap_discriminator");
  });
});
