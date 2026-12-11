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
import { parseOkxSwapInstruction } from "./parse";
import { OKX_ROUTER_PROGRAM } from "./program";
import { OKX_RULES } from "./rules";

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

const REFUSED_INSTRUCTIONS = [
  "claim",
  "claim_cashback_pumpfun",
  "claim_cashback_pumpswap",
  "create_ata_with_close_authority",
  "create_token_account",
  "create_token_account_with_seed",
  "init_token_ledger",
  "set_token_ledger",
  "wrap_unwrap",
  "wrap_unwrap_with_receiver",
  "swap_tob_with_token_ledger",
  "swap_tob_with_token_ledger_v3",
  "swap_tob_with_receiver",
  "swap_tob_with_receiver_v3",
  "swap_toc",
  "swap_toc_v2",
  "swap_toc_v3",
] as const;

async function runPolicyWithSwap(mutateSwap?: (swap: Ix) => Ix) {
  const accounts = await takerAccounts(TAKER, WSOL, USDC);
  if (accounts === null) throw new Error("accounts");
  const json = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json");
  const parsed = parseOkxSwapInstruction(json, REQ, accounts);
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
    rules: OKX_RULES,
    preState,
    accounts: composed.accounts,
    amount: REQ.amount,
    floor,
    tip: "off",
  });
}

describe("OKX_RULES", () => {
  it("declares OKX_ROUTER_PROGRAM with six Anchor swap discriminators and dated provenance", () => {
    expect(OKX_RULES).toHaveLength(1);
    const [rule] = OKX_RULES;
    expect(rule?.program).toBe(OKX_ROUTER_PROGRAM);
    expect(rule?.discriminators.map((d) => d.name)).toEqual([
      "swap",
      "proxy_swap",
      "swap_tob",
      "swap_tob_enhanced",
      "swap_tob_v2",
      "swap_tob_v3",
    ]);
    for (const disc of rule?.discriminators ?? []) {
      expect(disc.bytes).toEqual(anchor(disc.name));
      expect(disc.source).toMatch(/8wXL8gQduvMr6pmzhJnbUqsnnegJnmnPiZVPzehLjoeT.*2026-12-11/);
    }
  });

  it("excludes every non-swap, token-ledger, receiver-override, and consumer instruction", () => {
    const allowed = new Set(
      (OKX_RULES[0]?.discriminators ?? []).map((d) => Buffer.from(d.bytes).toString("hex")),
    );
    for (const name of REFUSED_INSTRUCTIONS) {
      expect(allowed.has(Buffer.from(anchor(name)).toString("hex"))).toBe(false);
    }
  });

  it("accepts our composed OKX swap_tob transaction in checkPolicy", async () => {
    const info = await runPolicyWithSwap();
    expect(info.swap.program).toBe(OKX_ROUTER_PROGRAM);
    expect(info.swap.label).toBe("OKX");
    expect(info.swap.discriminator.name).toBe("swap_tob");
  });

  it.each(REFUSED_INSTRUCTIONS)(
    "refuses %s of the same OKX router program in checkPolicy",
    async (name) => {
      const disc = anchor(name);
      const err = await runPolicyWithSwap((swap) => {
        const data = new Uint8Array(swap.data);
        data.set(disc, 0);
        return { ...swap, data };
      }).then(
        () => null,
        (e: unknown) => reasonOf(e),
      );
      expect(err).toBe("swap_discriminator");
    },
  );
});
