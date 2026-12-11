import { createHash } from "node:crypto";
import { type Address, address } from "@solana/kit";
import { lamports, microLamportsPerCu, mint, raw, wallet } from "@upb/core/model/amount";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import { reasonOf } from "@upb/solana/tx/refuse";
import type { AccountInfo, Ix } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { hexBytes, startsWith } from "../instruction";
import { HASHFLOW_PROGRAM, TRADE_ACCOUNTS, TRADE_DATA } from "./program";
import { HASHFLOW_RULES } from "./rules";
import { buildTradeInstruction } from "./trade";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const BLOCKHASH = "11111111111111111111111111111111";

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

interface CapturedTrade {
  accounts: string[];
  dataHex: string;
}

const captured = loadFixture(FIXTURES, "trade-usdc-sol.capture-2026-12-11.json") as CapturedTrade;
const capturedData = hexBytes(captured.dataHex);

async function buildCapturedSwap() {
  const taker = wallet(captured.accounts[TRADE_ACCOUNTS.payer] ?? "");
  const sell = mint(captured.accounts[TRADE_ACCOUNTS.tokenFromMint] ?? "");
  const buy = mint(captured.accounts[TRADE_ACCOUNTS.tokenToMint] ?? "");
  const pool = address(captured.accounts[TRADE_ACCOUNTS.pool] ?? "");
  const accounts = await takerAccounts(taker, sell, buy);
  if (accounts === null) throw new Error("reviewed mints");
  const swap = await buildTradeInstruction(
    {
      sell,
      buy,
      pool,
      txid: capturedData.subarray(TRADE_DATA.txid, TRADE_DATA.tokenFromAmount),
      tokenFromAmount: raw(233_156n),
      tokenToAmount: raw(3_040_372n),
      quoteExpirySec: 1_794_622_203n,
      signature: capturedData.subarray(TRADE_DATA.signature, TRADE_DATA.recoveryId),
      recoveryId: capturedData[TRADE_DATA.recoveryId] as 0 | 1,
      effectiveTokenFromAmount: raw(233_156n),
    },
    accounts,
  );
  if (swap === null) throw new Error("expected trade ix");
  return { swap, accounts, sell, buy };
}

async function runPolicy(swap: Ix) {
  const { accounts, sell, buy } = await buildCapturedSwap();
  const amount = raw(233_156n);
  const floor = raw(3_040_372n);
  const composed = await compose({
    wallet: accounts.taker,
    sell: { mint: sell, program: TOKEN_PROGRAM },
    buy: { mint: buy, program: TOKEN_PROGRAM },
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
    budget: {
      limit: 600_000,
      price: microLamportsPerCu(1_000n),
      priority: lamports(600n),
    },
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
    rules: HASHFLOW_RULES,
    preState,
    accounts: composed.accounts,
    amount,
    floor,
    tip: "off",
  });
}

describe("HASHFLOW_RULES", () => {
  it("allows only the on-chain verified trade discriminator with provenance", () => {
    expect(HASHFLOW_RULES).toHaveLength(1);
    const [rule] = HASHFLOW_RULES;
    expect(rule?.program).toBe(HASHFLOW_PROGRAM);
    expect(rule?.discriminators.map((d) => d.name)).toEqual(["trade"]);
    const [disc] = rule?.discriminators ?? [];
    expect(disc?.bytes).toEqual(anchor("trade"));
    expect(startsWith(capturedData, disc?.bytes ?? new Uint8Array())).toBe(true);
    expect(disc?.source).toMatch(/IDL.*2026-12-11/);
  });

  it("passes checkPolicy for an encoded Hashflow trade instruction", async () => {
    const { swap } = await buildCapturedSwap();
    const info = await runPolicy(swap);
    expect(info.swap.program).toBe(HASHFLOW_PROGRAM);
    expect(info.swap.label).toBe("Hashflow");
    expect(info.swap.discriminator.name).toBe("trade");
  });

  it.each([
    "withdraw",
    "deposit",
    "trade_x_chain",
    "trade_x_chain_and_send",
    "update_quote_signer",
    "reclaim_trade_rent",
    "initialize",
  ])("refuses non-swap discriminator %s of the same program in checkPolicy", async (name) => {
    const { swap } = await buildCapturedSwap();
    const forged = new Uint8Array(swap.data);
    forged.set(anchor(name), 0);
    const err = await runPolicy({ ...swap, data: forged }).then(
      () => null,
      (e: unknown) => reasonOf(e),
    );
    expect(err).toBe("swap_discriminator");
  });
});
