import { createHash } from "node:crypto";
import { type Address, address } from "@solana/kit";
import { lamports, microLamportsPerCu, mint, raw, wallet } from "@upb/core/model/amount";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, EscrowSettlement, Ix } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { associatedTokenAddress, takerAccounts } from "../accounts";
import {
  deriveFusionEscrow,
  FUSION_CREATE,
  FUSION_PROGRAM,
  fusionOrderHash,
  ONEINCH_RULES,
} from "./program";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

async function makeCreateSwap(): Promise<{
  swap: Ix;
  accounts: NonNullable<Awaited<ReturnType<typeof takerAccounts>>>;
  settlement: EscrowSettlement;
}> {
  const accounts = await takerAccounts(TAKER, SOL, USDC);
  if (accounts === null) throw new Error("reviewed mints");
  const orderBytes = new Uint8Array(65);
  const v = new DataView(orderBytes.buffer);
  v.setUint32(0, 1, true);
  v.setBigUint64(4, 100_000_000n, true);
  v.setBigUint64(12, 14_950_000n, true);
  v.setBigUint64(20, 15_000_000n, true);
  v.setUint32(28, 1_700_000_300, true);
  v.setUint32(47, 1_700_000_010, true);
  v.setUint32(51, 180, true);
  const hash = fusionOrderHash(orderBytes, null, null, address(SOL), address(USDC), accounts.taker);
  const escrow = await deriveFusionEscrow(accounts.taker, hash);
  const escrowAta = await associatedTokenAddress(escrow, SOL, TOKEN_PROGRAM);
  const data = new Uint8Array(8 + orderBytes.length);
  data.set(FUSION_CREATE, 0);
  data.set(orderBytes, 8);
  const swap: Ix = {
    programAddress: FUSION_PROGRAM,
    accounts: [
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: escrow, role: "w" },
      { address: address(SOL), role: "r" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: escrowAta, role: "w" },
      { address: accounts.taker, role: "ws" },
      { address: accounts.source, role: "w" },
      { address: address(USDC), role: "r" },
      { address: accounts.taker, role: "r" },
      { address: ATA_PROGRAM, role: "r" },
      { address: FUSION_PROGRAM, role: "r" },
      { address: FUSION_PROGRAM, role: "r" },
    ],
    data,
  };
  const settlement: EscrowSettlement = {
    kind: "escrow",
    escrowAccount: escrow,
    escrowSourceAta: escrowAta,
    orderHash: "FusionRuleTestOrderHash1111111111111111111",
    expirationTimeSec: 1_700_000_300,
    dstAssetIsNative: false,
  };
  return { swap, accounts, settlement };
}

async function runPolicy(swap: Ix) {
  const { accounts, settlement } = await makeCreateSwap();
  const amount = raw(100_000_000n);
  const floor = raw(14_950_000n);
  const composed = await compose({
    wallet: accounts.taker,
    sell: { mint: SOL, program: TOKEN_PROGRAM },
    buy: { mint: USDC, program: TOKEN_PROGRAM },
    amount,
    floor,
    parts: {
      swap,
      lookupTables: [],
      quotedOut: raw(15_000_000n),
      providerMin: floor,
      cuHint: null,
      sourceAccount: accounts.source,
      destinationAccount: accounts.destination,
      settlement,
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
    rules: ONEINCH_RULES,
    preState,
    accounts: composed.accounts,
    amount,
    floor,
    tip: "off",
    settlement,
  });
}

describe("ONEINCH_RULES", () => {
  it("allows only the verified Fusion create discriminator with provenance", () => {
    expect(ONEINCH_RULES).toHaveLength(1);
    const [rule] = ONEINCH_RULES;
    expect(rule?.program).toBe(FUSION_PROGRAM);
    expect(rule?.discriminators.map((d) => d.name)).toEqual(["create"]);
    expect(rule?.discriminators[0]?.bytes).toEqual(anchor("create"));
    expect(rule?.discriminators[0]?.source).toMatch(/2026-12-11/);
  });

  it("passes checkPolicy for a valid Fusion create instruction", async () => {
    const { swap } = await makeCreateSwap();
    const info = await runPolicy(swap);
    expect(info.swap.program).toBe(FUSION_PROGRAM);
    expect(info.swap.label).toBe("1inch Fusion");
    expect(info.swap.discriminator.name).toBe("create");
  });

  it.each(["fill", "cancel", "cancel_by_resolver", "withdraw", "initialize"])(
    "refuses non-create discriminator %s in checkPolicy",
    async (name) => {
      const { swap } = await makeCreateSwap();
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
