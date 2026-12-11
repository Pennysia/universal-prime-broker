import { createHash } from "node:crypto";
import { type Address, address } from "@solana/kit";
import { lamports, microLamportsPerCu, mint, raw, wallet } from "@upb/core/model/amount";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { JUPITERZ_FILL, JUPITERZ_PROGRAM, JUPITERZ_RULES } from "./program";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const MAKER = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
const MAKER_IN = address("3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT");
const MAKER_OUT = address("4vieeGHPYPG2MmyPRcYjdiDmmhN3ww7hsFNap8pVN3Ey");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

async function makeFillSwap(): Promise<{
  swap: Ix;
  accounts: NonNullable<Awaited<ReturnType<typeof takerAccounts>>>;
}> {
  const accounts = await takerAccounts(TAKER, SOL, USDC);
  if (accounts === null) throw new Error("reviewed mints");
  const data = new Uint8Array(32);
  data.set(JUPITERZ_FILL, 0);
  const view = new DataView(data.buffer);
  view.setBigUint64(8, 100_000_000n, true);
  view.setBigUint64(16, 15_200_000n, true);
  view.setBigInt64(24, 1_700_000_055n, true);
  const swap: Ix = {
    programAddress: JUPITERZ_PROGRAM,
    accounts: [
      { address: accounts.taker, role: "ws" },
      { address: MAKER, role: "w" },
      { address: accounts.source, role: "w" },
      { address: MAKER_IN, role: "w" },
      { address: accounts.destination, role: "w" },
      { address: MAKER_OUT, role: "w" },
      { address: address(SOL), role: "r" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: address(USDC), role: "r" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
    ],
    data,
  };
  return { swap, accounts };
}

async function runPolicy(swap: Ix) {
  const { accounts } = await makeFillSwap();
  const amount = raw(100_000_000n);
  const floor = raw(15_200_000n);
  const composed = await compose({
    wallet: accounts.taker,
    sell: { mint: SOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount,
    floor,
    parts: {
      swap,
      lookupTables: [],
      quotedOut: floor,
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
    rules: JUPITERZ_RULES,
    preState,
    accounts: composed.accounts,
    amount,
    floor,
    tip: "off",
  });
}

describe("JUPITERZ_RULES", () => {
  it("allows only the verified fill discriminator with provenance", () => {
    expect(JUPITERZ_RULES).toHaveLength(1);
    const [rule] = JUPITERZ_RULES;
    expect(rule?.program).toBe(JUPITERZ_PROGRAM);
    expect(rule?.discriminators.map((d) => d.name)).toEqual(["fill"]);
    expect(rule?.discriminators[0]?.bytes).toEqual(anchor("fill"));
    expect(rule?.discriminators[0]?.source).toMatch(/2026-12-11/);
  });

  it("passes checkPolicy for a valid fill instruction", async () => {
    const { swap } = await makeFillSwap();
    const info = await runPolicy(swap);
    expect(info.swap.program).toBe(JUPITERZ_PROGRAM);
    expect(info.swap.label).toBe("JupiterZ");
    expect(info.swap.discriminator.name).toBe("fill");
  });

  it.each(["cancel", "withdraw", "initialize", "set_fee", "claim"])(
    "refuses non-swap discriminator %s in checkPolicy",
    async (name) => {
      const { swap } = await makeFillSwap();
      const forged = new Uint8Array(swap.data);
      forged.set(anchor(name), 0);
      const err = await runPolicy({ ...swap, data: forged }).then(
        () => null,
        (e: unknown) => reasonOf(e),
      );
      expect(err).toBe("swap_discriminator");
    },
  );
});
