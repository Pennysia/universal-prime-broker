import { createHash } from "node:crypto";
import type { Address } from "@solana/kit";
import { lamports, microLamportsPerCu, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseBitgetSwap } from "./parse";
import { BITGET_AGGREGATOR_PROGRAM, BITGET_SWAP_PROGRAM } from "./program";
import { BITGET_RULES } from "./rules";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const BLOCKHASH = "11111111111111111111111111111111";

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

const REFUSED_BGW = [
  "swap_sol_spl_v3",
  "swap_spl_sol_v3",
  "swap_sol_spl_v4",
  "swap_spl_sol_v4",
  "claim",
  "create_token_account",
  "close_token",
  "withdraw",
] as const;

const REFUSED_JUP = [
  "route_v2",
  "create_token_account",
  "claim",
  "close_token",
  "set_token_ledger",
  "exact_out_route_v2",
  "route_with_token_ledger",
  "shared_accounts_exact_out_route_v2",
] as const;

async function runPolicy(fixtureName: string, market: string, mutateSwap?: (swap: Ix) => Ix) {
  const accounts = await takerAccounts(TAKER, WSOL, USDC);
  if (accounts === null) throw new Error("accounts");
  const json = loadFixture(FIXTURES, fixtureName);
  const parsed = parseBitgetSwap(json, REQ, accounts, market);
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.reason}`);
  const swap = mutateSwap ? mutateSwap(parsed.build.swap) : parsed.build.swap;
  const floor = parsed.build.providerMin;
  const composed = await compose({
    wallet: accounts.taker,
    sell: { mint: WSOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount: REQ.amount,
    floor,
    parts: {
      swap,
      lookupTables: [],
      quotedOut: parsed.build.out,
      providerMin: parsed.build.providerMin,
      cuHint: parsed.build.cuHint,
      sourceAccount: accounts.source,
      destinationAccount: accounts.destination,
    },
    budget: {
      limit: 600_000,
      price: microLamportsPerCu(1_000n),
      priority: lamports(600n),
    },
    tip: null,
  });
  const compiled = compileV0({
    payer: composed.accounts.wallet,
    instructions: composed.instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: staticPolicyKeys(composed.instructions, swap),
  });
  const preState = new Map<Address, AccountInfo | null>();
  for (const addr of writableAccounts(composed.instructions)) {
    preState.set(addr, null);
  }
  return checkPolicy({
    message: compiled.message,
    tables: [],
    rules: BITGET_RULES,
    preState,
    accounts: composed.accounts,
    amount: REQ.amount,
    floor,
    tip: "off",
  });
}

describe("BITGET_RULES", () => {
  it("declares both Bitget router programs with Anchor discriminators and dated provenance", () => {
    expect(BITGET_RULES).toHaveLength(2);
    expect(BITGET_RULES.map((r) => r.program)).toEqual([
      BITGET_SWAP_PROGRAM,
      BITGET_AGGREGATOR_PROGRAM,
    ]);
    for (const rule of BITGET_RULES) {
      expect(rule.label).toBe("Bitget Wallet");
      for (const disc of rule.discriminators) {
        expect(disc.bytes).toEqual(anchor(disc.name));
        expect(disc.source).toMatch(/2026-12-1[14]/);
      }
    }
  });

  it("accepts composed transactions for bgw v3, bgw v4, and jupiter-router fixtures", async () => {
    const bgw = await runPolicy("swap-bgw-sol-usdc.constructed.json", "bgwaggregator");
    expect(bgw.swap.program).toBe(BITGET_AGGREGATOR_PROGRAM);
    expect(bgw.swap.discriminator.name).toBe("swap_spl_spl_v3");

    const bgwV4 = await runPolicy("swap-bgw-v4-sol-usdc.constructed.json", "bgwaggregator");
    expect(bgwV4.swap.program).toBe(BITGET_AGGREGATOR_PROGRAM);
    expect(bgwV4.swap.discriminator.name).toBe("swap_spl_white_v4");

    const jup = await runPolicy("swap-jup-sol-usdc.constructed.json", "jupiter");
    expect(jup.swap.program).toBe(BITGET_SWAP_PROGRAM);
    expect(jup.swap.discriminator.name).toBe("shared_accounts_route_v2");
  });

  it.each(REFUSED_BGW)("refuses %s on BITGET_AGGREGATOR_PROGRAM in checkPolicy", async (name) => {
    const disc = anchor(name);
    const err = await runPolicy("swap-bgw-sol-usdc.constructed.json", "bgwaggregator", (swap) => {
      const data = new Uint8Array(swap.data);
      data.set(disc, 0);
      return { ...swap, data };
    }).then(
      () => null,
      (e: unknown) => reasonOf(e),
    );
    expect(err).toBe("swap_discriminator");
  });

  it.each(REFUSED_JUP)("refuses %s on BITGET_SWAP_PROGRAM in checkPolicy", async (name) => {
    const disc = anchor(name);
    const err = await runPolicy("swap-jup-sol-usdc.constructed.json", "jupiter", (swap) => {
      const data = new Uint8Array(swap.data);
      data.set(disc, 0);
      return { ...swap, data };
    }).then(
      () => null,
      (e: unknown) => reasonOf(e),
    );
    expect(err).toBe("swap_discriminator");
  });
});
