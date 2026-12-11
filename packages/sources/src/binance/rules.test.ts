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
import { parseBinanceSwapInstruction } from "./parse";
import {
  BATCH_CREATE_TOKEN_ACCOUNTS,
  BINANCE_ROUTER_PROGRAM,
  ROUTER_CLOSE_ACCOUNT,
  SWAP_WITH_POSITIVE_SLIPPAGE_V4,
} from "./program";
import { BINANCE_RULES } from "./rules";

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

const REFUSED_TAGS = [
  { name: "tag_0x00", tag: 0x00 },
  { name: "BatchCreateTokenAccounts (0x07)", tag: BATCH_CREATE_TOKEN_ACCOUNTS[0] ?? 0x07 },
  { name: "RouterCloseAccount (0x09)", tag: ROUTER_CLOSE_ACCOUNT[0] ?? 0x09 },
  { name: "tag_0x10", tag: 0x10 },
  { name: "tag_0x12", tag: 0x12 },
  { name: "tag_0xff", tag: 0xff },
] as const;

async function runPolicyWithSwap(mutateSwap?: (swap: Ix) => Ix) {
  const accounts = await takerAccounts(TAKER, WSOL, USDC);
  if (accounts === null) throw new Error("accounts");
  const json = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json");
  const parsed = parseBinanceSwapInstruction(json, REQ, accounts);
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
      cuHint: null,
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
    rules: BINANCE_RULES,
    preState,
    accounts: composed.accounts,
    amount: REQ.amount,
    floor,
    tip: "off",
  });
}

describe("BINANCE_RULES", () => {
  it("declares BINANCE_ROUTER_PROGRAM with only SwapWithPositiveSlippageV4 (0x11) and provenance", () => {
    expect(BINANCE_RULES).toHaveLength(1);
    const [rule] = BINANCE_RULES;
    expect(rule?.program).toBe(BINANCE_ROUTER_PROGRAM);
    expect(rule?.label).toBe("Binance Wallet");
    expect(rule?.discriminators).toHaveLength(1);
    const [disc] = rule?.discriminators ?? [];
    expect(disc?.name).toBe("SwapWithPositiveSlippageV4");
    expect(disc?.bytes).toEqual(SWAP_WITH_POSITIVE_SLIPPAGE_V4);
    expect(disc?.source).toMatch(/BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5.*2026-12-11/);
  });

  it("accepts our composed SwapWithPositiveSlippageV4 transaction in checkPolicy", async () => {
    const info = await runPolicyWithSwap();
    expect(info.swap.program).toBe(BINANCE_ROUTER_PROGRAM);
    expect(info.swap.label).toBe("Binance Wallet");
    expect(info.swap.discriminator.name).toBe("SwapWithPositiveSlippageV4");
  });

  it.each(REFUSED_TAGS)(
    "refuses non-swap discriminator $name of the same Binance router program in checkPolicy",
    async ({ tag }) => {
      const err = await runPolicyWithSwap((swap) => {
        const data = new Uint8Array(swap.data);
        data[0] = tag;
        return { ...swap, data };
      }).then(
        () => null,
        (e: unknown) => reasonOf(e),
      );
      expect(err).toBe("swap_discriminator");
    },
  );
});
