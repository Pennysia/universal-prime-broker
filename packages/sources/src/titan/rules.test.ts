import { readFileSync } from "node:fs";
import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { SENDER_MIN_TIP_LAMPORTS, SENDER_TIP_ACCOUNTS, TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { computeBudget } from "@upb/solana/tx/compute";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { startsWith } from "../instruction";
import { parseTitanSwapText } from "./parse";
import { SWAP_ROUTE_V3, TITAN_PROGRAM } from "./program";
import { TITAN_RULES } from "./rules";

const FIXTURE_URL = new URL("./fixtures/quote-sol-usdc.docs.json", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

async function runPolicyWith(editSwap?: (swap: Ix) => Ix) {
  const mine = await takerAccounts(TAKER, SOL, USDC);
  if (mine === null) throw new Error("reviewed mints");
  const parsed = parseTitanSwapText(readFileSync(FIXTURE_URL, "utf8"), request, mine);
  if (!parsed.ok) throw new Error(parsed.reason);
  const swap = editSwap ? editSwap(parsed.build.swap) : parsed.build.swap;
  const tipAccount = SENDER_TIP_ACCOUNTS[0];
  if (tipAccount === undefined) throw new Error("tip account");
  const composed = await compose({
    wallet: address(TAKER),
    sell: { mint: SOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount: request.amount,
    floor: parsed.build.providerMin,
    parts: {
      swap,
      lookupTables: [],
      quotedOut: parsed.build.out,
      providerMin: parsed.build.providerMin,
      cuHint: parsed.build.cuHint,
      sourceAccount: mine.source,
      destinationAccount: mine.destination,
    },
    budget: computeBudget(parsed.build.cuHint, [5_000n]),
    tip: { account: tipAccount, lamports: SENDER_MIN_TIP_LAMPORTS },
  });
  const compiled = compileV0({
    payer: address(TAKER),
    instructions: composed.instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: staticPolicyKeys(composed.instructions, swap),
  });
  const preState = new Map<Address, AccountInfo | null>();
  for (const key of writableAccounts(composed.instructions)) {
    preState.set(key, null);
  }
  return checkPolicy({
    message: compiled.message,
    tables: [],
    rules: TITAN_RULES,
    preState,
    accounts: composed.accounts,
    amount: request.amount,
    floor: parsed.build.providerMin,
    tip: "required",
  });
}

describe("TITAN_RULES", () => {
  it("declares the Titan Exchange Router SwapRouteV3 discriminator with provenance", () => {
    expect(TITAN_RULES).toHaveLength(1);
    const [rule] = TITAN_RULES;
    expect(rule?.program).toBe(TITAN_PROGRAM);
    expect(rule?.label).toBe("Titan");
    expect(rule?.discriminators).toHaveLength(1);
    const [disc] = rule?.discriminators ?? [];
    expect(disc?.name).toBe("swap_route_v3");
    expect(disc?.bytes).toEqual(SWAP_ROUTE_V3);
    expect(disc?.source).toContain("2026-12-11");
    expect(disc?.source).toContain("titan-exchange.gitbook.io");
  });

  it("passes checkPolicy for a composed SwapRouteV3 transaction", async () => {
    const info = await runPolicyWith();
    expect(info.swap.program).toBe(TITAN_PROGRAM);
    expect(info.swap.discriminator.name).toBe("swap_route_v3");
    expect(startsWith(info.shape.swap.data, SWAP_ROUTE_V3)).toBe(true);
  });

  it.each([
    ["tag 0x00", [0x00, 0x02, 0x00]],
    ["tag 0x01", [0x01, 0x02, 0x00]],
    ["adjacent tag 0x29", [0x29, 0x02, 0x00]],
    ["adjacent tag 0x2b", [0x2b, 0x02, 0x00]],
    ["empty data", []],
  ])(
    "refuses non-swap discriminator (%s) of the Titan program via checkPolicy",
    async (_name, bytes) => {
      const refused = await runPolicyWith((swap) => ({
        ...swap,
        data: Uint8Array.from(bytes),
      })).then(
        () => null,
        (error: unknown) => reasonOf(error),
      );
      expect(refused).toBe("swap_discriminator");
    },
  );

  it("refuses another Titan program (e.g. Limit Orders) via checkPolicy", async () => {
    const limitOrders = address("TitanLozLMhczcwrioEguG2aAmiATAPXdYpBg3DbeKK");
    const refused = await runPolicyWith((swap) => ({
      ...swap,
      programAddress: limitOrders,
    })).then(
      () => null,
      (error: unknown) => reasonOf(error),
    );
    expect(refused).toBe("unknown_instruction");
  });
});
