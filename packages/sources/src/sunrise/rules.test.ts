import { createHash } from "node:crypto";
import type { Address } from "@solana/kit";
import { lamports, microLamportsPerCu, mint, raw, wallet } from "@upb/core/model/amount";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { DFLOW_PROGRAM } from "../dflow/program";
import { JUPITER_PROGRAM } from "../jupiter/program";
import { SWAP_ROUTE_V3, TITAN_PROGRAM } from "../titan/program";
import { SUNRISE_RULES } from "./program";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

async function runPolicy(swap: Ix) {
  const accounts = await takerAccounts(TAKER, SOL, USDC);
  if (accounts === null) throw new Error("reviewed mints");
  const amount = raw(100_000_000n);
  const floor = raw(15_124_000n);
  const composed = await compose({
    wallet: accounts.taker,
    sell: { mint: SOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount,
    floor,
    parts: {
      swap,
      lookupTables: [],
      quotedOut: raw(15_200_000n),
      providerMin: floor,
      cuHint: null,
      sourceAccount: accounts.source,
      destinationAccount: accounts.destination,
    },
    budget: { limit: 600_000, price: microLamportsPerCu(1_000n), priority: lamports(600n) },
    tip: null,
  });
  const compiled = compileV0({
    payer: accounts.taker,
    instructions: composed.instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: staticPolicyKeys(composed.instructions, swap),
  });
  const preState = new Map<Address, AccountInfo | null>();
  for (const key of writableAccounts(composed.instructions)) preState.set(key, null);
  return checkPolicy({
    message: compiled.message,
    tables: [],
    rules: SUNRISE_RULES,
    preState,
    accounts: composed.accounts,
    amount,
    floor,
    tip: "off",
  });
}

describe("SUNRISE_RULES", () => {
  it("covers only Jupiter, Titan, and DFlow with verified 2026-12-11 provenance", () => {
    expect(SUNRISE_RULES.map((r) => r.program)).toEqual([
      JUPITER_PROGRAM,
      TITAN_PROGRAM,
      DFLOW_PROGRAM,
    ]);
    for (const rule of SUNRISE_RULES) {
      expect(rule.discriminators.length).toBeGreaterThan(0);
      for (const disc of rule.discriminators) {
        expect(disc.source).toMatch(/2026-12-11/);
      }
    }
  });

  it("passes checkPolicy for a Titan swap_route_v3 swap extracted from Sunrise", async () => {
    const accounts = await takerAccounts(TAKER, SOL, USDC);
    if (accounts === null) throw new Error("reviewed mints");
    const data = new Uint8Array(24);
    data.set(SWAP_ROUTE_V3, 0);
    const swap: Ix = {
      programAddress: TITAN_PROGRAM,
      accounts: [
        { address: accounts.taker, role: "ws" },
        { address: accounts.source, role: "w" },
        { address: accounts.destination, role: "w" },
      ],
      data,
    };
    const info = await runPolicy(swap);
    expect(info.swap.program).toBe(TITAN_PROGRAM);
    expect(info.swap.discriminator.name).toBe("swap_route_v3");
  });

  it("refuses non-swap discriminators on Sunrise router programs in checkPolicy", async () => {
    const accounts = await takerAccounts(TAKER, SOL, USDC);
    if (accounts === null) throw new Error("reviewed mints");
    for (const name of ["transfer_fee", "transfer_to_sponsor", "withdraw_fees"]) {
      const data = new Uint8Array(36);
      data.set(anchor(name), 0);
      const swap: Ix = {
        programAddress: DFLOW_PROGRAM,
        accounts: [
          { address: accounts.taker, role: "ws" },
          { address: accounts.source, role: "w" },
          { address: accounts.destination, role: "w" },
        ],
        data,
      };
      const err = await runPolicy(swap).then(
        () => null,
        (e: unknown) => reasonOf(e),
      );
      expect(err).toBe("swap_discriminator");
    }
  });
});
