import { createHash } from "node:crypto";
import type { Address } from "@solana/kit";
import { lamports, microLamportsPerCu, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix, Rpc } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { decomposeLiquidMeshSwap } from "./parse";
import { LIQUIDMESH_ROUTER_PROGRAM } from "./program";
import { LIQUIDMESH_RULES } from "./rules";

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

const noRpc: Pick<Rpc, "getMultipleAccounts"> = {
  async getMultipleAccounts() {
    throw new Error("unexpected RPC call");
  },
};

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

const REFUSED_DISCRIMINATORS = [
  "initialize",
  "set_authority",
  "withdraw",
  "claim",
  "claim_fee",
  "wrap_unwrap",
  "close_account",
  "swap_with_commission",
  "swap_with_positive_slippage",
] as const;

async function runPolicyWithFixture(fixtureName: string, mutateSwap?: (swap: Ix) => Ix) {
  const accounts = await takerAccounts(TAKER, WSOL, USDC);
  if (accounts === null) throw new Error("accounts");
  const json = loadFixture(FIXTURES, fixtureName);
  const parsed = await decomposeLiquidMeshSwap(json, REQ, accounts, raw(14_820_000n), noRpc);
  if (!parsed.ok) throw new Error(`decompose failed: ${parsed.reason}`);
  const swap = mutateSwap ? mutateSwap(parsed.parts.swap) : parsed.parts.swap;
  const floor = parsed.parts.providerMin;
  const composed = await compose({
    wallet: accounts.taker,
    sell: { mint: WSOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount: REQ.amount,
    floor,
    parts: {
      swap,
      lookupTables: [],
      quotedOut: parsed.parts.quotedOut,
      providerMin: floor,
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
    rules: LIQUIDMESH_RULES,
    preState,
    accounts: composed.accounts,
    amount: REQ.amount,
    floor,
    tip: "off",
  });
}

describe("LIQUIDMESH_RULES", () => {
  it("declares the official LiquidMesh router with the Anchor swap discriminator and dated provenance", () => {
    expect(LIQUIDMESH_RULES).toHaveLength(1);
    const [rule] = LIQUIDMESH_RULES;
    expect(rule?.program).toBe(LIQUIDMESH_ROUTER_PROGRAM);
    expect(rule?.label).toBe("LiquidMesh");
    expect(rule?.discriminators).toHaveLength(1);
    const [disc] = rule?.discriminators ?? [];
    expect(disc?.name).toBe("swap");
    expect(disc?.bytes).toEqual(anchor("swap"));
    expect(disc?.source).toContain("HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ");
    expect(disc?.source).toContain("2026-12-11");
  });

  it("accepts our composed v0 and V1 LiquidMesh swap fixtures in checkPolicy", async () => {
    for (const fixture of [
      "swap-v0-wsol-usdc.constructed.json",
      "swap-v1-wsol-usdc.constructed.json",
    ]) {
      const info = await runPolicyWithFixture(fixture);
      expect(info.swap.program).toBe(LIQUIDMESH_ROUTER_PROGRAM);
      expect(info.swap.label).toBe("LiquidMesh");
      expect(info.swap.discriminator.name).toBe("swap");
    }
  });

  it.each(REFUSED_DISCRIMINATORS)(
    "refuses non-swap discriminator %s of the same LiquidMesh program in checkPolicy",
    async (name) => {
      const disc = anchor(name);
      const err = await runPolicyWithFixture("swap-v0-wsol-usdc.constructed.json", (swap) => {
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
